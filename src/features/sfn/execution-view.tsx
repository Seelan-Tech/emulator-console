"use client";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleDot, CircleX, OctagonX, Square } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog, CopyButton, EmptyState, JsonViewer, PageHeader } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { callOp, useMutateOp } from "@/lib/aws-client";

import { DefinitionDiagram } from "./diagram-view";
import {
  buildTimeline,
  explainFailure,
  failureSummary,
  formatDuration,
  type HistoryEvent,
  parsedOrText,
  type StateRun,
} from "./history";
import { statusVariant } from "./logic";
import { when } from "./machines";

export type Execution = {
  executionArn: string;
  name: string;
  status: string;
  startDate?: string;
  stopDate?: string;
  input?: string;
  output?: string;
  error?: string;
  cause?: string;
};

// Events are read in pages of this many, and at most this many pages: a runaway execution must not hang the page.
const PAGE = 1000;
const MAX_PAGES = 3;

// An execution ARN is its state machine's ARN with `execution` for `stateMachine` and the execution's name added.
export const executionArn = (machineArn: string, name: string) =>
  `${machineArn.replace(":stateMachine:", ":execution:")}:${name}`;

// An execution with its state machine's definition and its event history (the first pages of it), one call at a time.
export async function loadExecution(tid: string, region: string | undefined, machineArn: string, arn: string) {
  const { definition } = await callOp<{ definition?: string }>(
    tid,
    "sfn",
    "DescribeStateMachine",
    { stateMachineArn: machineArn },
    region,
  );
  const described = await callOp<Execution>(tid, "sfn", "DescribeExecution", { executionArn: arn }, region);
  const events: HistoryEvent[] = [];
  let next: string | undefined;
  let more = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await callOp<{ events?: HistoryEvent[]; nextToken?: string }>(
      tid,
      "sfn",
      "GetExecutionHistory",
      { executionArn: arn, maxResults: PAGE, ...(next ? { nextToken: next } : {}) },
      region,
    );
    events.push(...(r.events ?? []));
    next = r.nextToken;
    if (!next) break;
    more = page === MAX_PAGES - 1;
  }
  return { described, events, more, definition };
}

export function ExecutionView({ machine, execution }: { machine: string; execution: string }) {
  const { tid, region } = useTarget();
  const base = `/t/${tid}/sfn`;
  const data = useQuery({
    queryKey: [tid, "sfn", "execution", machine, execution, region],
    queryFn: async () => {
      // the machine's ARN by its name, then the execution and its history, one call at a time
      let machineArn: string | undefined;
      let token: string | undefined;
      for (let page = 0; page < 20 && !machineArn; page++) {
        const r = await callOp<{ stateMachines?: { name: string; stateMachineArn: string }[]; nextToken?: string }>(
          tid,
          "sfn",
          "ListStateMachines",
          token ? { nextToken: token } : {},
          region,
        );
        machineArn = r.stateMachines?.find((m) => m.name === machine)?.stateMachineArn;
        token = r.nextToken;
        if (!token) break;
      }
      if (!machineArn) return null;
      return loadExecution(tid, region, machineArn, executionArn(machineArn, execution));
    },
    // a running execution is watched until it finishes
    refetchInterval: (q) => (q.state.data?.described.status === "RUNNING" ? 2000 : false),
  });
  const stop = useMutateOp("sfn", "StopExecution");
  const d = data.data;
  const timeline = useMemo(() => (d ? buildTimeline(d.events) : null), [d]);
  const failure = timeline ? failureSummary(timeline) : undefined;
  const running = d?.described.status === "RUNNING";
  const [confirmStop, setConfirmStop] = useState(false);

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title={execution}
        description={<span className="text-xs">An execution of {machine}.</span>}
        actions={
          running && (
            <Button variant="outline" onClick={() => setConfirmStop(true)}>
              <Square /> Stop
            </Button>
          )
        }
      >
        <Link
          href={`${base}/${encodeURIComponent(machine)}`}
          className="mb-1 inline-block text-sm text-muted-foreground hover:text-foreground"
        >
          ← {machine}
        </Link>
      </PageHeader>
      {data.isLoading ? (
        <Skeleton className="h-40" />
      ) : data.isError ? (
        <p className="text-sm text-destructive" role="alert">
          {data.error.message}
        </p>
      ) : !d || !timeline ? (
        <EmptyState title="No such execution" description={`“${execution}” was not found on “${machine}”.`} />
      ) : (
        <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
          <dl className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <Badge variant={statusVariant(d.described.status)}>{d.described.status}</Badge>
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Started</dt>
              <dd>{when(d.described.startDate)}</dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Finished</dt>
              <dd>{when(d.described.stopDate) || "—"}</dd>
            </div>
            {d.described.startDate && d.described.stopDate && (
              <div className="flex items-center gap-2">
                <dt className="text-muted-foreground">Took</dt>
                <dd>{formatDuration(Date.parse(d.described.stopDate) - Date.parse(d.described.startDate))}</dd>
              </div>
            )}
            <div className="flex items-center gap-1">
              <dt className="sr-only">ARN</dt>
              <dd className="flex items-center gap-1">
                <span className="max-w-[16rem] truncate font-mono text-xs">{d.described.executionArn}</span>
                <CopyButton value={d.described.executionArn} label="Copy ARN" />
              </dd>
            </div>
          </dl>

          {failure && (
            <section
              className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm"
              aria-label="Why it failed"
            >
              <h2 className="font-semibold text-destructive-text">
                Failed{failure.where ? ` in “${failure.where}”` : ""}
                {failure.error ? `: ${failure.error}` : ""}
              </h2>
              {failure.cause && <p className="mt-1 font-mono text-xs break-words">{failure.cause}</p>}
              {failure.hint && <p className="mt-2">{failure.hint}</p>}
            </section>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <Payload title="Input" text={d.described.input ?? timeline.input} />
            <Payload title="Output" text={d.described.output} empty={running ? "Not finished yet" : "No output"} />
          </div>

          {d.definition && (
            <section aria-label="Path">
              <h2 className="mb-2 text-sm font-semibold">Path</h2>
              <DefinitionDiagram definition={d.definition} runs={timeline.states} />
            </section>
          )}

          <section aria-label="States">
            <h2 className="mb-2 text-sm font-semibold">States ({timeline.states.length})</h2>
            {timeline.states.length === 0 ? (
              <p className="text-sm text-muted-foreground">No state has started yet.</p>
            ) : (
              <ol className="grid gap-2" data-testid="sfn-states">
                {timeline.states.map((s) => (
                  <li key={s.id} style={{ marginLeft: `${s.depth * 1.5}rem` }}>
                    <StateRow run={s} />
                  </li>
                ))}
              </ol>
            )}
            {d.more && (
              <p className="mt-2 text-xs text-muted-foreground" role="status">
                This execution has more than {PAGE * MAX_PAGES} events: only the first are shown. Read the rest with
                GetExecutionHistory in the operation runner.
              </p>
            )}
          </section>
        </div>
      )}
      <ConfirmDialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        title={`Stop execution “${execution}”?`}
        description="It stops where it is. A task that has started may still finish."
        confirmLabel="Stop"
        onConfirm={() =>
          stop.mutateAsync({ executionArn: d!.described.executionArn }).then(() => void toast.success("Stopped"))
        }
      />
    </div>
  );
}

function Payload({ title, text, empty = "None" }: { title: string; text: string | undefined; empty?: string }) {
  const parsed = parsedOrText(text);
  return (
    <section aria-label={title}>
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      {!parsed ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : "json" in parsed ? (
        <JsonViewer value={parsed.json} />
      ) : (
        <pre className="max-h-72 overflow-auto rounded-md border p-3 text-xs">{parsed.text}</pre>
      )}
    </section>
  );
}

const STATUS = {
  running: { icon: CircleDot, label: "running", tone: "text-muted-foreground" },
  succeeded: { icon: CircleCheck, label: "succeeded", tone: "text-success" },
  failed: { icon: CircleX, label: "failed", tone: "text-destructive" },
  stopped: { icon: OctagonX, label: "stopped", tone: "text-warning-text" },
} as const;

function StateRow({ run }: { run: StateRun }) {
  const s = STATUS[run.status];
  const Icon = s.icon;
  const hint = explainFailure(run.failure, run.name);
  return (
    <details className="group rounded-md border bg-card" open={run.status === "failed"}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
        <Icon className={`size-4 shrink-0 ${s.tone}`} aria-hidden />
        <span className="font-medium">{run.name}</span>
        <span className="sr-only">{s.label}</span>
        <Badge variant="outline">{run.kind}</Badge>
        {run.resource && <span className="font-mono text-xs text-muted-foreground">{run.resource}</span>}
        {run.attempts !== undefined && run.attempts > 1 && <Badge variant="warning">{run.attempts} attempts</Badge>}
        <span className="ml-auto text-xs text-muted-foreground">{formatDuration(run.durationMs)}</span>
      </summary>
      <div className="grid gap-3 border-t p-3">
        {run.failure && (
          <div className="text-sm">
            <p className="font-medium text-destructive">{run.failure.error ?? "Failed"}</p>
            {run.failure.cause && <p className="mt-0.5 font-mono text-xs break-words">{run.failure.cause}</p>}
            {hint && <p className="mt-1">{hint}</p>}
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-2">
          <Payload title="Input" text={run.input} />
          <Payload title="Output" text={run.output} empty={run.status === "running" ? "Not finished yet" : "None"} />
        </div>
        <p className="text-xs text-muted-foreground">{run.events.map((e) => e.type).join(" → ")}</p>
      </div>
    </details>
  );
}
