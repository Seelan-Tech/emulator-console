import assert from "node:assert/strict";

import { test } from "vitest";

import {
  buildTimeline,
  explainFailure,
  failureSummary,
  formatDuration,
  type HistoryEvent,
  parsedOrText,
} from "./history";

// Events as the emulator returns them (shapes captured from real executions).
let n = 0;
const t0 = Date.parse("2026-11-29T10:00:00Z");
const ev = (type: string, body: Record<string, unknown> = {}, secs = 0): HistoryEvent => ({
  id: ++n,
  previousEventId: Math.max(0, n - 1),
  timestamp: new Date(t0 + secs * 1000).toISOString(),
  type,
  ...body,
});
const entered = (name: string, input: string, secs = 0, kind = "Pass") =>
  ev(`${kind}StateEntered`, { stateEnteredEventDetails: { name, input, inputDetails: { truncated: false } } }, secs);
const exited = (name: string, output: string, secs = 0, kind = "Pass") =>
  ev(`${kind}StateExited`, { stateExitedEventDetails: { name, output, outputDetails: { truncated: false } } }, secs);
const start = (input = "{}") =>
  ev("ExecutionStarted", { executionStartedEventDetails: { input, roleArn: "arn:aws:iam::0:role/r" } });
const reset = () => (n = 0);

test("a run that went through Pass, Wait, Choice and Succeed is a row per state, in order, with durations", () => {
  reset();
  const t = buildTimeline([
    start('{"a":1}'),
    entered("Hello", '{"a":1}', 0),
    exited("Hello", '{"x":1}', 0),
    entered("W", '{"x":1}', 0, "Wait"),
    exited("W", '{"x":1}', 2, "Wait"),
    entered("C", '{"x":1}', 2, "Choice"),
    exited("C", '{"x":1}', 2, "Choice"),
    entered("D", '{"x":1}', 2, "Succeed"),
    exited("D", '{"x":1}', 2, "Succeed"),
    ev("ExecutionSucceeded", { executionSucceededEventDetails: { output: '{"x":1}' } }, 2),
  ]);
  assert.deepEqual(
    t.states.map((s) => `${s.name}:${s.kind}:${s.status}:${s.durationMs}`),
    ["Hello:Pass:succeeded:0", "W:Wait:succeeded:2000", "C:Choice:succeeded:0", "D:Succeed:succeeded:0"],
  );
  assert.equal(t.input, '{"a":1}');
  assert.equal(t.roleArn, "arn:aws:iam::0:role/r");
  assert.deepEqual(t.end, { status: "SUCCEEDED", output: '{"x":1}', error: undefined, cause: undefined });
  assert.equal(t.states[0]!.input, '{"a":1}');
  assert.equal(t.states[0]!.output, '{"x":1}');
  assert.equal(failureSummary(t), undefined);
});

test("events come out of order from the page and are sorted by id", () => {
  reset();
  const a = entered("A", "{}", 0);
  const b = exited("A", "{}", 1);
  assert.equal(buildTimeline([b, a]).states[0]!.status, "succeeded");
});

test("a Fail state never exits: the execution failing ends it, with the error and cause of the state", () => {
  reset();
  const t = buildTimeline([
    start(),
    entered("F", "{}", 0, "Fail"),
    ev("ExecutionFailed", { executionFailedEventDetails: { error: "Boom", cause: "it broke" } }, 1),
  ]);
  assert.equal(t.states[0]!.status, "failed");
  assert.deepEqual(t.states[0]!.failure, { error: "Boom", cause: "it broke" });
  assert.deepEqual(failureSummary(t), { where: "F", error: "Boom", cause: "it broke", hint: undefined });
});

test("a task that failed says what it called and why; the role problems are explained", () => {
  reset();
  const cause =
    "The principal states.amazonaws.com is not authorized to assume the provided role. (role: arn:aws:iam::0:role/bad)";
  const t = buildTimeline([
    start(),
    entered("S", "{}", 0, "Task"),
    ev("TaskScheduled", { taskScheduledEventDetails: { resourceType: "sqs", resource: "sendMessage" } }),
    ev("TaskStarted", { taskStartedEventDetails: { resourceType: "sqs", resource: "sendMessage" } }),
    ev("TaskFailed", { taskFailedEventDetails: { error: "States.TaskFailed", cause } }),
    ev("ExecutionFailed", { executionFailedEventDetails: { error: "States.TaskFailed", cause } }, 1),
  ]);
  const s = t.states[0]!;
  assert.equal(s.status, "failed");
  assert.equal(s.resource, "sqs:sendMessage");
  assert.equal(s.attempts, 1);
  assert.equal(s.events.length, 4);
  const f = failureSummary(t)!;
  assert.equal(f.where, "S");
  assert.equal(f.error, "States.TaskFailed");
  assert.match(f.hint!, /trust policy/);
});

test("retries show as attempts, and a caught failure moves on to the next state", () => {
  reset();
  const lambda = "arn:aws:lambda:us-east-1:0:function:f";
  const cause =
    "User: x is not authorized to perform: lambda:InvokeFunction on resource: arn:aws:lambda:us-east-1:0:function:f because no identity-based policy allows it";
  const attempt = () => [
    ev("LambdaFunctionScheduled", { lambdaFunctionScheduledEventDetails: { resource: lambda, input: "{}" } }),
    ev("LambdaFunctionStarted"),
    ev("LambdaFunctionFailed", { lambdaFunctionFailedEventDetails: { error: "Lambda.AWSLambdaException", cause } }),
  ];
  const t = buildTimeline([
    start(),
    entered("L", "{}", 0, "Task"),
    ...attempt(),
    ...attempt(),
    ...attempt(),
    exited("L", '{"Error":"Lambda.AWSLambdaException"}', 3, "Task"),
    entered("Done", '{"Error":"Lambda.AWSLambdaException"}', 3, "Succeed"),
    exited("Done", "{}", 3, "Succeed"),
    ev("ExecutionSucceeded", { executionSucceededEventDetails: { output: "{}" } }, 3),
  ]);
  const l = t.states[0]!;
  assert.equal(l.attempts, 3);
  assert.equal(l.status, "succeeded"); // it was caught and the execution carried on
  assert.equal(l.failure?.error, "Lambda.AWSLambdaException"); // the last failure is kept for the row
  assert.equal(l.resource, lambda);
  assert.equal(t.states[1]!.name, "Done");
  assert.equal(failureSummary(t), undefined);
  assert.match(explainFailure(l.failure)!, /no policy allowing lambda:InvokeFunction on arn:aws:lambda/);
});

test("states inside a Parallel or Map are indented under it, and exits close the matching state", () => {
  reset();
  const t = buildTimeline([
    start(),
    entered("P", "{}", 0, "Parallel"),
    entered("A", "{}", 0),
    entered("B", "{}", 0),
    exited("A", "{}", 1),
    exited("B", "{}", 1),
    exited("P", "{}", 1, "Parallel"),
    ev("ExecutionSucceeded", { executionSucceededEventDetails: { output: "{}" } }, 1),
  ]);
  assert.deepEqual(
    t.states.map((s) => `${s.name}@${s.depth}:${s.status}`),
    ["P@0:succeeded", "A@1:succeeded", "B@2:succeeded"],
  );
});

test("an execution still running leaves its current state running, with no end", () => {
  reset();
  const t = buildTimeline([start(), entered("W", "{}", 0, "Wait")]);
  assert.equal(t.states[0]!.status, "running");
  assert.equal(t.end, undefined);
  assert.equal(failureSummary(t), undefined);
});

test("a stopped execution is stopped, not failed; a timeout is summarised as a failure", () => {
  reset();
  const stopped = buildTimeline([
    start(),
    entered("W", "{}", 0, "Wait"),
    ev("ExecutionAborted", { executionAbortedEventDetails: { error: "Stopped", cause: "by hand" } }, 1),
  ]);
  assert.equal(stopped.states[0]!.status, "stopped");
  assert.equal(stopped.end?.status, "ABORTED");
  assert.equal(failureSummary(stopped), undefined);
  reset();
  const timed = buildTimeline([start(), entered("W", "{}", 0, "Wait"), ev("ExecutionTimedOut", {}, 5)]);
  assert.equal(failureSummary(timed)?.error, "Timed out");
});

test("strings from a history are JSON when they parse and text when they do not", () => {
  assert.deepEqual(parsedOrText('{"a":1}'), { json: { a: 1 } });
  assert.deepEqual(parsedOrText("plain"), { text: "plain" });
  assert.equal(parsedOrText(undefined), undefined);
});

test("durations are said briefly", () => {
  assert.equal(formatDuration(undefined), "");
  assert.equal(formatDuration(0), "0 ms");
  assert.equal(formatDuration(450), "450 ms");
  assert.equal(formatDuration(2000), "2.0 s");
  assert.equal(formatDuration(42_000), "42 s");
  assert.equal(formatDuration(125_000), "2 min 5 s");
});

test("a path the input does not have is named, with the state that reads it", () => {
  const choice = {
    error: "States.Runtime",
    cause:
      "An error occurred while executing the state 'Check' (entered at the event id #2). Invalid path '$.n': The choice state's condition path references an invalid value.",
  };
  assert.equal(
    explainFailure(choice, "Check"),
    "“Check” reads $.n, which the input it received does not have. Start the execution with an input that has it, or guard the choice with IsPresent.",
  );
  assert.match(explainFailure(choice)!, /^This state reads \$\.n/);
  // not a Choice: no talk of IsPresent
  const param = explainFailure(
    {
      error: "States.Runtime",
      cause: "The JSONPath '$.order.id' specified for the field 'MessageBody.$' could not be found in the input '{}'",
    },
    "Send",
  )!;
  assert.match(param, /“Send” reads \$\.order\.id/);
  assert.doesNotMatch(param, /IsPresent/);
});

test("known causes are explained; unknown ones are left as they are", () => {
  assert.match(explainFailure({ cause: "x is not authorized to assume the provided role" })!, /trust policy/);
  assert.match(
    explainFailure({ error: "Lambda.ResourceNotFoundException", cause: "Function not found: arn" })!,
    /does not exist/,
  );
  assert.match(explainFailure({ error: "States.Timeout" })!, /TimeoutSeconds/);
  assert.match(explainFailure({ error: "States.Runtime" })!, /could not run/);
  assert.equal(explainFailure({ error: "MyError", cause: "mine" }), undefined);
  assert.equal(explainFailure(undefined), undefined);
});
