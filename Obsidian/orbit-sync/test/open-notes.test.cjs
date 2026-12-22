"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");
const { NoteHost, NoteView, wait } = require("./note-view.cjs");

const HOST = new Proxy({ Platform: {}, setIcon() {}, parseYaml: () => ({}), normalizePath: value => value }, { get: (target, key) => (key in target ? target[key] : class {}) });
const SyncPlugin = (loaded => loaded.default || loaded)(loadLocal(path.resolve(__dirname, "../src/plugin.js"), HOST));
const PAGE = "notes/page.md", OTHER = "notes/other.md", LIST = "notes/list.md", WINDOWS = "notes/windows.md", LOCKS = Symbol.for("orbit-sync.locks");
const front = lines => `---\n${lines.join("\n")}\n---\n`;
const OLD = `${front(["added: 2026-11-01", "updated: 2026-11-02", "status: review"])}\n第一段。\n\n第二段。\n`;
const NEW = `${front(["added: 2026-11-01", "updated: 2026-11-03"])}\n第一段，已经批准。\n\n第二段。\n`;
const ORDERS = [[false, "Obsidian notices the file after the merge"], [true, "Obsidian notices the file first"]];

async function scene(t, { mode = "source", early = false, afterFastForward = null, verify = null } = {}) {
  const s = scratchRepos("orbit-open-notes-");
  t.after(() => s.cleanup());
  s.commitAs(s.maint, "start", { [PAGE]: OLD, [OTHER]: "另一篇。\n", [LIST]: "条款\n\n1. 甲\n2. 乙\n3. 丙\n4. 丁\n", [WINDOWS]: "一\r\n二\r\n", ".obsidian/app.json": "{}\n" });
  s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
  const host = new NoteHost(s.bob), plugin = host.plugin(SyncPlugin);
  const engine = (plugin.engine = engineFor(s, s.bob, { hooks: { editors: list => plugin.editorSession(list), saveEditors: () => plugin.saveEditors(), ...(verify ? { verifyObsidian: verify } : {}) } }));
  const run = engine.git.run;
  engine.git.run = async (args, options) => {
    const result = await run(args, options);
    if (args[0] === "merge") { await afterFastForward?.(host); if (early) await host.noticed(); }
    return result;
  };
  await engine.cycle("manual");
  const view = mode ? await host.show(PAGE, mode) : null;
  const settle = async () => { await host.noticed(); await wait(30); };
  return {
    s, host, plugin, engine, view, settle,
    team: (p = PAGE) => s.remoteText(p),
    publish: (files, message = "team") => s.commitAs(s.maint, message, files),
    pull: async () => { await engine.cycle("timer"); await settle(); },
    commit: async () => { for (const open of host.views) await open.autosave(); engine.dirty = true; await engine.cycle("change"); await settle(); },
  };
}

test("the commit step never saves an old buffer over another writer, even when the member has typed", async () => {
  const host = new NoteHost(""), plugin = host.plugin(SyncPlugin), writes = [];
  host.vault.adapter.read = async () => OLD;
  host.vault.adapter.write = async p => { writes.push(p); };
  const stale = await host.show(PAGE, "source"), typed = await host.show(OTHER, "source");
  stale.lastSavedData = NEW;
  typed.type("第三段。\n");
  await wait(30);
  host.vault.adapter.read = async () => NEW;
  await plugin.saveEditors();
  assert.deepEqual(writes, []);
  assert.equal(typed.getViewData(), OLD + "第三段。\n");
  assert.equal(typed.dirty, true);
});

for (const [early, order] of ORDERS) {
  test(`an open note takes a pull in exactly as the team wrote it, without properties that went away, with list numbers that skip and with its own line ends; nothing goes back to the team and nothing can be undone (${order})`, async t => {
    const at = await scene(t, { early }), list = await at.host.show(LIST, "source"), pulled = "条款\n\n1. 甲\n3. 丙\n4. 丁\n", windows = "一，团队补充\r\n二\r\n";
    await at.host.show(WINDOWS, "source");
    at.publish({ [PAGE]: NEW, [LIST]: pulled, [WINDOWS]: windows });
    await at.pull(); await at.commit();
    assert.equal(at.team(), NEW);
    assert.equal(at.view.getViewData(), NEW);
    assert.equal(at.view.properties, NEW.slice(0, at.view.properties.length), "the Properties panel shows the pulled properties");
    assert.equal(at.team(LIST), pulled);
    assert.equal(list.getViewData(), pulled);
    assert.equal(at.team(WINDOWS), windows);
    assert.deepEqual([at.view.undoSteps, list.undoSteps], [[], []]);
    at.view.type("第三段。\n");
    assert.deepEqual(at.view.undoSteps, [NEW], "only the member's own typing can be undone");
  });

  test(`Reading view takes in a pull before switching to editing, both alone and with another pane open (${order})`, async t => {
    const at = await scene(t, { early, mode: "preview" }), behind = await at.host.show(PAGE, "source");
    const single = await at.host.show(OTHER, "preview"), other = "另一篇，团队已更新。\n";
    at.plugin.app.workspace.activeLeaf = { view: at.view };
    at.publish({ [PAGE]: NEW, [OTHER]: other });
    await at.pull();
    assert.equal(behind.getViewData(), NEW);
    assert.equal(at.view.getViewData(), NEW);
    assert.equal(single.getViewData(), other);
    await at.view.setMode("source"); await single.setMode("source"); await at.commit();
    assert.equal(at.view.getViewData(), NEW);
    assert.equal(behind.getViewData(), NEW);
    assert.equal(single.getViewData(), other);
    assert.equal(at.team(), NEW);
    assert.equal(at.team(OTHER), other);
  });

  test(`a pull whose check of the settings fails leaves no open note on its earlier text (${order})`, async t => {
    let failing = true;
    const at = await scene(t, { early, verify: async () => { if (failing) { failing = false; throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); } return []; } });
    at.publish({ [PAGE]: NEW, ".obsidian/app.json": "{\"spellcheck\":true}\n" });
    await at.pull();
    assert.equal(at.engine.state.state, "error");
    await at.commit();
    assert.equal(at.team(), NEW);
    assert.equal(at.view.getViewData(), NEW);
  });

}

test("text typed while a pull lands is kept together with the pulled change, also when Obsidian quits before the sync has finished", async t => {
  const at = await scene(t, { early: true, verify: () => new Promise(() => {}), afterFastForward: host => host.views[0].type("第三段，刚刚输入。\n") });
  at.publish({ [PAGE]: NEW, ".obsidian/app.json": "{\"spellcheck\":true}\n" });
  void at.engine.cycle("timer");
  for (let i = 0; i < 200 && !at.view.getViewData().includes("已经批准"); i++) await wait(10);
  await at.view.quit();
  globalThis[LOCKS].delete(at.s.bob);
  const restarted = engineFor(at.s, at.s.bob);
  await restarted.cycle("startup");
  assert.equal(at.team(), `${NEW}第三段，刚刚输入。\n`);
});

test("opening another note in the same pane while a pull lands leaves both notes as they are", async t => {
  const at = await scene(t, { early: true, afterFastForward: host => host.views[0].open(host.file(OTHER)) });
  at.publish({ [PAGE]: NEW });
  await at.pull(); await at.commit();
  assert.equal(at.view.getViewData(), "另一篇。\n");
  assert.equal(at.team(OTHER), "另一篇。\n");
  assert.equal(at.team(), NEW);
});

test("a note that Obsidian is still loading while a pull changes it is never emptied", async t => {
  let release = null, loaded = null;
  const at = await scene(t, { mode: null, afterFastForward: async () => { release(); await loaded; } });
  at.publish({ [PAGE]: NEW });
  at.host.queue = new Promise(resolve => { release = resolve; });
  const view = new NoteView(at.host);
  at.host.views.push(view);
  loaded = view.open(at.host.file(PAGE));
  await at.pull(); await at.commit();
  assert.equal(view.getViewData(), NEW);
  assert.equal(at.team(), NEW);
});

test("a property the member edits in the Properties panel while a pull lands is kept with the pulled change", async t => {
  const edited = OLD.replace("added: 2026-11-01", "added: 2026-10-30");
  const at = await scene(t, { afterFastForward: host => { void host.views[0].saveFrontmatter(edited); } });
  at.publish({ [PAGE]: OLD.replace("第二段。", "第二段，团队补充。") });
  await at.pull(); await at.commit(); await at.commit();
  assert.match(at.team(), /added: 2026-10-30/);
  assert.match(at.team(), /团队补充/);
});

test("a pull never disturbs an input method that is composing, and the note takes the change in as soon as the composition ends", async t => {
  const at = await scene(t, { early: true, afterFastForward: host => { host.views[0].type("pin"); host.views[0].editor.cm.composing = true; } });
  at.publish({ [PAGE]: NEW });
  await at.pull();
  assert.equal(at.view.getViewData(), `${OLD}pin`);
  at.view.editor.cm.composing = false;
  await at.commit(); await at.commit();
  assert.equal(at.view.getViewData(), `${NEW}pin`);
  assert.equal(at.team(), `${NEW}pin`);
});

test("when an editor does not take the pulled text, the note waits for its merge and the team keeps its own version", async t => {
  const at = await scene(t);
  at.publish({ [PAGE]: NEW });
  at.view.refuses = true;
  await at.engine.cycle("timer");
  assert.equal(at.view.lastSavedData, OLD, "the view still says what its text is based on");
  at.view.refuses = false;
  await at.commit(); await at.commit();
  assert.equal(at.team(), NEW);
  assert.equal(at.view.getViewData(), NEW);
});

test("text whose save is still being written when a pull lands is kept together with the pulled change", async t => {
  const at = await scene(t, { afterFastForward: host => {
    const write = host.modify.bind(host);
    host.modify = async (note, text) => { host.modify = write; await wait(400); return write(note, text); };
    host.views[0].type("第三段，正在保存。\n");
    void host.views[0].save();
  } });
  at.publish({ [PAGE]: NEW });
  await at.pull(); await wait(500); await at.commit(); await at.commit();
  assert.equal(at.team(), `${NEW}第三段，正在保存。\n`);
  assert.equal(at.view.getViewData(), at.team());
});
