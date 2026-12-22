"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");
const { NoteHost, wait } = require("./note-view.cjs");

const HOST = new Proxy({ Platform: {}, setIcon() {}, parseYaml: () => ({}), normalizePath: value => value }, { get: (target, key) => (key in target ? target[key] : class {}) });
const SyncPlugin = (loaded => loaded.default || loaded)(loadLocal(path.resolve(__dirname, "../src/plugin.js"), HOST));
const PAGE = "notes/page.md", OTHER = "notes/other.md", LIST = "notes/list.md", WINDOWS = "notes/windows.md", LOCKS = Symbol.for("orbit-sync.locks");
const front = lines => `---\n${lines.join("\n")}\n---\n`;
const OLD = `${front(["added: 2026-11-01", "updated: 2026-11-02", "status: review"])}\n第一段。\n\n第二段。\n`;
const NEW = `${front(["added: 2026-11-01", "updated: 2026-11-03"])}\n第一段，已经批准。\n\n第二段。\n`;
const ORDERS = [[false, "Obsidian notices the file after the merge"], [true, "Obsidian notices the file first"]];

async function scene(t, { mode = "source", early = false, queued = false, notes = {}, beforeSession = null, beforeGit = null, afterFastForward = null, verify = null } = {}) {
  const s = scratchRepos("orbit-open-notes-");
  t.after(() => s.cleanup());
  s.commitAs(s.maint, "start", { [PAGE]: OLD, [OTHER]: "另一篇。\n", [LIST]: "条款\n\n1. 甲\n2. 乙\n3. 丙\n4. 丁\n", [WINDOWS]: "一\r\n二\r\n", ".obsidian/app.json": "{}\n", ...notes });
  s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
  const host = new NoteHost(s.bob), plugin = host.plugin(SyncPlugin);
  const editors = list => { const prepare = beforeSession; beforeSession = null; prepare?.(host); return plugin.editorSession(list); };
  const engine = (plugin.engine = engineFor(s, s.bob, { hooks: { editors, saveEditors: () => plugin.saveEditors(), ...(verify ? { verifyObsidian: verify } : {}) } }));
  const run = engine.git.run;
  engine.git.run = async (args, options) => {
    if (args[0] !== "merge") return run(args, options);
    const prepare = beforeGit;
    beforeGit = null;
    prepare?.(host);
    const result = await (queued ? host.vault.adapter.queue(() => run(args, options)) : run(args, options));
    await afterFastForward?.(host);
    if (early) await host.noticed();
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
  fs.rmSync(path.join(at.s.bob, ".git/orbit-sync.lock"), { force: true });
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
  const at = await scene(t, { mode: null, afterFastForward: async () => { await release(); await loaded; } });
  at.publish({ [PAGE]: NEW });
  release = at.host.hold();
  const view = new at.host.View(at.host);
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

const TYPED = "第三段，刚刚输入。\n";
const MOMENTS = {
  "a save that waits in Obsidian's file queue before the pull begins": { begin: at => { at.view.type(TYPED); at.saving.push(at.view.save()); } },
  "a save that joins the queue when Git starts": { start: at => { at.view.type(TYPED); at.saving.push(at.view.save()); } },
  "a save of a pane in the background": { count: 2, start: at => { at.views[1].type(TYPED); at.saving.push(at.views[1].save()); } },
  "a pane that is closed with unsaved text": { land: at => { at.view.type(TYPED); at.host.views.splice(at.host.views.indexOf(at.view), 1); at.view.containerEl.isConnected = false; at.saving.push(at.view.open(null)); } },
  "a save that lands right after Git": { land: at => { at.view.type(TYPED); return at.view.save(); } },
  "typing that is not saved yet": { land: at => { at.view.type(TYPED); } },
  "another plugin's edit of the pulled text": { land: at => at.host.vault.process(at.file, text => text + TYPED) },
  "another plugin's edit of a note in Reading view": { mode: "preview", land: at => at.host.vault.process(at.file, text => text + TYPED) },
};
const PULLS = {
  "while Git writes beside Obsidian's file queue": {},
  "while Git has its turn in Obsidian's file queue": { queued: true, early: true },
  "when the check of the pulled settings fails": { early: true, verify: async () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); } },
};
for (const [when, options] of Object.entries(PULLS)) {
  test(`what is typed, what is pulled and what another plugin writes all stay in an open note ${when}`, async t => {
    const notes = Object.entries(MOMENTS).map(([name, moment], index) => ({ name, mode: "source", count: 1, ...moment, path: `notes/moment-${index}.md`, saving: [] }));
    let free = null, landed = false;
    const at = await scene(t, {
      ...options, mode: null, notes: Object.fromEntries(notes.map(note => [note.path, OLD])),
      beforeSession: host => { if (!options.queued) free = host.hold(); for (const note of notes) note.begin?.(note); },
      beforeGit: () => { for (const note of notes) note.start?.(note); },
      afterFastForward: async () => { if (landed) return; landed = true; await free?.(); for (const note of notes) await note.land?.(note); },
    });
    for (const note of notes) {
      Object.assign(note, { host: at.host, file: at.host.file(note.path), views: [] });
      for (let i = 0; i < note.count; i++) note.views.push(await at.host.show(note.path, note.mode));
      [note.view] = note.views;
    }
    at.publish({ ...Object.fromEntries(notes.map(note => [note.path, NEW])), ".obsidian/app.json": "{\"spellcheck\":true}\n" });
    await at.pull();
    await Promise.all(notes.flatMap(note => note.saving));
    await at.commit(); await at.commit();
    const all = read => Object.fromEntries(notes.map(note => [note.name, read(note)])), expected = all(() => NEW + TYPED);
    assert.deepEqual(all(note => at.team(note.path)), expected);
    assert.deepEqual(all(({ views }) => views.find(view => view.file && view.getViewData() !== NEW + TYPED)?.getViewData() ?? NEW + TYPED), expected, "every pane shows it");
  });
}

test("the Properties panel shows what a pull merged with unsaved text, so its next edit brings no removed property back", async t => {
  const at = await scene(t, { afterFastForward: host => host.views[0].type(TYPED) }), change = text => text.replace("added: 2026-11-01", "added: 2026-10-30");
  at.publish({ [PAGE]: NEW });
  await at.pull(); await at.commit();
  assert.equal(at.view.properties, NEW.slice(0, at.view.properties.length));
  await at.view.saveFrontmatter(at.view.getViewData().replace(/^---\n[\s\S]*?\n---/, change(at.view.properties)));
  await at.commit();
  assert.equal(at.team(), change(NEW) + TYPED);
});

test("typing in the passage a pull changed stays in the note, and the team's version goes into one conflict record, whether Obsidian saves before or after the merge", async t => {
  const saved = "notes/saved.md", mine = "第一段，成员改写。", retype = view => view.dispatch({ changes: { from: OLD.indexOf("第一段"), to: OLD.indexOf("第一段") + 4, insert: mine }, userEvent: "input" });
  const at = await scene(t, { notes: { [saved]: OLD }, afterFastForward: async host => { for (const view of host.views) retype(view); await host.views[1].save(); } });
  await at.host.show(saved, "source");
  at.publish({ [PAGE]: NEW, [saved]: NEW });
  await at.pull(); await at.engine.idle(); await at.commit(); await at.commit();
  const names = at.s.git(at.s.remote, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "collab").split("\n").filter(name => /conflicts\/[^/]+\.json$/.test(name));
  const records = names.map(name => JSON.parse(at.s.git(at.s.remote, "show", `collab:${name}`)));
  assert.deepEqual(records.map(({ path: p, theirs }) => [p, theirs.trim()]).sort(), [[PAGE, "第一段，已经批准。"], [saved, "第一段，已经批准。"]].sort());
  for (const p of [PAGE, saved]) assert.equal(at.team(p), NEW.replace("第一段，已经批准。", mine), p);
});

test("a note renamed by a pull takes along what is typed, also in its last moment; its tab follows, the old path stays gone, and a tab that shows another note by then is left alone", async t => {
  const moved = "notes/moved.md", second = "notes/second.md", secondMoved = "notes/second-moved.md", late = "第四段，改名时输入。\n";
  const at = await scene(t, { notes: { [second]: OLD }, afterFastForward: host => { for (const view of host.views) view.type(TYPED); } });
  const other = await at.host.show(second, "source"), blob = at.engine.blobAt.bind(at.engine);
  at.engine.blobAt = async key => {
    const value = await blob(key);
    if (key === `HEAD:${moved}`) at.view.type(late);
    if (key === `HEAD:${secondMoved}`) { other.file = null; await other.open(at.host.file(OTHER)); other.leaf.working = true; }
    return value;
  };
  at.publish({ [PAGE]: null, [moved]: OLD, [second]: null, [secondMoved]: OLD });
  await at.pull();
  other.leaf.working = false;
  await at.commit(); await at.commit();
  assert.deepEqual([at.team(moved), at.team(PAGE), at.view.file.path], [OLD + TYPED + late, null, moved]);
  assert.equal(at.view.getViewData(), at.team(moved));
  assert.deepEqual([at.team(secondMoved), at.team(second)], [OLD + TYPED, null]);
  assert.deepEqual([at.team(OTHER), other.getViewData()], ["另一篇。\n", "另一篇。\n"]);
});

test("a note that a pull deletes stays for the team with the text being typed in it, also when Obsidian has closed its tab before the merge", async t => {
  for (const closed of [false, true]) {
    const at = await scene(t, { afterFastForward: async host => { host.views[0].type(TYPED); if (closed) await host.noticedRemoval(PAGE); } });
    at.publish({ [PAGE]: null });
    await at.pull(); await at.commit(); await at.commit();
    assert.equal(at.team(), OLD + TYPED, closed ? "closed" : "open");
  }
});
