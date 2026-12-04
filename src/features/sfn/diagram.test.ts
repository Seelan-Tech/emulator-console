import assert from "node:assert/strict";

import { test } from "vitest";

import { buildDiagrams, conditionLabel, pathThrough, START_ID } from "./diagram";
import { TEMPLATES } from "./logic";

const def = (o: object) => JSON.stringify(o);
const edges = (text: string, i = 0) =>
  buildDiagrams(text)![i]!.edges.map(
    (e) => `${e.from === START_ID ? "start" : e.from}>${e.to}${e.label ? ` (${e.label})` : ""}`,
  );

test("a definition that is not JSON, or not an object, has no diagram", () => {
  assert.equal(buildDiagrams("{"), undefined);
  assert.equal(buildDiagrams("[]"), undefined);
});

test("a template is a start arrow into its first state and a line per Next", () => {
  const d = buildDiagrams(def(TEMPLATES[0]!.definition))![0]!;
  assert.deepEqual(
    d.nodes.map((n) => `${n.kind}:${n.label}`),
    ["Start:Start", "Pass:Hello", "Succeed:Done"],
  );
  assert.deepEqual(edges(def(TEMPLATES[0]!.definition)), ["start>Hello", "Hello>Done"]);
});

test("choices, the default and catchers are lines with a word on them", () => {
  const text = def({
    StartAt: "C",
    States: {
      C: {
        Type: "Choice",
        Choices: [
          { Variable: "$.n", NumericGreaterThan: 5, Next: "Big" },
          { Variable: "$.name", StringEquals: "x", Next: "Big" },
        ],
        Default: "Small",
      },
      Big: {
        Type: "Task",
        Resource: "arn:aws:lambda:us-east-1:0:function:f",
        Catch: [{ ErrorEquals: ["States.ALL"], Next: "Small" }],
        End: true,
      },
      Small: { Type: "Succeed" },
    },
  });
  assert.deepEqual(edges(text), [
    "start>C",
    "C>Big ($.n > 5)",
    "C>Big ($.name = x)",
    "C>Small (default)",
    "Big>Small (catch States.ALL)",
  ]);
});

test("a state says what it does: the function a task calls, the integration, how long a wait waits", () => {
  const d = buildDiagrams(
    def({
      StartAt: "A",
      States: {
        A: { Type: "Task", Resource: "arn:aws:lambda:us-east-1:0:function:fn:live", Next: "B" },
        B: { Type: "Task", Resource: "arn:aws:states:::sqs:sendMessage", Next: "C" },
        C: { Type: "Task", Resource: "arn:aws:states:::lambda:invoke.waitForTaskToken", Next: "W" },
        W: { Type: "Wait", Seconds: 30, Next: "F" },
        F: { Type: "Fail", Error: "Boom" },
      },
    }),
  )![0]!;
  const detail = Object.fromEntries(d.nodes.map((n) => [n.id, n.detail]));
  assert.deepEqual(detail, {
    [START_ID]: undefined,
    A: "fn",
    B: "sqs:sendMessage",
    C: "lambda:invoke",
    W: "30 s",
    F: "Boom",
  });
});

test("condition labels: comparisons, and/or/not, and anything unusual", () => {
  assert.equal(conditionLabel({ Variable: "$.x", NumericEquals: 1 }), "$.x = 1");
  assert.equal(conditionLabel({ Variable: "$.x", NumericLessThanEquals: 1 }), "$.x ≤ 1");
  assert.equal(conditionLabel({ Variable: "$.ok", BooleanEquals: true }), "$.ok = true");
  assert.equal(conditionLabel({ Variable: "$.s", StringMatches: "a*" }), "$.s Matches a*");
  assert.equal(conditionLabel({ Variable: "$.a", IsPresent: true }), "$.a IsPresent true");
  assert.equal(
    conditionLabel({
      And: [{ Variable: "$.a", NumericEquals: 1 }, { Not: { Variable: "$.b", BooleanEquals: false } }],
    }),
    "$.a = 1 and not $.b = false",
  );
  assert.equal(conditionLabel(undefined), "when");
});

test("a parallel's branches and a map's iterator are diagrams of their own, after the one that holds them", () => {
  const text = def({
    StartAt: "P",
    States: {
      P: {
        Type: "Parallel",
        Branches: [
          { StartAt: "X", States: { X: { Type: "Succeed" } } },
          { StartAt: "Y", States: { Y: { Type: "Pass", End: true } } },
        ],
        Next: "M",
      },
      M: { Type: "Map", ItemProcessor: { StartAt: "Z", States: { Z: { Type: "Succeed" } } }, End: true },
    },
  });
  const all = buildDiagrams(text)!;
  assert.deepEqual(
    all.map((d) => d.title),
    ["State machine", "Branch 1 of “P”", "Branch 2 of “P”", "Iterator of “M”"],
  );
  assert.equal(all[0]!.nodes.find((n) => n.id === "P")!.detail, "2 branches");
  assert.deepEqual(edges(text, 1), ["start>X"]);
});

test("a line that goes to a state that is not there is left out, not drawn to nothing", () => {
  assert.deepEqual(edges(def({ StartAt: "A", States: { A: { Type: "Pass", Next: "Nope" } } })), ["start>A"]);
});

test("the path through a diagram: each state's status and the lines followed", () => {
  const d = buildDiagrams(
    def({
      StartAt: "C",
      States: {
        C: { Type: "Choice", Choices: [{ Variable: "$.x", NumericEquals: 1, Next: "Yes" }], Default: "No" },
        Yes: { Type: "Succeed" },
        No: { Type: "Fail" },
      },
    }),
  )![0]!;
  const p = pathThrough(d, [
    { name: "C", status: "succeeded" },
    { name: "Yes", status: "succeeded" },
  ]);
  assert.equal(p.visited, true);
  assert.deepEqual(
    [...p.status],
    [
      ["C", "succeeded"],
      ["Yes", "succeeded"],
    ],
  );
  const taken = d.edges
    .filter((e) => p.taken.has(e.id))
    .map((e) => `${e.from === START_ID ? "start" : e.from}>${e.to}`);
  assert.deepEqual(taken, ["start>C", "C>Yes"]);
  // an execution that has not started any state of this diagram has not visited it
  assert.equal(pathThrough(d, []).visited, false);
  assert.equal(pathThrough(d, [{ name: "Other", status: "running" }]).visited, false);
});

test("a branch is followed on its own, whatever the other branches did in between", () => {
  const all = buildDiagrams(
    def({
      StartAt: "P",
      States: {
        P: {
          Type: "Parallel",
          Branches: [
            { StartAt: "A1", States: { A1: { Type: "Pass", Next: "A2" }, A2: { Type: "Succeed" } } },
            { StartAt: "B1", States: { B1: { Type: "Succeed" } } },
          ],
          End: true,
        },
      },
    }),
  )!;
  // the runs interleave: A1, B1, A2
  const runs = [
    { name: "P", status: "succeeded" as const },
    { name: "A1", status: "succeeded" as const },
    { name: "B1", status: "succeeded" as const },
    { name: "A2", status: "succeeded" as const },
  ];
  const a = pathThrough(all[1]!, runs);
  assert.ok(all[1]!.edges.every((e) => a.taken.has(e.id)));
});

test("a Task is tagged with the console service it calls, from an integration or a function ARN", () => {
  const task = (Resource: string) => ({ Type: "Task", Resource, End: true });
  const [d] = buildDiagrams(
    JSON.stringify({
      StartAt: "A",
      States: {
        A: { ...task("arn:aws:states:::sqs:sendMessage"), End: undefined, Next: "B" },
        B: { ...task("arn:aws:states:::events:putEvents"), End: undefined, Next: "C" },
        C: { ...task("arn:aws:lambda:us-east-1:0:function:f"), End: undefined, Next: "D" },
        D: { ...task("arn:aws:states:::aws-sdk:s3:listBuckets"), End: undefined, Next: "E" },
        E: { Type: "Pass", End: true },
      },
    }),
  )!;
  const svc = (id: string) => d!.nodes.find((n) => n.id === id)?.service;
  assert.deepEqual(
    [svc("A"), svc("B"), svc("C"), svc("D"), svc("E")],
    ["sqs", "eventbridge", "lambda", undefined, undefined],
  );
});
