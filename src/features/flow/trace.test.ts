import assert from "node:assert/strict";

import { test } from "vitest";

import { buildGraph, type FlowInput } from "./graph";
import {
  evaluate,
  eventEnvelope,
  hasMarker,
  type Hop,
  knownBlock,
  newTraceId,
  type Observation,
  ranAfter,
  sendCall,
  summarise,
  toObserve,
  TRACE_KEY,
  tracePath,
  traceSources,
  withMarker,
} from "./trace";

const T = (n: string) => `arn:aws:sns:us-east-1:000000000000:${n}`;
const Q = (n: string) => `arn:aws:sqs:us-east-1:000000000000:${n}`;
const F = (n: string) => `arn:aws:lambda:us-east-1:000000000000:function:${n}`;
const BUS = (n: string) => `arn:aws:events:us-east-1:000000000000:event-bus/${n}`;
const RULE = (b: string, r: string) => `arn:aws:events:us-east-1:000000000000:rule/${b}/${r}`;
const K = (n: string) => `arn:aws:kinesis:us-east-1:000000000000:stream/${n}`;
const queue = (name: string, extra: object = {}) => ({
  url: `http://e/0/${name}`,
  name,
  arn: Q(name),
  available: 0,
  inFlight: 0,
  delayed: 0,
  ...extra,
});
const input = (o: Partial<FlowInput> = {}): FlowInput => ({
  base: "/t/1",
  topics: [],
  queues: [],
  functions: [],
  mappings: [],
  ...o,
});

// orders (topic) -> billing (queue, allowed) -> worker (function, triggered), and -> audit (queue, blocked)
const flow = () =>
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
      queues: [queue("billing", { deadLetterTargetArn: Q("dlq") }), queue("audit"), queue("dlq")],
      functions: [{ name: "worker", arn: F("worker") }],
      mappings: [{ id: "m1", functionArn: F("worker"), eventSourceArn: Q("billing") }],
    }),
  );
const hopOf = (path: Hop[], label: string) => path.find((h) => h.node.label === label)!;

test("the path from a topic follows subscriptions and triggers, once each, and not dead letters", () => {
  const path = tracePath(flow(), T("orders"));
  assert.deepEqual(
    path.map((h) => `${h.depth} ${h.node.label}`),
    ["0 orders", "1 billing", "1 audit", "2 worker"],
  );
  assert.equal(hopOf(path, "worker").parent, Q("billing"));
  assert.equal(hopOf(path, "worker").via!.kind, "event-source");
  assert.deepEqual(tracePath(flow(), "nope"), []);
});

test("the path follows a bus's rules, and a stream's triggers, and stops at a cycle", () => {
  const g = buildGraph(
    input({
      streams: [{ name: "clicks", arn: K("clicks") }],
      functions: [{ name: "reader", arn: F("reader") }],
      mappings: [{ id: "m", functionArn: F("reader"), eventSourceArn: K("clicks") }],
      queues: [queue("a"), queue("b")],
      rules: [
        {
          bus: "shop",
          busArn: BUS("shop"),
          rule: "r",
          ruleArn: RULE("shop", "r"),
          enabled: true,
          targets: [{ id: "t", arn: Q("a"), health: "delivers" }],
        },
      ],
    }),
  );
  assert.deepEqual(
    tracePath(g, BUS("shop")).map((h) => `${h.via?.kind ?? "source"} ${h.node.label}`),
    ["source shop", "rule a"],
  );
  assert.deepEqual(
    tracePath(g, K("clicks")).map((h) => h.node.label),
    ["clicks", "reader"],
  );
  // a loop between two queues through functions does not run forever
  const loop = buildGraph(
    input({
      queues: [queue("a"), queue("b")],
      functions: [{ name: "f", arn: F("f") }],
      mappings: [
        { id: "1", functionArn: F("f"), eventSourceArn: Q("a") },
        { id: "2", functionArn: F("f"), eventSourceArn: Q("b") },
      ],
      rules: [],
    }),
  );
  assert.equal(tracePath(loop, Q("a")).length, 2);
});

test("only a place with something connected to it can start a trace", () => {
  const sources = traceSources(flow()).map((n) => n.label);
  // the topic and the queue a function reads; not the functions, the blocked-but-empty queue or the dead-letter queue
  assert.deepEqual(sources.sort(), ["billing", "orders"]);
});

test("a message is sent with the call that matches its source, and carries the trace id", () => {
  const g = flow();
  const node = (label: string) => g.nodes.find((n) => n.label === label)!;
  const ctx = { traceId: "trace-1", body: '{"order":42}', queueUrls: { [Q("billing")]: "http://e/0/billing" } };

  const topic = sendCall(node("orders"), ctx);
  assert.deepEqual(topic, {
    service: "sns",
    operation: "Publish",
    input: {
      TopicArn: T("orders"),
      Message: '{"order":42,"trace-id":"trace-1"}',
      MessageAttributes: { "trace-id": { DataType: "String", StringValue: "trace-1" } },
    },
  });
  const q = sendCall(node("billing"), ctx);
  assert.ok("service" in q);
  assert.deepEqual([q.service, q.operation, q.input.QueueUrl], ["sqs", "SendMessage", "http://e/0/billing"]);
  assert.deepEqual(sendCall(node("audit"), ctx), { error: "The URL of the queue “audit” is not known" });
  assert.match((sendCall(node("worker"), ctx) as { error: string }).error, /function/);
});

test("an event goes to a bus with its source and type, the id in its detail, and text is wrapped", () => {
  const bus = { id: BUS("shop"), kind: "bus", label: "shop" } as never;
  const json = sendCall(bus, {
    traceId: "trace-1",
    body: '{"n":1}',
    eventSource: "demo.shop",
    detailType: "order.placed",
  });
  assert.ok("input" in json);
  assert.deepEqual((json.input.Entries as Record<string, unknown>[])[0], {
    EventBusName: "shop",
    Source: "demo.shop",
    DetailType: "order.placed",
    Detail: '{"n":1,"trace-id":"trace-1"}',
  });
  const text = sendCall(bus, { traceId: "trace-1", body: "hello" });
  assert.ok("input" in text);
  const entry = (text.input.Entries as { Source: string; DetailType: string; Detail: string }[])[0]!;
  assert.deepEqual([entry.Source, entry.DetailType], ["trace", "trace"]);
  assert.deepEqual(JSON.parse(entry.Detail), { message: "hello", [TRACE_KEY]: "trace-1" });
  // a JSON list or number is not an object either
  const list = sendCall(bus, { traceId: "t", body: "[1]" });
  assert.ok("input" in list);
  assert.deepEqual(JSON.parse((list.input.Entries as { Detail: string }[])[0]!.Detail), {
    message: [1],
    [TRACE_KEY]: "t",
  });
});

test("a record goes to a stream as bytes, with the id in it", () => {
  const stream = { id: K("clicks"), kind: "stream", label: "clicks" } as never;
  const r = sendCall(stream, { traceId: "trace-1", body: '{"page":"/é"}' });
  assert.ok("input" in r);
  assert.equal(r.operation, "PutRecord");
  const bytes = Buffer.from((r.input.Data as { $base64: string }).$base64, "base64").toString("utf8");
  assert.equal(bytes, '{"page":"/é","trace-id":"trace-1"}');
});

test("the marker goes into a JSON object, and leaves anything else as typed", () => {
  assert.equal(withMarker('{"a":1}', "x"), '{"a":1,"trace-id":"x"}');
  assert.equal(withMarker("plain text", "x"), "plain text");
  assert.equal(withMarker("[1,2]", "x"), "[1,2]");
  assert.equal(withMarker("42", "x"), "42");
});

test("a trace id is unique per time and random part, and readable", () => {
  assert.match(newTraceId(0, 0), /^trace-0{5}$/);
  assert.notEqual(newTraceId(1000, 0.1), newTraceId(1000, 0.2));
  assert.notEqual(newTraceId(1000, 0.1), newTraceId(2000, 0.1));
  assert.match(newTraceId(), /^trace-[a-z0-9]+$/);
});

test("a queue message belongs to the trace by its body or its attribute, and a function ran if its logs are newer", () => {
  assert.equal(hasMarker({ Body: '{"Message":"x trace-9 y"}' }, "trace-9"), true);
  assert.equal(
    hasMarker({ Body: "plain", MessageAttributes: { [TRACE_KEY]: { StringValue: "trace-9" } } }, "trace-9"),
    true,
  );
  assert.equal(
    hasMarker({ Body: "plain", MessageAttributes: { [TRACE_KEY]: { StringValue: "other" } } }, "trace-9"),
    false,
  );
  assert.equal(hasMarker({}, "trace-9"), false);
  assert.equal(ranAfter([{ timestamp: 100 }, { timestamp: 300 }], 200), true);
  assert.equal(ranAfter([{ timestamp: 100 }], 200), false);
  assert.equal(ranAfter([], 200), false);
});

test("what already blocks a line is said in words", () => {
  const path = tracePath(flow(), T("orders"));
  assert.equal(knownBlock(hopOf(path, "billing")), undefined);
  assert.equal(knownBlock(hopOf(path, "audit")), "audit's policy does not let this topic send to it");
  assert.equal(knownBlock(hopOf(path, "orders")), undefined);

  const hop = (via: object, node: object = { label: "x" }) => ({ id: "x", node, via, depth: 1 }) as never;
  assert.equal(knownBlock(hop({ kind: "subscription", health: "missing" })), "x does not exist");
  assert.match(knownBlock(hop({ kind: "subscription", health: "no-delivery" }))!, /never delivers/);
  assert.match(knownBlock(hop({ kind: "subscription", health: "pending" }))!, /confirmed/);
  assert.equal(knownBlock(hop({ kind: "subscription", health: "unknown" })), undefined);
  assert.equal(knownBlock(hop({ kind: "rule", label: "r", disabled: true })), "The rule “r” is switched off");
  assert.match(
    knownBlock(hop({ kind: "rule", label: "r", health: "needs-permission" }))!,
    /does not allow the rule “r”/,
  );
  assert.equal(knownBlock(hop({ kind: "rule", label: "r", health: "not-checked" })), undefined);
  assert.equal(knownBlock(hop({ kind: "event-source", note: "Disabled" })), "The event source mapping is disabled");
  assert.equal(
    knownBlock(hop({ kind: "event-source", note: "via consumer fanout · Disabled" })),
    "The event source mapping is disabled",
  );
  assert.equal(knownBlock(hop({ kind: "event-source", note: "via consumer fanout" })), undefined);
  // a mapping that is still starting up is not a reason to stop
  for (const note of ["Creating", "Updating", "via consumer fanout · Creating"])
    assert.equal(knownBlock(hop({ kind: "event-source", note })), undefined, note);
  assert.equal(knownBlock(hop({ kind: "event-source", note: "Deleting" })), "The event source mapping is deleting");
  assert.match(knownBlock(hop({ kind: "subscription" }, { label: "gone", ghost: true }))!, /gone does not exist here/);
});

const seen = (ids: Record<string, Observation>, path: Hop[]) =>
  Object.fromEntries(Object.entries(ids).map(([label, o]) => [hopOf(path, label).id, o]));

test("a message that reached the queue and the function it triggers has arrived everywhere it could", () => {
  const path = tracePath(flow(), T("orders"));
  const r = evaluate(path, {
    elapsedMs: 3000,
    deadlineMs: 15000,
    observations: seen({ billing: { kind: "queue", seen: true }, worker: { kind: "function", ran: true } }, path),
  });
  const by = (label: string) => r[hopOf(path, label).id]!;
  assert.deepEqual([by("orders").status, by("billing").status, by("worker").status], ["sent", "arrived", "arrived"]);
  // the blocked one is said to be blocked, with the reason, without being looked at
  assert.deepEqual(by("audit"), { status: "blocked", reason: "audit's policy does not let this topic send to it" });
  const s = summarise(path, r);
  assert.deepEqual(s, { arrived: 2, missed: 0, blocked: 1, unknown: 0, waiting: 0, done: true });
});

test("a place not seen yet is waiting until the time is up, then not seen with a hint", () => {
  const path = tracePath(flow(), T("orders"));
  const obs = seen({ billing: { kind: "queue", seen: false }, worker: { kind: "function", ran: false } }, path);
  const soon = evaluate(path, { elapsedMs: 4000, deadlineMs: 15000, observations: obs });
  assert.equal(soon[hopOf(path, "billing").id]!.status, "waiting");
  assert.equal(summarise(path, soon).done, false);
  const late = evaluate(path, { elapsedMs: 15000, deadlineMs: 15000, observations: obs });
  // a function reads this queue, so it may have emptied it
  assert.equal(late[hopOf(path, "billing").id]!.status, "not-seen");
  assert.match(
    late[hopOf(path, "billing").id]!.reason!,
    /A function reads this queue, so it may have taken the message/,
  );
  assert.match(late[hopOf(path, "worker").id]!.reason!, /trigger is enabled/);
  assert.match(
    late[hopOf(path, "worker").id]!.reason!,
    /logs:CreateLogGroup, logs:CreateLogStream and logs:PutLogEvents/,
  );
  assert.deepEqual(summarise(path, late), { arrived: 0, missed: 2, blocked: 1, unknown: 0, waiting: 0, done: true });
});

test("a queue that a function drained is not a miss: the function ran, so the message went through", () => {
  const path = tracePath(flow(), T("orders"));
  const r = evaluate(path, {
    elapsedMs: 15000,
    deadlineMs: 15000,
    observations: seen({ billing: { kind: "queue", seen: false }, worker: { kind: "function", ran: true } }, path),
  });
  assert.deepEqual(r[hopOf(path, "billing").id], {
    status: "arrived-later",
    reason: "Not seen here, but what it triggers ran, so it passed through",
  });
  assert.equal(r[hopOf(path, "worker").id]!.status, "arrived");
  assert.equal(summarise(path, r).arrived, 2);
});

test("a look that failed is can't tell, never a pass or a miss", () => {
  const path = tracePath(flow(), T("orders"));
  const r = evaluate(path, {
    elapsedMs: 15000,
    deadlineMs: 15000,
    observations: seen(
      { billing: { kind: "queue", seen: undefined }, worker: { kind: "function", ran: undefined } },
      path,
    ),
  });
  assert.deepEqual(r[hopOf(path, "billing").id], { status: "cant-tell", reason: "The queue could not be read" });
  assert.deepEqual(r[hopOf(path, "worker").id], {
    status: "cant-tell",
    reason: "The function's logs could not be read",
  });
  assert.deepEqual(summarise(path, r), { arrived: 0, missed: 0, blocked: 1, unknown: 2, waiting: 0, done: true });
});

test("what is behind a blocked place is unreachable", () => {
  const g = buildGraph(
    input({
      topics: [{ arn: T("t"), subscriptions: [{ arn: "s", protocol: "sqs", endpoint: Q("q"), health: "missing" }] }],
      queues: [queue("q")],
      functions: [{ name: "f", arn: F("f") }],
      mappings: [{ id: "m", functionArn: F("f"), eventSourceArn: Q("q") }],
    }),
  );
  const path = tracePath(g, T("t"));
  const r = evaluate(path, { elapsedMs: 0, deadlineMs: 15000, observations: {} });
  assert.equal(r[hopOf(path, "q").id]!.status, "blocked");
  assert.deepEqual(r[hopOf(path, "f").id], { status: "unreachable", reason: "Nothing gets this far: q is blocked" });
  assert.deepEqual(summarise(path, r), { arrived: 0, missed: 0, blocked: 2, unknown: 0, waiting: 0, done: true });
});

const ruleFlow = (
  over: Partial<Parameters<typeof buildGraph>[0]["rules"] extends (infer R)[] | undefined ? R : never> = {},
) =>
  buildGraph(
    input({
      queues: [queue("jobs")],
      rules: [
        {
          bus: "shop",
          busArn: BUS("shop"),
          rule: "order-placed",
          ruleArn: RULE("shop", "order-placed"),
          enabled: true,
          targets: [{ id: "t", arn: Q("jobs"), health: "delivers" }],
          ...over,
        },
      ],
    }),
  );

test("a rule that does not match the event is the reason, and a match says the emulator may be slow", () => {
  const g = ruleFlow();
  const path = tracePath(g, BUS("shop"));
  const jobs = hopOf(path, "jobs");
  const obs = seen({ jobs: { kind: "queue", seen: false } }, path);
  const run = (patternMatches?: boolean) =>
    evaluate(path, {
      elapsedMs: 15000,
      deadlineMs: 15000,
      observations: obs,
      patternMatches: { [jobs.via!.id]: patternMatches },
    })[jobs.id]!;
  assert.deepEqual(run(false), {
    status: "not-seen",
    reason: "The event does not match the pattern of the rule “order-placed”",
  });
  assert.match(run(true).reason!, /matches the rule “order-placed” and the target allows it/);
  assert.match(run(undefined).reason!, /check that the event matches its pattern/);
});

test("a rule that is switched off blocks, and the bus and stream sources are sent but never looked at", () => {
  const path = tracePath(ruleFlow({ enabled: false }), BUS("shop"));
  const r = evaluate(path, { elapsedMs: 0, deadlineMs: 15000, observations: {} });
  assert.deepEqual(r[hopOf(path, "jobs").id], { status: "blocked", reason: "The rule “order-placed” is switched off" });
  assert.equal(r[BUS("shop")]!.status, "sent");
});

test("a place the console cannot look inside is can't tell, unless what it feeds was seen", () => {
  // topic -> bus is not a thing, but a rule can send to another bus: the second bus cannot be looked at
  const g = buildGraph(
    input({
      queues: [queue("sink")],
      rules: [
        {
          bus: "a",
          busArn: BUS("a"),
          rule: "fwd",
          ruleArn: RULE("a", "fwd"),
          enabled: true,
          targets: [{ id: "x", arn: BUS("b"), health: "not-checked" }],
        },
        {
          bus: "b",
          busArn: BUS("b"),
          rule: "all",
          ruleArn: RULE("b", "all"),
          enabled: true,
          targets: [{ id: "y", arn: Q("sink"), health: "delivers" }],
        },
      ],
    }),
  );
  const path = tracePath(g, BUS("a"));
  assert.deepEqual(
    path.map((h) => h.node.label),
    ["a", "b", "sink"],
  );
  const none = evaluate(path, {
    elapsedMs: 1000,
    deadlineMs: 15000,
    observations: seen({ sink: { kind: "queue", seen: false } }, path),
  });
  assert.deepEqual(none[hopOf(path, "b").id], {
    status: "cant-tell",
    reason: "The console cannot look inside this kind of place",
  });
  const got = evaluate(path, {
    elapsedMs: 1000,
    deadlineMs: 15000,
    observations: seen({ sink: { kind: "queue", seen: true } }, path),
  });
  assert.equal(got[hopOf(path, "b").id]!.status, "arrived-later");
  assert.equal(got[hopOf(path, "sink").id]!.status, "arrived");
});

test("only queues and functions that the message can still reach are looked at", () => {
  assert.deepEqual(
    toObserve(tracePath(flow(), T("orders"))).map((h) => h.node.label),
    ["billing", "worker"],
  );
  const behindBlock = buildGraph(
    input({
      topics: [
        { arn: T("t"), subscriptions: [{ arn: "s", protocol: "sqs", endpoint: Q("q"), health: "needs-permission" }] },
      ],
      queues: [queue("q")],
      functions: [{ name: "f", arn: F("f") }],
      mappings: [{ id: "m", functionArn: F("f"), eventSourceArn: Q("q") }],
    }),
  );
  assert.deepEqual(toObserve(tracePath(behindBlock, T("t"))), []);
});

test("the event a rule is asked about has the envelope EventBridge gives it, with the account and region of the bus", () => {
  const ev = JSON.parse(
    eventEnvelope(
      { Source: "demo.shop", DetailType: "order.placed", Detail: '{"n":1,"trace-id":"x"}' },
      "arn:aws:events:eu-west-1:123456789012:event-bus/shop",
      "2026-12-05T00:00:00.000Z",
    ),
  ) as Record<string, unknown>;
  assert.deepEqual(ev, {
    version: "0",
    id: "11111111-2222-3333-4444-555555555555",
    "detail-type": "order.placed",
    source: "demo.shop",
    account: "123456789012",
    time: "2026-12-05T00:00:00.000Z",
    region: "eu-west-1",
    resources: [],
    detail: { n: 1, "trace-id": "x" },
  });
  // a detail that is not text JSON gives an empty one
  assert.deepEqual(
    (JSON.parse(eventEnvelope({ Source: "s", DetailType: "d" }, BUS("b"), "t")) as { detail: unknown }).detail,
    {},
  );
});

test("a queue nothing reads from has the subscription as its hint, and a function reached by a subscription says its logs are the evidence", () => {
  const g = buildGraph(
    input({
      topics: [
        {
          arn: T("t"),
          subscriptions: [
            { arn: "s1", protocol: "sqs", endpoint: Q("plain"), health: "delivers" },
            { arn: "s2", protocol: "lambda", endpoint: F("direct"), health: "delivers" },
          ],
        },
      ],
      queues: [queue("plain")],
      functions: [{ name: "direct", arn: F("direct") }],
    }),
  );
  const path = tracePath(g, T("t"));
  const r = evaluate(path, {
    elapsedMs: 15000,
    deadlineMs: 15000,
    observations: seen({ plain: { kind: "queue", seen: false }, direct: { kind: "function", ran: false } }, path),
  });
  assert.equal(
    r[hopOf(path, "plain").id]!.reason,
    "The subscription allows it; check the subscription's filter policy, or give it longer",
  );
  const logs = r[hopOf(path, "direct").id]!.reason!;
  assert.match(logs, /^Its logs are the only evidence/);
  assert.doesNotMatch(logs, /trigger is enabled/);
});
