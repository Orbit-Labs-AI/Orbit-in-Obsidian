import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinPages } from "../../../src/platform/pages/join.ts";
import { inFile, minimalChanges, patchRaw, plain, styleOf } from "../../../src/platform/pages/text.ts";

describe("pages text helpers and three-way joining", () => {
  it("preserves BOM, CRLF and untouched mixed line endings when patching raw text", () => {
    const raw = "\uFEFFline 1\r\nline 2\nline 3\r\n";
    assert.deepEqual(styleOf(raw), { bom: true, crlf: true });
    assert.equal(plain(raw), "line 1\nline 2\nline 3\n");
    assert.equal(inFile(raw, "line 1\nline 2\nline 3\n"), raw);
    const patched = patchRaw(raw, "line 1\nline 2 edited\nline 3\n");
    assert.equal(patched, "\uFEFFline 1\r\nline 2 edited\nline 3\r\n");
  });

  it("computes surrogate-safe minimal changes for emoji and CJK edits", () => {
    const before = "标题 😀 第一段\n第二段\n";
    const after = "标题 😎 第一段\n第二段补充\n";
    const changes = minimalChanges(before, after);
    assert.ok(changes.length >= 1);
    const applied = changes.reduceRight(
      (out, c) => out.slice(0, c.from) + c.insert + out.slice(c.to),
      before,
    );
    assert.equal(applied, after);
    for (const c of changes) {
      const codeBefore = before.charCodeAt(c.from);
      assert.ok(!(codeBefore >= 0xdc00 && codeBefore <= 0xdfff), "must not start inside surrogate pair");
    }
  });

  it("joins disjoint paragraph edits cleanly", () => {
    const base = "# Note\n\npara 1\n\npara 2\n\npara 3\n";
    const ours = base.replace("para 3", "para 3 typed");
    const theirs = base.replace("para 1", "para 1 synced");
    const res = joinPages("note.md", base, ours, theirs);
    assert.equal(res.clean, true);
    assert.equal(res.text, "# Note\n\npara 1 synced\n\npara 2\n\npara 3 typed\n");
  });

  it("joins neighbouring line edits and insertions without false conflicts", () => {
    const base = "# Head\n\nalpha line.\n\nbeta line.\n";
    const ours = "# Head\n\nalpha line. typed1x\n\nbeta line.\n";
    const theirs = "# Head\n\nalpha line.\nplugin1x\n\nbeta line.\n";
    const res = joinPages("note.md", base, ours, theirs);
    assert.equal(res.clean, true);
    assert.ok(res.text.includes("alpha line. typed1x"));
    assert.ok(res.text.includes("plugin1x"));
    assert.ok(res.text.includes("beta line."));
  });

  it("joins disjoint word edits on the same sentence when separated by shared words", () => {
    const base = "The quick brown fox jumps over the lazy dog today.\n";
    const ours = "The quick brown fox jumps over the sleepy dog today.\n";
    const theirs = "The very quick brown fox jumps over the lazy dog today.\n";
    const res = joinPages("note.md", base, ours, theirs);
    assert.equal(res.clean, true);
    assert.equal(res.text, "The very quick brown fox jumps over the sleepy dog today.\n");
  });

  it("refuses overlapping edits to the same words as a conflict", () => {
    const base = "# Note\n\n第一段。\n\n第二段。\n";
    const ours = "# Note\n\n第一段，成员改写。\n\n第二段。\n";
    const theirs = "# Note\n\n第一段，已经批准。\n\n第二段。\n";
    const res = joinPages("note.md", base, ours, theirs);
    assert.equal(res.clean, false);
  });

  it("refuses delete-vs-edit of the same line as a conflict", () => {
    const base = "one\ntwo\nthree\n";
    const ours = "one\nthree\n";
    const theirs = "one\ntwo edited\nthree\n";
    const res = joinPages("note.md", base, ours, theirs);
    assert.equal(res.clean, false);
  });

  it("merges YAML frontmatter keys, tag sets, and dates while refusing conflicting scalar values", () => {
    const base = "---\nadded: 2026-11-01\nupdated: 2026-11-02\ntags: [a, b]\nstatus: open\n---\n\nBody\n";
    const ours = "---\nadded: 2026-10-30\nupdated: 2026-11-03\ntags: [a, b, mine]\nstatus: open\n---\n\nBody\n";
    const theirs = "---\nadded: 2026-11-01\nupdated: 2026-11-04\ntags: [a, b, team]\nstatus: open\n---\n\nBody team\n";
    const merged = joinPages("note.md", base, ours, theirs);
    assert.equal(merged.clean, true);
    assert.match(merged.text, /added: 2026-10-30/);
    assert.match(merged.text, /updated: 2026-11-04/);
    assert.match(merged.text, /mine/);
    assert.match(merged.text, /team/);
    assert.match(merged.text, /Body team/);

    const clashOurs = base.replace("status: open", "status: review");
    const clashTheirs = base.replace("status: open", "status: done");
    const clashed = joinPages("note.md", base, clashOurs, clashTheirs);
    assert.equal(clashed.clean, false);
  });

  for (const [what, base, ours, theirs] of [
    ["a quoted comma", 'aliases: ["Wang, Mei"]', 'aliases: ["Wang, Lin"]', 'aliases: ["Chen, Mei"]'],
    ["a comment under a list", "tags: [fish]", "tags: [fish, fin]\n# Meeting at noon", "tags: [fish, tuna]"],
    ["block text", "sources: |\n  James", "sources: |\n  Diana", "sources: |\n  Nancy"],
    ["an anchor", "tags: [a]", "tags: &all [a, b]", "tags: [a, c]"],
    ["nested items", "tags:\n  - a", "tags:\n  - a\n  - b: c", "tags:\n  - a\n  - d"],
    ["words under a date key", "updated: waiting 1", "updated: accepted 2", "updated: refused 3"],
    ["a day that doesn't exist", "updated: 2024-01-01", "updated: 2025-02-29", "updated: 2025-02-28"],
    ["a day that doesn't exist, with its time", "updated: 2024-01-01", "updated: 2026-04-30T12:00", "updated: 2026-04-31T12:00+08:00"],
    ["a comment behind a date", "updated: 2026-11-02", "updated: 2026-11-03 # Ada", "updated: 2026-11-04"],
    ["lines that are no properties", "a: 1\n? odd", "a: 2 mine\n? odd", "a: 3 yours\n? odd"],
  ] as const) {
    it("keeps both blocks of " + what + " as they are", () => {
      const note = (yaml: string) => "---\n" + yaml + "\n---\n\nBody\n";
      const joined = joinPages("note.md", note(base), note(ours), note(theirs));
      assert.equal(joined.text, note(ours));
      assert.deepEqual(joined.clashes.map(clash => [clash.ours, clash.theirs]), [[ours + "\n", theirs + "\n"]]);
    });
  }

  it("preserves both non-identical insertions at the same blank insertion point unless identical key", () => {
    const base = "# List\n\n";
    const ours = "# List\n\n- [ ] mine\n";
    const theirs = "# List\n\n- [ ] theirs\n";
    const res = joinPages("note.md", base, ours, theirs);
    assert.equal(res.clean, true);
    assert.ok(res.text.includes("- [ ] mine"));
    assert.ok(res.text.includes("- [ ] theirs"));
  });
});
