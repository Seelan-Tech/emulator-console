"use client";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { ActionFields } from "./action-fields";
import { actionOf } from "./actions";
import { ChoiceRules } from "./choice-rules";
import { ErrorHandling } from "./error-handling";
import { CommitInput, JsonField } from "./fields";
import {
  addBranch,
  type EditResult,
  HAS_NEXT,
  JSON_FIELDS,
  parsePathField,
  PATH_FIELDS,
  removeBranch,
  renameState,
  replaceState,
  setNext,
  stateInfo,
  updateState,
  usesJsonata,
} from "./model";
import { TestPanel } from "./test-panel";
import type { Diagnostic } from "./validate";

type State = Record<string, unknown> & { Type?: string };

const showPath = (v: unknown) => (v === null ? "null" : typeof v === "string" ? v : "");
const supports = (list: readonly string[], kind: string | undefined) => !!kind && list.includes(kind);

// The settings of the picked state, in tabs like the AWS console's: Configuration, Input and Output, and the state's own
// Definition as JSON for anything the forms do not cover. Every change goes through `apply`, which returns what is wrong.
export function Inspector({
  text,
  name,
  apply,
  onDelete,
  diagnostics,
  roleArn = "",
  lastRunInput,
}: {
  /** The role the machine runs as: a Task is tested with it. */
  roleArn?: string;
  /** What this state got in the run shown on the canvas. */
  lastRunInput?: string;
  text: string;
  name: string;
  apply: (r: EditResult) => string | void;
  onDelete: () => void;
  diagnostics: Diagnostic[];
}) {
  const info = stateInfo(text, name);
  if (!info) return null;
  const { state } = info;
  const kind = state.Type;
  const jsonata = usesJsonata(text, name);
  const exec = (r: EditResult) => apply(r);
  const set = (patch: Record<string, unknown>) => exec(updateState(text, name, patch));
  const others = info.siblings;
  const own = diagnostics.filter((d) => d.state === name);

  const pathField = (field: string, label: string, hint: string) => (
    <CommitInput
      key={field}
      id={`insp-${field}`}
      label={label}
      mono
      value={showPath(state[field])}
      placeholder={field === "OutputPath" || field === "InputPath" ? "$" : "$"}
      hint={hint}
      onCommit={(v) => {
        const p = parsePathField(v);
        if ("error" in p) return p.error;
        return set({ [field]: p.value });
      }}
    />
  );
  const jsonField = (field: string, label: string, height?: string) => (
    <JsonField key={field} label={label} value={state[field]} height={height} onApply={(v) => set({ [field]: v })} />
  );
  const none = (what: string) => (
    <p className="text-sm text-muted-foreground">
      A {kind} state has no {what}.
    </p>
  );

  return (
    <section aria-label={`State ${name}`} className="grid gap-3">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate font-semibold">{name}</h2>
        {kind && <Badge variant="outline">{kind}</Badge>}
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Delete state ${name}`} onClick={onDelete}>
          <Trash2 className="text-destructive" />
        </Button>
      </div>
      {own.map((d) => (
        <p
          key={`${d.code}-${d.message}`}
          className={`text-sm ${d.severity === "ERROR" ? "text-destructive" : "text-warning-text"}`}
          role="status"
        >
          {d.message}
        </p>
      ))}
      {jsonata && (
        <p className="text-sm text-muted-foreground">
          This state uses JSONata, which has Arguments and Output instead of these path fields: edit it in the
          Definition tab.
        </p>
      )}
      <Tabs key={name} defaultValue={jsonata ? "definition" : "configuration"}>
        <TabsList className="h-auto w-full flex-wrap justify-start">
          {!jsonata && <TabsTrigger value="configuration">Configuration</TabsTrigger>}
          {!jsonata && <TabsTrigger value="input">Input</TabsTrigger>}
          {!jsonata && <TabsTrigger value="output">Output</TabsTrigger>}
          {!jsonata && supports(RETRYING, kind) && <TabsTrigger value="errors">Error handling</TabsTrigger>}
          <TabsTrigger value="definition">Definition</TabsTrigger>
          <TabsTrigger value="test">Test</TabsTrigger>
        </TabsList>

        <TabsContent value="configuration" className="grid gap-3">
          <CommitInput
            id="insp-name"
            label="State name"
            value={name}
            onCommit={(v) => exec(renameState(text, name, v))}
          />
          <CommitInput
            id="insp-comment"
            label="Comment"
            value={typeof state.Comment === "string" ? state.Comment : ""}
            onCommit={(v) => set({ Comment: v.trim() ? v : undefined })}
          />
          {kind === "Pass" && <JsonField label="Result" value={state.Result} onApply={(v) => set({ Result: v })} />}
          {kind === "Wait" && <WaitFields state={state} set={set} />}
          {kind === "Fail" && (
            <>
              <CommitInput
                id="insp-error"
                label="Error"
                value={typeof state.Error === "string" ? state.Error : ""}
                onCommit={(v) => set({ Error: v.trim() ? v : undefined })}
              />
              <CommitInput
                id="insp-cause"
                label="Cause"
                value={typeof state.Cause === "string" ? state.Cause : ""}
                onCommit={(v) => set({ Cause: v.trim() ? v : undefined })}
              />
            </>
          )}
          {kind === "Task" && <TaskFields state={state} set={set} />}
          {kind === "Choice" && <ChoiceRules state={state} others={others} save={set} />}
          {kind === "Parallel" && <BranchFields text={text} name={name} state={state} apply={apply} />}
          {kind === "Map" && <MapFields state={state} set={set} />}
          {supports(HAS_NEXT, kind) && (
            <div className="grid gap-1">
              <Label htmlFor="insp-next">Next state</Label>
              <Select
                id="insp-next"
                value={state.End === true ? "" : typeof state.Next === "string" ? state.Next : ""}
                onChange={(e) => {
                  const r = setNext(text, name, e.target.value === "" ? null : e.target.value);
                  const err = exec(r);
                  if (err) toast.error(err);
                }}
              >
                <option value="">End of workflow</option>
                {others.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </TabsContent>

        <TabsContent value="input" className="grid gap-3">
          {supports(PATH_FIELDS.InputPath, kind) &&
            pathField(
              "InputPath",
              "Input path",
              "Which part of the input the state gets. Empty is all of it ($); null is nothing.",
            )}
          {supports(JSON_FIELDS.Parameters, kind) && jsonField("Parameters", "Parameters")}
          {!supports(PATH_FIELDS.InputPath, kind) && none("input settings")}
        </TabsContent>

        <TabsContent value="output" className="grid gap-3">
          {supports(JSON_FIELDS.ResultSelector, kind) && jsonField("ResultSelector", "Result selector")}
          {supports(PATH_FIELDS.ResultPath, kind) &&
            pathField(
              "ResultPath",
              "Result path",
              "Where the result goes in the input. Empty replaces the input ($); null keeps the input.",
            )}
          {supports(PATH_FIELDS.OutputPath, kind) &&
            pathField("OutputPath", "Output path", "Which part is passed on. Empty is all of it ($); null is nothing.")}
          {!supports(PATH_FIELDS.OutputPath, kind) && none("output settings")}
        </TabsContent>

        <TabsContent value="test">
          <TestPanel text={text} name={name} roleArn={roleArn} lastRunInput={lastRunInput} />
        </TabsContent>

        <TabsContent value="errors">
          <ErrorHandling state={state} others={others} save={set} />
        </TabsContent>

        <TabsContent value="definition" className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            This state as JSON. Anything the other tabs do not cover can be set here.
          </p>
          <JsonField
            label="State definition"
            value={state}
            height="240px"
            onApply={(v) =>
              v === undefined ? "A state cannot be empty" : exec(replaceState(text, name, JSON.stringify(v)))
            }
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}

// The states that can Retry and Catch.
const RETRYING = ["Task", "Parallel", "Map"];

// A Task: the action it is (the service it calls, with its resource picked), or any other Resource as text; and a timeout.
function TaskFields({ state, set }: { state: State; set: (patch: Record<string, unknown>) => string | void }) {
  const action = actionOf(state);
  return (
    <>
      {action ? (
        <ActionFields action={action} state={state} set={set} />
      ) : (
        <CommitInput
          id="insp-resource"
          label="Resource"
          mono
          value={typeof state.Resource === "string" ? state.Resource : ""}
          hint="What the task calls: a function ARN or a service integration such as arn:aws:states:::sqs:sendMessage."
          onCommit={(v) => (v.trim() ? set({ Resource: v.trim() }) : "A task needs a Resource")}
        />
      )}
      <CommitInput
        id="insp-timeout"
        label="Timeout (seconds)"
        value={typeof state.TimeoutSeconds === "number" ? String(state.TimeoutSeconds) : ""}
        hint="Fail the task if it takes longer. Empty is no limit."
        onCommit={(v) => {
          const t = v.trim();
          if (!t) return set({ TimeoutSeconds: undefined });
          return /^[1-9]\d*$/.test(t)
            ? set({ TimeoutSeconds: Number(t) })
            : "Timeout is a whole number of seconds, 1 or more";
        }}
      />
    </>
  );
}

// A Parallel: its branches, each a flow of its own on the canvas; add one or take one away.
function BranchFields({
  text,
  name,
  state,
  apply,
}: {
  text: string;
  name: string;
  state: State;
  apply: (r: EditResult) => string | void;
}) {
  const n = Array.isArray(state.Branches) ? state.Branches.length : 0;
  const run = (r: EditResult) => {
    const err = apply(r);
    if (err) toast.error(err);
  };
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Branches</h3>
        <Button type="button" size="sm" variant="outline" onClick={() => run(addBranch(text, name))}>
          <Plus /> Add branch
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Every branch gets the same input and runs at once. Build each one on the canvas below the workflow.
      </p>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center justify-between rounded-md border px-2 py-1 text-sm">
          Branch {i + 1}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive"
            aria-label={`Remove branch ${i + 1}`}
            disabled={n === 1}
            onClick={() => run(removeBranch(text, name, i))}
          >
            <Trash2 /> Remove
          </Button>
        </div>
      ))}
    </div>
  );
}

// A Map: the list it runs over, and how many items run at once. Its flow is built on the canvas below the workflow.
function MapFields({ state, set }: { state: State; set: (patch: Record<string, unknown>) => string | void }) {
  return (
    <>
      <CommitInput
        id="insp-items"
        label="Items path"
        mono
        value={typeof state.ItemsPath === "string" ? state.ItemsPath : ""}
        placeholder="$"
        hint="Where the list is in the input. Empty is the whole input."
        onCommit={(v) => {
          const p = parsePathField(v);
          if ("error" in p) return p.error;
          return set({ ItemsPath: p.value ?? undefined });
        }}
      />
      <CommitInput
        id="insp-concurrency"
        label="Items at once"
        value={typeof state.MaxConcurrency === "number" ? String(state.MaxConcurrency) : ""}
        hint="0 or empty runs as many as it can."
        onCommit={(v) => {
          const t = v.trim();
          if (!t) return set({ MaxConcurrency: undefined });
          return /^\d+$/.test(t) ? set({ MaxConcurrency: Number(t) }) : "A whole number, 0 or more";
        }}
      />
    </>
  );
}

const WAIT_MODES = [
  { key: "Seconds", label: "Seconds", initial: 5 },
  { key: "Timestamp", label: "Until a timestamp", initial: "2030-01-01T00:00:00Z" },
  { key: "SecondsPath", label: "Seconds from the input", initial: "$.seconds" },
  { key: "TimestampPath", label: "Timestamp from the input", initial: "$.timestamp" },
] as const;

function WaitFields({ state, set }: { state: State; set: (patch: Record<string, unknown>) => string | void }) {
  const mode = WAIT_MODES.find((m) => state[m.key] !== undefined) ?? WAIT_MODES[0];
  const value = state[mode.key];
  const clear = Object.fromEntries(WAIT_MODES.map((m) => [m.key, undefined]));
  return (
    <>
      <div className="grid gap-1">
        <Label htmlFor="insp-wait-mode">Wait</Label>
        <Select
          id="insp-wait-mode"
          value={mode.key}
          onChange={(e) => {
            const m = WAIT_MODES.find((x) => x.key === e.target.value)!;
            set({ ...clear, [m.key]: m.initial });
          }}
        >
          {WAIT_MODES.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
      <CommitInput
        id="insp-wait-value"
        label={mode.label}
        mono={mode.key !== "Seconds"}
        value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
        onCommit={(v) => {
          const t = v.trim();
          if (mode.key === "Seconds") {
            if (!/^\d+$/.test(t)) return "Seconds is a whole number, 0 or more";
            return set({ Seconds: Number(t) });
          }
          if (mode.key === "Timestamp") {
            if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(t)) return "A timestamp looks like 2030-01-01T00:00:00Z";
            return set({ Timestamp: t });
          }
          const p = parsePathField(t);
          if ("error" in p) return p.error;
          if (typeof p.value !== "string") return "A path starts with $ (for example $.seconds)";
          return set({ [mode.key]: p.value });
        }}
      />
    </>
  );
}
