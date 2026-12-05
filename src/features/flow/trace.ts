import type { GEdge, GNode, Graph } from "./graph";

// Tracing a message through the flow. Pure (no calls, no React): the page sends one message, looks at each place it
// should have reached, and feeds what it saw to `evaluate`, which says for every place whether the message arrived,
// is still on its way, was seen nowhere, or could never have got there, and why.

// ---- the path a message can take --------------------------------------------------------------------------------

// The lines a message travels along: a topic's subscriptions, a bus's rules, and a queue's or stream's trigger of a
// function. A dead-letter line only carries messages that failed, and a state machine's tasks are not triggered by a
// message, so neither is followed.
const TRAVELS: GEdge["kind"][] = ["subscription", "rule", "event-source"];
// What a message can be sent to: the places that take one.
export const SOURCE_KINDS: GNode["kind"][] = ["topic", "bus", "queue", "stream"];

export type Hop = {
  id: string; // the node's id
  node: GNode;
  via?: GEdge; // the line it came along (none for the source)
  parent?: string;
  depth: number;
};

// The source and everything a message sent to it can reach, nearest first, each place once.
export function tracePath(g: Graph, sourceId: string): Hop[] {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const source = byId.get(sourceId);
  if (!source) return [];
  const hops: Hop[] = [{ id: source.id, node: source, depth: 0 }];
  const seen = new Set([source.id]);
  for (let i = 0; i < hops.length; i++) {
    const from = hops[i]!;
    for (const e of g.edges) {
      if (e.from !== from.id || !TRAVELS.includes(e.kind) || seen.has(e.to)) continue;
      const node = byId.get(e.to);
      if (!node) continue;
      seen.add(e.to);
      hops.push({ id: node.id, node, via: e, parent: from.id, depth: from.depth + 1 });
    }
  }
  return hops;
}

// The places a trace can start from: ones that something is connected to.
export function traceSources(g: Graph): GNode[] {
  return g.nodes.filter(
    (n) =>
      SOURCE_KINDS.includes(n.kind) && !n.ghost && g.edges.some((e) => e.from === n.id && TRAVELS.includes(e.kind)),
  );
}

// ---- the message ------------------------------------------------------------------------------------------------

export const TRACE_KEY = "trace-id";

// A fresh id. The clock and the random source are passed in so it can be tested.
export function newTraceId(now = Date.now(), random = Math.random()): string {
  return `trace-${now.toString(36)}${Math.floor(random * 36 ** 4)
    .toString(36)
    .padStart(4, "0")}`;
}

// The body with the trace id in it, where the body allows: a JSON object gets a `trace-id` member, anything else is
// left as typed (the id is also sent as a message attribute).
export function withMarker(body: string, traceId: string): string {
  try {
    const v: unknown = JSON.parse(body);
    if (v !== null && typeof v === "object" && !Array.isArray(v)) return JSON.stringify({ ...v, [TRACE_KEY]: traceId });
  } catch {
    // not JSON: sent as it is
  }
  return body;
}

export type SendCall = { service: string; operation: string; input: Record<string, unknown> };
export type SendContext = {
  traceId: string;
  body: string;
  /** SQS queue URLs by queue ARN (a queue node has no URL of its own). */
  queueUrls?: Record<string, string>;
  /** For an event bus: the `Source` and `DetailType` of the event. */
  eventSource?: string;
  detailType?: string;
};

const attr = (traceId: string) => ({ [TRACE_KEY]: { DataType: "String", StringValue: traceId } });

// The call that sends the message to its source, or what is missing for it.
export function sendCall(source: GNode, c: SendContext): SendCall | { error: string } {
  const body = withMarker(c.body, c.traceId);
  switch (source.kind) {
    case "topic":
      return {
        service: "sns",
        operation: "Publish",
        input: { TopicArn: source.id, Message: body, MessageAttributes: attr(c.traceId) },
      };
    case "queue": {
      const url = c.queueUrls?.[source.id];
      if (!url) return { error: `The URL of the queue “${source.label}” is not known` };
      return {
        service: "sqs",
        operation: "SendMessage",
        input: { QueueUrl: url, MessageBody: body, MessageAttributes: attr(c.traceId) },
      };
    }
    case "bus": {
      let detail: unknown;
      try {
        detail = JSON.parse(withMarker(c.body, c.traceId));
      } catch {
        detail = { message: c.body, [TRACE_KEY]: c.traceId };
      }
      if (detail === null || typeof detail !== "object" || Array.isArray(detail))
        detail = { message: detail, [TRACE_KEY]: c.traceId };
      return {
        service: "eventbridge",
        operation: "PutEvents",
        input: {
          Entries: [
            {
              EventBusName: source.label,
              Source: c.eventSource || "trace",
              DetailType: c.detailType || "trace",
              Detail: JSON.stringify(detail),
            },
          ],
        },
      };
    }
    case "stream":
      return {
        service: "kinesis",
        operation: "PutRecord",
        input: {
          StreamName: source.label,
          PartitionKey: "trace",
          Data: { $base64: btoa(unescape(encodeURIComponent(body))) },
        },
      };
    default:
      return { error: `A message cannot be sent to ${source.kind === "function" ? "a function" : "this"} from here` };
  }
}

// The event an `PutEvents` entry becomes, as EventBridge hands it to a rule: what `TestEventPattern` is asked about.
export function eventEnvelope(
  entry: { Source?: unknown; DetailType?: unknown; Detail?: unknown },
  busArn: string,
  time: string,
): string {
  const [, , , region = "us-east-1", account = "000000000000"] = busArn.split(":");
  let detail: unknown = {};
  try {
    detail = JSON.parse(typeof entry.Detail === "string" ? entry.Detail : "{}");
  } catch {
    // an event whose detail is not JSON is refused by EventBridge itself; the test is made with an empty one
  }
  return JSON.stringify({
    version: "0",
    id: "11111111-2222-3333-4444-555555555555",
    "detail-type": entry.DetailType,
    source: entry.Source,
    account,
    time,
    region,
    resources: [],
    detail,
  });
}

// ---- what was seen ----------------------------------------------------------------------------------------------

// What the page found at a place. `undefined` means it could not look (the call failed): that is "can't tell", not
// "not there".
export type Observation = { kind: "queue"; seen: boolean | undefined } | { kind: "function"; ran: boolean | undefined };

type Message = { Body?: string; MessageAttributes?: Record<string, { StringValue?: string }> };
// A queue message that belongs to this trace: the id is in its body (an SNS or EventBridge envelope, or a JSON body)
// or is a message attribute.
export const hasMarker = (m: Message, traceId: string) =>
  !!m.Body?.includes(traceId) || m.MessageAttributes?.[TRACE_KEY]?.StringValue === traceId;

// A function's log event after the message was sent: the function ran. The trace id itself is only in the logs if the
// function prints its event, so a run after the send is what counts.
export const ranAfter = (events: { timestamp?: number }[], sentAt: number) =>
  events.some((e) => (e.timestamp ?? 0) >= sentAt);

// ---- the verdict ------------------------------------------------------------------------------------------------

export type Status =
  | "sent" // the source: the message was handed to it
  | "arrived" // seen there
  | "arrived-later" // not seen, but what it triggered ran: something took it from there
  | "waiting" // not seen yet; the time is not up
  | "not-seen" // not seen when the time was up
  | "blocked" // a problem the flow already shows stops it
  | "unreachable" // the place before it is blocked
  | "cant-tell"; // the page cannot look at this kind of place, or the look failed

export type HopResult = { status: Status; reason?: string };

// A mapping that is still being created or updated is on its way to working, so it does not block; one that is off or
// going away does.
const STATE_WORDS = /disabled|disabling|deleting/i;

// A problem the flow already knows about on the way in: it would stop the message, so it is said before looking.
export function knownBlock(h: Hop): string | undefined {
  const e = h.via;
  if (!e) return undefined;
  const name = h.node.label;
  if (h.node.ghost) return `${name} does not exist here (deleted, or in another region)`;
  if (e.kind === "subscription") {
    if (e.health === "needs-permission") return `${name}'s policy does not let this topic send to it`;
    if (e.health === "missing") return `${name} does not exist`;
    if (e.health === "no-delivery") return "The emulator never delivers to http, https, email or sms subscriptions";
    if (e.health === "pending") return "The subscription is waiting to be confirmed";
  }
  if (e.kind === "rule") {
    if (e.disabled) return `The rule “${e.label}” is switched off`;
    if (e.health === "needs-permission") return `${name} does not allow the rule “${e.label}” to deliver to it`;
    if (e.health === "missing") return `${name} does not exist`;
  }
  if (e.kind === "event-source" && e.note && STATE_WORDS.test(e.note))
    return `The event source mapping is ${/(disabled|disabling|deleting)/i.exec(e.note)![1]!.toLowerCase()}`;
  return undefined;
}

// Why a place that was looked at was not seen, as far as the flow can say.
function missHint(h: Hop, patternMatches: boolean | undefined, consumed: boolean): string {
  const e = h.via;
  if (h.node.kind === "function") {
    // the logs are the only evidence, and a function writes them only if its role lets it
    const logs =
      "Its logs are the only evidence, and a function writes them only if its role allows logs:CreateLogGroup, logs:CreateLogStream and logs:PutLogEvents";
    return e?.kind === "event-source"
      ? `The trigger is enabled; a function can take a few seconds to start. ${logs}`
      : logs;
  }
  if (consumed)
    return "A function reads this queue, so it may have taken the message before it could be looked at; without a log of a run there is no telling";
  if (e?.kind === "rule") {
    if (patternMatches === false) return `The event does not match the pattern of the rule “${e.label}”`;
    if (patternMatches === true)
      return `The event matches the rule “${e.label}” and the target allows it, so the emulator may be slow`;
    return `The rule “${e.label}” allows it; check that the event matches its pattern`;
  }
  if (e?.kind === "subscription")
    return "The subscription allows it; check the subscription's filter policy, or give it longer";
  return "Check the places before it";
}

export type Context = {
  observations: Record<string, Observation | undefined>;
  elapsedMs: number;
  /** How long to wait for a place before it counts as not seen. */
  deadlineMs: number;
  /** For a rule's line (by edge id): whether the event matches its pattern, from the emulator's `TestEventPattern`. */
  patternMatches?: Record<string, boolean | undefined>;
};

// The verdict for every place on the path.
export function evaluate(path: Hop[], c: Context): Record<string, HopResult> {
  const out: Record<string, HopResult> = {};
  const kids = new Map<string, Hop[]>();
  for (const h of path) if (h.parent) kids.set(h.parent, [...(kids.get(h.parent) ?? []), h]);
  const late = c.elapsedMs >= c.deadlineMs;
  // a queue a function reads from may have been emptied by it
  const consumedBy = (id: string) => (kids.get(id) ?? []).some((k) => k.via?.kind === "event-source");

  // nearest first, so a place knows what its parent is by the time it is looked at
  for (const h of path) {
    if (!h.parent) {
      out[h.id] = { status: "sent" };
      continue;
    }
    const up = out[h.parent]!;
    const block = knownBlock(h);
    if (block) {
      out[h.id] = { status: "blocked", reason: block };
      continue;
    }
    if (up.status === "blocked" || up.status === "unreachable") {
      out[h.id] = {
        status: "unreachable",
        reason: `Nothing gets this far: ${path.find((x) => x.id === h.parent)!.node.label} is blocked`,
      };
      continue;
    }
    const o = c.observations[h.id];
    if (!o) {
      out[h.id] = { status: "cant-tell", reason: "The console cannot look inside this kind of place" };
    } else if (o.kind === "queue") {
      out[h.id] =
        o.seen === true
          ? { status: "arrived" }
          : o.seen === undefined
            ? { status: "cant-tell", reason: "The queue could not be read" }
            : late
              ? { status: "not-seen", reason: missHint(h, c.patternMatches?.[h.via?.id ?? ""], consumedBy(h.id)) }
              : { status: "waiting" };
    } else {
      out[h.id] =
        o.ran === true
          ? { status: "arrived" }
          : o.ran === undefined
            ? { status: "cant-tell", reason: "The function's logs could not be read" }
            : late
              ? { status: "not-seen", reason: missHint(h, undefined, false) }
              : { status: "waiting" };
    }
  }

  // Something that was not seen was perhaps taken before it could be looked at: a function triggered from a queue (or
  // anything past a place the page cannot look at) ran, so the message went through it.
  const reached = (id: string): boolean =>
    (kids.get(id) ?? []).some(
      (k) => out[k.id]!.status === "arrived" || out[k.id]!.status === "arrived-later" || reached(k.id),
    );
  for (let i = path.length - 1; i > 0; i--) {
    const h = path[i]!;
    const r = out[h.id]!;
    if (["waiting", "not-seen", "cant-tell"].includes(r.status) && reached(h.id))
      out[h.id] = {
        status: "arrived-later",
        reason: "Not seen here, but what it triggers ran, so it passed through",
      };
  }
  return out;
}

// What to look at, in order: the queues and functions the message can still reach. Places that are blocked or behind
// one are not looked at, and nor is the source.
export function toObserve(path: Hop[]): Hop[] {
  const blocked = new Set<string>();
  const out: Hop[] = [];
  for (const h of path) {
    if (!h.parent) continue;
    if (knownBlock(h) || blocked.has(h.parent)) {
      blocked.add(h.id);
      continue;
    }
    if (h.node.kind === "queue" || h.node.kind === "function") out.push(h);
  }
  return out;
}

export type Summary = {
  arrived: number;
  missed: number;
  blocked: number;
  unknown: number;
  waiting: number;
  done: boolean;
};

export function summarise(path: Hop[], r: Record<string, HopResult>): Summary {
  const s: Summary = { arrived: 0, missed: 0, blocked: 0, unknown: 0, waiting: 0, done: false };
  for (const h of path) {
    if (!h.parent) continue;
    const st = r[h.id]?.status;
    if (st === "arrived" || st === "arrived-later") s.arrived++;
    else if (st === "not-seen") s.missed++;
    else if (st === "blocked" || st === "unreachable") s.blocked++;
    else if (st === "waiting") s.waiting++;
    else s.unknown++;
  }
  s.done = s.waiting === 0;
  return s;
}
