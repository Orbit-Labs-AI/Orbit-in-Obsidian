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

async function scene(t, { mode = "source", early = false, queued = false, notes = {}, beforePull = null, beforeGit = null, afterFastForward = null, verify = null, access = null } = {}) {
  const s = scratchRepos("orbit-open-notes-");
  t.after(() => s.cleanup());
  s.commitAs(s.maint, "start", { [PAGE]: OLD, [OTHER]: "另一篇。\n", [LIST]: "条款\n\n1. 甲\n2. 乙\n3. 丙\n4. 丁\n", [WINDOWS]: "一\r\n二\r\n", ".obsidian/app.json": "{}\n", ...notes });
  s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
  const host = new NoteHost(s.bob), plugin = host.plugin(SyncPlugin);
  const engine = (plugin.engine = engineFor(s, s.bob, { hooks: { ...(access ? { access: () => access } : {}), notes: plugin.notes, saveEditors: () => plugin.saveEditors(), ...(queued ? { turnsLost: () => 0 } : {}), ...(verify ? { verifyObsidian: verify } : {}) } }));
  if (queued) engine.git.land = work => host.vault.adapter.queue(work);
  const expect = plugin.notes.expect.bind(plugin.notes);
  plugin.notes.expect = moves => { const prepare = beforePull; beforePull = null; prepare?.(host); expect(moves); };
  const land = engine.landVersions;
  engine.landVersions = async (...pull) => {
    const prepare = beforeGit;
    beforeGit = null;
    prepare?.(host);
    const result = await land.apply(engine, pull);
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

function conflictsOf(at) {
  const names = at.s.git(at.s.remote, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "collab").split("\n").filter(name => /conflicts\/[^/]+\.json$/.test(name));
  return names.map(name => JSON.parse(at.s.git(at.s.remote, "show", `collab:${name}`)));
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

  test(`Reading view takes in a pull before switching to editing, both alone and with another pane open, and nothing of it can be undone afterwards (${order})`, async t => {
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
    assert.deepEqual([at.view, single, behind].map(view => view.undoSteps), [[], [], []]);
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
      beforePull: host => { if (!options.queued) free = host.hold(); for (const note of notes) note.begin?.(note); },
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

const replaced = (view, before, insert) => {
  const from = view.getViewData().indexOf(before);
  assert.ok(from >= 0, `${before} is shown`);
  view.dispatch({ changes: { from, to: from + before.length, insert }, userEvent: "input" });
};

test("typing in a passage that a pull changed or removed stays in the note, and each version of the team becomes one conflict record, whether Obsidian saves before or after the merge", async t => {
  const days = "# 周一\n\n待核对。\n\n# 周二\n\n待补充。\n", mine = "第一段，成员改写。";
  const cases = {
    "typed.md": { team: NEW, retype: [["第一段。", mine]], theirs: ["第一段，已经批准。"] },
    "saved.md": { team: NEW, retype: [["第一段。", mine]], save: true, theirs: ["第一段，已经批准。"] },
    "typed-on.md": { team: NEW, retype: [["第一段。", mine]], save: true, then: TYPED, theirs: ["第一段，已经批准。"] },
    "removed.md": { team: OLD.replace("第一段。\n", ""), retype: [["第一段。", mine]], theirs: [""] },
    "removed-saved.md": { team: OLD.replace("第一段。\n", ""), retype: [["第一段。", mine]], save: true, theirs: [""] },
    "twice.md": { old: days, team: days.replace("待核对。", "批准。").replace("待补充。", "批准。"), retype: [["待核对。", "同意修改。"], ["待补充。", "重新考虑。"]], theirs: ["批准。", "批准。"] },
  }, pathOf = name => `notes/${name}`, names = Object.keys(cases);
  const at = await scene(t, { queued: true, mode: null, notes: Object.fromEntries(names.map(name => [pathOf(name), cases[name].old || OLD])), afterFastForward: async host => {
    for (const view of host.views) {
      const { retype, save, then } = cases[view.file.path.slice("notes/".length)];
      for (const change of retype) replaced(view, ...change);
      if (save) await view.save();
      if (then) view.type(then);
    }
  } });
  for (const name of names) await at.host.show(pathOf(name), "source");
  at.publish(Object.fromEntries(names.map(name => [pathOf(name), cases[name].team])));
  await at.pull(); await at.engine.idle(); await at.commit(); await at.commit();
  const records = conflictsOf(at);
  for (const name of names) {
    const { retype, theirs } = cases[name], own = records.filter(record => record.path === pathOf(name));
    for (const [, words] of retype) assert.equal(at.team(pathOf(name)).split(words).length, 2, `${name} keeps ${words}`);
    assert.deepEqual(own.map(record => record.theirs.trim()).sort(), theirs, name);
    assert.deepEqual(own.map(record => record.ours.trim()).sort(), retype.map(([, words]) => words).sort(), name);
    assert.ok(own.every(record => record.oursLogin === "bob" && record.theirsLogin === "maint"), name);
  }
  assert.ok(at.team(pathOf("typed-on.md")).endsWith(TYPED));
  assert.equal(at.team(pathOf("typed.md")), NEW.replace("第一段，已经批准。", mine), "properties and other places are the team's");
});

test("a change that the edit rules hold back stays on this device together with the record that quotes it, and both go to the team once the change is allowed", async t => {
  const { parseAccess } = require("../../orbit-collab-core/access"), secret = "成员尚未发布的内容。", saved = "notes/saved.md";
  const at = await scene(t, { queued: true, notes: { [saved]: OLD }, afterFastForward: async host => { for (const view of host.views) replaced(view, "第一段。", secret); await host.views[1].save(); } });
  await at.host.show(saved, "source");
  const rules = editors => parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "notes/": { owners: ["maint"], editors } } })).rules;
  let guard = { rules: rules([]), admins: ["maint"], actor: "bob", key: "closed" };
  Object.assign(at.engine.hooks, { access: () => guard, accessContext: () => ({ members: [{ id: "maint" }, { id: "bob" }], key: "members" }) });
  at.publish({ [PAGE]: NEW, [saved]: NEW });
  await at.pull(); await at.engine.idle(); await at.commit(); await at.commit();
  for (const p of [PAGE, saved]) {
    assert.equal(at.team(p), NEW, p);
    assert.ok(at.s.read(at.s.bob, p).includes(secret), p);
  }
  assert.deepEqual(at.engine.status().heldAccess.map(item => [item.path, item.conflicts]).sort(), [[PAGE, 1], [saved, 1]].sort());
  assert.deepEqual(conflictsOf(at), []);
  assert.equal(at.s.git(at.s.remote, "log", "--all", "-S", secret, "--format=%h").trim(), "", "no commit of the team ever held these words");
  guard = { ...guard, rules: rules(["bob"]), key: "open" };
  await at.commit(); await at.commit();
  assert.deepEqual(conflictsOf(at).map(record => [record.path, record.ours.trim()]).sort(), [[PAGE, secret], [saved, secret]].sort());
  assert.ok(at.team(PAGE).includes(secret));
});

test("a dispute stays on record while its note is still being written or could not be saved, and goes to the team together with the note", async t => {
  for (const reason of ["still being written", "not saved"]) {
    const at = await scene(t, { queued: true }), { notes } = at.plugin, { isHalfWritten, meetAll } = notes, from = OLD.indexOf("第一段");
    let waiting = true;
    at.view.dispatch({ changes: { from, to: from + 3, insert: "第一段，成员改写" }, userEvent: "input.type" });
    at.publish({ [PAGE]: NEW });
    await at.pull();
    if (reason === "still being written") notes.isHalfWritten = p => (waiting && p === PAGE) || isHalfWritten.call(notes, p);
    else notes.meetAll = async () => { const met = await meetAll.call(notes); return waiting ? { ...met, failed: [PAGE] } : met; };
    for (let step = 0; step < 2; step++) {
      await at.commit();
      assert.deepEqual([at.engine.heldConflicts.count(PAGE), at.team(), conflictsOf(at).length], [1, NEW, 0], reason);
    }
    waiting = false;
    await at.commit();
    assert.match(at.team(), /成员改写/, reason);
    assert.deepEqual(conflictsOf(at).map(item => [item.path, /已经批准/.test(item.theirs)]), [[PAGE, true]], reason);
  }
});

test("a held note that is open in two panes takes the team's change in once, with what is typed meanwhile, and stays held", async t => {
  const { parseAccess } = require("../../orbit-collab-core/access"), own = OLD.replace("第二段。", "第二段，成员的修改。");
  const at = await scene(t, { queued: true, afterFastForward: host => host.views[1].type(TYPED) }), second = await at.host.show(PAGE, "source");
  const { rules } = parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "notes/": { owners: ["maint"], editors: [] } } }));
  Object.assign(at.engine.hooks, { access: () => ({ rules, admins: ["maint"], actor: "bob", key: "closed" }), accessContext: () => ({ members: [{ id: "maint" }, { id: "bob" }], key: "members" }) });
  replaced(at.view, "第二段。", "第二段，成员的修改。");
  await at.commit();
  at.publish({ [PAGE]: NEW });
  await at.pull(); await at.commit();
  const both = NEW.replace("第二段。", "第二段，成员的修改。") + TYPED;
  assert.equal(at.s.read(at.s.bob, PAGE), both);
  for (const view of [at.view, second]) assert.equal(view.getViewData(), both);
  assert.equal(at.team(), NEW);
  assert.deepEqual(at.view.undoSteps.concat(second.undoSteps).filter(text => text !== OLD && text !== own), [], "the team's change is no step of undo");
  assert.deepEqual(at.engine.status().heldAccess.map(item => item.path), [PAGE]);
});

test("what a plugin or the member removes from the pulled text stays removed, an editor that refused it sends nothing back, and one failed read loses nothing", async t => {
  const added = "待确认的条款。\n", pulled = OLD.replace("第二段。", `${added}第二段。`), P = name => `notes/${name}.md`, names = ["plugin-deletes", "plugin-edits", "refuses", "unreadable"];
  const at = await scene(t, { queued: true, mode: null, notes: Object.fromEntries(names.map(name => [P(name), OLD])), afterFastForward: async host => {
    await host.vault.process(host.file(P("plugin-deletes")), text => text.replace(added, ""));
    await host.vault.process(host.file(P("plugin-edits")), text => text.replace(added, "已确认的条款。\n"));
    await host.vault.process(host.file(P("unreadable")), text => `${text}程序编辑。\n`);
    await host.loaded();
    const { process } = host.vault;
    host.vault.process = (file, change) => {
      if (file.path !== P("unreadable")) return process(file, change);
      host.vault.process = process;
      return host.vault.adapter.queue(async () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); });
    };
  } });
  for (const name of names) await at.host.show(P(name), "source");
  const sibling = await at.host.show(P("refuses"), "source");
  sibling.refuses = true;
  at.publish(Object.fromEntries(names.map(name => [P(name), name === "refuses" ? NEW : pulled])));
  await at.pull();
  sibling.refuses = false;
  sibling.type(TYPED);
  await sibling.save();
  await at.commit(); await at.commit();
  assert.deepEqual(Object.fromEntries(names.map(name => [name, at.team(P(name))])), {
    "plugin-deletes": OLD, "plugin-edits": pulled.replace(added, "已确认的条款。\n"), refuses: NEW + TYPED, unreadable: `${pulled}程序编辑。\n`,
  });
  for (const view of at.host.views) assert.equal(view.getViewData(), at.team(view.file.path), view.file.path);
});

test("a program that writes the text from before a pull over it takes no change of the team back, in a numbered list as little as in one with bullets", async t => {
  const items = ["甲方报价", "乙方合同", "丙方验收"];
  for (const [kind, mark] of [["bullets", () => "- "], ["numbers", n => `${n + 1}. `]]) {
    const list = (...lines) => lines.map((line, n) => `${mark(n)}${line}\n`).join("");
    let landed = false;
    const at = await scene(t, { notes: { [LIST]: list(...items) }, afterFastForward: host => { if (landed) return; landed = true; fs.writeFileSync(path.join(host.root, LIST), list("新的一项", ...items)); } });
    const view = await at.host.show(LIST, "source");
    at.publish({ [LIST]: list(...items.slice(1)) });
    await at.pull(); await at.commit(); await at.commit();
    assert.deepEqual([at.team(LIST), view.getViewData(), conflictsOf(at)], [list("新的一项", ...items.slice(1)), at.team(LIST), []], kind);
  }
});

test("a pull that would change a note while an input method composes in it waits, for ten seconds at most; other notes go on", async t => {
  const at = await scene(t, { queued: true }), other = await at.host.show(OTHER, "source");
  let now = Date.now();
  at.engine.clock = { ...at.engine.clock, now: () => now };
  at.publish({ [PAGE]: NEW });
  other.type("其他笔记照常同步。\n");
  at.view.type("pin");
  at.view.editor.cm.composing = true;
  const later = async (ms, reason = "timer") => { now += ms; await at.engine.cycle(reason); return [at.engine.status().state, at.s.git(at.s.bob, "show", `HEAD:${PAGE}`).includes("已经批准")]; };
  assert.deepEqual(await later(0, "manual"), ["waiting", false]);
  assert.equal(at.engine.status().detail, PAGE);
  assert.equal(at.view.getViewData(), `${OLD}pin`);
  assert.deepEqual(await later(3000), ["waiting", false]);
  assert.match(at.s.git(at.s.bob, "show", `HEAD:${OTHER}`), /照常同步/);
  assert.deepEqual(await later(7000), ["synced", true], "the pull goes ahead after ten seconds");
  at.view.editor.cm.composing = false;
  await at.commit();
  assert.equal(at.team(), `${NEW}pin`);
});

for (const queued of [true, false]) {
  test(`a task that is ticked, reworded or removed right after a pull brought it stays so, and no other task appears twice (${queued ? "Git takes its turn in the file queue" : "Git works beside the file queue"})`, async t => {
    const tasks = ["- [ ] 整理会议记录\n", "- [ ] 发送给团队\n"], pulled = OLD.replace("第二段。\n", `第二段。\n\n${tasks.join("")}`);
    const changes = { ticked: ["- [ ] 整理", "- [x] 整理"], reworded: ["发送给团队", "明天发送给团队"], removed: [tasks[0], ""] }, notes = Object.keys(changes).map(name => `notes/${name}.md`);
    const at = await scene(t, { queued, mode: null, notes: Object.fromEntries(notes.map(p => [p, OLD])), afterFastForward: async host => {
      await host.noticed();
      for (const view of host.views) {
        const [before, insert] = changes[/([a-z]+)\.md$/.exec(view.file.path)[1]], from = view.getViewData().indexOf(before);
        assert.ok(from > 0, "the pane shows the pulled tasks");
        view.dispatch({ changes: { from, to: from + before.length, insert }, userEvent: "input" });
      }
      await host.views[0].save();
    } });
    for (const p of notes) await at.host.show(p, "source");
    at.publish(Object.fromEntries(notes.map(p => [p, pulled])));
    await at.pull(); await at.engine.idle(); await at.commit(); await at.commit();
    for (const p of notes) assert.equal(at.team(p), pulled.replace(...changes[/([a-z]+)\.md$/.exec(p)[1]]), p);
    for (const view of at.host.views) assert.equal(view.getViewData(), at.team(view.file.path));
    assert.deepEqual(conflictsOf(at), [], "no dispute");
  });
}

test("a note renamed by a pull takes along what is typed, also in its last moment, beside a plugin's edit of the new page; its tab follows, the old path stays gone, and a tab that shows another note by then is left alone", async t => {
  const moved = "notes/moved.md", second = "notes/second.md", secondMoved = "notes/second-moved.md", own = OLD.replace("第二段。", "另一篇的第二段。"), late = "第四段，改名时输入。\n";
  let typedLate = 0;
  const at = await scene(t, { queued: true, notes: { [second]: own }, afterFastForward: async host => {
    const [view, other] = host.views, { process } = host.vault;
    for (const pane of host.views) pane.type(TYPED);
    await process(host.file(moved), text => text.replace("第二段。", "第二段，编辑已确认。"));
    other.leaf.working = true;
    await other.open(host.file(OTHER));
    host.vault.process = (file, change) => process(file, raw => { const next = change(raw); if (file.path === moved && !typedLate++) view.type(late); return next; });
  } });
  const other = await at.host.show(second, "source");
  at.publish({ [PAGE]: null, [moved]: OLD, [second]: null, [secondMoved]: own });
  await at.pull();
  other.leaf.working = false;
  await at.commit(); await at.commit();
  assert.ok(typedLate > 0, "the last words came while the new page was written");
  assert.deepEqual([at.team(moved), at.team(PAGE), at.view.file.path], [OLD.replace("第二段。", "第二段，编辑已确认。") + TYPED + late, null, moved]);
  assert.equal(at.view.getViewData(), at.team(moved));
  assert.deepEqual([at.team(secondMoved), at.team(second)], [own + TYPED, null]);
  assert.deepEqual([at.team(OTHER), other.getViewData()], ["另一篇。\n", "另一篇。\n"]);
});

test("a refused edit in an open note goes along when its owner renames the page, with the words that are not saved yet: the tab shows them under the new name, and none of them goes out", async t => {
  const moved = "notes/moved.md", access = { rules: { "notes/": { owners: ["maint"], editors: [] } }, admins: ["maint"], actor: "bob", key: "rules" }, late = "还没有保存的一句。\n";
  const at = await scene(t, { queued: true, access });
  at.view.type(TYPED);
  await at.commit();
  at.view.type(late);
  at.publish({ [PAGE]: null, [moved]: OLD });
  await at.pull(); await at.commit(); await at.commit();
  assert.deepEqual([at.view.file.path, at.view.getViewData(), at.s.read(at.s.bob, moved), at.s.read(at.s.bob, PAGE)], [moved, OLD + TYPED + late, OLD + TYPED + late, null]);
  assert.deepEqual([at.team(moved), at.team(PAGE), at.engine.status().heldAccess.map(item => [item.path, item.action])], [OLD, null, [[moved, "edit"]]]);
});

for (const [name, { unsaved, noticed, composing = false, mode = "source" }] of Object.entries({
  "with words that are not saved yet": { unsaved: true },
  "with every word saved": {},
  "with unsaved words, and Obsidian has noticed first that the old file is gone": { unsaved: true, noticed: true },
  "with every word saved, and Obsidian has noticed first that the old file is gone": { noticed: true },
  "while an input method composes a word": { unsaved: true, composing: true },
  "in Reading view": { mode: "preview" },
})) {
  test(`a tab goes along when the team renames its note and adds a passage above the cursor, and typing goes on in the same place (${name})`, async t => {
    const moved = "notes/moved.md", rest = Array.from({ length: 12 }, (_, i) => `\n这篇笔记后面的第 ${i + 1} 段，谁也没有改。\n`).join(""), written = [];
    const base = OLD + rest, byTeam = text => text.replace(OLD.slice(0, OLD.indexOf("第二段")), `${NEW.slice(0, NEW.indexOf("第二段"))}团队加的一段。\n\n`);
    const go = (view, text) => { if (mode === "preview") return; view.typeOn(text); written.push(text); };
    const at = await scene(t, { mode, queued: true, notes: { [PAGE]: base }, afterFastForward: async host => { host.views[0].editor.cm.composing = composing; if (unsaved) go(host.views[0], "，拉取时"); if (noticed) await host.noticedRemoval(PAGE); } }), { view, host } = at;
    view.cursor = base.indexOf("第二段。") + "第二段".length;
    go(view, "，改名前");
    await at.commit();
    const { process, read } = host.vault, opening = file => { if (file.path === moved && view.file === file && !written.includes("，打开新页时")) go(view, "，打开新页时"); };
    host.vault.read = file => { opening(file); return read(file); };
    host.vault.process = (file, change) => process(file, raw => { opening(file); return change(raw); });
    const page = at.team();
    at.publish({ [PAGE]: null, [moved]: page });
    at.publish({ [moved]: byTeam(page) });
    await at.pull();
    if (composing) assert.equal(view.source, base.replace("第二段", `第二段${written.join("")}`), "nothing touches the editor meanwhile");
    view.editor.cm.composing = false;
    go(view, "，改名后");
    await at.commit(); await at.commit();
    const whole = byTeam(base).replace("第二段", `第二段${written.join("")}`);
    assert.deepEqual([view.file?.path, view.getViewData(), at.team(moved), at.team(PAGE)], [moved, whole, whole, null]);
    assert.equal(view.properties, whole.slice(0, view.properties.length), "the Properties panel shows the page");
    assert.ok(view.properties.endsWith("---"));
    if (mode === "source") assert.equal(view.undoSteps.length, written.length, "what was typed can still be undone, and nothing else");
    assert.deepEqual(conflictsOf(at), []);
  });
}

for (const isSaved of [false, true]) {
  test(`a tab goes along when the team changes only capital letters in the name of its note, and typing goes on in the same place (${isSaved ? "with every word saved" : "with words that are not saved yet"})`, async t => {
    const capital = "notes/Page.md", at = await scene(t, { queued: true, afterFastForward: host => host.noticedRemoval(PAGE) }), { s, view } = at;
    view.cursor = OLD.indexOf("第二段") + "第二段".length;
    view.typeOn("，改名前");
    if (isSaved) await view.save();
    s.git(s.maint, "mv", PAGE, capital);
    at.publish({});
    await at.pull();
    view.typeOn("，改名后");
    await at.commit();
    const whole = OLD.replace("第二段", "第二段，改名前，改名后");
    assert.deepEqual(fs.readdirSync(path.join(s.bob, "notes")).filter(name => /^page/i.test(name)), ["Page.md"]);
    assert.deepEqual([view.file?.path, view.getViewData(), at.team(capital)], [capital, whole, whole]);
    assert.equal(view.undoSteps.length, 2, "what was typed can still be undone, and nothing else");
  });
}

test("a note that a pull deletes stays for the team with the text being typed in it, also when Obsidian has closed its tab before the merge", async t => {
  for (const closed of [false, true]) {
    const at = await scene(t, { afterFastForward: async host => { host.views[0].type(TYPED); if (closed) await host.noticedRemoval(PAGE); } });
    at.publish({ [PAGE]: null });
    await at.pull(); await at.commit(); await at.commit();
    assert.equal(at.team(), OLD + TYPED, closed ? "closed" : "open");
    assert.deepEqual(conflictsOf(at).map(record => [record.path, record.kind, record.deletedBy]), [[PAGE, "deleted", "theirs"]]);
  }
});

const MOVED = "notes/moved.md", isGone = (at, p) => !fs.existsSync(path.join(at.host.root, p));
const notices = async (at, p) => { if (isGone(at, p)) await at.host.noticedRemoval(p); };
function whenLanding(at, before, after = () => {}) {
  const land = at.engine.landVersions;
  at.engine.landVersions = async (...pull) => { at.engine.landVersions = land; await before(); const landed = await land(...pull); await after(); return landed; };
}
function holdsOpen(at, p) {
  let isOpen = true;
  at.engine.fs = { ...fs.promises, rename: async (from, to) => { if (isOpen && from === path.join(at.host.root, p)) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); return fs.promises.rename(from, to); } };
  return () => { isOpen = false; };
}
function lastStepFails(at, fails) {
  const { run } = at.engine.git;
  at.engine.git.run = (args, options) => { if (args[0] !== "update-ref") return run(args, options); at.engine.git.run = run; return fails(at, () => run(args, options)); };
}
const LAST_STEPS = {
  "a commit by hand has moved the branch": ({ s }, go) => { s.git(s.bob, "update-ref", "refs/heads/collab", s.git(s.bob, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "by hand").trim()); return go(); },
  "Git cannot lock the branch": async () => { throw Object.assign(new Error("fatal: cannot lock ref"), { code: 128, stderr: "fatal: cannot lock ref 'refs/heads/collab'" }); },
};
const LEAVES = { renames: { [PAGE]: null, [MOVED]: OLD }, deletes: { [PAGE]: null } };

function isKept(at, how, text = OLD + TYPED) {
  const [place, other] = how === "renames" ? [MOVED, PAGE] : [PAGE, MOVED];
  assert.deepEqual([at.team(place), at.team(other)], [text, null]);
  assert.deepEqual(conflictsOf(at).map(record => [record.path, record.kind, record.deletedBy]), how === "renames" ? [] : [[PAGE, "deleted", "theirs"]], "a card only for a note that the team deleted, and only one");
  assert.equal(at.engine.status().state, "synced");
}

for (const [why, fails] of Object.entries(LAST_STEPS)) for (const how of Object.keys(LEAVES)) {
  test(`what is typed in a note while the team ${how} it is kept also when the last step of the pull fails, because ${why}`, async t => {
    const at = await scene(t, { queued: true });
    lastStepFails(at, fails);
    at.publish(LEAVES[how]);
    at.view.type(TYPED);
    await at.engine.cycle("timer");
    assert.notEqual(at.engine.status().state, "synced");
    await notices(at, PAGE);
    await at.commit(); await at.commit();
    isKept(at, how);
  });
}

for (const how of Object.keys(LEAVES)) {
  test(`what is typed in a note while the team ${how} it is kept also when another program held the old file open, so that it goes only after the next pull`, async t => {
    const at = await scene(t, { queued: true }), closes = holdsOpen(at, PAGE);
    at.publish(LEAVES[how]);
    await at.pull();
    at.publish({ [OTHER]: "另一篇，团队已更新。\n" });
    await at.pull();
    assert.deepEqual([at.engine.status().skipped.map(item => item.path), at.team(OTHER)], [[PAGE], at.s.read(at.s.bob, OTHER)]);
    closes();
    whenLanding(at, () => at.view.type(TYPED));
    at.engine.dirty = true;
    await at.engine.cycle("change");
    await notices(at, PAGE);
    await at.commit(); await at.commit();
    isKept(at, how);
  });
}

test("what is typed in the new page of a pull is kept, without a card, when that pull is taken back because somebody has committed by hand", async t => {
  const at = await scene(t, { queued: true });
  lastStepFails(at, LAST_STEPS["a commit by hand has moved the branch"]);
  at.publish(LEAVES.renames);
  await at.engine.cycle("timer");
  await notices(at, PAGE);
  const view = await at.host.show(MOVED, "source");
  whenLanding(at, () => view.type(TYPED), () => notices(at, MOVED));
  at.engine.dirty = true;
  await at.engine.cycle("change");
  await at.commit(); await at.commit();
  isKept(at, "renames");
});

for (const [who, open] of [["Obsidian saves", true], ["another program writes", false]]) {
  test(`what ${who} into a note right before a pull takes its old name away goes along to the new one, and the team never gets the note twice`, async t => {
    const at = await scene(t, { queued: true, mode: open ? "source" : null }), mine = "第一段，成员改写。";
    at.publish(LEAVES.renames);
    at.publish({ [MOVED]: NEW });
    whenLanding(at, async () => {
      if (!open) { fs.writeFileSync(path.join(at.host.root, PAGE), OLD + TYPED); return; }
      replaced(at.view, "第一段。", mine);
      at.view.type(TYPED);
      await at.view.save();
    });
    await at.pull();
    await notices(at, PAGE);
    await at.commit(); await at.commit();
    assert.deepEqual([at.team(MOVED), at.team(PAGE)], [(open ? NEW.replace("第一段，已经批准。", mine) : NEW) + TYPED, null]);
    assert.deepEqual(conflictsOf(at).map(record => [record.path, record.kind, record.ours.trim(), record.theirs.trim()]), open ? [[MOVED, "text", mine, "第一段，已经批准。"]] : []);
  });
}

test("what a member writes in a note whose old file cannot go yet moves to the new name with it, and one that the member deletes stays deleted", async t => {
  for (const deleted of [false, true]) {
    const at = await scene(t, { queued: true }), closes = holdsOpen(at, PAGE);
    at.publish(LEAVES.renames);
    await at.pull();
    at.view.type(TYPED);
    if (deleted) { fs.unlinkSync(path.join(at.host.root, PAGE)); await at.host.noticedRemoval(PAGE); } else await at.commit();
    assert.deepEqual([at.team(PAGE), at.team(MOVED), isGone(at, PAGE)], [null, deleted ? OLD : OLD + TYPED, deleted]);
    if (!deleted) { at.view.type("第四段。\n"); await at.commit(); }
    closes();
    await at.commit(); await at.commit();
    isKept(at, "renames", deleted ? OLD : `${OLD}${TYPED}第四段。\n`);
    assert.ok(isGone(at, PAGE));
  }
});

for (const refused of [false, true]) {
  test(`what is typed once a pull is over, before Obsidian has noticed that the team deleted the note, brings it back with a card${refused ? ", also when the disk refuses it at first" : ""}`, async t => {
    const at = await scene(t, { queued: true }), { vault } = at.host, { process } = vault;
    at.publish(LEAVES.deletes);
    await at.engine.cycle("timer");
    assert.equal(at.engine.status().state, "synced");
    at.view.type(TYPED);
    if (refused) vault.process = async () => { vault.process = process; throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); };
    await at.host.noticedRemoval(PAGE);
    await wait(30);
    assert.equal(isGone(at, PAGE), refused);
    if (refused) assert.equal(at.engine.dirty, true, "the next cycle tries again");
    await at.commit(); await at.commit();
    isKept(at, "deletes");
  });
}

test("what is typed once a pull is over, before Obsidian has noticed that the team changed only the letter case of the note's name, is kept", async t => {
  const at = await scene(t, { queued: true }), capital = "notes/Page.md", { s } = at;
  if (!fs.existsSync(path.join(s.bob, "NOTES/PAGE.md"))) { t.skip("this disk tells the two names apart"); return; }
  s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
  s.git(s.maint, "mv", PAGE, MOVED); s.git(s.maint, "mv", MOVED, capital);
  s.git(s.maint, "commit", "-q", "-m", "a capital letter"); s.git(s.maint, "push", "-q", "origin", "collab");
  await at.engine.cycle("timer");
  assert.equal(at.engine.status().state, "synced");
  at.view.type(TYPED);
  await at.host.noticedRemoval(PAGE);
  await wait(30);
  await at.commit(); await at.commit();
  assert.deepEqual([at.team(capital), at.team(PAGE), conflictsOf(at)], [OLD + TYPED, null, []]);
});

test("what a member saves and types in a note whose old file cannot go yet follows the note through a second new name", async t => {
  const at = await scene(t, { queued: true }), closes = holdsOpen(at, PAGE), last = "notes/last.md", more = ["第四段。\n", "第五段。\n"];
  at.publish(LEAVES.renames);
  await at.pull();
  at.view.type(TYPED);
  await at.commit();
  at.s.git(at.s.maint, "pull", "-q", "--ff-only", "origin", "collab");
  at.publish({ [MOVED]: null, [last]: at.team(MOVED) });
  await at.pull();
  at.view.type(more[0]);
  await at.commit();
  closes();
  whenLanding(at, () => at.view.type(more[1]));
  at.engine.dirty = true;
  await at.engine.cycle("change");
  await notices(at, PAGE);
  await at.commit(); await at.commit();
  assert.deepEqual([at.team(last), at.team(MOVED), at.team(PAGE), conflictsOf(at), at.engine.status().state], [OLD + TYPED + more.join(""), null, null, [], "synced"]);
});

test("what is typed in a canvas card and in a pane of the same note is kept when the last step of the pull that renames it fails", async t => {
  const at = await scene(t, { queued: true }), card = await at.host.card(PAGE), more = "第四段。\n";
  lastStepFails(at, LAST_STEPS["Git cannot lock the branch"]);
  at.publish(LEAVES.renames);
  whenLanding(at, () => card.type(TYPED));
  await at.engine.cycle("timer");
  at.view.type(more);
  await notices(at, PAGE);
  await at.commit(); await at.commit();
  isKept(at, "renames", OLD + TYPED + more);
});
