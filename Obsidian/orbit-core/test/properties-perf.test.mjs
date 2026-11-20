import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const props = require("../collab/properties.js");

describe("collab properties linear parsing performance (PERF-04)", () => {
  it("parses 40KB pathological unclosed quotes and long keys in linear time without backtracking", () => {
    const longSingleQuoted = `'${"a".repeat(40000)}`;
    const longColonKey = `${"k".repeat(4096)}: ${"v".repeat(4096)}`;
    const input = [
      "---",
      `orbit_title: ${longSingleQuoted}`,
      longColonKey,
      "orbit_status: todo",
      "orbit_priority: high",
      "---",
      "# Note",
    ].join("\n");

    const started = performance.now();
    const parsed = props.parse(input);
    const elapsedMs = performance.now() - started;

    assert.equal(parsed.frontmatter.orbit_status, "todo");
    assert.equal(parsed.frontmatter.orbit_priority, "high");
    assert.ok(elapsedMs < 50, `Expected linear-time properties parse (<50ms), took ${elapsedMs.toFixed(2)}ms`);
  });
});
