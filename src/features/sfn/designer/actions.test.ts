import { describe, expect, test } from "vitest";

import { actionOf, ACTIONS, allowedBy, missing, needs, newTask, policyFor, withParameter } from "./actions";

const doc = (...statements: object[]) => ({ Version: "2012-10-17", Statement: statements });
const machine = (states: object) => JSON.stringify({ StartAt: "A", States: states });

describe("actions", () => {
  test("a new state of every action is a Task on its own integration, with its own copy of the parameters", () => {
    for (const a of ACTIONS) {
      const t = newTask(a);
      expect(t).toMatchObject({ Type: "Task", Resource: a.resource });
      expect(actionOf(t as never)).toBe(a);
      (t.Parameters as Record<string, unknown>).changed = true;
      expect(a.initial.Parameters).not.toHaveProperty("changed");
    }
    expect(new Set(ACTIONS.map((a) => a.resource)).size).toBe(ACTIONS.length);
  });

  test("a Task calling something else is not an action", () => {
    expect(actionOf({ Type: "Task", Resource: "arn:aws:lambda:us-east-1:0:function:f" })).toBeUndefined();
    expect(actionOf({ Type: "Pass" })).toBeUndefined();
  });

  test("setting one parameter keeps the others, and undefined removes it", () => {
    const s = { Parameters: { QueueUrl: "u", "MessageBody.$": "$", Delay: 1 } };
    expect(withParameter(s, "QueueUrl", "v")).toEqual({ QueueUrl: "v", "MessageBody.$": "$", Delay: 1 });
    expect(withParameter(s, "Delay", undefined)).toEqual({ QueueUrl: "u", "MessageBody.$": "$" });
    expect(withParameter({}, "A", 1)).toEqual({ A: 1 });
  });
});

describe("what the role needs", () => {
  const text = machine({
    Send: {
      Type: "Task",
      Resource: "arn:aws:states:::sqs:sendMessage",
      Parameters: { QueueUrl: "http://h/0000/q1" },
      Next: "Fn",
    },
    Fn: { Type: "Task", Resource: "arn:aws:states:::lambda:invoke", Parameters: { FunctionName: "" }, End: true },
  });

  test("each action needs its IAM action on the picked resource, or any resource when none is picked", () => {
    expect(needs(text)).toEqual([
      { state: "Send", action: "sqs:SendMessage", resource: "http://h/0000/q1" },
      { state: "Fn", action: "lambda:InvokeFunction", resource: "*" },
    ]);
    expect(needs("not json")).toEqual([]);
  });

  test("allowed by a wildcard action and resource, a queue's ARN for its URL, and denied by an explicit Deny", () => {
    const sqs = (r: string) => doc({ Effect: "Allow", Action: "sqs:*", Resource: r });
    expect(allowedBy([sqs("*")], "sqs:SendMessage", "http://h/0000/q1")).toBe(true);
    expect(allowedBy([sqs("arn:aws:sqs:us-east-1:0:q1")], "sqs:SendMessage", "http://h/0000/q1")).toBe(true);
    expect(allowedBy([sqs("arn:aws:sqs:us-east-1:0:other")], "sqs:SendMessage", "http://h/0000/q1")).toBe(false);
    expect(allowedBy([doc({ Effect: "Allow", Action: ["sns:Publish"], Resource: "*" })], "sqs:SendMessage", "*")).toBe(
      false,
    );
    expect(
      allowedBy([sqs("*"), doc({ Effect: "Deny", Action: "sqs:SendMessage", Resource: "*" })], "sqs:SendMessage", "*"),
    ).toBe(false);
    expect(allowedBy([], "sqs:SendMessage", "*")).toBe(false);
    expect(allowedBy([null, { Statement: "x" }], "sqs:SendMessage", "*")).toBe(false);
  });

  test("what is missing, and the policy that adds it", () => {
    const have = [doc({ Effect: "Allow", Action: "sqs:SendMessage", Resource: "*" })];
    expect(missing(have, text).map((n) => n.action)).toEqual(["lambda:InvokeFunction"]);
    expect(JSON.parse(policyFor(["b:B", "a:A", "a:A"])).Statement[0]).toEqual({
      Effect: "Allow",
      Action: ["a:A", "b:B"],
      Resource: "*",
    });
  });
});
