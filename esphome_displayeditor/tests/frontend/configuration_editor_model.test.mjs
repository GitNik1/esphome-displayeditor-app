import test from "node:test";
import assert from "node:assert/strict";

import {
  cursorPosition,
  editorIsDirty,
  findMatch,
  lineNumbers,
  offsetForLineColumn,
} from "../../frontend/configurations/editor-model.js";

test("lineNumbers mirrors all editor rows", () => {
  assert.equal(lineNumbers("first\nsecond\n"), "1\n2\n3");
});

test("editorIsDirty requires an active configuration and changed content", () => {
  assert.equal(editorIsDirty(null, "changed", "original"), false);
  assert.equal(editorIsDirty("display.yaml", "same", "same"), false);
  assert.equal(editorIsDirty("display.yaml", "changed", "original"), true);
});

test("cursorPosition reports one-based line and column", () => {
  assert.deepEqual(cursorPosition("abc\ndef", 5), { line: 2, column: 2 });
});

test("findMatch navigates forward, backward and wraps", () => {
  assert.deepEqual(findMatch("Alpha beta alpha", "alpha", 0, 1), {
    count: 2, selected: 1, index: 11,
  });
  assert.deepEqual(findMatch("Alpha beta alpha", "alpha", 0, -1), {
    count: 2, selected: 1, index: 11,
  });
  assert.deepEqual(findMatch("Alpha beta alpha", "missing", 0, 1), {
    count: 0, selected: -1, index: -1,
  });
});

test("offsetForLineColumn finds a 1-based position and stays inside the text", () => {
  const content = "esphome:\n  name: x\nbroken: [\n";
  assert.equal(offsetForLineColumn(content, 1, 1), 0);
  assert.equal(offsetForLineColumn(content, 3, 3), "esphome:\n  name: x\n".length + 2);
  assert.equal(offsetForLineColumn(content, 0, 0), 0);
  assert.equal(offsetForLineColumn(content, 99, 99), content.length);
});

test("next step follows draft, publish, device", async () => {
  const { nextStepHint } = await import("../../frontend/configurations/editor-model.js");
  const base = { hasConfig: true, dirty: false, hasDraft: false, canWriteDraft: true, canPublish: true, canBuild: true };
  assert.equal(nextStepHint({ ...base, hasConfig: false }), "configs.next.open");
  assert.equal(nextStepHint({ ...base, dirty: true }), "configs.next.saveDraft");
  assert.equal(nextStepHint({ ...base, dirty: true, canWriteDraft: false }), "configs.next.readOnly");
  assert.equal(nextStepHint({ ...base, hasDraft: true }), "configs.next.publish");
  assert.equal(nextStepHint({ ...base, hasDraft: true, canPublish: false }), "configs.next.draftOnly");
  assert.equal(nextStepHint(base), "configs.next.build");
  assert.equal(nextStepHint({ ...base, canBuild: false }), "configs.next.active");
});

test("draft actions wait for unsaved edits to be saved", async () => {
  const { draftActionBlocker } = await import("../../frontend/configurations/editor-model.js");
  const base = { hasConfig: true, dirty: false, hasDraft: true, allowed: true };
  assert.equal(draftActionBlocker(base), null);
  assert.equal(draftActionBlocker({ ...base, dirty: true }), "configs.hint.saveDraftFirst");
  assert.equal(draftActionBlocker({ ...base, hasDraft: false }), "configs.hint.noDraft");
  assert.equal(draftActionBlocker({ ...base, allowed: false }), "configs.hint.noPermission");
  assert.equal(draftActionBlocker({ ...base, hasConfig: false }), "configs.hint.noConfig");
});
