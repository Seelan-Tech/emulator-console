"use client";
import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";

import { CommitInput } from "./fields";
import { parsePathField } from "./model";

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const errorsOf = (r: Row) => (Array.isArray(r.ErrorEquals) ? (r.ErrorEquals as unknown[]).map(String).join(", ") : "");

// ErrorEquals typed as a comma separated list: States.ALL, States.TaskFailed, States.Timeout or a name of your own.
function parseErrors(v: string): string[] | string {
  const list = v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  return list.length ? list : "Name at least one error, for example States.ALL";
}

function positive(label: string, whole: boolean) {
  return (v: string): number | undefined | string => {
    const t = v.trim();
    if (!t) return undefined;
    const n = Number(t);
    if (!Number.isFinite(n) || n < (whole ? 1 : 1) || (whole && !Number.isInteger(n)))
      return `${label} is ${whole ? "a whole number" : "a number"}, 1 or more`;
    return n;
  };
}

// Retry and Catch of a state, as lists of rows. `save` writes the whole list (undefined when it is empty).
export function ErrorHandling({
  state,
  others,
  save,
}: {
  state: Row;
  others: string[];
  save: (patch: Record<string, unknown>) => string | void;
}) {
  const retries = rows(state.Retry);
  const catches = rows(state.Catch);
  const put = (key: "Retry" | "Catch", list: Row[]) => save({ [key]: list.length ? list : undefined });
  const change = (key: "Retry" | "Catch", list: Row[], i: number, patch: Row) =>
    put(
      key,
      list.map((r, j) => (j === i ? withPatch(r, patch) : r)),
    );

  return (
    <div className="grid gap-5">
      <section aria-label="Retry" className="grid gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Retry</h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              put("Retry", [
                ...retries,
                { ErrorEquals: ["States.ALL"], IntervalSeconds: 1, MaxAttempts: 3, BackoffRate: 2 },
              ])
            }
          >
            <Plus /> Add retry
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Run the state again when it fails with one of these errors.</p>
        {retries.map((r, i) => (
          <fieldset key={i} className="grid gap-2 rounded-md border p-2">
            <legend className="px-1 text-xs text-muted-foreground">Retry {i + 1}</legend>
            <CommitInput
              id={`insp-retry-${i}-errors`}
              label="Errors"
              mono
              value={errorsOf(r)}
              onCommit={(v) => {
                const e = parseErrors(v);
                return typeof e === "string" ? e : change("Retry", retries, i, { ErrorEquals: e });
              }}
            />
            {(
              [
                ["IntervalSeconds", "Interval (seconds)", true],
                ["MaxAttempts", "Max attempts", true],
                ["BackoffRate", "Backoff rate", false],
              ] as const
            ).map(([key, label, whole]) => (
              <CommitInput
                key={key}
                id={`insp-retry-${i}-${key}`}
                label={label}
                value={typeof r[key] === "number" ? String(r[key]) : ""}
                onCommit={(v) => {
                  const n = positive(label, whole)(v);
                  return typeof n === "string" ? n : change("Retry", retries, i, { [key]: n });
                }}
              />
            ))}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-end text-destructive"
              aria-label={`Remove retry ${i + 1}`}
              onClick={() =>
                put(
                  "Retry",
                  retries.filter((_, j) => j !== i),
                )
              }
            >
              <Trash2 /> Remove
            </Button>
          </fieldset>
        ))}
      </section>

      <section aria-label="Catch" className="grid gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Catch</h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={others.length === 0}
            onClick={() =>
              put("Catch", [...catches, { ErrorEquals: ["States.ALL"], Next: others[0], ResultPath: "$.error" }])
            }
          >
            <Plus /> Add catch
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Go to another state when it fails (after any retries), with the error saved in the result path.
        </p>
        {catches.map((c, i) => (
          <fieldset key={i} className="grid gap-2 rounded-md border p-2">
            <legend className="px-1 text-xs text-muted-foreground">Catch {i + 1}</legend>
            <CommitInput
              id={`insp-catch-${i}-errors`}
              label="Errors"
              mono
              value={errorsOf(c)}
              onCommit={(v) => {
                const e = parseErrors(v);
                return typeof e === "string" ? e : change("Catch", catches, i, { ErrorEquals: e });
              }}
            />
            <div className="grid gap-1">
              <Label htmlFor={`insp-catch-${i}-next`}>Go to</Label>
              <Select
                id={`insp-catch-${i}-next`}
                value={typeof c.Next === "string" ? c.Next : ""}
                onChange={(e) => change("Catch", catches, i, { Next: e.target.value })}
              >
                {typeof c.Next === "string" && !others.includes(c.Next) && <option value={c.Next}>{c.Next}</option>}
                {others.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </div>
            <CommitInput
              id={`insp-catch-${i}-path`}
              label="Result path"
              mono
              value={c.ResultPath === null ? "null" : typeof c.ResultPath === "string" ? c.ResultPath : ""}
              hint="Where the error goes in the input. Empty replaces the input ($)."
              onCommit={(v) => {
                const p = parsePathField(v);
                return "error" in p ? p.error : change("Catch", catches, i, { ResultPath: p.value });
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-end text-destructive"
              aria-label={`Remove catch ${i + 1}`}
              onClick={() =>
                put(
                  "Catch",
                  catches.filter((_, j) => j !== i),
                )
              }
            >
              <Trash2 /> Remove
            </Button>
          </fieldset>
        ))}
      </section>
    </div>
  );
}

// A row with fields set; undefined removes a field. Other fields of the row stay.
function withPatch(r: Row, patch: Row): Row {
  const out = { ...r };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}
