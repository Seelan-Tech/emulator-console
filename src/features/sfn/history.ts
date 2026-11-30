// An execution's event history as the list of states it went through. Pure (no calls, no React).

export type HistoryEvent = {
  id: number;
  previousEventId?: number;
  timestamp?: string | number;
  type: string;
  [details: string]: unknown;
};

export type StateRun = {
  id: number; // the id of the event that entered the state
  name: string;
  kind: string; // Pass, Wait, Choice, Task, Succeed, Fail, Parallel, Map
  depth: number; // inside a Parallel or Map
  status: "running" | "succeeded" | "failed" | "stopped";
  enteredAt?: string | number;
  exitedAt?: string | number;
  durationMs?: number;
  input?: string;
  output?: string;
  attempts?: number; // a Task that was tried more than once was retried
  failure?: { error?: string; cause?: string };
  resource?: string; // what a Task calls, as the event names it
  events: HistoryEvent[];
};

export type ExecutionEnd = {
  status: "SUCCEEDED" | "FAILED" | "TIMED_OUT" | "ABORTED";
  output?: string;
  error?: string;
  cause?: string;
};

export type Timeline = { states: StateRun[]; input?: string; roleArn?: string; end?: ExecutionEnd };

type Details = Record<string, unknown> | undefined;
const details = (e: HistoryEvent, suffix: string): Details => {
  const key = Object.keys(e).find((k) => k.toLowerCase().endsWith(suffix.toLowerCase()));
  const v = key ? e[key] : undefined;
  return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
};
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const ms = (t: string | number | undefined) => (t === undefined ? undefined : new Date(t).getTime());

// One run per state entered, in the order they were entered. Events between a state's entry and exit belong to it;
// a state inside a Parallel or Map is the innermost open one.
export function buildTimeline(events: HistoryEvent[]): Timeline {
  const sorted = [...events].sort((a, b) => a.id - b.id);
  const states: StateRun[] = [];
  const open: StateRun[] = [];
  const out: Timeline = { states };
  for (const e of sorted) {
    if (e.type === "ExecutionStarted") {
      const d = details(e, "EventDetails");
      out.input = str(d?.input);
      out.roleArn = str(d?.roleArn);
      continue;
    }
    if (e.type.startsWith("Execution")) {
      const d = details(e, "EventDetails");
      const status = (
        {
          ExecutionSucceeded: "SUCCEEDED",
          ExecutionFailed: "FAILED",
          ExecutionTimedOut: "TIMED_OUT",
          ExecutionAborted: "ABORTED",
        } as const
      )[e.type as "ExecutionSucceeded"];
      if (status) {
        out.end = { status, output: str(d?.output), error: str(d?.error), cause: str(d?.cause) };
        // whatever was still open when it ended failed (or was stopped) there
        for (const run of open.splice(0)) {
          run.status = status === "SUCCEEDED" ? "succeeded" : status === "ABORTED" ? "stopped" : "failed";
          run.exitedAt ??= e.timestamp;
          if (run.status === "failed" && !run.failure && (out.end.error || out.end.cause))
            run.failure = { error: out.end.error, cause: out.end.cause };
        }
      }
      continue;
    }
    if (e.type.endsWith("StateEntered")) {
      const d = details(e, "EventDetails");
      const run: StateRun = {
        id: e.id,
        name: str(d?.name) ?? `state ${e.id}`,
        kind: e.type.replace(/StateEntered$/, ""),
        depth: open.length,
        status: "running",
        enteredAt: e.timestamp,
        input: str(d?.input),
        events: [e],
      };
      states.push(run);
      open.push(run);
      continue;
    }
    if (e.type.endsWith("StateExited")) {
      const d = details(e, "EventDetails");
      const name = str(d?.name);
      let i = open.length - 1;
      while (i >= 0 && open[i]!.name !== name) i--;
      const run = open[i >= 0 ? i : open.length - 1];
      if (run) {
        open.splice(open.indexOf(run), 1);
        run.status = "succeeded";
        run.exitedAt = e.timestamp;
        run.output = str(d?.output);
        run.events.push(e);
        const a = ms(run.enteredAt);
        const b = ms(e.timestamp);
        if (a !== undefined && b !== undefined) run.durationMs = Math.max(0, b - a);
      }
      continue;
    }
    // everything else (a task scheduled, started, failed…) belongs to the innermost open state
    const run = open[open.length - 1];
    if (!run) continue;
    run.events.push(e);
    if (/Scheduled$/.test(e.type)) {
      run.attempts = (run.attempts ?? 0) + 1;
      const d = details(e, "ScheduledEventDetails");
      const resource = str(d?.resource);
      const type = str(d?.resourceType);
      run.resource ??= type && resource && !resource.startsWith("arn:") ? `${type}:${resource}` : resource;
    }
    if (/(Failed|TimedOut)$/.test(e.type)) {
      const d = details(e, "EventDetails");
      if (d && (d.error !== undefined || d.cause !== undefined))
        run.failure = { error: str(d.error), cause: str(d.cause) };
    }
  }
  return out;
}

// Parses what a history gives as a string (an input, an output, a parameter list) for showing: JSON when it is.
export function parsedOrText(text: string | undefined): { json: unknown } | { text: string } | undefined {
  if (text === undefined) return undefined;
  try {
    return { json: JSON.parse(text) };
  } catch {
    return { text };
  }
}

export function formatDuration(msec: number | undefined): string {
  if (msec === undefined) return "";
  if (msec < 1000) return `${Math.round(msec)} ms`;
  if (msec < 60_000) return `${(msec / 1000).toFixed(msec < 10_000 ? 1 : 0)} s`;
  return `${Math.floor(msec / 60_000)} min ${Math.round((msec % 60_000) / 1000)} s`;
}

// A failure said in plain words, with what to do about it when the cause is a known one.
export function explainFailure(f: { error?: string; cause?: string } | undefined, state?: string): string | undefined {
  const cause = f?.cause ?? "";
  // a path the state reads (a Choice's Variable, a Parameters path, an InputPath) that the input does not have
  const path = /Invalid path '([^']+)'|JSONPath '([^']+)'.*could not be found/.exec(cause);
  if (path)
    return `${state ? `“${state}”` : "This state"} reads ${path[1] ?? path[2]}, which the input it received does not have. Start the execution with an input that has it${
      /choice/i.test(cause) ? ", or guard the choice with IsPresent" : ""
    }.`;
  if (/not authorized to assume the provided role/i.test(cause))
    return "The role this state machine runs as cannot be assumed by states.amazonaws.com. Add that principal to the role's trust policy.";
  const denied = /is not authorized to perform: ([\w:*]+) on resource: (\S+)/.exec(cause);
  if (denied)
    return `The role has no policy allowing ${denied[1]} on ${denied[2]}. Add a policy that allows it to the role (IAM PutRolePolicy).`;
  if (
    /ResourceNotFound|Function not found|does not exist|NonExistentQueue|QueueDoesNotExist/i.test(
      `${f?.error} ${cause}`,
    )
  )
    return "What this state calls does not exist (in this region): check its name or ARN.";
  if (f?.error === "States.Timeout" || f?.error === "States.HeartbeatTimeout")
    return "The state ran longer than its TimeoutSeconds.";
  if (f?.error === "States.Runtime")
    return "Step Functions could not run this state: often a bad path or intrinsic function in its definition.";
  return undefined;
}

// The line that sits above the timeline of a failed execution: where it failed and why.
export function failureSummary(
  t: Timeline,
): { where?: string; error?: string; cause?: string; hint?: string } | undefined {
  if (!t.end || (t.end.status !== "FAILED" && t.end.status !== "TIMED_OUT")) return undefined;
  const run = [...t.states].reverse().find((s) => s.status === "failed");
  const f = run?.failure ?? { error: t.end.error, cause: t.end.cause };
  return {
    where: run?.name,
    error: f.error ?? (t.end.status === "TIMED_OUT" ? "Timed out" : undefined),
    cause: f.cause,
    hint: explainFailure(f, run?.name),
  };
}
