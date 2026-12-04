// The actions of the Designer: Task states that call a service, as the AWS console's Actions list offers them. Pure (no
// React, no calls). An action is a Task state whose Resource is a service integration; the form edits the one resource
// it is about and any JSON the call takes, and leaves the rest of Parameters alone.

export type PickerKind = "lambda" | "queue" | "topic" | "table" | "machine";
export type ActionField =
  | { key: string; label: string; pick: PickerKind; hint?: string }
  | { key: string; label: string; json: true; hint?: string };

export type Action = {
  id: string;
  label: string;
  service: string;
  /** The id of the service in the console (its icon in the side bar, so an action looks like the screen it belongs to). */
  serviceId: string;
  hint: string;
  resource: string;
  /** The IAM action the state machine's role needs to make the call. */
  iam: string;
  fields: ActionField[];
  /** What a new state of this action starts with (besides Type and Resource). */
  initial: { Parameters: Record<string, unknown>; OutputPath?: string };
};

export const ACTIONS: Action[] = [
  {
    id: "lambda-invoke",
    label: "Invoke function",
    service: "Lambda",
    serviceId: "lambda",
    hint: "Runs a Lambda function and waits for its result",
    resource: "arn:aws:states:::lambda:invoke",
    iam: "lambda:InvokeFunction",
    fields: [{ key: "FunctionName", label: "Function", pick: "lambda" }],
    initial: { Parameters: { FunctionName: "", "Payload.$": "$" }, OutputPath: "$.Payload" },
  },
  {
    id: "sqs-send",
    label: "Send message",
    service: "SQS",
    serviceId: "sqs",
    hint: "Puts a message on a queue",
    resource: "arn:aws:states:::sqs:sendMessage",
    iam: "sqs:SendMessage",
    fields: [{ key: "QueueUrl", label: "Queue", pick: "queue" }],
    initial: { Parameters: { QueueUrl: "", "MessageBody.$": "$" } },
  },
  {
    id: "sns-publish",
    label: "Publish message",
    service: "SNS",
    serviceId: "sns",
    hint: "Publishes a message to a topic",
    resource: "arn:aws:states:::sns:publish",
    iam: "sns:Publish",
    fields: [{ key: "TopicArn", label: "Topic", pick: "topic" }],
    initial: { Parameters: { TopicArn: "", "Message.$": "$" } },
  },
  {
    id: "dynamodb-get",
    label: "Get item",
    service: "DynamoDB",
    serviceId: "dynamodb",
    hint: "Reads an item from a table by its key",
    resource: "arn:aws:states:::dynamodb:getItem",
    iam: "dynamodb:GetItem",
    fields: [
      { key: "TableName", label: "Table", pick: "table" },
      { key: "Key", label: "Key", json: true, hint: 'For example {"id": {"S": "1"}}' },
    ],
    initial: { Parameters: { TableName: "", Key: { id: { S: "1" } } } },
  },
  {
    id: "dynamodb-put",
    label: "Put item",
    service: "DynamoDB",
    serviceId: "dynamodb",
    hint: "Writes an item to a table",
    resource: "arn:aws:states:::dynamodb:putItem",
    iam: "dynamodb:PutItem",
    fields: [
      { key: "TableName", label: "Table", pick: "table" },
      { key: "Item", label: "Item", json: true, hint: 'For example {"id": {"S": "1"}}' },
    ],
    initial: { Parameters: { TableName: "", Item: { id: { S: "1" } } } },
  },
  {
    id: "events-put",
    label: "Put events",
    service: "EventBridge",
    serviceId: "eventbridge",
    hint: "Sends events to an event bus",
    resource: "arn:aws:states:::events:putEvents",
    iam: "events:PutEvents",
    fields: [{ key: "Entries", label: "Entries", json: true, hint: "Each entry has a Source, DetailType and Detail" }],
    initial: {
      Parameters: { Entries: [{ Source: "my.app", DetailType: "event", Detail: { "message.$": "$" } }] },
    },
  },
  {
    id: "sfn-start",
    label: "Start execution",
    service: "Step Functions",
    serviceId: "sfn",
    hint: "Starts another state machine",
    resource: "arn:aws:states:::states:startExecution",
    iam: "states:StartExecution",
    fields: [
      { key: "StateMachineArn", label: "State machine", pick: "machine" },
      { key: "Input", label: "Input", json: true },
    ],
    initial: { Parameters: { StateMachineArn: "", "Input.$": "$" } },
  },
];

export const actionById = (id: string) => ACTIONS.find((a) => a.id === id);
export const isActionId = (id: string) => ACTIONS.some((a) => a.id === id);

// The action a state is, when it is a Task calling one of these integrations.
export function actionOf(state: { Type?: unknown; Resource?: unknown } | undefined): Action | undefined {
  return state?.Type === "Task" ? ACTIONS.find((a) => a.resource === state.Resource) : undefined;
}

// A new state of an action. (Parameters are copied so one state never shares objects with the catalog.)
export function newTask(a: Action): Record<string, unknown> {
  return {
    Type: "Task",
    Resource: a.resource,
    Parameters: structuredClone(a.initial.Parameters),
    ...(a.initial.OutputPath ? { OutputPath: a.initial.OutputPath } : {}),
  };
}

// The value of a picker field, as the state has it.
export const fieldValue = (state: { Parameters?: unknown }, key: string): unknown =>
  state.Parameters && typeof state.Parameters === "object"
    ? (state.Parameters as Record<string, unknown>)[key]
    : undefined;

// The state's Parameters with one key set (undefined removes it). Other keys are kept.
export function withParameter(state: { Parameters?: unknown }, key: string, value: unknown): Record<string, unknown> {
  const rest =
    state.Parameters && typeof state.Parameters === "object" && !Array.isArray(state.Parameters)
      ? { ...(state.Parameters as Record<string, unknown>) }
      : {};
  if (value === undefined) delete rest[key];
  else rest[key] = value;
  return rest;
}

// ---- what the role needs ----------------------------------------------------------------------------------------

export type Need = { state: string; action: string; resource: string };

// What the machine's role must be allowed for the actions it uses, from the definition text: the IAM action and the
// resource the call is about (the picked function, queue, topic, table, or any resource when none is picked).
export function needs(text: string): Need[] {
  type St = { Type?: unknown; Resource?: unknown; Parameters?: unknown; Branches?: unknown };
  type Flow = { States?: Record<string, St>; ItemProcessor?: unknown; Iterator?: unknown };
  let def: Flow;
  try {
    def = JSON.parse(text) as Flow;
  } catch {
    return [];
  }
  const out: Need[] = [];
  // the machine's own states, then those inside each Parallel and Map
  const walk = (flow: Flow | undefined) => {
    for (const [state, s] of Object.entries(flow?.States ?? {})) {
      const a = actionOf(s);
      if (a) {
        const pick = a.fields.find((f): f is Extract<ActionField, { pick: PickerKind }> => "pick" in f);
        const v = pick ? fieldValue(s, pick.key) : undefined;
        out.push({ state, action: a.iam, resource: typeof v === "string" && v ? v : "*" });
      }
      for (const inner of [
        ...(Array.isArray(s?.Branches) ? (s.Branches as Flow[]) : []),
        (s as Flow).ItemProcessor,
        (s as Flow).Iterator,
      ])
        if (inner && typeof inner === "object") walk(inner);
    }
  };
  walk(def);
  return out;
}

const glob = (pattern: string, value: string) =>
  new RegExp(
    `^${pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".")}$`,
    "i",
  ).test(value);
const list = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(String);

// Do these policy documents allow the action on the resource? An explicit Deny wins; a statement that cannot be read
// allows nothing. A queue is named by its URL here and by its ARN in policies, so a URL matches on the queue name.
export function allowedBy(docs: unknown[], action: string, resource: string): boolean {
  const target = resource.startsWith("http") ? `:${resource.split("/").pop()}` : resource;
  const hit = (s: Record<string, unknown>) =>
    list(s.Action).some((p) => glob(p, action)) &&
    list(s.Resource).some((p) => p === "*" || glob(p, resource) || (target.startsWith(":") && p.endsWith(target)));
  let allowed = false;
  for (const doc of docs) {
    const d = doc as { Statement?: unknown } | null;
    const statements = Array.isArray(d?.Statement) ? d.Statement : d?.Statement ? [d.Statement] : [];
    for (const s of statements as Record<string, unknown>[]) {
      if (!s || typeof s !== "object" || !hit(s)) continue;
      if (s.Effect === "Deny") return false;
      if (s.Effect === "Allow") allowed = true;
    }
  }
  return allowed;
}

// The actions a role is missing for what the machine uses.
export function missing(docs: unknown[], text: string): Need[] {
  return needs(text).filter((n) => !allowedBy(docs, n.action, n.resource));
}

export const DESIGNER_POLICY = "designer-actions";
// A policy allowing these IAM actions (on any resource: easy to narrow later), to add to the role.
export const policyFor = (actions: string[]) =>
  JSON.stringify({
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Action: [...new Set(actions)].sort(), Resource: "*" }],
  });
