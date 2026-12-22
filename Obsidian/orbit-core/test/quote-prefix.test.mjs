import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { assertLinearCost } from "./helpers/cpu-growth.mjs";

const require = createRequire(import.meta.url);
const markdown = require("../markdown/markdown.js");
const collab = require("../collab/markdown.js");

function recordOf(digest, raw, line = 0, values = {}) {
  const id = "00000000-0000-4000-8000-000000000001";
  const text = raw.split(/\r?\n/)[line];
  return { id, values, source: { documentHash: digest(raw), line, endLine: line, primaryLine: line, text, hash: digest(text) } };
}

test("rejecting non-tasks takes linear work in the number of quote markers", () => {
  for (const [parser, reason] of [[markdown, /Source paragraph changed/], [collab, /Accept this candidate as a native task/]]) {
    const error = assertLinearCost("quoted non-task", 48, 384, size => {
      const raw = `${"> ".repeat(size)} x`, record = recordOf(parser.digest, raw);
      return () => {
        try { parser.patchBlock(raw, record, { status: "done" }); }
        catch (failure) { return failure; }
      };
    });
    assert.match(String(error?.message), reason);
  }
});

test("a quoted task keeps its quote and list markers when its title or status changes", () => {
  const raw = "intro\n> > - [ ] old title\nafter";
  const renamed = markdown.patchBlock(raw, recordOf(markdown.digest, raw, 1, { title: "old title" }), { title: "new title" });
  assert.ok(renamed.split("\n")[1].startsWith("> > - [ ] new title"), renamed);
  const done = collab.patchBlock(raw, recordOf(collab.digest, raw, 1, { title: "old title" }), { status: "done" });
  assert.ok(done.split("\n")[1].startsWith("> > - [x] old title"), done);
  const spaced = "  >  > 3) [ ] numbered";
  const retitled = collab.patchBlock(spaced, recordOf(collab.digest, spaced, 0, { title: "numbered" }), { title: "renamed" });
  assert.ok(retitled.startsWith("  >  > 3) [ ] renamed"), retitled);
});
