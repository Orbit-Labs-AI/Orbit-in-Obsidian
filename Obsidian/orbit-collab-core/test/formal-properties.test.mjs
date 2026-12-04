import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { forAll } from "../../orbit-core/test/helpers/model-check.mjs";

const require = createRequire(import.meta.url);
const properties = require("../../orbit-core/collab/properties.js");

const SEVEN_PROPERTIES = Object.freeze(["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"]);
const SEVEN_SET = new Set(SEVEN_PROPERTIES);
const ACTORS = ["yhyfhgs", "alice", "bob", "carol"];
const TYPES = ["研发文档", "会议纪要", "设计方案", "Changelog", "Summary"];

function makeDoc(rng) {
  const eol = rng.bool(0.25) ? "\r\n" : "\n";
  const fmLines = [];
  const baseFm = {
    added: `2026-09-${String(rng.int(1, 28)).padStart(2, "0")}`,
    updated: `2026-12-${String(rng.int(1, 4)).padStart(2, "0")}`,
    Author: rng.pick(ACTORS),
    Owner: rng.pick(ACTORS),
    Agent: rng.pick(["claude", "codex", "gemini"]),
    Reviewer: [rng.pick(ACTORS), rng.pick(ACTORS)],
    Types: rng.pick(TYPES),
  };
  const keys = rng.shuffle(Object.keys(baseFm));
  for (const key of keys) {
    const val = baseFm[key];
    if (Array.isArray(val)) {
      fmLines.push(`${key}:`);
      for (const item of val) fmLines.push(`  - ${item}`);
    } else {
      fmLines.push(`${key}: ${val}`);
    }
  }
  const body = [
    `# Title ${rng.int(1, 999)} \u{1F680}`,
    "",
    "Body paragraph with --- dashes inside and `code: value`.",
    "",
    "```yaml",
    "not_frontmatter: true",
    "orbit_fake: 123",
    "```",
    "",
    "Trailing line with 中文 and emoji \u{1F468}\u200D\u{1F469}\u200D\u{1F467}.",
  ].join(eol);
  const text = `---${eol}${fmLines.join(eol)}${eol}---${eol}${body}`;
  return { text, body, eol };
}

describe("formal verification (d): 7-property invariant, canonical ordering & migration safety", () => {
  it("never introduces an 8th property, preserves body byte-for-byte, and is idempotent under repeated planning", async () => {
    await forAll({
      name: "seven-property-invariant",
      trials: 180,
      gen: rng => ({
        doc: makeDoc(rng),
        patch: {
          updated: `2026-12-${String(rng.int(5, 28)).padStart(2, "0")}`,
          Author: rng.bool(0.5) ? [rng.pick(ACTORS), rng.pick(ACTORS)] : rng.pick(ACTORS),
          Reviewer: [rng.pick(ACTORS)],
        },
      }),
      check: ({ doc, patch }) => {
        const planned1 = properties.plan(doc.text, { patch });
        assert.equal(planned1.refused, "");
        const parsed1 = properties.parse(planned1.text);
        const keys1 = Object.keys(parsed1.frontmatter);
        assert.deepEqual(keys1.filter(k => !SEVEN_SET.has(k)), [], `unexpected extra keys: ${keys1.join(",")}`);
        assert.deepEqual(keys1, SEVEN_PROPERTIES.filter(k => keys1.includes(k)), "canonical 7-property order violated");

        const spanBefore = properties.span(doc.text);
        const spanAfter = properties.span(planned1.text);
        assert.ok(spanBefore && spanAfter);
        assert.equal(planned1.text.slice(spanAfter.to), doc.text.slice(spanBefore.to), "body bytes changed during frontmatter update");

        const planned2 = properties.plan(planned1.text, { patch });
        assert.equal(planned2.changed, false);
        assert.equal(planned2.text, planned1.text);
      },
    });
  });

  it("keeps ordered() and reorder() strictly idempotent and canonical-first across arbitrary key permutations", async () => {
    await forAll({
      name: "properties-reorder-idempotent",
      trials: 120,
      gen: rng => {
        const extras = ["custom_a", "tags", "aliases", "project_ref"];
        const chosen = rng.shuffle([...SEVEN_PROPERTIES, ...extras.slice(0, rng.int(0, extras.length))]);
        const fm = {};
        for (const k of chosen) fm[k] = k === "Reviewer" ? ["alice"] : `v-${k}`;
        return fm;
      },
      check: fm => {
        const once = properties.ordered(fm);
        const twice = properties.ordered(once);
        assert.deepEqual(Object.keys(twice), Object.keys(once));
        assert.deepEqual(Object.keys(once).slice(0, 7), SEVEN_PROPERTIES);
        const copy = { ...fm };
        properties.reorder(copy);
        assert.equal(properties.reorder(copy), false);
        assert.deepEqual(Object.keys(copy), Object.keys(once));
      },
    });
  });

  it("refuses oversized (>2000-line) frontmatter without mutating a single byte or adding a second block", () => {
    const keys = Array.from({ length: 2005 }, (_, i) => `k${i}: v${i}`).join("\n");
    const raw = `---\n${keys}\n---\n# Keep intact\n`;
    const res = properties.plan(raw, { patch: { updated: "2026-12-04" } });
    assert.equal(res.refused, "long");
    assert.equal(res.changed, false);
    assert.equal(res.text, raw);
  });

  it("verifies C-02 doc-ast contract when present (auto-active on integration, strict under ORBIT_REQUIRE_DEV20=1)", () => {
    const astPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../orbit-core/markdown/doc-ast.js");
    if (!fs.existsSync(astPath)) {
      if (process.env.ORBIT_REQUIRE_DEV20 === "1") assert.fail("Missing C-02 orbit-core/markdown/doc-ast.js");
      return;
    }
    const ast = require(astPath);
    for (const key of ["parseDocument", "clearAstCache", "extractLinks", "stripBom", "lineStartsOf", "offsetToLineCol", "safeSlice", "compareIsoTime"]) {
      assert.ok(key in ast, `missing C-02 export ${key}`);
    }
    const raw = "\uFEFF---\nadded: 2026-12-01\n__proto__: polluted\n---\n# H\n\n[[PageA]] and ![[img.png]] and [md](other.md)\n\n```\n[[IgnoredInCode]]\n```\n";
    const parsed = ast.parseDocument(raw);
    assert.equal(parsed.hadBom, true);
    assert.equal(Object.getPrototypeOf(parsed.frontmatter.data), null);
    assert.equal(({}).polluted, undefined);
    const targets = parsed.links.map(l => l.target);
    assert.ok(targets.includes("PageA") && targets.includes("img.png") && targets.includes("other.md"));
    assert.equal(targets.includes("IgnoredInCode"), false);
    const emoji = "a\u{1F680}b";
    assert.equal(ast.safeSlice(emoji, 0, 2), "a");
    assert.ok(ast.compareIsoTime("2026-12-01T00:00:00Z", "2026-12-01T00:00:00.500Z") < 0);
    ast.clearAstCache();
  });
});
