import test from "node:test";
import assert from "node:assert/strict";
import { doc, obsidian, makeApp, makeEngine, loadPlugin, withEngine } from "./shell-host.mjs";

const turns = async (count = 6) => { for (let index = 0; index < count; index++) { await new Promise(resolve => setTimeout(resolve, 1)); await new Promise(resolve => setImmediate(resolve)); } };
const panelOf = () => [...doc.querySelectorAll(".modal.orbit-sync-panel")].pop() || null;
const action = (root, name) => root.querySelector(`[data-action="${name}"]`);
const deferred = () => { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; };
const heldItem = (path, extra = {}) => ({ path, reason: "rules", action: "edit", owners: ["owner"], since: 1, mixed: false, ...extra });

test("The status panel keeps updating after a click on its own buttons, and the focus stays on the clicked control's place", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  const sync = deferred();
  engine.sync = reason => { engine.syncs.push(reason); engine.set({ state: "syncing", reason }); return sync.promise; };
  engine.set({ state: "synced", at: Date.UTC(2026, 10, 22, 8, 0) });
  plugin.openPanel();
  const panel = panelOf();
  const now = action(panel, "sync-now");
  now.focus();
  now.click();
  await turns(2);
  assert.match(panel.querySelector(".orbit-sync-panel-title").textContent, /Syncing/);
  const replaced = action(panel, "sync-now");
  assert.equal(replaced.disabled, true, "Sync now is disabled during the cycle it started");
  assert.equal(doc.activeElement, replaced, "the focus moves to the new Sync now button");
  engine.set({ state: "synced", at: Date.UTC(2026, 10, 22, 8, 5) });
  sync.resolve({});
  await turns(2);
  assert.match(panel.querySelector(".orbit-sync-panel-title").textContent, /Synced/);
  assert.equal(action(panel, "sync-now").disabled, false);
  plugin.unloadAll();
  panel.remove();
});

test("The status panel redraws only the parts whose content changed", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  plugin.store.records = new Map([["c1", { id: "c1", path: "a.md", kind: "text" }]]);
  plugin.store.list = () => [...plugin.store.records.values()];
  let cards = 0;
  plugin.renderConflictInto = container => { cards++; const card = doc.createElement("div"); container.appendChild(card); return card; };
  engine.set({ state: "synced", at: 1 });
  plugin.openPanel();
  const panel = panelOf();
  const head = panel.querySelector("[data-part=head]");
  assert.equal(cards, 1);
  engine.set({ state: "offline", message: "Offline", ahead: 2 });
  engine.set({ state: "synced", at: 120000, ahead: 0 });
  assert.equal(cards, 1, "a status change does not draw the conflict cards again");
  assert.notEqual(panel.querySelector("[data-part=head]"), head, "the headline is drawn anew");
  plugin.store.records.set("c2", { id: "c2", path: "b.md", kind: "text" });
  plugin.render();
  plugin.app.workspace.trigger("orbit-sync:changed", plugin.statusInfo());
  assert.equal(cards, 3, "a new conflict draws the conflict part again");
  plugin.unloadAll();
  panel.remove();
});

test("A conflict goes by the name that its file has now, on the card and for other plugins, and opens the file there", async () => {
  const opened = [], moves = { ready: () => true, trail: path => [path.replace("old", "new")], resolve: () => null }, app = makeApp({ plugins: { "orbit-identity": { api: { version: 1, access: { can: () => ({ ok: true }) }, moves } } } });
  app.vault.getAbstractFileByPath = path => (path.startsWith("new ") ? { path, extension: "png" } : null);
  app.workspace.openLinkText = async path => { opened.push(path); };
  const plugin = await loadPlugin({ app }), record = { id: "c1", path: "old plan.png", kind: "binary", at: 5, copyPath: "old plan (conflict maint 2026-12-22 1000).png" };
  plugin.store.records.set(record.id, record);
  const card = plugin.renderConflictInto(doc.createElement("div"), record);
  assert.match(card.querySelector(".orbit-sync-card-title").textContent, /new plan\.png/);
  assert.equal(card.querySelector(".orbit-sync-pane-text").textContent, "new plan.png");
  assert.deepEqual(plugin.api.conflicts().map(({ path }) => path), ["new plan.png"]);
  await plugin.revealConflict(record);
  assert.deepEqual(opened, ["new plan.png"]);
  plugin.unloadAll();
});

test("A panel action keeps its button pressed until the action ends, and its failure shows in the panel", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  const pause = deferred();
  plugin.pause = () => pause.promise;
  engine.set({ state: "synced", at: 1 });
  plugin.openPanel();
  const panel = panelOf(), control = action(panel, "pause");
  control.click();
  assert.equal(control.getAttribute("aria-disabled"), "true");
  pause.reject(new Error("Sync failed"));
  await turns(2);
  assert.equal(control.getAttribute("aria-disabled"), null);
  assert.match(panel.querySelector(".orbit-sync-error").textContent, /Sync failed/);
  plugin.unloadAll();
  panel.remove();
});

test("The discard dialog keeps its confirm button pressed while discarding, shows a failure without closing and closes once the change is discarded", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin, makeEngine({ heldEntry: path => heldItem(path) }));
  const first = deferred();
  let attempts = 0;
  plugin.discardHeld = () => (++attempts === 1 ? first.promise : Promise.resolve({ ok: true }));
  engine.set({ state: "synced", at: 1, heldAccess: [heldItem("Notes/a.md")], heldTotal: 1 });
  plugin.openPanel();
  action(panelOf(), "discard").click();
  const dialog = doc.querySelector(".modal.orbit-sync-discard");
  const confirm = action(dialog, "confirm-discard");
  confirm.click();
  assert.equal(confirm.getAttribute("aria-disabled"), "true");
  first.reject(new Error("Sync is paused; resume it, then discard the change."));
  await turns(2);
  assert.equal(dialog.isConnected, true);
  assert.match(dialog.querySelector(".orbit-sync-error").textContent, /paused/);
  assert.equal(confirm.getAttribute("aria-disabled"), null);
  confirm.click();
  await turns(2);
  assert.equal(dialog.isConnected, false);
  plugin.unloadAll();
  panelOf()?.remove();
});

test("The panel says which page keeps another one waiting and what to do, and discarding one of them names and takes all that wait together", async () => {
  const plugin = await loadPlugin(), engine = withEngine(plugin), discarded = [];
  plugin.discardHeld = async paths => { discarded.push(paths); };
  engine.set({ state: "synced", at: 1, heldTotal: 3, heldAccess: [
    heldItem("Rules/ideas.md", { action: "move", from: "Notes/ideas.md" }), heldItem("Notes/ideas.md", { action: "move", from: "Notes/draft.md", because: "Rules/ideas.md" }), heldItem("Notes/other.md"),
  ] });
  plugin.openPanel();
  const panel = panelOf(), rows = [...panel.querySelectorAll(".orbit-sync-held .mod-title")].map(cell => cell.textContent);
  assert.deepEqual(rows, ["Notes/ideas.md → Rules/ideas.md", "Notes/draft.md → Notes/ideas.mdwaits because of Rules/ideas.md", "Notes/other.md"]);
  assert.match(panel.textContent, /Give the page they wait for its old name back, or ask the person in charge/);
  panel.querySelectorAll('[data-action="discard"]')[1].click();
  const dialog = doc.querySelector(".modal.orbit-sync-discard");
  assert.match(dialog.textContent, /Discard 2 changes\?.*moved files return to where they were/);
  action(dialog, "confirm-discard").click();
  await turns(2);
  assert.deepEqual(discarded, [["Rules/ideas.md", "Notes/ideas.md"]]);
  engine.set({ heldTotal: 1, heldAccess: [heldItem("Notes/other.md")] });
  await turns(2);
  assert.doesNotMatch(panel.textContent, /Give the page they wait for/);
  plugin.unloadAll();
  panel.remove();
});

test("The clean-up dialog shows a skeleton while it lists, then the list, and a failure with Retry", async () => {
  const plugin = await loadPlugin();
  withEngine(plugin);
  const listing = deferred();
  let calls = 0;
  plugin.cleanup = () => (++calls === 1 ? listing.promise : Promise.resolve({ dryRun: true, count: 1, bytes: 2048, items: [{ path: ".git/orbit-sync/kept/x", bytes: 2048 }] }));
  const commands = plugin.commands.find(command => command.id === "clean-up");
  commands.callback();
  const dialog = panelOf();
  assert.ok(dialog.querySelector(".orbit-ui-skeleton, [class*=skeleton]"), "a skeleton holds the place of the list");
  listing.reject(new Error("EACCES"));
  await turns(3);
  const retry = action(dialog, "retry");
  assert.ok(retry, "the failure offers Retry");
  retry.click();
  await turns(3);
  assert.match(dialog.textContent, /1 items, 2 KB/);
  assert.ok(action(dialog, "clean-up"));
  dialog.remove();
  plugin.unloadAll();
});

test("Closing the settings tab saves a pending Git program instead of dropping it, and its status line follows the sync state while it is open", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  const saved = [];
  plugin.updateLocal = async patch => { saved.push(patch); Object.assign(plugin.local, patch); };
  const tab = plugin.tabs[0];
  doc.body.appendChild(tab.containerEl);
  obsidian.Setting.all.length = 0;
  tab.display();
  const status = obsidian.Setting.all.find(setting => setting.name === "Status");
  const gitSetting = obsidian.Setting.all.find(setting => setting.name === "Git program");
  engine.set({ state: "offline", message: "Offline" });
  assert.match(status.descEl.textContent, /Offline/);
  gitSetting.components[0].change(" /opt/git/bin/git ");
  tab.hide();
  await turns(2);
  assert.deepEqual(saved, [{ gitBinary: "/opt/git/bin/git" }]);
  const before = status.descEl.textContent;
  engine.set({ state: "synced", at: 5 });
  assert.equal(status.descEl.textContent, before, "a closed tab no longer follows the status");
  tab.containerEl.remove();
  plugin.unloadAll();
});

test("Only a maintainer switches the remote-head probe, and only while the team manages Orbit Sync's settings", async () => {
  const plugin = await loadPlugin();
  const probeToggle = settings => {
    plugin.configSync = { teamSettings: () => settings };
    obsidian.Setting.all.length = 0;
    plugin.tabs[0].display();
    return obsidian.Setting.all.find(setting => setting.name === "Ask GitHub before each check").components[0];
  };
  assert.equal(probeToggle({ managed: true, editable: false }).disabled, true, "a member's device");
  assert.equal(probeToggle({ managed: false, editable: true }).disabled, true, "settings the team does not manage");
  assert.equal(probeToggle({ managed: true, editable: true }).disabled, false, "a maintainer's device");
  plugin.configSync = null;
  plugin.unloadAll();
});

test("the guide and Projects can query pending reloads and the current local Git program", async t => {
  const plugin = await loadPlugin();
  t.after(() => plugin.unloadAll());
  assert.equal(plugin.api.hasPendingReloads(), false);
  plugin.configSync = { reloads: new Map([["orbit-board", {}]]), stop() {} };
  assert.equal(plugin.api.hasPendingReloads(), true);
  plugin.configSync.reloads.clear();
  assert.equal(plugin.api.hasPendingReloads(), false);
  assert.equal(plugin.api.gitBinary(), "");
  plugin.local.gitBinary = "/example/bin/git";
  assert.equal(plugin.api.gitBinary(), "/example/bin/git");
});

test("the engine reads both device IDs after either build of Split View loads", async t => {
  const split = { deviceId: "aaaaaa" };
  const app = makeApp({ plugins: { "orbit-identity": { api: { version: 1, deviceId: () => "identity" } }, "orbit-split-explorer": split } });
  const plugin = await loadPlugin({ app });
  t.after(() => plugin.unloadAll());
  const engine = plugin.createEngine("/synthetic/vault", "git");
  assert.deepEqual(engine.hooks.devices(), ["identity", "aaaaaa"]);
  split.api = { deviceId: () => "bbbbbb" };
  assert.deepEqual(engine.hooks.devices(), ["identity", "bbbbbb"]);
  split.api.deviceId = () => null;
  assert.deepEqual(engine.hooks.devices(), ["identity"]);
});

test("the panel shows Ask to edit and uses Identity's API or the previous access host once", async t => {
  const asked = [], access = kind => ({ askToEdit: (path, owner) => asked.push([kind, path, owner]) });
  const identity = { api: { version: 1, access: access("api") } };
  const app = makeApp({ plugins: { "orbit-identity": identity } });
  const plugin = await loadPlugin({ app });
  t.after(() => { plugin.unloadAll(); panelOf()?.remove(); });
  const held = heldItem("Notes/a.md", { ruled: "Notes/" });
  const engine = withEngine(plugin, makeEngine({ heldEntry: () => held }));
  engine.set({ heldAccess: [held], heldTotal: 1 });
  plugin.openPanel();
  const ask = action(panelOf(), "ask");
  assert.ok(ask);
  identity.access = access("old");
  ask.click();
  await turns(2);
  delete identity.api.access.askToEdit;
  await plugin.askToEdit(held.path);
  assert.deepEqual(asked, [["api", "Notes/", "owner"], ["old", "Notes/", "owner"]]);
});

test("a failed batch of edit requests names the completed and failed paths without asking twice", async t => {
  const calls = [], app = makeApp({ plugins: { "orbit-identity": { api: { version: 1, access: {
    async askToEdit(path) {
      calls.push(path);
      if (path === "b.md") throw Object.assign(new Error("workspace still loading"), { code: "NOT_READY" });
    },
  } } } } });
  const plugin = await loadPlugin({ app });
  t.after(() => plugin.unloadAll());
  withEngine(plugin, makeEngine({ heldEntry: p => heldItem(p) }));
  await assert.rejects(plugin.api.request({ operation: "sync.access", action: "ask", paths: ["a.md", "b.md", "c.md"] }), err => {
    assert.equal(err.code, "NOT_READY");
    assert.match(err.message, /workspace still loading/);
    assert.match(err.message, /a\.md/);
    assert.match(err.message, /b\.md/);
    assert.deepEqual(err.asked, [{ path: "a.md", owner: "owner" }]);
    assert.equal(err.failed, "b.md");
    return true;
  });
  assert.deepEqual(calls, ["a.md", "b.md"]);
});

test("sync.access takes several paths for every action that names held changes", async () => {
  const plugin = await loadPlugin();
  const held = new Map([["a.md", heldItem("a.md", { action: "delete" })], ["b.md", heldItem("b.md", { action: "delete" })], ["c.md", heldItem("c.md")]]);
  const discarded = [], asked = [];
  withEngine(plugin, makeEngine({ heldEntry: path => held.get(path) || null, discardHeld: async target => { discarded.push(target); return { ok: true }; } }));
  plugin.askToEdit = async path => { asked.push(path); return { path, owner: "owner" }; };
  assert.deepEqual((await plugin.request({ operation: "sync.access", action: "restore", paths: ["a.md", "b.md"] })).result, { ok: true });
  assert.deepEqual(discarded, [["a.md", "b.md"]]);
  assert.deepEqual((await plugin.request({ operation: "sync.access", action: "keep", paths: ["a.md", "c.md"] })).kept, ["a.md", "c.md"]);
  assert.equal((await plugin.request({ operation: "sync.access", action: "ask", paths: ["c.md", "a.md"] })).asked.length, 2);
  assert.deepEqual(asked, ["c.md", "a.md"]);
  await assert.rejects(plugin.request({ operation: "sync.access", action: "merge", paths: ["a.md"] }), /action must be list, discard, restore, keep, ask, dismiss or clear/, "no merge of an open note ever waits for a click");
  assert.deepEqual((await plugin.request({ operation: "sync.access", action: "keep", path: "c.md" })).kept, "c.md");
  await assert.rejects(plugin.request({ operation: "sync.access", action: "restore", paths: ["a.md", "c.md"] }), /restore brings back a held deletion/);
  await assert.rejects(plugin.request({ operation: "sync.access", action: "keep", paths: ["a.md", "z.md"] }), /every path must name a held change/);
  await assert.rejects(plugin.request({ operation: "sync.access", action: "keep", paths: [] }), /needs the path/);
  assert.deepEqual(discarded, [["a.md", "b.md"]], "a refused request discards nothing");
  plugin.unloadAll();
});

test("sync.access answers a discard or a restore with what is held after it, not with what was held before", async t => {
  const plugin = await loadPlugin();
  t.after(() => plugin.unloadAll());
  const engine = withEngine(plugin, makeEngine({
    heldEntry: path => engine.state.heldAccess.find(item => item.path === path) || null,
    async discardHeld(path) {
      await turns(1);
      const left = engine.state.heldAccess.filter(item => item.path !== path);
      engine.set({ heldAccess: left, heldTotal: left.length });
      return { path, count: 1 };
    },
  }));
  engine.set({ heldAccess: [heldItem("a.md"), heldItem("b.md", { action: "delete" }), heldItem("c.md")], heldTotal: 3 });
  const answered = async (action, path) => {
    const { held, total, result } = await plugin.request({ operation: "sync.access", action, path });
    return { held: held.map(item => item.path), total, result };
  };
  assert.deepEqual(await answered("discard", "a.md"), { held: ["b.md", "c.md"], total: 2, result: { path: "a.md", count: 1 } });
  assert.deepEqual(await answered("restore", "b.md"), { held: ["c.md"], total: 1, result: { path: "b.md", count: 1 } });
});

test("Files that vanished with some of Orbit's shared records say so, and the panel recommends to restore them", async () => {
  const plugin = await loadPlugin(), engine = withEngine(plugin);
  const primary = panel => ["restore-deletions", "confirm-deletions"].filter(name => action(panel, name).classList.contains("mod-primary"));
  engine.set({ heldDeletes: { at: 1, count: 340, records: 300, paths: ["Collaboration/log/events/2026-12/a.json"] } });
  plugin.openPanel();
  const panel = panelOf(), section = panel.querySelector("[data-part=deletions]");
  assert.match(section.textContent, /340 file\(s\) are missing.*300 of them shared records of Orbit \(comments, decisions, tasks\) that Orbit did not remove\. Nothing was deleted for the team\. Restore them/);
  assert.deepEqual(primary(panel), ["restore-deletions"]);
  engine.set({ heldDeletes: { at: 1, count: 120, records: 0, paths: ["notes/a.md"] } });
  assert.match(panel.querySelector("[data-part=deletions]").textContent, /120 files were deleted on this device at once\. They are not deleted for the team until you confirm\./);
  assert.deepEqual(primary(panel), ["confirm-deletions"]);
  plugin.unloadAll();
  panel.remove();
});

test("A file that came back empty stands in the panel with the size of both versions, and is restored or published there", async () => {
  const plugin = await loadPlugin(), calls = [];
  const engine = withEngine(plugin, makeEngine({ restoreEmptied: async paths => { calls.push(["restore", paths]); }, publishEmptied: async paths => { calls.push(["publish", paths]); } }));
  engine.set({ heldEmptied: { count: 2, files: [{ path: "notes/plan.md", at: 1, here: 0, team: 2048 }, { path: "notes/old.md", at: 1, here: null, team: 900 }] } });
  assert.match(plugin.statusEl.getAttribute("aria-label"), /2 emptied files waiting/);
  assert.ok(plugin.statusEl.classList.contains("mod-warning"));
  plugin.openPanel();
  const panel = panelOf(), part = panel.querySelector("[data-part=emptied]");
  assert.match(part.textContent, /came back empty or filled with zeros.*The team keeps their text until you decide/);
  assert.match(part.textContent, /notes\/plan\.md.*0 B here · 2 KB in the team's version.*notes\/old\.md.*deleted here · 900 B in the team's version/);
  assert.equal(action(part, "restore-all-emptied").textContent, "Restore all 2");
  for (const name of ["restore-emptied", "publish-emptied", "restore-all-emptied"]) action(part, name).click();
  await turns(2);
  assert.deepEqual(calls, [["restore", ["notes/plan.md"]], ["publish", ["notes/plan.md"]], ["restore", undefined]]);
  engine.set({ heldEmptied: null });
  assert.equal(panel.querySelector("[data-part=emptied]"), null);
  plugin.local.enabled = false;
  await assert.rejects(plugin.restoreEmptied(), /Git sync is off on this device/);
  plugin.unloadAll();
  panel.remove();
});

test("Discarding, restoring and the held deletions refuse while Orbit Sync is off or Obsidian Git syncs the device", async () => {
  for (const local of [{ enabled: false }, { letObsidianGit: true }]) {
    const plugin = await loadPlugin();
    const calls = [];
    withEngine(plugin, makeEngine({ heldEntry: path => heldItem(path), discardHeld: async () => calls.push("discard"), confirmDeletions: async () => calls.push("confirm"), restoreDeletions: async () => calls.push("restore") }));
    Object.assign(plugin.local, local);
    await assert.rejects(plugin.request({ operation: "sync.access", action: "discard", path: "a.md" }), /Git sync is off on this device/);
    await assert.rejects(plugin.request({ operation: "sync.deletions", action: "confirm" }), /Git sync is off on this device/);
    await assert.rejects(plugin.deletions("restore"), /Git sync is off on this device/);
    assert.deepEqual(calls, []);
    plugin.unloadAll();
  }
});

test("Before the engine starts, the status says sync is starting on a device that syncs and off on one that does not", async () => {
  const plugin = await loadPlugin({ app: makeApp() });
  assert.equal(plugin.statusLabel.textContent, "Sync starting");
  plugin.openPanel();
  const panel = panelOf();
  assert.match(panel.querySelector(".orbit-sync-panel-title").textContent, /Sync starting/);
  plugin.local.enabled = false;
  plugin.render();
  assert.equal(plugin.statusLabel.textContent, "Sync off");
  plugin.engine = null;
  plugin.local.enabled = true;
  plugin.render();
  assert.equal(plugin.statusLabel.textContent, "Sync off", "a device without a desktop engine shows sync as off");
  assert.equal(action(panel, "sync-now").disabled, true);
  plugin.unloadAll();
  panel.remove();
});

test("qa-15 and qa-sync: the status bar item shows a short state that does not wrap, and its label gives the reason to screen readers and the tooltip", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  const reason = "Two spellings of one path arrived: README.md and ReadMe.md. Remove one, then sync again.";
  engine.set({ state: "blocked", message: reason, at: Date.UTC(2026, 10, 22, 8, 0) });
  plugin.render();
  assert.equal(plugin.statusLabel.textContent, "Sync stopped");
  assert.equal(plugin.statusEl.getAttribute("aria-label"), reason);
  engine.set({ state: "offline", unpushed: 2, at: Date.UTC(2026, 10, 22, 8, 0) });
  plugin.render();
  assert.equal(plugin.statusLabel.textContent, "Offline");
  assert.match(plugin.statusEl.getAttribute("aria-label"), /Offline/);
  engine.set({ state: "synced", at: Date.UTC(2026, 10, 22, 8, 0) });
  plugin.render();
  assert.match(plugin.statusLabel.textContent, /^\d{1,2}:\d{2}/);
  assert.notEqual(plugin.statusEl.getAttribute("aria-label"), plugin.statusLabel.textContent);
  plugin.unloadAll();
});

test("qa-33: a pull stopped by two spellings names both in the status bar's label and tooltip, the status view and sync.status, while the item stays short", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  const message = "A pulled change has two names that differ only in letter case or form, which Mac and Windows keep as one, so nothing was pulled. A maintainer removes one of the two names with Git; this device then syncs again by itself.";
  engine.set({ state: "blocked", message, detail: "ReadMe.md ↔ README.md", nameClashes: [{ path: "ReadMe.md", with: "README.md" }], at: Date.UTC(2026, 11, 3, 8, 0) });
  plugin.render();
  assert.equal(plugin.statusLabel.textContent, "Sync stopped", "one short line in the item");
  const label = plugin.statusEl.getAttribute("aria-label");
  assert.match(label, /README\.md ↔ ReadMe\.md/, "the label and tooltip name both spellings");
  assert.match(label, /A maintainer removes one of the two names with Git; this device then syncs again by itself/);
  plugin.openPanel();
  const panel = panelOf();
  assert.match(panel.textContent, /Two names for one file/);
  assert.match(panel.textContent, /README\.md ↔ ReadMe\.md/, "the status view lists both names");
  assert.match(panel.textContent, /A maintainer removes one of the two names with Git; this device then syncs again by itself/);
  const status = await plugin.request({ operation: "sync.status" });
  assert.deepEqual(status.nameClashes, [{ path: "ReadMe.md", with: "README.md" }]);
  plugin.unloadAll();
  panel.remove();
});
