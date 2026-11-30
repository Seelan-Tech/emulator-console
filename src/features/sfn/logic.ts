// Step Functions: names, state machine definitions and the role a machine runs as. Pure (no calls, no React).

export const STATES_SERVICE = "states.amazonaws.com";

// The trust policy a role needs for Step Functions to use it. Without it a Task state fails with "not authorized to
// assume the provided role" (the emulator checks this, as AWS does).
export const STATES_TRUST_POLICY = JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Service: STATES_SERVICE }, Action: "sts:AssumeRole" }],
});

// A state machine or execution name: 1 to 80 characters, none of whitespace, < > { } [ ] ? * " # % \ ^ | ~ ` $ & , ; : /
// or a control character.
const BAD_NAME_CHARS = /[\s<>{}[\]?*"#%\\^|~`$&,;:/]/u;
const isControl = (c: string) => {
  const n = c.charCodeAt(0);
  return n <= 0x1f || (n >= 0x7f && n <= 0x9f);
};
export function validateName(name: string, what = "A state machine name"): string | null {
  if (!name) return `${what} is required`;
  if (name.length > 80) return `${what} is 80 characters at most`;
  const bad = BAD_NAME_CHARS.exec(name)?.[0] ?? [...name].find(isControl);
  if (bad) return `${what} cannot contain ${bad.trim() ? `“${bad}”` : "spaces or control characters"}`;
  return null;
}

export const roleName = (arn: string) => arn.split("/").pop() ?? arn;

// What a Task state needs the role to be allowed, or it fails with "is not authorized to perform: …" (the emulator checks
// the role's policies, as AWS does). A policy with these on any resource is what the Create a role button attaches:
// enough for Lambda, SQS, SNS, DynamoDB, EventBridge and nested executions, and easy to narrow later.
export const ROLE_POLICY_NAME = "task-integrations";
export const ROLE_TASK_POLICY = JSON.stringify({
  Version: "2012-10-17",
  Statement: [
    {
      Effect: "Allow",
      Action: [
        "lambda:InvokeFunction",
        "sqs:SendMessage",
        "sns:Publish",
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "events:PutEvents",
        "states:StartExecution",
      ],
      Resource: "*",
    },
  ],
});

// ---- the role --------------------------------------------------------------------------------------------------

// Does a role's trust policy let Step Functions assume it? GetRole and ListRoles return the document URL-encoded.
// undefined when there is no readable document: the caller says "could not check", not "cannot".
export function trustsStates(document: string | undefined): boolean | undefined {
  if (!document) return undefined;
  let doc: unknown;
  try {
    doc = JSON.parse(document.trimStart().startsWith("%") ? decodeURIComponent(document) : document);
  } catch {
    return undefined;
  }
  const statements = (doc as { Statement?: unknown } | null)?.Statement;
  const list = Array.isArray(statements) ? statements : statements ? [statements] : [];
  const many = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(String);
  return list.some((s: { Effect?: string; Principal?: unknown }) => {
    if (s?.Effect !== "Allow") return false;
    if (s.Principal === "*") return true;
    const p = s.Principal as { Service?: unknown; AWS?: unknown } | undefined;
    return many(p?.Service).some((v) => v === STATES_SERVICE) || many(p?.AWS).some((v) => v === "*");
  });
}

// ---- the definition --------------------------------------------------------------------------------------------

type State = Record<string, unknown> & { Type?: string };
type Scope = { StartAt?: unknown; States?: unknown };
export type Issue = { level: "error" | "warning"; message: string };

const STATE_TYPES = ["Task", "Pass", "Wait", "Choice", "Succeed", "Fail", "Parallel", "Map"];

const asScope = (v: unknown): Scope | undefined => (v && typeof v === "object" ? v : undefined);

// The scopes inside a state: a Parallel's branches and a Map's iterator, each with its own StartAt and States.
function nested(state: State): { label: string; scope: Scope }[] {
  const out: { label: string; scope: Scope }[] = [];
  if (Array.isArray(state.Branches))
    state.Branches.forEach((b, i) => {
      const scope = asScope(b);
      if (scope) out.push({ label: `branch ${i + 1}`, scope });
    });
  const inner = asScope(state.ItemProcessor) ?? asScope(state.Iterator);
  if (inner) out.push({ label: "iterator", scope: inner });
  return out;
}

// Where a state can go next.
function nextOf(state: State): string[] {
  const names: unknown[] = [state.Next, state.Default];
  if (Array.isArray(state.Choices)) for (const c of state.Choices) names.push((c as { Next?: unknown })?.Next);
  if (Array.isArray(state.Catch)) for (const c of state.Catch) names.push((c as { Next?: unknown })?.Next);
  return names.filter((n): n is string => typeof n === "string");
}

function checkScope(scope: Scope, where: string, issues: Issue[]) {
  const at = where ? ` (${where})` : "";
  const err = (message: string) => issues.push({ level: "error", message: `${message}${at}` });
  const states =
    scope.States && typeof scope.States === "object" && !Array.isArray(scope.States)
      ? (scope.States as Record<string, State>)
      : undefined;
  if (typeof scope.StartAt !== "string" || !scope.StartAt) err("StartAt is missing");
  if (!states || Object.keys(states).length === 0) return err("States is missing or empty");
  if (typeof scope.StartAt === "string" && scope.StartAt && !states[scope.StartAt])
    err(`StartAt names “${scope.StartAt}”, which is not a state`);

  for (const [name, state] of Object.entries(states)) {
    if (!state || typeof state !== "object" || !STATE_TYPES.includes(String(state.Type))) {
      err(`State “${name}” has no valid Type`);
      continue;
    }
    for (const next of nextOf(state)) if (!states[next]) err(`State “${name}” goes to “${next}”, which is not a state`);
    const ends = ["Succeed", "Fail", "Choice"].includes(state.Type!) || state.End === true;
    if (!ends && typeof state.Next !== "string") err(`State “${name}” has no Next and is not an end state`);
    for (const n of nested(state)) checkScope(n.scope, `${n.label} of “${name}”${where ? `, ${where}` : ""}`, issues);
  }

  // states nothing leads to are dead weight (Step Functions rejects them too)
  if (typeof scope.StartAt === "string" && states[scope.StartAt]) {
    const seen = new Set<string>();
    const todo = [scope.StartAt];
    while (todo.length) {
      const n = todo.pop()!;
      if (seen.has(n) || !states[n]) continue;
      seen.add(n);
      todo.push(...nextOf(states[n]));
    }
    for (const name of Object.keys(states))
      if (!seen.has(name)) issues.push({ level: "warning", message: `State “${name}” is not reachable${at}` });
  }
}

// What is wrong with a definition, read without calling the emulator. The emulator is the final judge: these are
// the mistakes that are cheap to catch and slow to find from an execution that fails.
export function checkDefinition(text: string): Issue[] {
  let def: unknown;
  try {
    def = JSON.parse(text);
  } catch (e) {
    return [{ level: "error", message: `Not valid JSON: ${(e as Error).message}` }];
  }
  if (!def || typeof def !== "object" || Array.isArray(def))
    return [{ level: "error", message: "A definition is a JSON object" }];
  const issues: Issue[] = [];
  checkScope(def, "", issues);
  return issues;
}

export type TaskTarget = {
  state: string;
  kind: "lambda" | "sqs" | "sns" | "dynamodb" | "other";
  target?: string; // an ARN, a queue URL or a table name; unknown when the state takes it from its input
};

const direct = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

// The Task states of a definition and what each one calls.
export function taskTargets(text: string): TaskTarget[] {
  let def: unknown;
  try {
    def = JSON.parse(text);
  } catch {
    return [];
  }
  const out: TaskTarget[] = [];
  const walk = (scope: Scope) => {
    const states = scope.States as Record<string, State> | undefined;
    if (!states || typeof states !== "object") return;
    for (const [name, state] of Object.entries(states)) {
      if (!state || typeof state !== "object") continue;
      if (state.Type === "Task") {
        const resource = typeof state.Resource === "string" ? state.Resource : "";
        const p = (state.Parameters ?? {}) as Record<string, unknown>;
        if (resource.startsWith("arn:aws:lambda:")) out.push({ state: name, kind: "lambda", target: resource });
        else if (resource.includes(":lambda:invoke"))
          out.push({ state: name, kind: "lambda", target: direct(p.FunctionName) });
        else if (resource.includes(":sqs:")) out.push({ state: name, kind: "sqs", target: direct(p.QueueUrl) });
        else if (resource.includes(":sns:")) out.push({ state: name, kind: "sns", target: direct(p.TopicArn) });
        else if (resource.includes(":dynamodb:"))
          out.push({ state: name, kind: "dynamodb", target: direct(p.TableName) });
        else out.push({ state: name, kind: "other" });
      }
      for (const n of nested(state)) walk(n.scope);
    }
  };
  if (def && typeof def === "object") walk(def);
  return out;
}

// What to say before an execution starts: the cheap checks, and whether the role can be assumed. None of it blocks:
// the emulator decides.
export function startWarnings(o: { definition: string; roleTrust: boolean | undefined; role?: string }): string[] {
  const out = checkDefinition(o.definition)
    .filter((i) => i.level === "error")
    .map((i) => i.message);
  const tasks = taskTargets(o.definition);
  if (tasks.length && o.roleTrust === false)
    out.push(
      `The role ${o.role ? `“${roleName(o.role)}” ` : ""}cannot be assumed by ${STATES_SERVICE}, so ${
        tasks.length === 1 ? "the Task state" : "the Task states"
      } (${tasks.map((t) => t.state).join(", ")}) will fail with “not authorized to assume the provided role”`,
    );
  return out;
}

export type Template = { id: string; label: string; definition: object };
export const TEMPLATES: Template[] = [
  {
    id: "pass",
    label: "Pass and succeed",
    definition: {
      Comment: "Passes its input through and finishes",
      StartAt: "Hello",
      States: { Hello: { Type: "Pass", Result: { greeting: "hello" }, Next: "Done" }, Done: { Type: "Succeed" } },
    },
  },
  {
    id: "choice",
    label: "Wait, then choose",
    definition: {
      StartAt: "Wait",
      States: {
        Wait: { Type: "Wait", Seconds: 2, Next: "Choose" },
        Choose: {
          Type: "Choice",
          Choices: [{ Variable: "$.ok", BooleanEquals: true, Next: "Done" }],
          Default: "Failed",
        },
        Done: { Type: "Succeed" },
        Failed: { Type: "Fail", Error: "NotOk", Cause: "The input had no ok: true" },
      },
    },
  },
  {
    id: "lambda",
    label: "Invoke a Lambda function",
    definition: {
      StartAt: "Invoke",
      States: {
        Invoke: {
          Type: "Task",
          Resource: "arn:aws:states:::lambda:invoke",
          Parameters: { FunctionName: "my-function", "Payload.$": "$" },
          End: true,
        },
      },
    },
  },
  {
    id: "sqs",
    label: "Send a message to a queue",
    definition: {
      StartAt: "Send",
      States: {
        Send: {
          Type: "Task",
          Resource: "arn:aws:states:::sqs:sendMessage",
          Parameters: { QueueUrl: "http://localhost/000000000000/my-queue", "MessageBody.$": "States.JsonToString($)" },
          End: true,
        },
      },
    },
  },
];

// An input to start an execution with: what the first choice of each top-level Choice state reads, set to a value that
// makes that choice true. `{}` when nothing is read. (A starting point to edit, not a promise about the rest.)
export function suggestInput(text: string): string {
  let def: { States?: Record<string, State> } | null;
  try {
    def = JSON.parse(text) as typeof def;
  } catch {
    return "{}";
  }
  const input: Record<string, unknown> = {};
  const set = (path: string, value: unknown) => {
    const parts = /^\$\.([\w-]+(?:\.[\w-]+)*)$/.exec(path)?.[1]?.split(".");
    if (!parts) return;
    let cur = input;
    for (const part of parts.slice(0, -1)) {
      const next = cur[part];
      cur = typeof next === "object" && next !== null ? (next as Record<string, unknown>) : (cur[part] = {});
    }
    cur[parts[parts.length - 1]!] ??= value;
  };
  const value = (rule: Record<string, unknown>): unknown => {
    const op =
      Object.keys(rule).find((k) => /^(String|Numeric|Boolean|Timestamp)/.test(k)) ??
      (rule.IsPresent !== undefined ? "IsPresent" : "");
    const v = rule[op];
    if (op === "IsPresent") return true;
    if (typeof v === "number")
      return /GreaterThan(?!Equals)/.test(op) ? v + 1 : /LessThan(?!Equals)/.test(op) ? v - 1 : v;
    return v ?? "";
  };
  const visit = (rule: unknown) => {
    if (!rule || typeof rule !== "object") return;
    const r = rule as Record<string, unknown>;
    if (Array.isArray(r.And)) return void (r.And as unknown[]).forEach(visit);
    if (typeof r.Variable === "string") set(r.Variable, value(r));
  };
  for (const state of Object.values(def?.States ?? {}))
    if (state && state.Type === "Choice" && Array.isArray(state.Choices)) visit(state.Choices[0]);
  return Object.keys(input).length ? JSON.stringify(input, null, 2) : "{}";
}

export const pretty = (definition: object) => JSON.stringify(definition, null, 2);

// A status as a badge colour.
export function statusVariant(
  status: string | undefined,
): "success" | "destructive" | "warning" | "outline" | "default" {
  switch (status) {
    case "SUCCEEDED":
      return "success";
    case "FAILED":
      return "destructive";
    case "TIMED_OUT":
    case "ABORTED":
    case "PENDING_REDRIVE":
      return "warning";
    case "RUNNING":
      return "default";
    default:
      return "outline";
  }
}
