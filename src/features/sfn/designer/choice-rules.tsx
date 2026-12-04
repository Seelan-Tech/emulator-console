"use client";
import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";

import { conditionLabel } from "../diagram";
import { operatorOf, OPERATORS, parseValue, type Rule, showValue, simpleRule, withOperator } from "./choice";
import { CommitInput } from "./fields";
import { parsePathField } from "./model";

type Set = (patch: Record<string, unknown>) => string | void;

// The rules of a Choice, each one a comparison that sends the workflow to a state, and the default for when none holds.
export function ChoiceRules({ state, others, save }: { state: Record<string, unknown>; others: string[]; save: Set }) {
  const rules: Rule[] = Array.isArray(state.Choices) ? (state.Choices as Rule[]) : [];
  const put = (list: Rule[]) => save({ Choices: list });
  const change = (i: number, rule: Rule) => put(rules.map((r, j) => (j === i ? rule : r)));
  const goTo = (i: number, next: string) => change(i, { ...rules[i], Next: next });
  const options = (current: unknown) => (
    <>
      {typeof current === "string" && !others.includes(current) && <option value={current}>{current}</option>}
      {others.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </>
  );

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Rules</h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={others.length === 0}
          onClick={() => put([...rules, { Variable: "$.value", StringEquals: "", Next: others[0] }])}
        >
          <Plus /> Add rule
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The first rule that holds sends the workflow to its state. A rule on a value that is not in the input never
        holds.
      </p>
      {rules.map((rule, i) => {
        const simple = simpleRule(rule);
        const type = simple ? operatorOf(simple.op)!.type : undefined;
        return (
          <fieldset key={i} className="grid gap-2 rounded-md border p-2">
            <legend className="px-1 text-xs text-muted-foreground">Rule {i + 1}</legend>
            {simple ? (
              <>
                <CommitInput
                  id={`insp-rule-${i}-variable`}
                  label="If this value"
                  mono
                  value={simple.variable}
                  hint="A path into the input, for example $.order.total"
                  onCommit={(v) => {
                    const p = parsePathField(v);
                    if ("error" in p) return p.error;
                    if (typeof p.value !== "string") return "A rule needs a path starting with $";
                    change(i, { ...rule, Variable: p.value });
                  }}
                />
                <div className="grid gap-1">
                  <Label htmlFor={`insp-rule-${i}-op`}>Condition</Label>
                  <Select
                    id={`insp-rule-${i}-op`}
                    value={simple.op}
                    onChange={(e) => change(i, withOperator(rule, e.target.value))}
                  >
                    {OPERATORS.map((o) => (
                      <option key={o.op} value={o.op}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </div>
                {type === "boolean" ? (
                  <div className="grid gap-1">
                    <Label htmlFor={`insp-rule-${i}-value`}>Value</Label>
                    <Select
                      id={`insp-rule-${i}-value`}
                      value={String(simple.value === true)}
                      onChange={(e) => change(i, { ...rule, [simple.op]: e.target.value === "true" })}
                    >
                      <option value="true">true</option>
                      <option value="false">false</option>
                    </Select>
                  </div>
                ) : (
                  <CommitInput
                    id={`insp-rule-${i}-value`}
                    label="Value"
                    mono={type !== "string"}
                    value={showValue(simple.value)}
                    onCommit={(v) => {
                      const r = parseValue(simple.op, v);
                      return "error" in r ? r.error : change(i, { ...rule, [simple.op]: r.value });
                    }}
                  />
                )}
              </>
            ) : (
              <p className="text-sm">
                <span className="text-muted-foreground">A rule with more than one comparison: </span>
                <code className="font-mono text-xs">{conditionLabel(rule)}</code>
                <span className="block text-xs text-muted-foreground">Edit it in the Definition tab.</span>
              </p>
            )}
            <div className="grid gap-1">
              <Label htmlFor={`insp-rule-${i}-next`}>Then go to</Label>
              <Select
                id={`insp-rule-${i}-next`}
                value={typeof rule.Next === "string" ? rule.Next : ""}
                onChange={(e) => goTo(i, e.target.value)}
              >
                {options(rule.Next)}
              </Select>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-end text-destructive"
              aria-label={`Remove rule ${i + 1}`}
              onClick={() => put(rules.filter((_, j) => j !== i))}
            >
              <Trash2 /> Remove
            </Button>
          </fieldset>
        );
      })}
      <div className="grid gap-1">
        <Label htmlFor="insp-default">Otherwise go to</Label>
        <Select
          id="insp-default"
          value={typeof state.Default === "string" ? state.Default : ""}
          onChange={(e) => save({ Default: e.target.value || undefined })}
        >
          <option value="">Nowhere: the workflow fails</option>
          {options(state.Default)}
        </Select>
      </div>
    </div>
  );
}
