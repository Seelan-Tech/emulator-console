// A state machine definition as boxes and arrows, and which of them an execution went through. Pure (no calls, no React).
import type { StateRun } from "./history";

export type DNode = {
  id: string;
  label: string;
  kind: string; // a state's Type, or "Start"
  detail?: string; // what a Task calls, how long a Wait waits…
  end?: boolean; // a state that ends the workflow with End: true
  service?: string; // the console service a Task calls (lambda, sqs…), for its icon
};
export type DEdge = {
  id: string;
  from: string;
  to: string;
  kind: "next" | "choice" | "default" | "catch" | "start";
  label?: string;
};
// `scope` is where the flow lives in the definition: the keys from its root ([] for the machine itself).
export type Diagram = { title: string; nodes: DNode[]; edges: DEdge[]; startAt: string; scope: (string | number)[] };

type State = Record<string, unknown> & { Type?: string };
type Scope = { StartAt?: unknown; States?: unknown };
export const START_ID = "__start";

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const SYMBOL: Record<string, string> = {
  Equals: "=",
  LessThan: "<",
  GreaterThan: ">",
  LessThanEquals: "≤",
  GreaterThanEquals: "≥",
};

// A choice rule in a few characters: `$.x = 1`, `$.name matches a*`, `not …`.
export function conditionLabel(rule: unknown): string {
  if (!rule || typeof rule !== "object") return "when";
  const r = rule as Record<string, unknown>;
  for (const k of ["And", "Or"] as const)
    if (Array.isArray(r[k])) return (r[k] as unknown[]).map(conditionLabel).join(k === "And" ? " and " : " or ");
  if (r.Not) return `not ${conditionLabel(r.Not)}`;
  const variable = str(r.Variable) ?? "";
  const op = Object.keys(r).find((k) => k !== "Variable" && k !== "Next" && k !== "Comment");
  if (!op) return variable || "when";
  const value = r[op];
  const kind = /^(String|Numeric|Boolean|Timestamp)/.exec(op)?.[0] ?? "";
  const rest = op.slice(kind.length);
  const shown = typeof value === "string" ? value : JSON.stringify(value);
  const body = SYMBOL[rest] ? `${variable} ${SYMBOL[rest]} ${shown}` : `${variable} ${rest || op} ${shown}`;
  return body.trim();
}

const INTEGRATION_SERVICE: Record<string, string> = {
  lambda: "lambda",
  sqs: "sqs",
  sns: "sns",
  dynamodb: "dynamodb",
  events: "eventbridge",
  states: "sfn",
};
// The service a Task calls, from its Resource: a service integration (arn:aws:states:::sqs:sendMessage) or a function ARN.
function serviceOf(state: State): string | undefined {
  if (state.Type !== "Task") return undefined;
  const resource = str(state.Resource) ?? "";
  if (/^arn:aws:lambda:/.test(resource)) return "lambda";
  const m = /^arn:aws:states:::([a-z0-9]+):/.exec(resource);
  return m ? INTEGRATION_SERVICE[m[1]!] : undefined;
}

function detailOf(state: State): string | undefined {
  switch (state.Type) {
    case "Task": {
      const resource = str(state.Resource) ?? "";
      const arn = /^arn:aws:lambda:[^:]*:[^:]*:function:([^:]+)/.exec(resource);
      if (arn) return arn[1];
      const integration = /^arn:aws:states:::(.+)$/.exec(resource);
      return (integration?.[1] ?? resource).replace(/:$/, "").replace(/\.(sync|waitForTaskToken).*$/, "");
    }
    case "Wait":
      return typeof state.Seconds === "number"
        ? `${state.Seconds} s`
        : state.SecondsPath !== undefined
          ? "from the input"
          : state.Timestamp !== undefined
            ? "until a time"
            : undefined;
    case "Choice":
      return Array.isArray(state.Choices) ? `${state.Choices.length} choices` : undefined;
    case "Parallel":
      return Array.isArray(state.Branches) ? `${state.Branches.length} branches` : undefined;
    case "Map":
      return "iterator";
    case "Fail":
      return str(state.Error);
    default:
      return undefined;
  }
}

function build(scope: Scope, title: string, out: Diagram[], path: (string | number)[] = []) {
  const states =
    scope.States && typeof scope.States === "object" && !Array.isArray(scope.States)
      ? (scope.States as Record<string, State>)
      : {};
  const startAt = str(scope.StartAt) ?? "";
  const d: Diagram = {
    title,
    nodes: [{ id: START_ID, label: "Start", kind: "Start" }],
    edges: [],
    startAt,
    scope: path,
  };
  out.push(d);
  if (states[startAt]) d.edges.push({ id: `start>${startAt}`, from: START_ID, to: startAt, kind: "start" });
  const edge = (from: string, to: string | undefined, kind: DEdge["kind"], label?: string) => {
    if (to && states[to]) d.edges.push({ id: `${from}>${to}:${kind}:${d.edges.length}`, from, to, kind, label });
  };
  for (const [name, state] of Object.entries(states)) {
    if (!state || typeof state !== "object") continue;
    d.nodes.push({
      id: name,
      label: name,
      kind: String(state.Type ?? "?"),
      detail: detailOf(state),
      ...(serviceOf(state) ? { service: serviceOf(state) } : {}),
      ...(state.End === true ? { end: true } : {}),
    });
    edge(name, str(state.Next), "next");
    if (Array.isArray(state.Choices))
      for (const c of state.Choices)
        edge(name, str((c as { Next?: unknown })?.Next), "choice", clip(conditionLabel(c), 26));
    edge(name, str(state.Default), "default", "default");
    if (Array.isArray(state.Catch))
      for (const c of state.Catch as { Next?: unknown; ErrorEquals?: unknown }[]) {
        const errors = Array.isArray(c?.ErrorEquals) ? (c.ErrorEquals as string[]).join(", ") : "";
        edge(name, str(c?.Next), "catch", clip(errors ? `catch ${errors}` : "catch", 26));
      }
  }
  // a Parallel's branches and a Map's iterator are drawn as diagrams of their own, under the one that holds them
  for (const [name, state] of Object.entries(states)) {
    if (!state || typeof state !== "object") continue;
    if (Array.isArray(state.Branches))
      state.Branches.forEach((b, i) => {
        if (b && typeof b === "object")
          build(b as Scope, `Branch ${i + 1} of “${name}”`, out, [...path, "States", name, "Branches", i]);
      });
    const key = state.ItemProcessor ? "ItemProcessor" : "Iterator";
    const inner = state[key];
    if (inner && typeof inner === "object") build(inner, `Iterator of “${name}”`, out, [...path, "States", name, key]);
  }
}

// The root diagram first, then one per branch or iterator. undefined when the text is not a definition.
export function buildDiagrams(text: string): Diagram[] | undefined {
  let def: unknown;
  try {
    def = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!def || typeof def !== "object" || Array.isArray(def)) return undefined;
  const out: Diagram[] = [];
  build(def, "State machine", out);
  return out;
}

// The definition of one state by its name: the first one in the machine, a Parallel's branches and a Map's iterator included.
export function stateDefinition(text: string, name: string): unknown {
  let def: unknown;
  try {
    def = JSON.parse(text);
  } catch {
    return undefined;
  }
  const find = (scope: unknown): unknown => {
    const states = (scope as Scope | null)?.States;
    if (!states || typeof states !== "object") return undefined;
    const map = states as Record<string, State>;
    if (map[name] !== undefined) return map[name];
    for (const state of Object.values(map)) {
      if (!state || typeof state !== "object") continue;
      const branches: unknown[] = Array.isArray(state.Branches) ? (state.Branches as unknown[]) : [];
      const inner = [...branches, state.ItemProcessor, state.Iterator];
      for (const s of inner) {
        const hit = find(s);
        if (hit !== undefined) return hit;
      }
    }
    return undefined;
  };
  return find(def);
}

export type RunStatus = StateRun["status"];
export type Path = { status: Map<string, RunStatus>; taken: Set<string>; visited: boolean };

// What an execution did in one diagram: the status of each state it entered, and the lines it followed (a state
// entered straight after another one in the same diagram). Inside a Parallel the order across branches is not a line,
// so only the runs of this diagram's own states are looked at.
export function pathThrough(d: Diagram, runs: Pick<StateRun, "name" | "status">[]): Path {
  const names = new Set(d.nodes.map((n) => n.id));
  const mine = runs.filter((r) => names.has(r.name));
  const status = new Map<string, RunStatus>();
  for (const r of mine) status.set(r.name, r.status);
  const taken = new Set<string>();
  const follows = (from: string, to: string) => mine.some((r, i) => r.name === from && mine[i + 1]?.name === to);
  for (const e of d.edges) {
    if (e.kind === "start" ? mine[0]?.name === e.to : follows(e.from, e.to)) taken.add(e.id);
  }
  return { status, taken, visited: mine.length > 0 };
}
