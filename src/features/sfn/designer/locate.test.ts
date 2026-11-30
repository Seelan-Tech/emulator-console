import assert from "node:assert/strict";

import { test } from "vitest";

import { lineOfPointer, pointerOffsets, stateOfPointer } from "./locate";

const text = `{
  "StartAt": "A",
  "States": {
    "A": {
      "Type": "Pass",
      "Next": "Nope"
    },
    "a/b": { "Type": "Succeed" }
  }
}`;

test("the line where a pointer's value starts", () => {
  assert.equal(lineOfPointer(text, ""), 1);
  assert.equal(lineOfPointer(text, "/StartAt"), 2);
  assert.equal(lineOfPointer(text, "/States/A"), 4);
  assert.equal(lineOfPointer(text, "/States/A/Next"), 6);
  // a key with a slash is escaped as ~1
  assert.equal(lineOfPointer(text, "/States/a~1b/Type"), 8);
});

test("a pointer that is not in the text points at its nearest parent", () => {
  assert.equal(lineOfPointer(text, "/States/A/Missing"), 4);
  assert.equal(lineOfPointer(text, "/Nothing/Here"), 1);
});

test("arrays are indexed, and every kind of value is found", () => {
  const t = '{"B": [ {"x": 1}, true, null, "s", -2.5e3, [] , {} ]}';
  const o = pointerOffsets(t);
  for (const p of ["/B", "/B/0", "/B/0/x", "/B/1", "/B/2", "/B/3", "/B/4", "/B/5", "/B/6"]) assert.ok(o.has(p), p);
  assert.equal(o.has("/B/7"), false);
});

test("text that is only almost JSON gives what could be read, and nothing throws", () => {
  const o = pointerOffsets('{"a": {"b": 1}, "c": ');
  assert.ok(o.has("/a/b"));
  assert.equal(lineOfPointer("", "/a"), undefined);
  assert.equal(lineOfPointer("{", "/a"), 1);
  assert.doesNotThrow(() => pointerOffsets("]]]["));
});

test("the state a pointer is inside is the last States/<name>, which is right inside a branch", () => {
  assert.equal(stateOfPointer("/States/A/Next"), "A");
  assert.equal(stateOfPointer("/States/P/Branches/0/States/X/Next"), "X");
  assert.equal(stateOfPointer("/States/a~1b/Type"), "a/b");
  assert.equal(stateOfPointer("/StartAt"), undefined);
  assert.equal(stateOfPointer("/States"), undefined);
  assert.equal(stateOfPointer(undefined), undefined);
});
