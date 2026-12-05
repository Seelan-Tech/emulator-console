"use client";
import { useEffect, useMemo, useRef, useState } from "react";

import { Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callOp } from "@/lib/aws-client";

import { sampleEvent } from "../eventbridge/logic";
import type { GNode, Graph } from "./graph";
import { type Hop, type HopResult, type Status, traceSources } from "./trace";
import { type Call, type Progress, sendTrace, type TraceState, watch } from "./trace-run";

// What the diagram needs of a trace: the places on the way and how it went at each.
export type TraceView = { path: Hop[]; results: Record<string, HopResult>; running: boolean };

type Look = { label: string; variant: "default" | "success" | "warning" | "destructive" | "outline"; stroke: string };
export const STATUS_LOOK: Record<Status, Look> = {
  sent: { label: "sent", variant: "default", stroke: "stroke-primary" },
  arrived: { label: "arrived", variant: "success", stroke: "stroke-success" },
  "arrived-later": { label: "arrived (taken from it)", variant: "success", stroke: "stroke-success" },
  waiting: { label: "waiting", variant: "warning", stroke: "stroke-warning" },
  "not-seen": { label: "not seen", variant: "destructive", stroke: "stroke-destructive" },
  blocked: { label: "blocked", variant: "warning", stroke: "stroke-warning" },
  unreachable: { label: "not reached", variant: "outline", stroke: "stroke-border" },
  "cant-tell": { label: "can't tell", variant: "outline", stroke: "stroke-border" },
};

const KIND: Record<GNode["kind"], string> = {
  topic: "SNS topic",
  queue: "SQS queue",
  function: "Lambda function",
  bus: "event bus",
  machine: "state machine",
  stream: "Kinesis stream",
  other: "outside",
};

const WAITS = [5, 15, 30];

// "Trace a message": send one real message to a topic, queue, event bus or stream, and see where it goes.
export function TracePanel({
  graph,
  queueUrls,
  onChange,
}: {
  graph: Graph;
  queueUrls: Record<string, string>;
  onChange: (v: TraceView | null) => void;
}) {
  const { tid, region } = useTarget();
  const sources = useMemo(() => traceSources(graph), [graph]);
  const [sourceId, setSourceId] = useState("");
  const [body, setBody] = useState('{"hello": "trace"}');
  const [eventSource, setEventSource] = useState("");
  const [detailType, setDetailType] = useState("");
  const [wait, setWait] = useState(15);
  const [phase, setPhase] = useState<"idle" | "sending" | "watching" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const run = useRef<{ state: TraceState; signal: { aborted: boolean } } | null>(null);
  // set once the person types in the event: what the rule suggests arrives late and must not replace it
  const typed = useRef(false);

  const source = sources.find((s) => s.id === sourceId) ?? sources[0];
  const call: Call = (service, operation, input) => callOp<unknown>(tid, service as never, operation, input, region);

  // an event bus starts from an event its first rule with a pattern matches
  useEffect(() => {
    typed.current = false;
    if (source?.kind !== "bus") return;
    let live = true;
    void (async () => {
      for (const e of graph.edges) {
        if (e.from !== source.id || e.kind !== "rule" || !e.label) continue;
        try {
          const r = (await call("eventbridge", "DescribeRule", { Name: e.label, EventBusName: source.label })) as {
            EventPattern?: string;
          };
          if (!r.EventPattern) continue;
          const ev = JSON.parse(sampleEvent(r.EventPattern)) as {
            source: string;
            "detail-type": string;
            detail: object;
          };
          if (live && !typed.current) {
            setEventSource(ev.source);
            setDetailType(ev["detail-type"]);
            setBody(JSON.stringify({ ...ev.detail, hello: "trace" }, null, 2));
          }
          return;
        } catch {
          // no pattern to start from: what is typed stands
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.id]);

  const show = (p: Progress, running: boolean) => {
    setProgress(p);
    onChange({ path: p.state.path, results: p.results, running });
  };

  async function start() {
    if (!source) return;
    setError(null);
    setProgress(null);
    onChange(null);
    setPhase("sending");
    const deps = { call, now: () => Date.now(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
    const sent = await sendTrace({ graph, sourceId: source.id, body, eventSource, detailType, queueUrls }, deps);
    if (!sent.ok) {
      setPhase("idle");
      return setError(sent.error);
    }
    const signal = { aborted: false };
    run.current = { state: sent.state, signal };
    setPhase("watching");
    const last = await watch(sent.state, wait * 1000, { ...deps, signal }, (p) => show(p, !p.finished));
    show(last, false);
    setPhase("done");
  }

  async function longer() {
    const r = run.current;
    if (!r) return;
    r.signal.aborted = false;
    setPhase("watching");
    const deps = { call, now: () => Date.now(), sleep: (ms: number) => new Promise<void>((x) => setTimeout(x, ms)) };
    const last = await watch(r.state, Date.now() - r.state.sentAt + wait * 1000, { ...deps, signal: r.signal }, (p) =>
      show(p, !p.finished),
    );
    show(last, false);
    setPhase("done");
  }

  const clear = () => {
    if (run.current) run.current.signal.aborted = true;
    run.current = null;
    setProgress(null);
    setPhase("idle");
    setError(null);
    onChange(null);
  };
  useEffect(() => () => void (run.current && (run.current.signal.aborted = true)), []);

  const busy = phase === "sending" || phase === "watching";
  const places = progress?.state.path.filter((h) => h.parent) ?? [];
  const s = progress?.summary;
  const unanswered = s ? s.missed + s.unknown > 0 : false;

  return (
    <section aria-label="Trace a message" className="grid gap-3 rounded-lg border bg-card p-4">
      <div>
        <h2 className="text-sm font-semibold">Trace a message</h2>
        <p className="text-xs text-muted-foreground">
          Sends one real message and looks at each place it should reach. Queues are only peeked at: nothing is
          received, deleted or purged.
        </p>
      </div>
      {sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing can be traced yet: connect a topic, queue, event bus or stream to something.
        </p>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="trace-source">Send to</Label>
              <Select
                id="trace-source"
                value={source?.id}
                onChange={(e) => setSourceId(e.target.value)}
                disabled={busy}
              >
                {sources.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label} ({KIND[n.kind]})
                  </option>
                ))}
              </Select>
            </div>
            {source?.kind === "bus" && (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="trace-event-source">Event source</Label>
                  <Input
                    id="trace-event-source"
                    className="w-48"
                    value={eventSource}
                    onChange={(e) => ((typed.current = true), setEventSource(e.target.value))}
                    disabled={busy}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="trace-detail-type">Detail type</Label>
                  <Input
                    id="trace-detail-type"
                    className="w-48"
                    value={detailType}
                    onChange={(e) => ((typed.current = true), setDetailType(e.target.value))}
                    disabled={busy}
                  />
                </div>
              </>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="trace-wait">Wait up to</Label>
              <Select id="trace-wait" value={wait} onChange={(e) => setWait(Number(e.target.value))} disabled={busy}>
                {WAITS.map((w) => (
                  <option key={w} value={w}>
                    {w} seconds
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="trace-body">{source?.kind === "bus" ? "Event detail" : "Message"}</Label>
            <Textarea
              id="trace-body"
              className="min-h-20 font-mono text-xs"
              value={body}
              onChange={(e) => ((typed.current = true), setBody(e.target.value))}
              disabled={busy}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy || !source || !body.trim()}>{busy && <Spinner />} Send and trace</Button>
            {phase === "watching" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => run.current && (run.current.signal.aborted = true)}
              >
                Stop watching
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              This sends a real message to {source?.label}. It shows in the activity log, and is never recorded as a
              fixture step.
            </span>
          </div>
        </form>
      )}

      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {(phase === "sending" || progress) && (
        <div className="grid gap-2" data-testid="trace-result">
          <p className="text-sm" role="status">
            {phase === "sending" && "Sending…"}
            {phase === "watching" &&
              `Watching… ${Math.round((progress?.elapsedMs ?? 0) / 1000)} s${s ? `, ${s.arrived} arrived so far` : ""}`}
            {phase === "done" && s && summaryText(s, places.length)}
          </p>
          {places.length > 0 && (
            <Table>
              <THead>
                <TR>
                  <TH>Place</TH>
                  <TH>Result</TH>
                  <TH>Why</TH>
                </TR>
              </THead>
              <TBody>
                {places.map((h) => {
                  const r = progress?.results[h.id];
                  const look = STATUS_LOOK[r?.status ?? "waiting"];
                  return (
                    <TR key={h.id}>
                      <TD className="font-medium">
                        {h.node.label}
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">{KIND[h.node.kind]}</span>
                      </TD>
                      <TD>
                        <Badge variant={look.variant}>{look.label}</Badge>
                      </TD>
                      <TD className="text-xs text-muted-foreground">{r?.reason ?? ""}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {progress && (
              <span className="text-xs text-muted-foreground">
                Trace id <code className="rounded bg-muted px-1">{progress.state.traceId}</code>
              </span>
            )}
            {phase === "done" && unanswered && (
              <Button type="button" variant="outline" size="sm" onClick={() => void longer()}>
                Wait {wait} s longer
              </Button>
            )}
            {phase !== "sending" && progress && (
              <Button type="button" variant="ghost" size="sm" onClick={clear}>
                Clear the trace
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export function summaryText(s: { arrived: number; missed: number; blocked: number; unknown: number }, places: number) {
  const parts = [`Arrived at ${s.arrived} of ${places} ${places === 1 ? "place" : "places"}`];
  if (s.blocked) parts.push(`${s.blocked} blocked before it was sent`);
  if (s.missed) parts.push(`${s.missed} not seen`);
  if (s.unknown) parts.push(`${s.unknown} could not be told`);
  return `${parts.join(", ")}.`;
}
