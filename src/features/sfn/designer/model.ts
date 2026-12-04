// Edits to a state machine definition as functions from text to text: add a state on a line, delete one, rename one,
// change where it goes next, set its fields. Pure (no React, no calls). Only the root diagram is edited here, and only
// what an edit names is touched: every other field, in every state, comes out as it went in (the text is re-indented).
import { START_ID } from "../diagram";
import { actionById, newTask } from "./actions";

export type Kind = "Pass" | "Wait" | "Succeed" | "Fail" | "Choice" | "Parallel" | "Map";
export const KINDS: { kind: Kind; hint: string }[] = [
  { kind: "Pass", hint: "Passes its input on, or sets a fixed result" },
  { kind: "Wait", hint: "Waits for a time" },
  { kind: "Succeed", hint: "Ends the workflow successfully" },
  { kind: "Fail", hint: "Ends the workflow with an error" },
];
// States that hold other states: a Choice with its branches, a Parallel with its own flows, a Map with the one it repeats.
export const LOGIC: { kind: Kind; hint: string }[] = [
  { kind: "Choice", hint: "Takes one way or another by conditions, like if / else" },
  { kind: "Parallel", hint: "Runs two flows side by side and waits for both" },
  { kind: "Map", hint: "Runs a flow once for each item of a list" },
];
// Succeed and Fail end the workflow: they only make sense at its end.
export const endsWorkflow = (k: string) => k === "Succeed" || k === "Fail";

// Where a new state goes: after a state (or after Start), and before the state that line leads to. Without `before` it
// goes after a state that ends the workflow.
export type InsertPoint = { after: string; before?: string; scope?: ScopePath };
// Where a flow of states lives: the keys from the definition's root down to it. [] is the machine itself;
// ["States", "P", "Branches", 0] is the first branch of the Parallel "P"; ["States", "M", "ItemProcessor"] is a Map's.
export type ScopePath = (string | number)[];
export type EditResult = { text: string; name?: string } | { error: string };

type State = Record<string, unknown> & { Type?: string };
type Def = Record<string, unknown> & { StartAt?: string; States?: Record<string, State> };

const MAX_NAME = 128;
const format = (def: Def) => JSON.stringify(def, null, 2);

type Scope = { StartAt?: string; States?: Record<string, State> } & Record<string, unknown>;

function scopeAt(def: Def, path: ScopePath): Scope | undefined {
  let at: unknown = def;
  for (const key of path) at = (at as Record<string | number, unknown> | undefined)?.[key];
  const sc = at as Scope | undefined;
  return sc && typeof sc === "object" && sc.States && typeof sc.States === "object" ? sc : undefined;
}

// Every flow in the machine: the machine itself, then the branches of each Parallel and the iterator of each Map.
function* eachScope(def: Scope, path: ScopePath = []): Generator<{ path: ScopePath; scope: Scope }> {
  yield { path, scope: def };
  for (const [name, st] of Object.entries(def.States ?? {})) {
    if (!st || typeof st !== "object") continue;
    if (Array.isArray(st.Branches))
      for (const [i, b] of (st.Branches as Scope[]).entries())
        if (b && typeof b === "object") yield* eachScope(b, [...path, "States", name, "Branches", i]);
    for (const key of ["ItemProcessor", "Iterator"]) {
      const inner = st[key] as Scope | undefined;
      if (inner && typeof inner === "object") yield* eachScope(inner, [...path, "States", name, key]);
    }
  }
}

// State names are unique across the whole machine, the branches and iterators included.
function allNames(def: Def): Set<string> {
  const out = new Set<string>();
  for (const { scope } of eachScope(def)) for (const k of Object.keys(scope.States ?? {})) out.add(k);
  return out;
}
const free = (taken: Set<string>, base: string): string => {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
};
function findScope(
  def: Def,
  name: string,
): { path: ScopePath; scope: Scope; states: Record<string, State> } | undefined {
  for (const { path, scope } of eachScope(def))
    if (scope.States && Object.hasOwn(scope.States, name)) return { path, scope, states: scope.States };
  return undefined;
}

// The state with this name wherever it is, and the names of the other states of its flow (what it can go to).
export function stateInfo(
  text: string,
  name: string,
): { state: State; siblings: string[]; path: ScopePath } | undefined {
  const def = parse(text);
  const hit = def && findScope(def, name);
  return (
    hit && { state: hit.states[name]!, siblings: Object.keys(hit.states).filter((n) => n !== name), path: hit.path }
  );
}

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
  return free(new Set(Object.keys(states)), base);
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

type Join = { Next: string } | { End: true };
const pass = (join: Join): State => ({ Type: "Pass", ...join });
const flowOf = (name: string): Scope => ({ StartAt: name, States: { [name]: pass({ End: true }) } });

// The extra states a Choice, Parallel or Map is made with, so it works at once: a Choice with a rule and a way out of
// each of two branches that rejoin; a Parallel with two flows; a Map with the flow it repeats. `join` is where the
// state itself goes on to. The states of a Parallel or Map go inside it; a Choice's go beside it.
function logic(kind: string, state: State, join: Join, taken: Set<string>): Record<string, State> {
  const beside: Record<string, State> = {};
  if (kind === "Choice") {
    delete state.Next;
    delete state.End;
    const yes = free(taken, "Then");
    taken.add(yes);
    const no = free(taken, "Else");
    taken.add(no);
    state.Choices = [{ Variable: "$.value", StringEquals: "yes", Next: yes }];
    state.Default = no;
    beside[yes] = pass(join);
    beside[no] = pass(join);
  } else if (kind === "Parallel") {
    const a = free(taken, "Branch 1");
    taken.add(a);
    const b = free(taken, "Branch 2");
    taken.add(b);
    state.Branches = [flowOf(a), flowOf(b)];
  } else if (kind === "Map") {
    const n = free(taken, "Process item");
    taken.add(n);
    state.ItemsPath = "$.items";
    state.ItemProcessor = { ProcessorConfig: { Mode: "INLINE" }, ...flowOf(n) };
  }
  return beside;
}

export function insertState(text: string, at: InsertPoint, kind: Kind | (string & {})): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const scope = scopeAt(def, at.scope ?? []);
  if (!scope) return { error: "That part of the workflow is not there any more" };
  const states = scope.States!;
  const taken = allNames(def);
  const name = free(taken, actionById(kind)?.label ?? kind);
  taken.add(name);
  const state = fresh(kind);
  let join: Join;
  let after: string | null;
  if (at.after === START_ID) {
    if (endsWorkflow(kind)) return { error: `${kind} ends the workflow: add it after the last state` };
    const first = scope.StartAt;
    join = first && states[first] ? { Next: first } : { End: true };
    scope.StartAt = name;
    after = null;
  } else {
    const from = states[at.after];
    if (!from) return { error: `There is no state “${at.after}”` };
    if (at.before !== undefined) {
      if (endsWorkflow(kind))
        return { error: `${kind} ends the workflow: add it after the last state, not in the middle` };
      if (from.Next !== at.before) return { error: "That line is not there any more" };
      join = { Next: at.before };
      from.Next = name;
    } else {
      if (from.End !== true) return { error: `“${at.after}” does not end the workflow, so there is no line to add on` };
      delete from.End;
      from.Next = name;
      join = { End: true };
    }
    after = at.after;
  }
  if (!endsWorkflow(kind)) Object.assign(state, join);
  const beside = logic(kind, state, join, taken);
  let next = withKey(states, after, name, state);
  // the states beside a Choice follow it, in the order they are listed
  let prev = name;
  for (const [k, v] of Object.entries(beside)) {
    next = withKey(next, prev, k, v);
    prev = k;
  }
  scope.States = next;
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
  const hit = findScope(def, name);
  if (!hit) return { error: `There is no state “${name}”` };
  const { scope, states } = hit;
  const target = states[name]!;
  if (Object.keys(states).length === 1) return { error: "A flow needs at least one state" };
  // a Choice with rules cannot be joined up around: its rules lead to several places
  if (target.Type === "Choice" && Array.isArray(target.Choices) && target.Choices.length > 0)
    return { error: `“${name}” has rules that go to other states: remove its rules first` };
  // a Choice branch or a catcher pointing at it cannot simply be joined up: change that first
  for (const [other, s] of Object.entries(states)) {
    if (other === name) continue;
    let viaBranch = false;
    eachTarget(s, (get) => {
      if (get() === name && !(s.Next === name)) viaBranch = true;
    });
    if (viaBranch) return { error: `“${other}” goes to “${name}” from a Choice or a catcher: change that rule first` };
  }
  // what comes after it: its Next, or a Choice's default
  const after =
    typeof target.Next === "string" ? target.Next : typeof target.Default === "string" ? target.Default : undefined;
  for (const [other, s] of Object.entries(states)) {
    if (other === name || s.Next !== name) continue;
    if (after) s.Next = after;
    else {
      delete s.Next;
      s.End = true;
    }
  }
  const rest = Object.fromEntries(Object.entries(states).filter(([k]) => k !== name));
  if (scope.StartAt === name) scope.StartAt = after && rest[after] ? after : Object.keys(rest)[0];
  scope.States = rest;
  return { text: format(def) };
}

export function renameState(text: string, from: string, to: string): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const invalid = validateStateName(to);
  if (invalid) return { error: invalid };
  const def = parse(text)!;
  const hit = findScope(def, from);
  if (!hit) return { error: `There is no state “${from}”` };
  if (to === from) return { text: format(def), name: to };
  if (allNames(def).has(to)) return { error: `There is already a state called “${to}”` };
  const { scope } = hit;
  scope.States = Object.fromEntries(Object.entries(hit.states).map(([k, v]) => [k === from ? to : k, v]));
  if (scope.StartAt === from) scope.StartAt = to;
  for (const s of Object.values(scope.States)) eachTarget(s, (get, set) => get() === from && set(to));
  return { text: format(def), name: to };
}

// Where a state goes next: another state of its flow, or null for the end of the flow.
export function setNext(text: string, name: string, next: string | null): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const hit = findScope(def, name);
  if (!hit) return { error: `There is no state “${name}”` };
  const state = hit.states[name]!;
  if (next !== null && !hit.states[next]) return { error: `There is no state “${next}”` };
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
  const hit = findScope(def, name);
  if (!hit) return { error: `There is no state “${name}”` };
  const state = hit.states[name]!;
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
  const hit = findScope(def, name);
  if (!hit) return { error: `There is no state “${name}”` };
  hit.states[name] = value as State;
  return { text: format(def), name };
}

// A Parallel's branches and a Map's iterator: add a flow to a Parallel, or take one away.
export function addBranch(text: string, name: string): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const hit = findScope(def, name);
  const state = hit?.states[name];
  if (!state || state.Type !== "Parallel") return { error: `“${name}” is not a Parallel` };
  const taken = allNames(def);
  const n = free(taken, `Branch ${(Array.isArray(state.Branches) ? state.Branches.length : 0) + 1}`);
  state.Branches = [...(Array.isArray(state.Branches) ? (state.Branches as unknown[]) : []), flowOf(n)];
  return { text: format(def), name };
}
export function removeBranch(text: string, name: string, index: number): EditResult {
  const problem = bad(text);
  if (problem) return { error: problem };
  const def = parse(text)!;
  const state = findScope(def, name)?.states[name];
  const branches = state?.Branches;
  if (!state || !Array.isArray(branches) || !branches[index]) return { error: "There is no such branch" };
  if (branches.length === 1) return { error: "A Parallel needs at least one branch: delete the state instead" };
  state.Branches = branches.filter((_, i) => i !== index);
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
