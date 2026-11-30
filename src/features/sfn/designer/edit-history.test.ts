import assert from "node:assert/strict";

import { test } from "vitest";

import { editHistory, HISTORY_LIMIT, isDirty, startEditing, TYPING_GROUP_MS } from "./edit-history";

const edit = (h: ReturnType<typeof startEditing>, text: string, at: number, typing = false) =>
  editHistory(h, { type: "edit", text, at, typing });

test("an edit is a step: undo goes back, redo goes forward, and a new edit drops what could be redone", () => {
  let h = startEditing("a");
  h = edit(h, "b", 0);
  h = edit(h, "c", 10_000);
  assert.equal(h.present, "c");
  h = editHistory(h, { type: "undo" });
  assert.equal(h.present, "b");
  h = editHistory(h, { type: "undo" });
  assert.equal(h.present, "a");
  h = editHistory(h, { type: "undo" }); // nothing left to undo
  assert.equal(h.present, "a");
  h = editHistory(h, { type: "redo" });
  assert.equal(h.present, "b");
  h = edit(h, "x", 20_000);
  assert.deepEqual(h.future, []);
  assert.equal(editHistory(h, { type: "redo" }).present, "x");
});

test("typing in quick succession is one step to undo; a pause starts a new one", () => {
  let h = startEditing("");
  h = edit(h, "a", 0, true);
  h = edit(h, "ab", 100, true);
  h = edit(h, "abc", 200, true);
  assert.equal(h.past.length, 1);
  h = editHistory(h, { type: "undo" });
  assert.equal(h.present, "");
  h = editHistory(h, { type: "redo" });
  h = edit(h, "abcd", 200 + TYPING_GROUP_MS + 1, true);
  assert.equal(h.past.length, 2);
  // a change that is not typing (a button) is its own step, even right after typing
  h = edit(h, "abcd!", 200 + TYPING_GROUP_MS + 2, false);
  assert.equal(h.past.length, 3);
});

test("setting the same text changes nothing", () => {
  const h = startEditing("a");
  assert.equal(edit(h, "a", 5), h);
});

test("dirty means different from what is saved; saving or undoing back to it is clean", () => {
  let h = startEditing("a");
  assert.equal(isDirty(h), false);
  h = edit(h, "b", 0);
  assert.equal(isDirty(h), true);
  h = editHistory(h, { type: "undo" });
  assert.equal(isDirty(h), false);
  h = edit(h, "c", 5000);
  h = editHistory(h, { type: "saved", text: "c" });
  assert.equal(isDirty(h), false);
  h = editHistory(h, { type: "undo" });
  assert.equal(isDirty(h), true); // the saved text is "c"
});

test("history is bounded, and reset starts over", () => {
  let h = startEditing("0");
  for (let i = 1; i <= HISTORY_LIMIT + 50; i++) h = edit(h, String(i), i * 10_000);
  assert.equal(h.past.length, HISTORY_LIMIT);
  h = editHistory(h, { type: "reset", text: "fresh" });
  assert.deepEqual([h.past, h.present, h.future, h.saved], [[], "fresh", [], "fresh"]);
});
