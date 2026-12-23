import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const BOBS = "Team/Bob (@bob)/任务与待办.md";
const SHARED = { path: BOBS, owner: "bob", stage: "converted-twice", line: null, message: "One mention was made into two tasks before the devices had synced, and both have the same ID. The owner of this note settles it with Keep both tasks, under Identity and members." };

async function overview(t, actor, entry) {
  const host = createObsidian(), { app, clock } = host, listeners = new Set(), kept = [], held = [entry];
  await host.start();
  const { source } = host.sandbox();
  source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  const plugin = {
    app, dialogs: new Set(), settings: { language: "en" }, journal: { get: () => null, errors: () => [] }, getActor: () => actor, getMembers: () => [{ id: "alice", label: "alice" }, { id: "bob", label: "bob" }],
    admins: () => [], isAdmin: () => false, problems: () => [], subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, registerEvent() {}, notifyError(error) { throw error; },
    workspaceService: { setAside: () => [...held], recheck() {}, async keepBothTasks(path) { kept.push(path); held.length = 0; } },
  };
  const { IdentityOverviewModal } = source("orbit-identity/src/dialogs.js"), modal = new IdentityOverviewModal(plugin);
  modal.open();
  t.after(async () => { modal.close(); await host.dispose(); });
  await clock.advance(100);
  const banner = () => modal.contentEl.querySelector(".orbit-identity-set-aside");
  return { banner, kept, clock, keep: () => modal.contentEl.querySelector('[data-action="keep-both-tasks"]') };
}

test("the owner of a note in which two tasks share an ID keeps both with one button, and the notice goes", async t => {
  const d = await overview(t, "bob", SHARED);
  assert.match(d.banner().textContent, /One mention was made into two tasks/);
  assert.equal(d.keep().textContent, "Keep both tasks");
  d.keep().click();
  await d.clock.advance(100);
  assert.deepEqual([d.kept, d.banner()], [[BOBS], null]);
});

test("a colleague reads who can settle two tasks that share an ID, and a damaged note offers no such button", async t => {
  const colleague = await overview(t, "alice", SHARED);
  assert.match(colleague.banner().textContent, /The owner of this note settles it/);
  assert.ok(!colleague.keep());
  assert.ok(!(await overview(t, "bob", { ...SHARED, stage: "duplicate-id", message: "Duplicate task/block ID" })).keep());
});

async function inChinese(t) {
  const host = createObsidian();
  await host.start();
  t.after(() => host.dispose());
  const { source } = host.sandbox();
  source("orbit-identity/src/plugin.js");
  const { configureI18n, t: say } = source("orbit-core/runtime/i18n.js");
  configureI18n(() => "zh-CN");
  return { say, source, ...source("orbit-collab-core/set-aside.js") };
}

test("the reason for two tasks that share an ID, its button and what refuses the button are Chinese in the Chinese interface", async t => {
  const { say, setAsideReason } = await inChinese(t);
  assert.ok(setAsideReason(SHARED).includes(say("Keep both tasks")), "the reason names the button as it stands there");
  for (const text of [SHARED.message, "Only the owner of this note can do this, and only while two tasks share an ID.", "The task note changed in the meantime, so nothing was written.", "Keep both tasks"]) {
    assert.match(say(text), /^\P{Script=Latin}*(?:ID\P{Script=Latin}*)*$/u, text);
  }
});

test("every reason why the reader of a note sets it aside is a Chinese sentence without the program's own words", async t => {
  const { setAsideReason, source } = await inChinese(t);
  const { scanMarkdown } = source("orbit-core/collab/markdown.js"), format = fs.readFileSync(new URL("../../orbit-core/collab/task-note-format.js", import.meta.url), "utf8");
  const { WorkspaceService } = source("orbit-collab-core/workspace.js"), { parseSource } = WorkspaceService.prototype;
  const reader = [format.slice(0, format.indexOf("function insertBlock")), scanMarkdown, parseSource].map(String).join("\n");
  const reasons = [...new Set([...reader.matchAll(/(?:Error|fail)\((?:"([^"]+)"|`([^`]+)`)/g)].map(([, text, template]) => text || template.replace(/\$\{[^}]*\}/g, "orbit-x")))];
  assert.ok(reasons.length > 30, String(reasons.length));
  const broken = [() => JSON.parse('{"a":1 "b"}'), () => JSON.parse('{"a')].map(read => { try { read(); } catch (error) { return error.message; } });
  const others = ["Source exceeds 1 MiB; narrow or split it.", "Source moved or was replaced during scanning; refresh the scope.", "Frontmatter must be an object.", "Nested mappings are not allowed in compact mappings at line 1, column 8:", "EACCES: permission denied, open 'x'"];
  for (const message of [...reasons, ...broken, ...others]) {
    const shown = setAsideReason({ stage: "parse", message, line: 3 });
    assert.match(shown, /^第 3 行：.*\p{Script=Han}/u, message);
    assert.deepEqual((shown.match(/[A-Za-z]+/g) || []).filter(word => !["Git", "ID", "KiB", "MiB", "Orbit", "YYYY", "MM", "DD"].includes(word)), [], message + " → " + shown);
  }
  for (const stage of ["reconcile", "duplicate-id"]) assert.match(setAsideReason({ stage, message: "Duplicate task/block ID x." }), /\p{Script=Han}/u);
  assert.equal(setAsideReason({ stage: "parse", message: "Something new" }), "Orbit 无法读取这篇笔记：Something new", "an unknown reason keeps its words");
});
