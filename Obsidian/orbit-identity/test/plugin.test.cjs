"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost, deferred } = require("./helpers/identity-host.cjs");

async function loaded(t, options = {}) {
  const host = await createIdentityHost(t, {
    stamp: "", folders: ["Notes", "Archive"], realServices: ["workspace", "identity-extension"], ...options,
  });
  const { plugin, vault, state, io } = host;
  const suggest = plugin.registerEditorSuggest.bind(plugin);
  let suggestions = 0;
  plugin.registerEditorSuggest = value => { suggestions++; suggest(value); };
  if (options.loadError) plugin.loadData = async () => { throw new Error("Cannot read local settings"); };
  await plugin.load();
  await plugin.refresh({ identity: true });
  const noteCalls = op => io().filter(entry => entry.op === op && entry.path.endsWith(".md"));
  Object.defineProperties(state, {
    created: { get: () => noteCalls("writeFile").filter(entry => entry.state === "done") },
    reads: { get: () => noteCalls("readFile").length },
    refreshes: { get: () => state.journalRefreshes.length },
  });
  const subscriptions = () => Object.values(host.workspace._).flat().map(ref => ref.name).sort();
  return { ...host, subscriptions, suggestions };
}

test("publishes contract v1 API without writes or polls before layout-ready, and a focus re-reads only the Git identity", async t => {
  const { plugin, state, focus, subscriptions, suggestions, clock } = await loaded(t);
  assert.equal(plugin.api.version, 1);
  assert.equal(plugin.api.getActor(), "octocat");
  assert.equal(state.identityReads, 1);
  assert.equal(state.writes.length, 0);
  assert.equal(state.created.length, 0);
  assert.equal(state.reads, 0);
  assert.deepEqual(clock.pending().filter(timer => timer.kind === "interval").map(timer => timer.waitMs), [15000], "only the diagnostics heartbeat runs before the layout");
  assert.deepEqual(subscriptions(),
    ["file-menu", "file-open", "layout-change", "orbit-access:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-workspace:changed"],
    "before the layout Identity listens only for its file menu and the redraws of the mention editor and the identity fields it registered");
  assert.equal(suggestions, 1, "the mention suggestions need no startup step");
  focus();
  assert.equal(plugin.identityCheck, undefined, "a focus before the layout stage leaves the identity to the layout stage");
  plugin.layoutStarted = true;
  const refreshes = state.refreshes;
  state.login = "new-login";
  focus();
  await plugin.identityCheck;
  assert.equal(plugin.api.getActor(), "new-login");
  assert.equal(state.identityReads, 2);
  assert.equal(state.refreshes, refreshes, "a focus reads the Git identity, never the journal");
  assert.equal(plugin.statusEl.dataset.state, "ready");
});

test("refresh coalesces API/poll callers and focus queues at most one Git follow-up", async t => {
  const { plugin, state, focus } = await loaded(t);
  const gate = deferred();
  const started = deferred();
  const before = state.refreshes;
  state.journalHook = async () => { started.resolve(); await gate.promise; };
  const first = plugin.api.refresh();
  await started.promise;
  const second = plugin.api.refresh();
  assert.ok(first === second);
  plugin.layoutStarted = true;
  focus();
  const focusCheck = plugin.identityCheck;
  focus();
  assert.ok(plugin.identityCheck === focusCheck, "focuses during one check share it");
  assert.equal(state.activeRefreshes, 1);
  gate.resolve();
  await first;
  await focusCheck;
  assert.equal(state.maxRefreshes, 1);
  assert.equal(state.refreshes, before + 1);
  assert.equal(state.identityReads, 2);
});

test("poll refresh waits for an in-flight mutation and its core refresh-before-append", async t => {
  const { plugin, state, settle } = await loaded(t);
  const gate = deferred();
  const started = deferred();
  state.mutationHook = async () => { started.resolve(); await gate.promise; };
  const writing = plugin.api.mutate("member", "octocat", { label: "Octocat" });
  await started.promise;
  const before = state.refreshes;
  const polling = plugin.api.refresh();
  await settle();
  assert.equal(state.refreshes, before, "poll must not enter the journal while a write is pending");
  gate.resolve();
  await Promise.all([writing, polling]);
  assert.equal(state.refreshes, before + 1);
  assert.equal(state.writes.length, 1);
});

test("API diagnostics stay live and invalid records fail closed visibly", async t => {
  const { plugin, state, triggers } = await loaded(t);
  const api = plugin.api;
  assert.equal(api.errors().length, 0);
  state.journalErrors = [{ path: ".orbit-collab/events/bad.json", message: "Invalid event" }];
  assert.equal(api.errors().length, 1);
  triggers.length = 0;
  await assert.rejects(api.refresh(), /diagnostic/);
  assert.equal(plugin.statusEl.dataset.state, "error");
  assert.ok(triggers.some((entry) => entry.name === "orbit-identity:changed"), "failed refreshes notify consumers even without a core onChange");
  await assert.rejects(api.mutate("member", "octocat", { label: "Octocat" }), /diagnostic/);
  assert.equal(state.writes.length, 0);
  state.journalErrors = [];
  await api.refresh();
  assert.equal(api.errors().length, 0);
  assert.equal(plugin.statusEl.dataset.state, "ready");
});

test("a receipt that the journal removes when a deletion is undone is written down as removed by Orbit", async t => {
  const { app, source, state } = await loaded(t), receipt = "Collaboration/log/purged/00000000-0000-4000-8000-000000000001.json";
  state.journal.config.noteRemovals([[receipt, "{}\n"]]);
  assert.deepEqual(source("orbit-core/collab/store-removals.js").storeRemovals(app).noted([receipt]), [receipt]);
});

test("a comments service of an older build is refused: it reads the journal before Identity has loaded it and removes position hints", async t => {
  const { plugin } = await loaded(t);
  const olderMethods = ["start", "dispose", "sourceFor", "location", "documents", "refresh", "query", "capture", "revision", "add", "edit", "resolve",
    "reattach", "react", "reactions", "open", "canWrite", "archived", "mutate"];
  const serviceWith = methods => { const service = { version: 1, started: 0 }; for (const name of methods) service[name] = () => {}; service.start = () => { service.started += 1; }; return service; };
  const older = serviceWith(olderMethods);
  assert.throws(() => plugin.api.registerCommentsProvider(() => older), /incompatible/);
  assert.equal(older.started, 0);
  const current = serviceWith([...olderMethods, "sourcesReady"]);
  const unregister = plugin.api.registerCommentsProvider(() => current);
  assert.equal(current.started, 1);
  unregister();
});

test("identity is never inferred from a label or a non-noreply fallback", async t => {
  const { plugin, state } = await loaded(t, { login: null });
  assert.equal(plugin.api.getActor(), null);
  assert.equal(plugin.statusEl.dataset.state, "unavailable");
  await assert.rejects(plugin.api.mutate("member", "octocat", { label: "Octocat" }), /noreply/);
  for (const login of ["Octocat", "not-an-email@example.invalid", undefined]) {
    state.login = login;
    await assert.rejects(plugin.refresh({ identity: true }), /valid lowercase/);
    assert.equal(plugin.api.getActor(), null);
  }
  state.login = "octocat";
  await plugin.refresh({ identity: true });
  state.identityFailure = "Git identity read failed";
  await assert.rejects(plugin.refresh({ identity: true }), /Git identity read failed/);
  assert.equal(plugin.api.getActor(), null);
  assert.equal(plugin.statusEl.dataset.state, "error");
  assert.equal(state.writes.length, 0);
});

test("unload removes API, timers, handlers and dialogs, and announces unavailability", async t => {
  const { plugin, clock, dom, subscriptions, modal, triggers } = await loaded(t);
  const oldApi = plugin.api;
  plugin.openOverview();
  const dialog = modal();
  assert.equal(plugin.listeners.size, 1);
  plugin.unload();
  assert.ok(plugin.api === undefined);
  assert.equal(oldApi.getActor(), null);
  assert.ok(!clock.pending().some(timer => timer.kind === "interval"));
  assert.deepEqual(subscriptions(), []);
  assert.ok(!dom.listeners().some(entry => entry.type === "focus" && !entry.element));
  assert.equal(plugin.listeners.size, 0);
  assert.equal(dialog.closed, true);
  assert.equal(plugin.statusEl.isConnected, false);
  assert.equal(triggers.at(-1).name, "orbit-identity:changed");
  assert.ok(triggers.at(-1).api === undefined);
  await assert.rejects(oldApi.refresh(), /unavailable/);
  await assert.rejects(oldApi.mutate("member", "octocat", { label: "Octocat" }), /unavailable/);
});

test("another plugin asks through the public interface whether Identity takes an archive over; the service starts first, and without Identity the archive is the caller's", async t => {
  const { plugin } = await loaded(t);
  const calls = [];
  const files = [{ path: "Notes/a.md" }];
  plugin.references = {
    started: false, dispose() {},
    async start() { this.started = true; calls.push("start"); },
    async intercept(action, asked) { calls.push(action + " " + asked[0].path + (this.started ? "" : " too early")); return "cancelled"; },
  };
  const { references } = plugin.api;
  assert.equal(await references.intercept("archive", files), "cancelled");
  assert.deepEqual(calls, ["start", "archive Notes/a.md"]);
  plugin.unload();
  assert.equal(await references.intercept("archive", files), "native");
});

test("an in-flight refresh cannot resurrect identity after unload", async t => {
  const { plugin, state, triggers } = await loaded(t);
  const gate = deferred();
  const started = deferred();
  state.identityHook = async () => { started.resolve(); await gate.promise; };
  const refreshing = plugin.refresh({ identity: true });
  await started.promise;
  plugin.unload();
  const triggerCount = triggers.length;
  gate.resolve();
  await assert.rejects(refreshing, /unavailable/);
  assert.equal(plugin.getActor(), null);
  assert.equal(triggers.length, triggerCount);
});

test("safe attributed creation is one create with no note reads, rewrites or journal writes", async t => {
  const { plugin, state, clock, disk, metadataCache } = await loaded(t);
  assert.equal(plugin.settings.enableFolderAttribution, false);
  const file = await plugin.createAttributedNote("Notes/New note.md", "octocat");
  assert.equal(file.path, "Notes/New note.md");
  const now = new Date(clock.now());
  const added = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  assert.equal(disk.text(file.path), `---\nadded: ${added}\nupdated: ${added}\nAuthor:\n  - octocat\nOwner: octocat\nAgent: []\nReviewer:\n  - octocat\nTypes: []\n---\n\n`);
  assert.equal(state.reads, 0);
  assert.equal(state.writes.length, 0);
  await metadataCache.flush();
  await assert.rejects(plugin.createAttributedNote("Notes/New note.md", "octocat"), /already exists/);
  disk.outside.write("Not indexed.md", "Existing");
  await assert.rejects(plugin.createAttributedNote("Not indexed.md", "octocat"), /already exists/);
  await assert.rejects(plugin.createAttributedNote("Missing/Note.md", "octocat"), /folder must already exist/);
  assert.equal(state.created.length, 1);
});

test("rejects unsafe, excluded and non-Markdown paths before any vault lookup", async t => {
  const { plugin, state, source, vault } = await loaded(t, { settings: { excludedFolders: ["Restricted", "Research/Personal"] } });
  const blocked = [
    "/absolute.md", "../escape.md", "Notes/../escape.md", "./note.md", "C:/note.md", "Notes\\note.md",
    "Notes//note.md", "Notes/ note.md", "Notes /note.md", "note.md ", "Notes/Note.md\n", "Note.txt",
    ".obsidian/note.md", ".git/note.md", "Notes/.hidden/note.md", "Archive/note.md", "Notes/archive/note.md",
    "private/note.md", "私有/note.md", "归档/note.md", "Restricted/note.md", "research/personal/note.md",
    "Ignored/note.md", "core-denied.md",
  ];
  vault.setConfig("userIgnoreFilters", ["Ignored/"]);
  source("orbit-core/storage/vault-paths.js").safeNotePath = name => name !== "core-denied.md";
  const exists = vault.adapter.exists, calls = [];
  vault.adapter.exists = file => { calls.push(file); return exists(file); };
  for (const notePath of blocked) {
    await assert.rejects(plugin.createAttributedNote(notePath, "octocat"), undefined, notePath);
  }
  assert.equal(calls.length, 0);
  assert.equal(state.created.length, 0);
  assert.equal(state.reads, 0);
  assert.equal(plugin.validateNotePath("Notes/Unicode 你好.md"), "Notes/Unicode 你好.md");
});

test("identity changes, pending creates, and write errors never fall back to another author", async t => {
  const { plugin, state, disk } = await loaded(t);
  state.login = "another-login";
  await assert.rejects(plugin.createAttributedNote("Note.md", "octocat"), /identity changed/);
  assert.equal(state.created.length, 0);
  const gate = deferred();
  state.identityHook = () => gate.promise;
  const first = plugin.createAttributedNote("Note.md", "another-login");
  await assert.rejects(plugin.createAttributedNote("Other.md", "another-login"), /Another attributed note/);
  gate.resolve();
  await first;
  state.identityHook = null;
  disk.faults.fail("writeFile", { path: "Other.md", code: new Error("Cannot create note") });
  await assert.rejects(plugin.createAttributedNote("Other.md", "another-login"), /Cannot create/);
  assert.equal(plugin.noteCreationPending, false);
  assert.equal(state.created.length, 1);
});

test("canceling a note dialog during identity refresh does not create a note", async t => {
  const { plugin, state, modal: current } = await loaded(t);
  const gate = deferred();
  const started = deferred();
  state.identityHook = async () => { started.resolve(); await gate.promise; };
  plugin.openNewNote("Notes");
  const modal = current();
  const submitting = modal.submit();
  await started.promise;
  modal.close();
  gate.resolve();
  await submitting;
  assert.equal(state.created.length, 0);
  assert.equal(plugin.noteCreationPending, false);
});

test("folder attribution requires opt-in and an explicit folder-menu click", async t => {
  const { plugin, state, vault, workspace, obsidian, modal } = await loaded(t);
  const menu = new obsidian.Menu(), { items } = menu;
  const handler = file => workspace.trigger("file-menu", menu, file);
  handler(vault.getFolderByPath("Notes"));
  assert.equal(items.length, 0);
  await plugin.savePreferences({ ...plugin.settings, enableFolderAttribution: true });
  handler(vault.getFolderByPath("Archive"));
  handler({ path: "Notes/Existing.md" });
  assert.equal(items.length, 0);
  handler(vault.getFolderByPath("Notes"));
  assert.equal(items.length, 1);
  assert.equal(state.created.length, 0);
  items[0].dom.click();
  assert.equal(modal().path, "Notes/Untitled.md");
  assert.equal(state.created.length, 0);
});

test("member publication changes only the own label and conflicts require explicit resolution", async t => {
  const { plugin, state, triggers, modal: current } = await loaded(t);
  state.journal.records.set("member/octocat", {
    kind: "member", id: "octocat", values: {},
    conflicts: { label: [{ value: "Old label", actor: "octocat", at: "2026-01-01T00:00:00Z" }] },
  });
  plugin.openMemberCard();
  const modal = current();
  modal.label = "New public label";
  await modal.submit();
  assert.equal(state.writes.length, 0);
  assert.match(modal.errorEl.textContent, /explicitly enable resolution/);
  assert.equal(modal.label, "New public label", "refresh must preserve an unsaved draft");
  modal.resolve = true;
  await modal.submit();
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].kind, "member");
  assert.equal(state.writes[0].id, "octocat");
  assert.deepEqual(Object.keys(state.writes[0].patch), ["label", "aliases"]);
  assert.deepEqual([...state.writes[0].patch.aliases], ["Old label"]);
  assert.equal(state.writes[0].patch.label, "New public label");
  assert.equal(state.writes[0].opts.resolve, true);
  assert.equal(modal.closed, true);
  assert.ok(triggers.some((entry) => entry.name === "orbit-collab:changed"));
});

test("member resolution consent is invalidated when new conflict history arrives", async t => {
  const { plugin, state, modal: current } = await loaded(t);
  const member = { kind: "member", id: "octocat", values: {}, heads: ["first-head"],
    conflicts: { label: [{ value: "Old", actor: "octocat", at: "2026-01-01T00:00:00Z" }] } };
  state.journal.records.set("member/octocat", member);
  plugin.openMemberCard(); const modal = current();
  modal.label = "Replacement"; modal.resolve = true;
  state.journalHook = async () => {
    member.heads = ["new-head"];
    member.conflicts.label.push({ value: "New remote value", actor: "octocat", at: "2026-01-02T00:00:00Z" });
    state.journalHook = null;
  };
  await modal.submit();
  assert.equal(state.writes.length, 0); assert.equal(modal.resolve, false);
  assert.match(modal.errorEl.textContent, /changed/); assert.equal(modal.label, "Replacement");
});

test("settings stay local, validate exclusions, and fail visibly without enabling an unsaved option", async t => {
  const { plugin, state, disk, io } = await loaded(t, { loadError: true });
  const file = plugin.manifest.dir + "/data.json";
  const writes = () => io().filter(entry => entry.path === file && entry.op === "writeFile" && entry.state === "done");
  assert.match(plugin.settingsError, /Cannot read/);
  assert.equal(plugin.settings.enableFolderAttribution, false);
  assert.equal(writes().length, 0);
  await assert.rejects(plugin.savePreferences({ ...plugin.settings, excludedFolders: ["../outside"] }), /上级路径跳转/);
  const save = plugin.saveData.bind(plugin);
  plugin.saveData = async () => { throw new Error("Disk full"); };
  await assert.rejects(plugin.savePreferences({ ...plugin.settings, enableFolderAttribution: true }), /Disk full/);
  assert.equal(plugin.settings.enableFolderAttribution, false);
  assert.match(plugin.settingsError, /未保存/);
  plugin.saveData = save;
  await plugin.savePreferences({ ...plugin.settings, enableFolderAttribution: true });
  assert.equal(plugin.settingsError, "");
  assert.equal(writes().length, 1);
  assert.equal(state.writes.length, 0);
  assert.deepEqual(Object.keys(JSON.parse(disk.text(file))).sort(), ["autoAttributeNewNotes", "defaultFolder", "enableFolderAttribution", "excludedFolders", "guidePage", "language", "memberRoot", "remindersEnabled", "textWidthDefault", "textWidthSlider", "textWidthSliderLength", "weeklyFolder"]);
});

test("default language is Simplified Chinese and saving English notifies consumers without losing guards", async t => {
  const { plugin, source, disk, triggers } = await loaded(t, { settings: { language: undefined } });
  const { t: translate } = source("orbit-core/runtime/i18n.js"), { settingsFrom } = source("orbit-identity/src/plugin.js");
  assert.equal(plugin.settings.language, "zh-CN");
  assert.equal(translate("My alias"), "我的别名");
  const draft = { ...plugin.settings, language: "en", excludedFolders: ["Sensitive"], enableFolderAttribution: true, autoAttributeNewNotes: false };
  await plugin.savePreferences(draft);
  assert.equal(translate("My alias"), "My alias");
  assert.deepEqual(JSON.parse(disk.text(plugin.manifest.dir + "/data.json")), draft);
  assert.ok(triggers.some(({ name, args }) => name === "orbit-language:changed" && args[0] === "en"));
  assert.throws(() => settingsFrom({ language: "unsupported" }), /invalid/);
  plugin.saveData = async () => { throw new Error("Disk full"); };
  await assert.rejects(plugin.savePreferences({ ...draft, language: "zh-CN" }), /Disk full/);
  assert.equal(plugin.settings.language, "en");
});

test("guarded missing native task updates never turn into creates", async t => {
  const { plugin, state } = await loaded(t);
  const id = "0be1c180-e617-4bbc-ae89-a89372c03e0f";
  await assert.rejects(plugin.api.mutate("task", id, { title: "Do not recreate" }, { expectedHeads: ["old-document-hash"] }), /disappeared/);
  await assert.rejects(plugin.api.request({ operation: "task.update", id, patch: { title: "Do not recreate" }, expectedHeads: [] }), /no longer exists/);
  assert.equal(state.created.length, 0); assert.equal(state.writes.length, 0);
});

test("public identity refresh forwards the explicit Git refresh option", async t => {
  const { plugin, state } = await loaded(t);
  state.login = "bob"; await plugin.api.refresh({ identity: true }); assert.equal(plugin.api.getActor(), "bob");
  state.login = null; await plugin.api.refresh({ identity: true }); assert.equal(plugin.api.getActor(), null);
});

test("merged roster distinguishes registry suggestions from actual self-join records", async t => {
  const { plugin, state } = await loaded(t);
  plugin.workspaceService.roster = [{ id: "octocat", label: "Octocat", source: "roster" }, { id: "bob", label: "Bob", source: "roster" }];
  state.journal.records.set("member/octocat", { kind: "member", id: "octocat", values: { label: "My label" }, conflicts: {} });
  const members = plugin.api.getMembers();
  assert.equal(members.find(m => m.id === "octocat").joined, true);
  assert.equal(members.find(m => m.id === "bob").joined, false);
  assert.equal(state.writes.length, 0);
});

test("delegated comment operations pass unknownFields without rejecting legacy expectedHeads and MemberCardModal exposes renderAliases", async t => {
  const { source } = await createIdentityHost(t);
  const { unknownFields } = source("orbit-identity/src/operations.js");
  assert.deepEqual(
    unknownFields("comment.add", {
      operation: "comment.add",
      topicKind: "document",
      text: "hello",
      anchor: { path: "note.md" },
      expectedSourceHash: "abc",
      expectedHeads: [],
    }),
    [],
  );
  const dialogs = source("orbit-identity/src/dialogs.js");
  assert.equal(typeof dialogs.MemberCardModal.prototype.renderAliases, "function");
});
