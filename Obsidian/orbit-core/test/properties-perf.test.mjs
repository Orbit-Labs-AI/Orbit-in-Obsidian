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

describe("collab properties: comments and literal hashes", () => {
  it("a comment in place of a property or list item blocks the write without turning into data", () => {
    for (const field of ["aliases: # none yet", "tags:\t#idea for later", "author: # pending", "tags: # labels\n  - keep", "aliases:\n  - # pending"]) {
      const raw = "---\nadded: 2026-01-01\n" + field + "\n---\nBody\n";
      const plan = props.plan(raw, { patch: { updated: "2026-01-02" } });
      assert.equal(plan.refused, "comment", field);
      assert.equal(plan.changed, false);
      assert.equal(plan.text, raw);
    }
  });

  it("quoted or embedded hashes remain values and a custom property keeps its comment", () => {
    const raw = "---\naliases: ['#idea', \"#2\", C#]\ncustom: # note\n---\nBody\n";
    const plan = props.plan(raw, { patch: { updated: "2026-01-02" } });
    assert.equal(plan.refused, "");
    assert.equal(plan.changed, true);
    assert.deepEqual(props.parse(plan.text).frontmatter.aliases, ["#idea", "#2", "C#"]);
    assert.ok(plan.text.includes("\ncustom: # note\n"));
  });
});

describe("collab properties: the front matter line limit", () => {
  it("front matter longer than the line limit is refused as too long and never gets a second block", () => {
    const keys = Array.from({ length: 2001 }, (_, index) => `key${index}: v`).join("\n");
    const text = `---\n${keys}\n---\nBody\n`;
    const planned = props.plan(text, { patch: { updated: "2026-11-22" } });
    assert.equal(planned.refused, "long");
    assert.equal(planned.changed, false);
    assert.equal(planned.text, text);
    assert.equal(props.parse(text).refused, "long");
    assert.equal(props.span(text), null);
    assert.equal(typeof props.REFUSALS.long, "string");
  });

  it("a note that opens with a thematic break and never closes it has no front matter and gets one", () => {
    const text = "---\nJust a rule, then text\n";
    assert.equal(props.parse(text).refused, "");
    assert.equal(props.plan(text, { patch: { updated: "2026-11-22" } }).text, "---\nupdated: 2026-11-22\n---\n---\nJust a rule, then text\n");
  });

  it("front matter right at the line limit is read and planned as usual", () => {
    const keys = Array.from({ length: 1999 }, (_, index) => `key${index}: v`).join("\n");
    const planned = props.plan(`---\n${keys}\nupdated: 2026-01-01\n---\nBody\n`, { patch: { updated: "2026-11-22" } });
    assert.equal(planned.refused, "");
    assert.equal(planned.changed, true);
  });
});

describe("collab properties: the parse cache", () => {
  it("the parse cache keeps the newest front matter within its character budget", () => {
    const frontMatter = index => `---\nupdated: 2026-11-22\nnote: "${String(index).padStart(5, "0")}"\nfiller: "${"x".repeat(7900)}"\n---\nBody\n`;
    const parses = Array.from({ length: 140 }, (_, index) => frontMatter(index));
    for (const text of parses) props.parse(text);
    const keyScans = text => {
      const original = String.prototype.indexOf;
      let scans = 0;
      String.prototype.indexOf = function (needle, ...rest) {
        if (needle === ":") scans++;
        return original.call(this, needle, ...rest);
      };
      try {
        props.parse(text);
      } finally {
        String.prototype.indexOf = original;
      }
      return scans;
    };
    assert.equal(keyScans(parses.at(-1)), 0);
    assert.ok(keyScans(parses[0]) > 0);
  });
});
