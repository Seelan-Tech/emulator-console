import assert from "node:assert/strict";

import { test } from "vitest";

import { buildGraph, type FlowInput } from "./graph";
import { type Call, sendTrace, type TraceState, watch } from "./trace-run";

const T = (n: string) => `arn:aws:sns:us-east-1:000000000000:${n}`;
const Q = (n: string) => `arn:aws:sqs:us-east-1:000000000000:${n}`;
const F = (n: string) => `arn:aws:lambda:us-east-1:000000000000:function:${n}`;
const BUS = (n: string) => `arn:aws:events:us-east-1:000000000000:event-bus/${n}`;
const queue = (name: string) => ({
  url: `http://e/0/${name}`,
  name,
  arn: Q(name),
  available: 0,
  inFlight: 0,
  delayed: 0,
});
const input = (o: Partial<FlowInput> = {}): FlowInput => ({
  base: "/t/1",
  topics: [],
  queues: [],
  functions: [],
  mappings: [],
  ...o,
});
const urls = (...names: string[]) => Object.fromEntries(names.map((n) => [Q(n), `http://e/0/${n}`]));

// orders (topic) -> billing (allowed) -> worker (function), and -> audit (blocked)
const topicFlow = () =>
  buildGraph(
    input({
      topics: [
        {
          arn: T("orders"),
          subscriptions: [
            { arn: "s1", protocol: "sqs", endpoint: Q("billing"), health: "delivers" },
            { arn: "s2", protocol: "sqs", endpoint: Q("audit"), health: "needs-permission" },
          ],
        },
      ],
      queues: [queue("billing"), queue("audit")],
      functions: [{ name: "worker", arn: F("worker") }],
      mappings: [{ id: "m", functionArn: F("worker"), eventSourceArn: Q("billing") }],
    }),
  );

// A fake emulator with a clock that only `sleep` moves. `deliverAt` is when the sent message shows up in a queue.
function world(o: { deliverAt?: number; held?: Record<string, number>; logsAt?: number; failLogs?: string } = {}) {
  let t = 1_000_000;
  const log: string[] = [];
  let sentBody = "";
  let sentAt = 0;
  const held = o.held ?? {};
  const total = (url: string) =>
    (held[url] ?? 0) +
    (sentAt && o.deliverAt !== undefined && t >= sentAt + o.deliverAt && url.endsWith("billing") ? 1 : 0);
  const call: Call = async (service, operation, inp) => {
    log.push(`${service}.${operation}`);
    if (service === "sns" && operation === "Publish") {
      sentBody = String(inp.Message);
      sentAt = t;
      return { MessageId: "m1" };
    }
    if (service === "sqs" && operation === "GetQueueAttributes")
      return { Attributes: { ApproximateNumberOfMessages: String(total(String(inp.QueueUrl))) } };
    if (service === "sqs" && operation === "ReceiveMessage")
      return {
        Messages:
          total(String(inp.QueueUrl)) > (held[String(inp.QueueUrl)] ?? 0)
            ? [{ Body: JSON.stringify({ Message: sentBody }) }]
            : [],
      };
    if (service === "logs") {
      if (o.failLogs) throw Object.assign(new Error(o.failLogs), { awsName: o.failLogs });
      return { events: o.logsAt !== undefined && t >= sentAt + o.logsAt ? [{ timestamp: t }] : [] };
    }
    throw new Error(`unexpected ${service}.${operation}`);
  };
  return {
    call,
    log,
    deps: { call, now: () => t, sleep: async (ms: number) => void (t += ms) },
    clock: () => t,
  };
}
const ctx = (w: ReturnType<typeof world>, over: object = {}) => ({
  graph: topicFlow(),
  sourceId: T("orders"),
  body: '{"order":42}',
  queueUrls: urls("billing", "audit"),
  ...over,
});
const labelOf = (s: TraceState, id: string) => s.path.find((h) => h.id === id)!.node.label;
const statuses = (s: TraceState, r: Record<string, { status: string }>) =>
  Object.fromEntries(Object.entries(r).map(([id, v]) => [labelOf(s, id), v.status]));

test("the queues are read before the message is sent, and the message is sent once", async () => {
  const w = world({ deliverAt: 1000 });
  const sent = await sendTrace(ctx(w), w.deps);
  assert.ok(sent.ok);
  assert.deepEqual(w.log, ["sqs.GetQueueAttributes", "sns.Publish"]);
  assert.match(sent.state.traceId, /^trace-/);
  assert.deepEqual(sent.state.baselines, { [Q("billing")]: 0 });
});

test("a message that arrives is seen by one peek, blocked places are never looked at, and it stops when all is known", async () => {
  const w = world({ deliverAt: 1500, logsAt: 3000 });
  const sent = await sendTrace(ctx(w), w.deps);
  assert.ok(sent.ok);
  w.log.length = 0;
  const p = await watch(sent.state, 15000, w.deps);
  assert.deepEqual(statuses(sent.state, p.results), {
    orders: "sent",
    billing: "arrived",
    audit: "blocked",
    worker: "arrived",
  });
  assert.equal(p.finished, true);
  assert.deepEqual(p.summary, { arrived: 2, missed: 0, blocked: 1, unknown: 0, waiting: 0, done: true });
  // it stopped as soon as everything had an answer, long before the deadline
  assert.ok(p.elapsedMs < 15000);
  // the blocked queue was never read, and the message queue was peeked at once
  assert.equal(w.log.filter((c) => c === "sqs.ReceiveMessage").length, 1);
  assert.equal(w.log.filter((c) => c === "sqs.GetQueueAttributes").length >= 2, true);
  // nothing was ever deleted or consumed
  assert.equal(
    w.log.some((c) => /Delete|Purge/.test(c)),
    false,
  );
});

test("a queue that already held messages is only peeked at when it holds more", async () => {
  const w = world({ deliverAt: 4500, held: { "http://e/0/billing": 2 } });
  const sent = await sendTrace(ctx(w), w.deps);
  assert.ok(sent.ok);
  assert.equal(sent.state.baselines[Q("billing")], 2);
  w.log.length = 0;
  await watch(sent.state, 4000, w.deps);
  assert.equal(w.log.includes("sqs.ReceiveMessage"), false); // 2 held, still 2: nothing to look at
  const more = await watch(sent.state, 8000, w.deps);
  assert.equal(w.log.filter((c) => c === "sqs.ReceiveMessage").length, 1);
  assert.equal(more.results[Q("billing")]!.status, "arrived");
});

test("a message that never comes is waiting, then not seen at the deadline, with the reason", async () => {
  const w = world(); // nothing is ever delivered
  const sent = await sendTrace(ctx(w), w.deps);
  assert.ok(sent.ok);
  const seen: string[] = [];
  const p = await watch(sent.state, 6000, w.deps, (x) => seen.push(x.results[Q("billing")]!.status));
  assert.equal(seen[0], "waiting");
  assert.equal(p.results[Q("billing")]!.status, "not-seen");
  assert.match(p.results[Q("billing")]!.reason!, /A function reads this queue/);
  assert.ok(p.elapsedMs >= 6000);
  assert.equal(p.summary.done, true);
  // no peek was made: nothing rose
  assert.equal(w.log.includes("sqs.ReceiveMessage"), false);
});

test("a queue other messages keep filling is peeked at no more than three times", async () => {
  const w = world({ deliverAt: 0, held: {} });
  // the queue holds a message that is not ours: the count rises, the marker is never found
  const noisy: Call = async (s, o, i) =>
    s === "sqs" && o === "ReceiveMessage" ? { Messages: [{ Body: "someone else's" }] } : w.call(s, o, i);
  const sent = await sendTrace(ctx(w), { ...w.deps, call: noisy });
  assert.ok(sent.ok);
  const calls: string[] = [];
  await watch(sent.state, 20000, { ...w.deps, call: async (s, o, i) => (calls.push(`${s}.${o}`), noisy(s, o, i)) });
  assert.equal(calls.filter((c) => c === "sqs.ReceiveMessage").length, 3);
});

test("a queue a function drained is not a miss when the function ran", async () => {
  const w = world({ logsAt: 2000 }); // nothing ever shows in the queue (the function takes it), but the function ran
  const sent = await sendTrace(ctx(w), w.deps);
  assert.ok(sent.ok);
  const p = await watch(sent.state, 15000, w.deps);
  assert.deepEqual(statuses(sent.state, p.results), {
    orders: "sent",
    billing: "arrived-later",
    audit: "blocked",
    worker: "arrived",
  });
});

test("a function with no log group has not run, and any other failure of the logs is can't tell", async () => {
  const none = world({ failLogs: "ResourceNotFoundException" });
  const a = await sendTrace(ctx(none), none.deps);
  assert.ok(a.ok);
  const missing = await watch(a.state, 4000, none.deps);
  assert.equal(missing.results[F("worker")]!.status, "not-seen");

  const broken = world({ failLogs: "AccessDenied" });
  const b = await sendTrace(ctx(broken), broken.deps);
  assert.ok(b.ok);
  const unknown = await watch(b.state, 4000, broken.deps);
  assert.deepEqual(unknown.results[F("worker")], {
    status: "cant-tell",
    reason: "The function's logs could not be read",
  });
});

test("a failed send is reported and nothing is watched, and a place with nothing connected is refused", async () => {
  const w = world();
  const failing: Call = async (s, o, i) => {
    if (s === "sns") throw new Error("no such topic");
    return w.call(s, o, i);
  };
  assert.deepEqual(await sendTrace(ctx(w), { ...w.deps, call: failing }), { ok: false, error: "no such topic" });

  const alone = buildGraph(input({ topics: [{ arn: T("lonely"), subscriptions: [] }] }));
  assert.deepEqual(await sendTrace(ctx(w, { graph: alone, sourceId: T("lonely") }), w.deps), {
    ok: false,
    error: "Nothing is connected to lonely",
  });
  assert.deepEqual(await sendTrace(ctx(w, { sourceId: "nope" }), w.deps), {
    ok: false,
    error: "That place is not in the flow",
  });
  assert.deepEqual(await sendTrace(ctx(w, { sourceId: Q("billing"), queueUrls: {} }), w.deps), {
    ok: false,
    error: "The URL of the queue “billing” is not known",
  });
});

test("watching can be stopped, and picked up again with a later deadline without forgetting what was seen", async () => {
  const w = world({ deliverAt: 1000 });
  const sent = await sendTrace(ctx(w), w.deps);
  assert.ok(sent.ok);
  const signal = { aborted: false };
  const first = await watch(sent.state, 15000, { ...w.deps, signal }, () => (signal.aborted = true));
  assert.equal(first.finished, false); // stopped in the middle
  // nothing had been delivered yet when it was stopped
  assert.equal(first.results[Q("billing")]!.status, "waiting");
  const again = await watch(sent.state, 30000, w.deps);
  assert.equal(again.results[Q("billing")]!.status, "arrived");
  assert.equal(sent.state.peeks[Q("billing")], 1); // it was not peeked at again
});

test("an event sent to a bus asks the emulator whether it matches each rule, and the answer explains a miss", async () => {
  const graph = buildGraph(
    input({
      queues: [queue("jobs")],
      rules: [
        {
          bus: "shop",
          busArn: BUS("shop"),
          rule: "order-placed",
          ruleArn: "arn:aws:events:us-east-1:000000000000:rule/shop/order-placed",
          enabled: true,
          targets: [{ id: "t", arn: Q("jobs"), health: "delivers" }],
        },
      ],
    }),
  );
  let t = 5_000_000;
  const log: { op: string; input: Record<string, unknown> }[] = [];
  const call: Call = async (service, operation, inp) => {
    log.push({ op: `${service}.${operation}`, input: inp });
    if (operation === "DescribeRule") return { EventPattern: '{"source":["demo.shop"]}' };
    if (operation === "TestEventPattern") return { Result: false };
    if (operation === "GetQueueAttributes") return { Attributes: { ApproximateNumberOfMessages: "0" } };
    return {};
  };
  const deps = { call, now: () => t, sleep: async (ms: number) => void (t += ms) };
  const sent = await sendTrace(
    {
      graph,
      sourceId: BUS("shop"),
      body: '{"n":1}',
      eventSource: "other.app",
      detailType: "order.placed",
      queueUrls: urls("jobs"),
    },
    deps,
  );
  assert.ok(sent.ok);
  const tested = log.find((l) => l.op === "eventbridge.TestEventPattern")!;
  assert.equal(tested.input.EventPattern, '{"source":["demo.shop"]}');
  assert.deepEqual(
    {
      source: JSON.parse(String(tested.input.Event)).source,
      detailType: JSON.parse(String(tested.input.Event))["detail-type"],
    },
    { source: "other.app", detailType: "order.placed" },
  );
  assert.deepEqual(log.find((l) => l.op === "eventbridge.DescribeRule")!.input, {
    Name: "order-placed",
    EventBusName: "shop",
  });
  const p = await watch(sent.state, 4000, deps);
  assert.deepEqual(p.results[Q("jobs")], {
    status: "not-seen",
    reason: "The event does not match the pattern of the rule “order-placed”",
  });
});

test("a rule that cannot be asked about leaves the hint to check the pattern", async () => {
  const graph = buildGraph(
    input({
      queues: [queue("jobs")],
      rules: [
        {
          bus: "shop",
          busArn: BUS("shop"),
          rule: "r",
          ruleArn: "arn:aws:events:us-east-1:000000000000:rule/shop/r",
          enabled: true,
          targets: [{ id: "t", arn: Q("jobs"), health: "delivers" }],
        },
      ],
    }),
  );
  let t = 0;
  const call: Call = async (_s, operation) => {
    if (operation === "DescribeRule") throw new Error("boom");
    if (operation === "GetQueueAttributes") return { Attributes: {} };
    return {};
  };
  const deps = { call, now: () => t, sleep: async (ms: number) => void (t += ms) };
  const sent = await sendTrace({ graph, sourceId: BUS("shop"), body: "{}", queueUrls: urls("jobs") }, deps);
  assert.ok(sent.ok);
  const p = await watch(sent.state, 2000, deps);
  assert.match(p.results[Q("jobs")]!.reason!, /check that the event matches its pattern/);
});
