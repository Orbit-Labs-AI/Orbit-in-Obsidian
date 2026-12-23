import { test } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const PLUGIN = "orbit-personal/plugins/orbit-personal";
const REPORT = "Research/Harness 调研报告.md", BEFORE = "---\ntags:\n  - harness\n  - survey\ncaptured: 2026-12-22\n---\nText.\n";

async function started(t, files) {
  const host = createObsidian({ files }), { app, clock } = host;
  t.after(() => clock.until(host.dispose()));
  await clock.until(host.start([PLUGIN]));
  const { api } = app.plugins.plugins["orbit-personal"];
  for (let turn = 0; turn < 40 && !api.ready(); turn++) await clock.advance(1000);
  assert.ok(api.ready(), api.status().message);
  return { host, app, clock, ask: request => clock.until(api.request(request)), text: path => host.disk.text(path) };
}

test("an agent looks first, puts a note in order with the values it knows, and takes it back", async t => {
  const { ask, text } = await started(t, { [REPORT]: BEFORE });
  const look = await ask({ operation: "document.normalizeAll" });
  assert.deepEqual(look.tags.map(use => [use.tag, use.redundant]), [["harness", true], ["survey", false]]);
  assert.equal(text(REPORT), BEFORE);
  const done = await ask({ operation: "document.normalize", path: REPORT, removeTags: ["harness", "survey"], set: { Types: ["Report"], Agent: ["Claude Code · Opus 5.5"] } });
  assert.equal(done.written, true);
  assert.equal(text(REPORT), "---\nadded: 2026-12-22\nupdated: 2026-12-22\nAgent:\n  - Claude Code · Opus 5.5\nTypes:\n  - Report\n---\nText.\n");
  assert.deepEqual(await ask({ operation: "document.undoNormalize" }), { restored: 1, skipped: [] });
  assert.equal(text(REPORT), BEFORE);
});

test("the command puts the open note in order, keeps the line just typed in it, and says what changed", async t => {
  const { host, app, clock, text } = await started(t, { [REPORT]: BEFORE }), leaf = app.workspace.getLeaf(false);
  await leaf.openFile(app.vault.getFileByPath(REPORT));
  leaf.view.editor.setValue(`${BEFORE}Typed a moment ago.\n`);
  assert.equal(app.commands.executeCommandById("orbit-personal:normalize-document-properties"), true);
  await clock.advance(3000);
  assert.equal(text(REPORT), "---\nadded: 2026-12-22\nupdated: 2026-12-22\ntags:\n  - survey\n---\nText.\nTyped a moment ago.\n");
  assert.equal(leaf.view.editor.getValue(), text(REPORT));
  assert.ok(host.messages.some(message => message.includes("captured → added") && message.includes("harness")), host.messages.join(" | "));
  app.commands.executeCommandById("orbit-personal:undo-normalize-document-properties");
  await clock.advance(3000);
  assert.equal(text(REPORT), `${BEFORE}Typed a moment ago.\n`);
});

test("the command that takes the change back names a note whose properties changed since", async t => {
  const { host, app, clock, ask, text } = await started(t, { [REPORT]: BEFORE });
  await ask({ operation: "document.normalize", path: REPORT });
  const changed = text(REPORT).replace("updated: 2026-12-22", "updated: 2026-12-24");
  await clock.until(app.vault.modify(app.vault.getFileByPath(REPORT), changed));
  app.commands.executeCommandById("orbit-personal:undo-normalize-document-properties");
  await clock.advance(3000);
  assert.equal(text(REPORT), changed);
  assert.ok(host.messages.some(message => message.includes("已恢复 0 篇") && message.includes(REPORT)), host.messages.join(" | "));
});
