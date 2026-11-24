import assert from "node:assert/strict";
import test from "node:test";

import { filterRows, infoRows } from "../../frontend/devices/model.js";

test("info rows spell out one nesting level and keep values readable", () => {
  assert.deepEqual(infoRows({ name: "panel", api: { encrypted: true, port: 6053 }, tags: ["a", "b"], empty: {} }), [
    { key: "name", value: "panel" },
    { key: "api · encrypted", value: "✓" },
    { key: "api · port", value: "6053" },
    { key: "tags", value: "a, b" },
    { key: "empty", value: "–" },
  ]);
});

test("filter matches every word anywhere in the row, case-insensitively", () => {
  const rows = [
    { type: "sensor", name: "Kitchen Temperature" },
    { type: "switch", name: "Kitchen Light" },
    { type: "sensor", name: "Garage Humidity" },
  ];
  assert.equal(filterRows(rows, "").length, 3);
  assert.deepEqual(filterRows(rows, "kitchen sensor").map((row) => row.name), ["Kitchen Temperature"]);
  assert.deepEqual(filterRows(rows, "  LIGHT ").map((row) => row.name), ["Kitchen Light"]);
});
