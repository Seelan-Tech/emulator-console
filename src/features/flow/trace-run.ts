import type { Graph } from "./graph";
import {
  evaluate,
  eventEnvelope,
  hasMarker,
  type Hop,
  type HopResult,
  newTraceId,
  type Observation,
  ranAfter,
  type SendCall,
  sendCall,
  summarise,
  type Summary,
  toObserve,
  tracePath,
} from "./trace";

// Sends one message and watches where it goes. Everything it needs from outside is passed in, so it can be tested
// without a browser or an emulator: `call` makes an operation call, `now` and `sleep` are the clock.

export type Call = (service: string, operation: string, input: Record<string, unknown>) => Promise<unknown>;
export type Deps = {
  call: Call;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Stops the watching (not the message: it has been sent). */
  signal?: { aborted: boolean };
};

export type TraceInput = {
  graph: Graph;
  sourceId: string;
  body: string;
  eventSource?: string;
  detailType?: string;
  queueUrls: Record<string, string>;
};

export type TraceState = {
  traceId: string;
  path: Hop[];
  sentAt: number;
  sent: SendCall;
  queueUrls: Record<string, string>;
  /** The number of messages each queue held before the send, so a rise can be told from what was there already. */
  baselines: Record<string, number | undefined>;
  /** What was seen at each place so far: seeing it once is kept. */
  seen: Record<string, Observation | undefined>;
  /** How many times each queue was peeked at: a peek is a receive, and too many could dead-letter the message. */
  peeks: Record<string, number>;
  /** Whether the event matches each rule's pattern (by line id), asked of the emulator once. */
  patterns: Record<string, boolean | undefined>;
};

export type Progress = {
  state: TraceState;
  results: Record<string, HopResult>;
  summary: Summary;
  elapsedMs: number;
  finished: boolean;
};

const MAX_PEEKS = 3;
const INTERVAL_MS = 2000;
const COUNTS = [
  "ApproximateNumberOfMessages",
  "ApproximateNumberOfMessagesNotVisible",
  "ApproximateNumberOfMessagesDelayed",
];

const awsName = (e: unknown) => (e as { awsName?: string } | null)?.awsName;

async function messageCount(call: Call, url: string): Promise<number | undefined> {
  try {
    const r = (await call("sqs", "GetQueueAttributes", { QueueUrl: url, AttributeNames: COUNTS })) as {
      Attributes?: Record<string, string>;
    };
    return COUNTS.reduce((n, k) => n + Number(r.Attributes?.[k] ?? 0), 0);
  } catch {
    return undefined;
  }
}

// Sends the message. Reads what the queues hold first, then sends once, then asks the emulator about each rule's pattern.
export async function sendTrace(
  i: TraceInput,
  d: Deps,
): Promise<{ ok: true; state: TraceState } | { ok: false; error: string }> {
  const path = tracePath(i.graph, i.sourceId);
  const source = path[0]?.node;
  if (!source) return { ok: false, error: "That place is not in the flow" };
  if (path.length < 2) return { ok: false, error: `Nothing is connected to ${source.label}` };
  const traceId = newTraceId(d.now());
  const sent = sendCall(source, {
    traceId,
    body: i.body,
    queueUrls: i.queueUrls,
    eventSource: i.eventSource,
    detailType: i.detailType,
  });
  if ("error" in sent) return { ok: false, error: sent.error };

  const baselines: TraceState["baselines"] = {};
  for (const h of toObserve(path))
    if (h.node.kind === "queue" && i.queueUrls[h.id]) baselines[h.id] = await messageCount(d.call, i.queueUrls[h.id]!);

  try {
    await d.call(sent.service, sent.operation, sent.input);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const sentAt = d.now();

  // Does the event match each rule on the way? Only worth asking when the source is a bus.
  const patterns: TraceState["patterns"] = {};
  if (sent.service === "eventbridge") {
    const entry = (sent.input.Entries as Record<string, unknown>[])[0]!;
    for (const h of path) {
      const e = h.via;
      if (e?.kind !== "rule" || !e.label) continue;
      const bus = path.find((x) => x.id === e.from)?.node;
      if (!bus) continue;
      try {
        const rule = (await d.call("eventbridge", "DescribeRule", { Name: e.label, EventBusName: bus.label })) as {
          EventPattern?: string;
        };
        if (!rule.EventPattern) continue; // a schedule rule has no pattern to match
        const r = (await d.call("eventbridge", "TestEventPattern", {
          EventPattern: rule.EventPattern,
          Event: eventEnvelope(entry, bus.id, new Date(sentAt).toISOString()),
        })) as { Result?: boolean };
        patterns[e.id] = r.Result;
      } catch {
        patterns[e.id] = undefined; // could not ask: the hint says to check
      }
    }
  }
  return {
    ok: true,
    state: { traceId, path, sentAt, sent, queueUrls: i.queueUrls, baselines, seen: {}, peeks: {}, patterns },
  };
}

async function lookAtQueue(s: TraceState, h: Hop, d: Deps): Promise<Observation> {
  const url = s.queueUrls[h.id];
  if (!url) return { kind: "queue", seen: undefined };
  const total = await messageCount(d.call, url);
  if (total === undefined) return { kind: "queue", seen: undefined };
  const base = s.baselines[h.id];
  // Only a queue that holds more than it did is worth a peek, and a peek counts as a receive: a few at most.
  if ((s.peeks[h.id] ?? 0) >= MAX_PEEKS || (base !== undefined && total <= base)) return { kind: "queue", seen: false };
  s.peeks[h.id] = (s.peeks[h.id] ?? 0) + 1;
  try {
    const r = (await d.call("sqs", "ReceiveMessage", {
      QueueUrl: url,
      MaxNumberOfMessages: 10,
      VisibilityTimeout: 0,
      WaitTimeSeconds: 0,
      MessageAttributeNames: ["All"],
    })) as { Messages?: { Body?: string; MessageAttributes?: Record<string, { StringValue?: string }> }[] };
    return { kind: "queue", seen: (r.Messages ?? []).some((m) => hasMarker(m, s.traceId)) };
  } catch {
    return { kind: "queue", seen: undefined };
  }
}

async function lookAtFunction(s: TraceState, h: Hop, d: Deps): Promise<Observation> {
  try {
    const r = (await d.call("logs", "FilterLogEvents", {
      logGroupName: `/aws/lambda/${h.node.label}`,
      startTime: s.sentAt,
    })) as { events?: { timestamp?: number }[] };
    return { kind: "function", ran: ranAfter(r.events ?? [], s.sentAt) };
  } catch (e) {
    // a function that has never run has no log group yet
    return { kind: "function", ran: awsName(e) === "ResourceNotFoundException" ? false : undefined };
  }
}

const found = (o: Observation | undefined) =>
  o?.kind === "queue" ? o.seen === true : o?.kind === "function" && o.ran === true;

// Looks at each place the message can still reach, one after the other (the emulator drops parallel bursts), until
// every place has an answer or `deadlineMs` after the send has passed. What was seen stays seen, so it can be called
// again with a later deadline to wait longer.
export async function watch(
  s: TraceState,
  deadlineMs: number,
  d: Deps,
  onProgress: (p: Progress) => void = () => {},
): Promise<Progress> {
  for (;;) {
    for (const h of toObserve(s.path)) {
      if (d.signal?.aborted) break;
      if (found(s.seen[h.id])) continue;
      s.seen[h.id] = h.node.kind === "queue" ? await lookAtQueue(s, h, d) : await lookAtFunction(s, h, d);
    }
    const elapsedMs = d.now() - s.sentAt;
    const results = evaluate(s.path, {
      observations: s.seen,
      elapsedMs,
      deadlineMs,
      patternMatches: s.patterns,
    });
    const summary = summarise(s.path, results);
    const p: Progress = { state: s, results, summary, elapsedMs, finished: summary.done };
    onProgress(p);
    if (summary.done || elapsedMs >= deadlineMs || d.signal?.aborted) return p;
    await d.sleep(Math.max(0, Math.min(INTERVAL_MS, deadlineMs - elapsedMs)));
  }
}
