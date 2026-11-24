import assert from "node:assert/strict";
import test from "node:test";

import { viewerShortcut } from "../../frontend/viewer/scenarios.js";

test("viewer keys page, zoom and reset only outside fields", () => {
  const free = { typing: false };
  assert.equal(viewerShortcut({ key: "ArrowRight" }, free), "pageNext");
  assert.equal(viewerShortcut({ key: "PageUp" }, free), "pagePrevious");
  assert.equal(viewerShortcut({ key: "+" }, free), "zoomIn");
  assert.equal(viewerShortcut({ key: "0" }, free), "fit");
  assert.equal(viewerShortcut({ key: "r" }, free), "reset");
  assert.equal(viewerShortcut({ key: "r" }, { typing: true }), null);
  assert.equal(viewerShortcut({ key: "r", ctrlKey: true }, free), null);
  assert.equal(viewerShortcut({ key: "x" }, free), null);
});
