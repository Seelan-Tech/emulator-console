"use client";
import { useOp } from "@/lib/aws-client";

import { type Action, fieldValue, type PickerKind, withParameter } from "./actions";
import { CommitInput, JsonField } from "./fields";
import { iconOf } from "./palette";

type State = Record<string, unknown>;
type Set = (patch: Record<string, unknown>) => string | void;

type Out = Record<string, unknown>;
const names = (list: unknown, key: string): string[] =>
  (Array.isArray(list) ? (list as Record<string, unknown>[]) : []).flatMap((x) =>
    typeof x[key] === "string" ? [x[key]] : [],
  );
const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);

const LISTS: Record<
  PickerKind,
  { svc: "lambda" | "sqs" | "sns" | "dynamodb" | "sfn"; op: string; pick: (o: Out) => string[] }
> = {
  lambda: { svc: "lambda", op: "ListFunctions", pick: (o) => names(o.Functions, "FunctionArn") },
  queue: { svc: "sqs", op: "ListQueues", pick: (o) => strings(o.QueueUrls) },
  topic: { svc: "sns", op: "ListTopics", pick: (o) => names(o.Topics, "TopicArn") },
  table: { svc: "dynamodb", op: "ListTables", pick: (o) => strings(o.TableNames) },
  machine: { svc: "sfn", op: "ListStateMachines", pick: (o) => names(o.stateMachines, "stateMachineArn") },
};

// What exists to pick from, read from the emulator (the first page: the field takes any value, these are suggestions).
function usePicks(kind: PickerKind): string[] {
  const l = LISTS[kind];
  const r = useOp<Out>(l.svc, l.op, {});
  return r.data ? l.pick(r.data) : [];
}

function PickField({
  id,
  label,
  kind,
  value,
  onCommit,
}: {
  id: string;
  label: string;
  kind: PickerKind;
  value: string;
  onCommit: (v: string) => string | void;
}) {
  const options = usePicks(kind);
  return (
    <CommitInput
      id={id}
      label={label}
      mono
      value={value}
      options={options}
      placeholder={options.length ? "Pick one or type it" : "Nothing to pick: type it"}
      onCommit={onCommit}
    />
  );
}

// The form of an action: the resource it calls (picked from what exists) and the JSON it takes. The other parameters stay
// in the Input tab; an edit here changes only its own key.
export function ActionFields({ action, state, set }: { action: Action; state: State; set: Set }) {
  const Icon = iconOf(action.id);
  return (
    <div className="grid gap-3">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="size-4 shrink-0" aria-hidden />
        <span>
          {action.service}: {action.label}. {action.hint}.
        </span>
      </p>
      {action.fields.map((f) => {
        const value = fieldValue(state, f.key);
        if ("json" in f)
          return (
            <div key={f.key} className="grid gap-1">
              <JsonField
                label={f.label}
                value={value}
                onApply={(v) => set({ Parameters: withParameter(state, f.key, v) })}
              />
              {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
            </div>
          );
        return (
          <PickField
            key={f.key}
            id={`insp-action-${f.key}`}
            label={f.label}
            kind={f.pick}
            value={typeof value === "string" ? value : ""}
            onCommit={(v) => set({ Parameters: withParameter(state, f.key, v.trim() || undefined) })}
          />
        );
      })}
    </div>
  );
}
