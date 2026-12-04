"use client";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Square, X } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import { JsonViewer } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useMutateOp } from "@/lib/aws-client";

import { loadExecution } from "../execution-view";
import { buildTimeline, failureSummary, formatDuration, parsedOrText } from "../history";
import { statusVariant } from "../logic";

export type Run = { name: string; arn: string; definition: string };

// A run started from the designer, read while it goes (every second until it finishes): its status, and the states it
// went through, which the canvas shows as a path.
export function useRunData(machineArn: string | undefined, run: Run | null) {
  const { tid, region } = useTarget();
  const q = useQuery({
    queryKey: [tid, "sfn", "designer-run", run?.arn, region],
    enabled: !!run && !!machineArn,
    queryFn: () => loadExecution(tid, region, machineArn!, run!.arn),
    refetchInterval: (query) => (query.state.data?.described.status === "RUNNING" ? 1000 : false),
  });
  const timeline = useMemo(() => (q.data ? buildTimeline(q.data.events) : undefined), [q.data]);
  return { ...q, timeline };
}

// The run in short, above the canvas: how it is going, why it failed, what it returned.
export function RunPanel({
  machine,
  run,
  data,
  hidden,
  onClear,
}: {
  machine: string;
  run: Run;
  data: ReturnType<typeof useRunData>;
  /** The definition was changed after the run: the path is not drawn, as it would not match. */
  hidden: boolean;
  onClear: () => void;
}) {
  const { tid } = useTarget();
  const stop = useMutateOp("sfn", "StopExecution");
  const d = data.data?.described;
  const failure = data.timeline ? failureSummary(data.timeline) : undefined;
  const running = d?.status === "RUNNING";
  const output = d?.output ? parsedOrText(d.output) : undefined;
  return (
    <section aria-label="Run" className="grid gap-2 rounded-lg border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">Run</h2>
        <span className="max-w-[8rem] truncate font-mono text-xs text-muted-foreground" title={run.name}>
          {run.name}
        </span>
        <span role="status" className="flex items-center gap-2">
          {d ? (
            <Badge variant={statusVariant(d.status)}>{d.status}</Badge>
          ) : (
            <span className="text-muted-foreground">Starting…</span>
          )}
        </span>
        {d?.startDate && d.stopDate && (
          <span className="text-xs text-muted-foreground">
            took {formatDuration(Date.parse(d.stopDate) - Date.parse(d.startDate))}
          </span>
        )}
        <span className="flex-1" />
        {running && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={stop.isPending}
            onClick={() => stop.mutate({ executionArn: run.arn })}
          >
            <Square /> Stop
          </Button>
        )}
        <Button asChild size="sm" variant="ghost">
          <Link href={`/t/${tid}/sfn/${encodeURIComponent(machine)}/${encodeURIComponent(run.name)}`}>
            <ExternalLink /> Open execution
          </Link>
        </Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear the run" onClick={onClear}>
          <X />
        </Button>
      </div>
      {data.isError && (
        <p className="text-destructive" role="alert">
          {data.error.message}
        </p>
      )}
      {hidden && (
        <p className="text-xs text-muted-foreground">
          The workflow was changed after this run, so its path is not drawn. Run it again after saving.
        </p>
      )}
      {failure && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2">
          <p className="font-semibold text-destructive-text">
            Failed{failure.where ? ` in “${failure.where}”` : ""}
            {failure.error ? `: ${failure.error}` : ""}
          </p>
          {failure.cause && <p className="mt-1 font-mono text-xs break-words">{failure.cause}</p>}
          {failure.hint && <p className="mt-2">{failure.hint}</p>}
        </div>
      )}
      {output && !failure && (
        <div className="grid gap-1">
          <h3 className="text-xs font-semibold">Output</h3>
          {"json" in output ? <JsonViewer value={output.json} /> : <p className="font-mono text-xs">{output.text}</p>}
        </div>
      )}
    </section>
  );
}
