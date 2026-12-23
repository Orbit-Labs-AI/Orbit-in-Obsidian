import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceScene } from "./helpers-service.mjs";

async function threadIn(t) {
  const scene = await serviceScene(t, { "a.md": "# Plan\n\nText.\n" }), { host, plugin, workspace, state } = scene;
  const i18n = host.box.source("orbit-core/runtime/i18n.js");
  i18n.registerCatalogs([() => host.box.source("orbit-core/locales/collab/identity.js")]);
  i18n.configureI18n({ language: "zh-CN" });
  const expectedSourceHash = [...workspace.documents.values()].find(document => document.source.path === "a.md").source.documentHash;
  const anchor = await plugin.api.capture({ path: "a.md", expectedHash: expectedSourceHash, from: 0, to: 0 });
  const { id } = await plugin.api.add({ topicKind: "document", text: "First", anchor, expectedSourceHash });
  const { heads, comments } = await plugin.api.thread(id), current = { expectedSourceHash, expectedTopicHeads: heads };
  const reply = () => plugin.api.add({ topicKind: "document", topicId: id, parentId: id, text: "Reply", expectedParentHeads: comments[0].heads, ...current });
  const resolve = () => plugin.api.resolve(id, true, { expectedHeads: heads, ...current });
  return { workspace, state, reasons: async () => Promise.all([reply, resolve].map(async act => { try { await act(); return ""; } catch (error) { return error.memberMessage || error.message; } })) };
}

test("a reply or Resolve from another plugin on a note whose properties cannot be read says which note to repair", async t => {
  const { workspace, reasons } = await threadIn(t);
  workspace.quarantine.set("a.md", new Error("Map keys must be unique at line 3, column 1:\n\ntitle: Plan\n^\n"));
  const reason = "Orbit 无法索引 a.md，修复这篇笔记之前不会从这里修改它：这篇笔记开头的属性无法读取。";
  assert.deepEqual(await reasons(), [reason, reason]);
});

test("a reply or Resolve from another plugin says why nothing can be written to the shared records now", async t => {
  const { workspace, state, reasons } = await threadIn(t);
  workspace.plugin.storeMoving = true;
  const moving = "Orbit 正在把共享记录迁移到新的存储结构，请稍后再试。";
  assert.deepEqual(await reasons(), [moving, moving]);
  workspace.plugin.storeMoving = false;
  state.actor = null;
  assert.equal((await reasons())[0], "请先刷新身份，再写入协作数据。");
});
