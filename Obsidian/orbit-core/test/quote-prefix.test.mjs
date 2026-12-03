import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const markdown = require("../markdown/markdown.js");
const collab = require("../collab/markdown.js");

function recordOf(digest, raw, line = 0, values = {}) {
  const id = "00000000-0000-4000-8000-000000000001";
  const text = raw.split(/\r?\n/)[line];
  return { id, values, source: { documentHash: digest(raw), line, endLine: line, primaryLine: line, text, hash: digest(text) } };
}

const within = (limitMs, run) => {
  const started = process.hrtime.bigint();
  let outcome;
  try { outcome = { value: run() }; } catch (error) { outcome = { error }; }
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < limitMs, `took ${ms.toFixed(0)} ms`);
  return outcome;
};

test("a line of many quote markers that is no task is judged at once, so a crafted note cannot freeze an edit of it", () => {
  const raw = `${"> ".repeat(48)} x`;
  within(250, () => markdown.patchBlock(raw, recordOf(markdown.digest, raw), { status: "done" }));
  const outcome = within(250, () => collab.patchBlock(raw, recordOf(collab.digest, raw), { status: "done" }));
  assert.match(String(outcome.error?.message), /Accept this candidate as a native task/);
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
