// Edits to a state machine definition as functions from text to text: add a state on a line, delete one, rename one,
// change where it goes next, set its fields. Pure (no React, no calls). Only the root diagram is edited here, and only
// what an edit names is touched: every other field, in every state, comes out as it went in (the text is re-indented).
import { START_ID } from "../diagram";
import { actionById, newTask } from "./actions";

export type Kind = "Pass" | "Wait" | "Succeed" | "Fail";
export const KINDS: { kind: Kind; hint: string }[] = [
  { kind: "Pass", hint: "Passes its input on, or sets a fixed result" },
  { kind: "Wait", hint: "Waits for a time" },
  { kind: "Succeed", hint: "Ends the workflow successfully" },
  { kind: "Fail", hint: "Ends the workflow with an error" },
];
// Succeed and Fail end the workflow: they only make sense at its end.
export const endsWorkflow = (k: string) => k === "Succeed" || k === "Fail";

// Where a new state goes: after a state (or after Start), and before the state that line leads to. Without `before` it
// goes after a state that ends the workflow.
export type InsertPoint = { after: string; before?: string };
export type EditResult = { text: string; name?: string } | { error: string };

type State = Record<string, unknown> & { Type?: string };
type Def = Record<string, unknown> & { StartAt?: string; States?: Record<string, State> };

const MAX_NAME = 128;
const format = (def: Def) => JSON.stringify(def, null, 2);

function parse(text: string): Def | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) && (v as Def).States && typeof (v as Def).States === "object"
      ? (v as Def)
      : undefined;
  } catch {
    return undefined;
  }
}
const bad = (text: string) =>
  parse(text) ? undefined : "The definition is not a state machine yet: fix it in the Code view";

export function uniqueName(states: Record<string, unknown>, base: string): string {
  if (!(base in states)) return base;
  for (let n = 2; ; n++) if (!(`${base} ${n}` in states)) return `${base} ${n}`;
}

export function validateStateName(name: string): string | null {
  if (!name.trim()) return "A state needs a name";
  if (name !== name.trim()) return "A state name cannot start or end with a space";
  if (name.length > MAX_NAME) return `A state name is ${MAX_NAME} characters at most`;
  return null;
}

// The states with one inserted right after `afterKey` (at the start when null), so the text reads in flow order.
function withKey(states: Record<string, State>, afterKey: string | null, key: string, value: State) {
  const out: Record<string, State> = {};
  if (afterKey === null) out[key] = value;
  for (const [k, v] of Object.entries(states)) {
    out[k] = v;
    if (k === afterKey) out[key] = value;
  }
  return out;
}

// A new state: one of the flow kinds, or the id of an action (a Task that calls a service).
const fresh = (kind: string): State => {
  const action = actionById(kind);
  if (action) return newTask(action);
  return kind === "Wait" ? { Type: "Wait", Seconds: 5 } : { Type: kind };
};

export function insertState(text: string, at: InsertPoint, kind: Kind | (string & {})): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const states = def.States!;
  const name = uniqueName(states, actionById(kind)?.label ?? kind);
  const state = fresh(kind);
  let after: string | null;
  if (at.after === START_ID) {
    if (endsWorkflow(kind)) return { error: `${kind} ends the workflow: add it after the last state` };
    const first = def.StartAt;
    if (first && states[first]) state.Next = first;
    else state.End = true;
    def.StartAt = name;
    after = null;
  } else {
    const from = states[at.after];
    if (!from) return { error: `There is no state “${at.after}”` };
    if (at.before !== undefined) {
      if (endsWorkflow(kind))
        return { error: `${kind} ends the workflow: add it after the last state, not in the middle` };
      if (from.Next !== at.before) return { error: "That line is not there any more" };
      state.Next = at.before;
      from.Next = name;
    } else {
      if (from.End !== true) return { error: `“${at.after}” does not end the workflow, so there is no line to add on` };
      delete from.End;
      from.Next = name;
      if (!endsWorkflow(kind)) state.End = true;
    }
    after = at.after;
  }
  def.States = withKey(states, after, name, state);
  return { text: format(def), name };
}

// Every place a state name is used as a target: Next, Default, a choice's Next, a catcher's Next.
function eachTarget(state: State, fn: (get: () => unknown, set: (to: string) => void) => void) {
  fn(
    () => state.Next,
    (to) => (state.Next = to),
  );
  fn(
    () => state.Default,
    (to) => (state.Default = to),
  );
  for (const key of ["Choices", "Catch"] as const) {
    const list = state[key];
    if (!Array.isArray(list)) continue;
    for (const item of list as Record<string, unknown>[])
      fn(
        () => item?.Next,
        (to) => {
          if (item) item.Next = to;
        },
      );
  }
}

export function deleteState(text: string, name: string): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const states = def.States!;
  const target = states[name];
  if (!target) return { error: `There is no state “${name}”` };
  if (Object.keys(states).length === 1) return { error: "A state machine needs at least one state" };
  // a Choice branch or a catcher pointing at it cannot simply be joined up: leave that to the Code view
  for (const [other, s] of Object.entries(states)) {
    if (other === name) continue;
    let viaBranch = false;
    eachTarget(s, (get) => {
      if (get() === name && !(s.Next === name)) viaBranch = true;
    });
    if (viaBranch)
      return { error: `“${other}” goes to “${name}” from a Choice or a catcher: change that in the Code view first` };
  }
  const next = typeof target.Next === "string" ? target.Next : undefined;
  for (const [other, s] of Object.entries(states)) {
    if (other === name || s.Next !== name) continue;
    if (next) s.Next = next;
    else {
      delete s.Next;
      s.End = true;
    }
  }
  const rest = Object.fromEntries(Object.entries(states).filter(([k]) => k !== name));
  if (def.StartAt === name) def.StartAt = next && rest[next] ? next : Object.keys(rest)[0];
  def.States = rest;
  return { text: format(def) };
}

export function renameState(text: string, from: string, to: string): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const invalid = validateStateName(to);
  if (invalid) return { error: invalid };
  const def = parse(text)!;
  const states = def.States!;
  if (!states[from]) return { error: `There is no state “${from}”` };
  if (to === from) return { text: format(def), name: to };
  if (states[to]) return { error: `There is already a state called “${to}”` };
  def.States = Object.fromEntries(Object.entries(states).map(([k, v]) => [k === from ? to : k, v]));
  if (def.StartAt === from) def.StartAt = to;
  for (const s of Object.values(def.States)) eachTarget(s, (get, set) => get() === from && set(to));
  return { text: format(def), name: to };
}

// Where a state goes next: another state, or null for the end of the workflow.
export function setNext(text: string, name: string, next: string | null): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const state = def.States![name];
  if (!state) return { error: `There is no state “${name}”` };
  if (next !== null && !def.States![next]) return { error: `There is no state “${next}”` };
  if (next === null) {
    delete state.Next;
    state.End = true;
  } else {
    delete state.End;
    state.Next = next;
  }
  return { text: format(def), name };
}

// Sets fields of a state; a value of undefined removes the field.
export function updateState(text: string, name: string, patch: Record<string, unknown>): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const state = def.States![name];
  if (!state) return { error: `There is no state “${name}”` };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete state[k];
    else state[k] = v;
  }
  return { text: format(def), name };
}

// Replaces a whole state with the JSON given: the way to set anything the forms do not cover.
export function replaceState(text: string, name: string, json: string): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (e) {
    return { error: `Not valid JSON: ${(e as Error).message}` };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A state is a JSON object" };
  if (typeof (value as State).Type !== "string") return { error: "A state needs a Type" };
  const def = parse(text)!;
  if (!def.States![name]) return { error: `There is no state “${name}”` };
  def.States![name] = value as State;
  return { text: format(def), name };
}

// ---- what a state's form offers ----------------------------------------------------------------------------------

// The fields every state shares, and which kinds of state take them.
export const PATH_FIELDS = {
  InputPath: ["Task", "Pass", "Wait", "Choice", "Succeed", "Parallel", "Map"],
  OutputPath: ["Task", "Pass", "Wait", "Choice", "Succeed", "Parallel", "Map"],
  ResultPath: ["Task", "Pass", "Parallel", "Map"],
} as const;
export const JSON_FIELDS = {
  Parameters: ["Task", "Pass", "Parallel", "Map"],
  ResultSelector: ["Task", "Parallel", "Map"],
} as const;
// A state that goes on to another one (the others end the workflow, or choose).
export const HAS_NEXT = ["Task", "Pass", "Wait", "Parallel", "Map"];

// A machine (or state) in JSONata mode uses Arguments and Output, not these path fields: its states are edited as JSON.
export function usesJsonata(text: string, name?: string): boolean {
  const def = parse(text);
  if (!def) return false;
  if (def.QueryLanguage === "JSONata") return true;
  return !!name && def.States![name]?.QueryLanguage === "JSONata";
}

// A JSONPath field: empty clears it, `null` is JSON null (discard), anything else must be a path.
export function parsePathField(input: string): { value: string | null | undefined } | { error: string } {
  const t = input.trim();
  if (!t) return { value: undefined };
  if (t === "null") return { value: null };
  if (!/^\$(\.|\[|$)/.test(t)) return { error: "A path starts with $ (for example $.order.id), or is null to discard" };
  return { value: t };
}
