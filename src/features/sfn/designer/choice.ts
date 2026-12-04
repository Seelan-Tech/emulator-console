// The rules of a Choice state as simple comparisons: a path, an operator and a value. Pure (no React, no calls). A rule
// that is more than that (And, Or, Not, a comparison against another path) is not simple: the form shows it, lets you
// change where it goes, and leaves the rest to the Definition tab.

export type ValueType = "string" | "number" | "boolean" | "timestamp";
export const OPERATORS: { op: string; label: string; type: ValueType }[] = [
  { op: "StringEquals", label: "is equal to (text)", type: "string" },
  { op: "StringMatches", label: "matches (text, * is any)", type: "string" },
  { op: "StringLessThan", label: "is before (text)", type: "string" },
  { op: "StringGreaterThan", label: "is after (text)", type: "string" },
  { op: "NumericEquals", label: "equals (number)", type: "number" },
  { op: "NumericLessThan", label: "is less than", type: "number" },
  { op: "NumericLessThanEquals", label: "is at most", type: "number" },
  { op: "NumericGreaterThan", label: "is greater than", type: "number" },
  { op: "NumericGreaterThanEquals", label: "is at least", type: "number" },
  { op: "BooleanEquals", label: "is (true or false)", type: "boolean" },
  { op: "TimestampEquals", label: "is the time", type: "timestamp" },
  { op: "TimestampLessThan", label: "is before the time", type: "timestamp" },
  { op: "TimestampGreaterThan", label: "is after the time", type: "timestamp" },
  { op: "IsPresent", label: "is present (true) or missing (false)", type: "boolean" },
  { op: "IsNull", label: "is null (true) or not (false)", type: "boolean" },
];
export const operatorOf = (op: string) => OPERATORS.find((o) => o.op === op);

const INITIAL: Record<ValueType, unknown> = {
  string: "",
  number: 0,
  boolean: true,
  timestamp: "2030-01-01T00:00:00Z",
};

export type Rule = Record<string, unknown>;
export type Simple = { variable: string; op: string; value: unknown };

// The path, operator and value of a rule that is just one comparison; undefined for anything else.
export function simpleRule(rule: Rule): Simple | undefined {
  if (typeof rule.Variable !== "string") return undefined;
  const others = Object.keys(rule).filter((k) => k !== "Variable" && k !== "Next" && k !== "Comment");
  const [op, ...more] = others;
  if (!op || more.length > 0 || !operatorOf(op)) return undefined;
  return { variable: rule.Variable, op, value: rule[op] };
}

// The rule with another operator: the old comparison goes, the new one starts with a value that fits it (the old value
// is kept when its type fits).
export function withOperator(rule: Rule, op: string): Rule {
  const old = simpleRule(rule);
  const type = operatorOf(op)!.type;
  const fits = old && operatorOf(old.op)!.type === type;
  const out: Rule = {};
  for (const [k, v] of Object.entries(rule)) {
    if (k === old?.op) out[op] = fits ? v : INITIAL[type];
    else out[k] = v;
  }
  if (!(op in out)) out[op] = INITIAL[type];
  return out;
}

// What was typed for a comparison, as the value the rule holds, or what is wrong with it.
export function parseValue(op: string, text: string): { value: unknown } | { error: string } {
  const type = operatorOf(op)?.type ?? "string";
  const t = text.trim();
  if (type === "number") {
    if (!t || !Number.isFinite(Number(t))) return { error: "A number is needed here, for example 10 or 2.5" };
    return { value: Number(t) };
  }
  if (type === "boolean") return t === "true" || t === "false" ? { value: t === "true" } : { error: "true or false" };
  if (type === "timestamp")
    return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(t)
      ? { value: t }
      : { error: "A timestamp looks like 2030-01-01T00:00:00Z" };
  return { value: text };
}

export const showValue = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
