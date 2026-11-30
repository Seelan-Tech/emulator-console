import assert from "node:assert/strict";

import { test } from "vitest";

import {
  checkDefinition,
  startWarnings,
  STATES_TRUST_POLICY,
  statusVariant,
  suggestInput,
  taskTargets,
  TEMPLATES,
  trustsStates,
  validateName,
} from "./logic";

const msgs = (text: string, level?: "error" | "warning") =>
  checkDefinition(text)
    .filter((i) => !level || i.level === level)
    .map((i) => i.message);

test("names: 1 to 80 characters without spaces or the characters Step Functions refuses", () => {
  assert.equal(validateName("order-flow_1"), null);
  assert.match(validateName("")!, /required/);
  assert.match(validateName("x".repeat(81))!, /80 characters/);
  assert.match(validateName("has space")!, /spaces/);
  assert.match(validateName("a/b")!, /“\/”/);
  assert.match(validateName("a?b")!, /“\?”/);
  assert.match(validateName("tab\there")!, /spaces or control/);
  assert.match(validateName("", "An execution name")!, /^An execution name/);
});

test("a role trusts Step Functions when an Allow statement names its service principal", () => {
  assert.equal(trustsStates(STATES_TRUST_POLICY), true);
  assert.equal(trustsStates(encodeURIComponent(STATES_TRUST_POLICY)), true); // IAM returns the document URL-encoded
  const lambdaOnly = JSON.stringify({
    Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
  });
  assert.equal(trustsStates(lambdaOnly), false);
  const several = JSON.stringify({
    Statement: [{ Effect: "Allow", Principal: { Service: ["lambda.amazonaws.com", "states.amazonaws.com"] } }],
  });
  assert.equal(trustsStates(several), true);
  assert.equal(
    trustsStates(JSON.stringify({ Statement: { Effect: "Allow", Principal: { AWS: "*" }, Action: "sts:AssumeRole" } })),
    true,
  );
  assert.equal(
    trustsStates(JSON.stringify({ Statement: [{ Effect: "Deny", Principal: { Service: "states.amazonaws.com" } }] })),
    false,
  );
  // nothing readable is "could not check", never "cannot"
  assert.equal(trustsStates(undefined), undefined);
  assert.equal(trustsStates("not json"), undefined);
});

test("every template is a definition without problems", () => {
  for (const t of TEMPLATES) assert.deepEqual(msgs(JSON.stringify(t.definition)), [], t.id);
});

test("a definition that is not JSON, or not an object, says so", () => {
  assert.match(msgs("{")[0]!, /^Not valid JSON/);
  assert.deepEqual(msgs("[]"), ["A definition is a JSON object"]);
});

test("StartAt and States are required, and StartAt must name a state", () => {
  assert.ok(msgs("{}").includes("StartAt is missing"));
  assert.ok(msgs('{"StartAt":"A"}').includes("States is missing or empty"));
  assert.ok(
    msgs('{"StartAt":"B","States":{"A":{"Type":"Succeed"}}}', "error").includes(
      "StartAt names “B”, which is not a state",
    ),
  );
});

test("a state needs a valid Type, a Next that exists, and a Next unless it ends", () => {
  const def = (states: object) => JSON.stringify({ StartAt: "A", States: states });
  assert.ok(msgs(def({ A: { Type: "Nope" } })).includes("State “A” has no valid Type"));
  assert.ok(msgs(def({ A: { Type: "Pass", Next: "Z" } })).includes("State “A” goes to “Z”, which is not a state"));
  assert.ok(msgs(def({ A: { Type: "Pass" } })).includes("State “A” has no Next and is not an end state"));
  assert.deepEqual(msgs(def({ A: { Type: "Pass", End: true } })), []);
  assert.deepEqual(msgs(def({ A: { Type: "Succeed" } })), []);
});

test("choices, defaults and catchers are followed, and a state nothing leads to is a warning", () => {
  const text = JSON.stringify({
    StartAt: "C",
    States: {
      C: { Type: "Choice", Choices: [{ Variable: "$.x", NumericEquals: 1, Next: "Missing" }], Default: "D" },
      D: { Type: "Task", Resource: "arn:aws:lambda:us-east-1:0:function:f", Catch: [{ Next: "E" }], End: true },
      E: { Type: "Fail" },
      Orphan: { Type: "Succeed" },
    },
  });
  assert.deepEqual(msgs(text, "error"), ["State “C” goes to “Missing”, which is not a state"]);
  assert.deepEqual(msgs(text, "warning"), ["State “Orphan” is not reachable"]);
});

test("a parallel's branches and a map's iterator are checked in their own scope", () => {
  const text = JSON.stringify({
    StartAt: "P",
    States: {
      P: {
        Type: "Parallel",
        Branches: [{ StartAt: "X", States: { X: { Type: "Pass", Next: "Nope" } } }],
        Next: "M",
      },
      M: {
        Type: "Map",
        ItemProcessor: { StartAt: "Y", States: { Y: { Type: "Succeed" } } },
        End: true,
      },
    },
  });
  assert.deepEqual(msgs(text, "error"), ["State “X” goes to “Nope”, which is not a state (branch 1 of “P”)"]);
});

test("Task states are listed with what they call, nested ones too", () => {
  const text = JSON.stringify({
    StartAt: "L",
    States: {
      L: { Type: "Task", Resource: "arn:aws:lambda:us-east-1:0:function:direct", Next: "L2" },
      L2: {
        Type: "Task",
        Resource: "arn:aws:states:::lambda:invoke",
        Parameters: { FunctionName: "viaIntegration" },
        Next: "Q",
      },
      Q: { Type: "Task", Resource: "arn:aws:states:::sqs:sendMessage", Parameters: { "QueueUrl.$": "$.q" }, Next: "S" },
      S: { Type: "Task", Resource: "arn:aws:states:::sns:publish", Parameters: { TopicArn: "arn:sns" }, Next: "D" },
      D: { Type: "Task", Resource: "arn:aws:states:::dynamodb:putItem", Parameters: { TableName: "t" }, Next: "P" },
      P: {
        Type: "Parallel",
        Branches: [
          { StartAt: "O", States: { O: { Type: "Task", Resource: "arn:aws:states:::ecs:runTask", End: true } } },
        ],
        End: true,
      },
    },
  });
  assert.deepEqual(
    taskTargets(text).map((t) => `${t.state}:${t.kind}:${t.target ?? "-"}`),
    [
      "L:lambda:arn:aws:lambda:us-east-1:0:function:direct",
      "L2:lambda:viaIntegration",
      "Q:sqs:-", // the queue comes from the input: not known here
      "S:sns:arn:sns",
      "D:dynamodb:t",
      "O:other:-",
    ],
  );
  assert.deepEqual(taskTargets("not json"), []);
});

test("before a start: definition errors, and a role that cannot be assumed when there is a Task state", () => {
  const task = JSON.stringify({
    StartAt: "T",
    States: { T: { Type: "Task", Resource: "arn:aws:states:::sqs:sendMessage", End: true } },
  });
  const pass = JSON.stringify(TEMPLATES[0]!.definition);
  assert.deepEqual(startWarnings({ definition: pass, roleTrust: false }), []); // no Task: the role is never used
  assert.deepEqual(startWarnings({ definition: task, roleTrust: true }), []);
  assert.deepEqual(startWarnings({ definition: task, roleTrust: undefined }), []); // could not check: no claim
  const w = startWarnings({ definition: task, roleTrust: false, role: "arn:aws:iam::0:role/plain" });
  assert.equal(w.length, 1);
  assert.match(w[0]!, /“plain” cannot be assumed by states\.amazonaws\.com/);
  assert.match(w[0]!, /the Task state \(T\)/);
  assert.deepEqual(startWarnings({ definition: "{", roleTrust: true }).length, 1);
});

test("statuses map to a colour", () => {
  assert.equal(statusVariant("SUCCEEDED"), "success");
  assert.equal(statusVariant("FAILED"), "destructive");
  assert.equal(statusVariant("TIMED_OUT"), "warning");
  assert.equal(statusVariant("ABORTED"), "warning");
  assert.equal(statusVariant("RUNNING"), "default");
  assert.equal(statusVariant(undefined), "outline");
});

const choiceOf = (...choices: object[]) =>
  JSON.stringify({
    StartAt: "C",
    States: { C: { Type: "Choice", Choices: choices, Default: "D" }, D: { Type: "Succeed" } },
  });

test("the suggested input has what the first choice reads, set so that the choice is true", () => {
  assert.equal(suggestInput(JSON.stringify(TEMPLATES[0]!.definition)), "{}");
  assert.deepEqual(JSON.parse(suggestInput(choiceOf({ Variable: "$.n", NumericGreaterThan: 5, Next: "D" }))), { n: 6 });
  assert.deepEqual(JSON.parse(suggestInput(choiceOf({ Variable: "$.n", NumericLessThan: 5, Next: "D" }))), { n: 4 });
  assert.deepEqual(JSON.parse(suggestInput(choiceOf({ Variable: "$.n", NumericEquals: 5, Next: "D" }))), { n: 5 });
  assert.deepEqual(JSON.parse(suggestInput(choiceOf({ Variable: "$.ok", BooleanEquals: true, Next: "D" }))), {
    ok: true,
  });
  assert.deepEqual(JSON.parse(suggestInput(choiceOf({ Variable: "$.kind", StringEquals: "big", Next: "D" }))), {
    kind: "big",
  });
  assert.deepEqual(JSON.parse(suggestInput(choiceOf({ Variable: "$.a", IsPresent: true, Next: "D" }))), { a: true });
  // a nested path, and the parts of an And, are all there; only the first choice is followed
  assert.deepEqual(
    JSON.parse(
      suggestInput(
        choiceOf(
          {
            And: [
              { Variable: "$.order.total", NumericGreaterThanEquals: 10, Next: "D" },
              { Variable: "$.vip", BooleanEquals: true },
            ],
          },
          { Variable: "$.other", NumericEquals: 1, Next: "D" },
        ),
      ),
    ),
    { order: { total: 10 }, vip: true },
  );
});

test("a suggested input is {} for anything it cannot read", () => {
  assert.equal(suggestInput("not json"), "{}");
  assert.equal(suggestInput("{}"), "{}");
  assert.equal(suggestInput(choiceOf({ Variable: "$.items[0].n", NumericEquals: 1, Next: "D" })), "{}"); // an array path
  assert.equal(suggestInput(choiceOf({ Not: { Variable: "$.n", NumericEquals: 1 }, Next: "D" })), "{}");
});
