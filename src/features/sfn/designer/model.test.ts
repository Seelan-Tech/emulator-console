import assert from "node:assert/strict";

import { test } from "vitest";

import { START_ID } from "../diagram";
import {
  deleteState,
  type EditResult,
  insertState,
  parsePathField,
  renameState,
  replaceState,
  setNext,
  uniqueName,
  updateState,
  usesJsonata,
  validateStateName,
} from "./model";

const j = (o: object) => JSON.stringify(o);
const def = (o: object) => JSON.stringify(o, null, 2);
const ok = (r: EditResult) => {
  assert.ok("text" in r, "error" in r ? r.error : "");
  return JSON.parse(r.text) as { StartAt: string; States: Record<string, Record<string, unknown>> };
};
const err = (r: EditResult) => {
  assert.ok("error" in r, "expected an error");
  return r.error;
};
const keys = (r: { States: object }) => Object.keys(r.States);

// a definition with plenty the studio has no form for
const rich = {
  Comment: "kept",
  Version: "1.0",
  TimeoutSeconds: 300,
  StartAt: "A",
  States: {
    A: {
      Type: "Pass",
      Comment: "first",
      Result: { x: [1, 2, { y: null }] },
      ResultPath: "$.r",
      Next: "B",
      Extra: { deep: true },
    },
    B: {
      Type: "Task",
      Resource: "arn:aws:lambda:us-east-1:0:function:f",
      Retry: [{ ErrorEquals: ["States.ALL"], MaxAttempts: 2 }],
      Catch: [{ ErrorEquals: ["States.ALL"], Next: "Oops" }],
      TimeoutSeconds: 10,
      Next: "C",
    },
    C: { Type: "Wait", Seconds: 3, End: true },
    Oops: { Type: "Fail", Error: "E", Cause: "c" },
  },
};
const richText = def(rich);

test("an edit leaves everything it does not name as it was, in every state, top level included", () => {
  const edits: EditResult[] = [
    insertState(richText, { after: "A", before: "B" }, "Pass"),
    insertState(richText, { after: START_ID, before: "A" }, "Wait"),
    insertState(richText, { after: "C" }, "Succeed"),
    renameState(richText, "A", "First"),
    setNext(richText, "A", "C"),
    updateState(richText, "C", { Seconds: 9 }),
  ];
  for (const r of edits) {
    const out = ok(r);
    const { States: s0, ...top0 } = rich;
    const { States: s1, ...top1 } = out as unknown as typeof rich;
    // top-level fields besides StartAt are untouched
    assert.deepEqual({ ...top1, StartAt: undefined }, { ...top0, StartAt: undefined });
    // B and Oops are never touched by these edits
    assert.deepEqual(s1.B, s0.B);
    assert.deepEqual(s1.Oops, s0.Oops);
  }
  // and a state that was edited keeps its other fields
  const renamed = ok(renameState(richText, "A", "First"));
  assert.deepEqual(renamed.States.First, { ...rich.States.A });
});

test("a new state goes on a line: between two states, and the line is joined up through it", () => {
  const out = ok(
    insertState(
      def({ StartAt: "A", States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Succeed" } } }),
      { after: "A", before: "B" },
      "Wait",
    ),
  );
  assert.deepEqual(out.States.A, { Type: "Pass", Next: "Wait" });
  assert.deepEqual(out.States.Wait, { Type: "Wait", Seconds: 5, Next: "B" });
  // the new state is written right after the one it follows
  assert.deepEqual(keys(out), ["A", "Wait", "B"]);
});

test("a new state at the start becomes StartAt and leads to the old first state", () => {
  const out = ok(
    insertState(
      def({ StartAt: "A", States: { A: { Type: "Pass", End: true } } }),
      { after: START_ID, before: "A" },
      "Pass",
    ),
  );
  assert.equal(out.StartAt, "Pass");
  assert.deepEqual(out.States.Pass, { Type: "Pass", Next: "A" });
  assert.deepEqual(keys(out), ["Pass", "A"]);
});

test("after a state that ends the workflow, the new state takes over the end (or is the end itself)", () => {
  const text = def({ StartAt: "A", States: { A: { Type: "Pass", End: true } } });
  const pass = ok(insertState(text, { after: "A" }, "Pass"));
  assert.deepEqual(pass.States.A, { Type: "Pass", Next: "Pass" });
  assert.deepEqual(pass.States.Pass, { Type: "Pass", End: true });
  const done = ok(insertState(text, { after: "A" }, "Succeed"));
  assert.deepEqual(done.States.A, { Type: "Pass", Next: "Succeed" });
  assert.deepEqual(done.States.Succeed, { Type: "Succeed" });
  const fail = ok(insertState(text, { after: "A" }, "Fail"));
  assert.deepEqual(fail.States.Fail, { Type: "Fail" });
});

test("names do not clash: a second Pass is Pass 2", () => {
  const first = ok(
    insertState(def({ StartAt: "Pass", States: { Pass: { Type: "Pass", End: true } } }), { after: "Pass" }, "Pass"),
  );
  assert.deepEqual(keys(first), ["Pass", "Pass 2"]);
  assert.equal(uniqueName({ a: 1, "a 2": 1 }, "a"), "a 3");
  assert.equal(uniqueName({}, "a"), "a");
});

test("a Succeed or Fail is refused where it would cut the workflow in two", () => {
  const text = def({ StartAt: "A", States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Pass", End: true } } });
  assert.match(
    err(insertState(text, { after: "A", before: "B" }, "Succeed")),
    /after the last state, not in the middle/,
  );
  assert.match(err(insertState(text, { after: START_ID, before: "A" }, "Fail")), /after the last state/);
});

test("an insert that does not match the definition is refused, not guessed", () => {
  const text = def({ StartAt: "A", States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Succeed" } } });
  assert.match(err(insertState(text, { after: "Z" }, "Pass")), /no state “Z”/);
  assert.match(err(insertState(text, { after: "A", before: "Q" }, "Pass")), /not there any more/);
  assert.match(err(insertState(text, { after: "A" }, "Pass")), /does not end the workflow/);
  assert.match(err(insertState("{", { after: "A" }, "Pass")), /not a state machine yet/);
  assert.match(err(insertState("[]", { after: "A" }, "Pass")), /not a state machine yet/);
});

test("deleting a state joins the line up around it, and the start moves on", () => {
  const text = def({
    StartAt: "A",
    States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Pass", Next: "C" }, C: { Type: "Succeed" } },
  });
  const mid = ok(deleteState(text, "B"));
  assert.deepEqual(mid.States.A, { Type: "Pass", Next: "C" });
  assert.deepEqual(keys(mid), ["A", "C"]);
  const first = ok(deleteState(text, "A"));
  assert.equal(first.StartAt, "B");
  // deleting the last state before the end makes the one before it the end
  const endText = def({ StartAt: "A", States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Pass", End: true } } });
  assert.deepEqual(ok(deleteState(endText, "B")).States.A, { Type: "Pass", End: true });
});

test("deleting is refused for the only state, and for a state a Choice or a catcher goes to", () => {
  assert.match(err(deleteState(def({ StartAt: "A", States: { A: { Type: "Succeed" } } }), "A")), /at least one state/);
  const text = def(rich);
  assert.match(err(deleteState(text, "Oops")), /“B” goes to “Oops” from a Choice or a catcher/);
  const choice = def({
    StartAt: "C",
    States: {
      C: { Type: "Choice", Choices: [{ Variable: "$.x", NumericEquals: 1, Next: "Y" }], Default: "N" },
      Y: { Type: "Succeed" },
      N: { Type: "Fail" },
    },
  });
  assert.match(err(deleteState(choice, "Y")), /from a Choice or a catcher/);
  assert.match(err(deleteState(choice, "N")), /from a Choice or a catcher/);
  assert.match(err(deleteState(text, "Nope")), /no state “Nope”/);
});

test("renaming changes the name in the order it is in, and everywhere it is used", () => {
  const text = def({
    StartAt: "A",
    States: {
      A: { Type: "Pass", Next: "B" },
      B: { Type: "Choice", Choices: [{ Variable: "$.x", NumericEquals: 1, Next: "A" }], Default: "A" },
      C: { Type: "Task", Resource: "r", Catch: [{ ErrorEquals: ["States.ALL"], Next: "A" }], End: true },
    },
  });
  const out = ok(renameState(text, "A", "Begin"));
  assert.equal(out.StartAt, "Begin");
  assert.deepEqual(keys(out), ["Begin", "B", "C"]);
  assert.equal(out.States.Begin!.Next, "B");
  assert.equal(out.States.B!.Default, "Begin");
  assert.equal((out.States.B!.Choices as { Next: string }[])[0]!.Next, "Begin");
  assert.equal((out.States.C!.Catch as { Next: string }[])[0]!.Next, "Begin");
  assert.deepEqual(renameState(text, "A", "A"), { text: def(JSON.parse(text)), name: "A" });
});

test("a name has to be new, and a valid one", () => {
  const text = def({ StartAt: "A", States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Succeed" } } });
  assert.match(err(renameState(text, "A", "B")), /already a state called “B”/);
  assert.match(err(renameState(text, "A", "")), /needs a name/);
  assert.match(err(renameState(text, "A", " x")), /cannot start or end with a space/);
  assert.match(err(renameState(text, "A", "x".repeat(129))), /128 characters/);
  assert.match(err(renameState(text, "Z", "Y")), /no state “Z”/);
  assert.equal(validateStateName("fine name"), null);
});

test("where a state goes next: another state, or the end of the workflow", () => {
  const text = def({
    StartAt: "A",
    States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Pass", End: true }, C: { Type: "Succeed" } },
  });
  assert.deepEqual(ok(setNext(text, "A", "C")).States.A, { Type: "Pass", Next: "C" });
  assert.deepEqual(ok(setNext(text, "A", null)).States.A, { Type: "Pass", End: true });
  assert.deepEqual(ok(setNext(text, "B", "C")).States.B, { Type: "Pass", Next: "C" });
  assert.match(err(setNext(text, "A", "Z")), /no state “Z”/);
  assert.match(err(setNext(text, "Z", "A")), /no state “Z”/);
});

test("fields are set and removed one by one, and nothing else changes", () => {
  const text = def({ StartAt: "A", States: { A: { Type: "Pass", Comment: "x", Next: "B" }, B: { Type: "Succeed" } } });
  const out = ok(updateState(text, "A", { Comment: undefined, InputPath: "$.in", Result: { a: 1 } }));
  assert.deepEqual(out.States.A, { Type: "Pass", Next: "B", InputPath: "$.in", Result: { a: 1 } });
  assert.deepEqual(out.States.B, { Type: "Succeed" });
  assert.match(err(updateState(text, "Z", {})), /no state “Z”/);
});

test("a whole state can be replaced with JSON, which has to be an object with a Type", () => {
  const text = def({ StartAt: "A", States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Succeed" } } });
  const out = ok(replaceState(text, "A", j({ Type: "Wait", Seconds: 1, Next: "B", Custom: 7 })));
  assert.deepEqual(out.States.A, { Type: "Wait", Seconds: 1, Next: "B", Custom: 7 });
  assert.match(err(replaceState(text, "A", "{")), /^Not valid JSON/);
  assert.match(err(replaceState(text, "A", "[]")), /JSON object/);
  assert.match(err(replaceState(text, "A", j({ Next: "B" }))), /needs a Type/);
  assert.match(err(replaceState(text, "Z", j({ Type: "Pass" }))), /no state “Z”/);
});

test("a machine or state in JSONata mode is told apart", () => {
  assert.equal(
    usesJsonata(def({ QueryLanguage: "JSONata", StartAt: "A", States: { A: { Type: "Pass", End: true } } })),
    true,
  );
  assert.equal(
    usesJsonata(def({ StartAt: "A", States: { A: { Type: "Pass", QueryLanguage: "JSONata", End: true } } }), "A"),
    true,
  );
  assert.equal(usesJsonata(def({ StartAt: "A", States: { A: { Type: "Pass", End: true } } }), "A"), false);
  assert.equal(usesJsonata("{"), false);
});

test("a path field: empty clears, null discards, and anything else starts with $", () => {
  assert.deepEqual(parsePathField(""), { value: undefined });
  assert.deepEqual(parsePathField("  "), { value: undefined });
  assert.deepEqual(parsePathField("null"), { value: null });
  assert.deepEqual(parsePathField("$"), { value: "$" });
  assert.deepEqual(parsePathField("$.a.b"), { value: "$.a.b" });
  assert.deepEqual(parsePathField("$[0]"), { value: "$[0]" });
  assert.ok("error" in parsePathField("a.b"));
  assert.ok("error" in parsePathField("$a"));
});
