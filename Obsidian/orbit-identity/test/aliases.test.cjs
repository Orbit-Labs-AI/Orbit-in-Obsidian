"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const i18n = require("../../orbit-core/runtime/i18n");
const markdown = require("../../orbit-collab-core/markdown");
const root = path.resolve(__dirname, "../../orbit-collab-core");
function parseYaml(raw) {
  const result = {};
  for (const line of raw.split("\n")) {
    const match = /^([\w_]+):\s*(.*)$/.exec(line); if (!match) continue;
    try { result[match[1]] = JSON.parse(match[2]); } catch { result[match[1]] = match[2]; }
  }
  return result;
}
const host = { Plugin: class {}, PluginSettingTab: class {}, Setting: class {}, Modal: class {}, MarkdownView: class {},
  EditorSuggest: class { constructor(app) { this.app = app; } close() {} }, FuzzySuggestModal: class {}, Notice: class {}, parseYaml };
const overrides = {
  "./i18n": i18n,
  "../../orbit-collab-core/i18n": i18n,
  "../orbit-core/runtime/i18n": i18n,
  "../../orbit-core/runtime/i18n": i18n,
};
const load = (name, options = {}) => loadLocal(path.join(root, name), host, { overrides, ...options });
const people = load("people.js");
const { MemberFolders, folderPaths, MAP_ROOT, MARKER } = load("member-folders.js");
const { IdentityExtension } = load("identity-extension.js");
const Plugin = loadLocal(path.resolve(__dirname, "../src/plugin.js"), host, { overrides });
const english = () => i18n.configureI18n(() => "en");
const members = () => [{ id: "alice", label: "Alice Chen", aliases: ["阿青"] }, { id: "bob", label: "Builder", aliases: ["Old Bob"] }];

class Element {
  constructor() { this.children = []; this.dataset = {}; this.attributes = {}; this.handlers = {}; this.styles = {}; this.style = { setProperty: (k, v) => { this.styles[k] = v; } }; this.ownerDocument = { createElement: () => new Element() }; }
  set innerHTML(_) { throw new Error("Unsafe HTML renderer"); }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(key, fn) { this.handlers[key] = fn; }
  replaceChildren() { this.children = []; }
}
function fixture() {
  english();
  const files = new Map([["", { path: "", children: [] }]]), renames = [], writes = [], events = [];
  const state = { actor: "alice", members: members(), alwaysUpdateLinks: true, leaves: [], failRename: 0 };
  const parentOf = p => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
  function attach(file) { const parent = files.get(parentOf(file.path)); assert.ok(Array.isArray(parent?.children), `Missing parent: ${file.path}`); parent.children.push(file); files.set(file.path, file); return file; }
  const app = { metadataCache: { resolvedLinks: {}, isUserIgnored: () => false }, workspace: { getLeavesOfType: () => state.leaves, iterateAllLeaves: visit => state.leaves.some(visit), trigger: (...args) => events.push(args) }, plugins: { plugins: {} } };
  app.vault = {
    adapter: { exists: async p => files.has(p), getBasePath: () => state.base }, getName: () => "Fixture vault 中文",
    getAbstractFileByPath: p => files.get(p) || null, getConfig: key => key === "alwaysUpdateLinks" && state.alwaysUpdateLinks,
    async createFolder(p) { if (files.has(p)) throw new Error("Already exists"); writes.push(p); return attach({ path: p, children: [] }); },
    async create(p, raw) { if (files.has(p)) throw new Error("Already exists"); writes.push(p); return attach({ path: p, extension: p.split(".").at(-1), raw }); },
    async read(file) { if (file.raw === undefined) throw new Error("Not a file"); return file.raw; },
    async process(file, fn) { if (state.beforeProcess) state.beforeProcess(file); file.raw = fn(file.raw); return file.raw; },
  };
  app.fileManager = {
    async renameFile(folder, to) {
      renames.push([folder.path, to]);
      if (state.failRename === renames.length) throw new Error("Synthetic rename interruption");
      const from = folder.path, subtree = [...files.values()].filter(file => file.path === from || file.path.startsWith(`${from}/`));
      files.get(parentOf(from)).children = files.get(parentOf(from)).children.filter(file => file !== folder);
      for (const file of subtree) files.delete(file.path);
      for (const file of subtree) { file.path = to + file.path.slice(from.length); files.set(file.path, file); }
      files.get(parentOf(to)).children.push(folder);
      if (state.afterRename) state.afterRename(folder);
    },
    async processFrontMatter(file, fn) { const fm = markdown.splitFrontmatter(file.raw, parseYaml).properties; if (state.beforeFrontmatter) state.beforeFrontmatter(fm); fn(fm); file.raw = `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n`; },
  };
  const plugin = new Plugin();
  Object.assign(plugin, { app, disposed: false, settingsTrusted: true, settings: Plugin.settingsFrom(null),
    journal: { list: () => [], get: () => null, errors: () => [] }, getActor: () => state.actor,
    getMembers: () => state.members, changed() {}, notifyError(error) { state.error = error.message; },
    workspaceService: { scope: { excludedFolders: [] }, personalPaths: new Set(), assertWrite() { if (!state.actor) throw new Error("No identity"); if (state.scopeError) throw new Error("Invalid shared scope"); }, audit: async () => "intent", get: () => null, dispose() {} },
  });
  plugin.api = { getMembers: () => state.members }; app.plugins.plugins["orbit-identity"] = plugin;
  const helper = new MemberFolders(plugin);
  return { app, plugin, helper, state, files, writes, renames, events };
}
async function addFolder(f, p) { await f.helper.ensureParents(f.state.actor, p); }

test("aliases reject unsafe names, normalized collisions and historical login impersonation", () => {
  english();
  for (const value of ["", " alice", ".hidden", "../note", "Alice/Notes", "Alice@Bob", "<script>", "x\u202Ey", "x\u200by", "x\nBob", "a".repeat(61), "𐐀".repeat(60), "ending.", "a｛b", "Bob", "ＢＯＢ", "builder", "old bob"]) {
    assert.throws(() => people.validateAlias(value, "alice", members()), undefined, value);
  }
  assert.equal(people.validateAlias("阿青 同学", "alice", members()), "阿青 同学");
  assert.equal(people.validateAlias("Alice Chen", "alice", members()), "Alice Chen");
  assert.equal(people.validateAlias("Jose\u0301", "alice", []), "José");
});

test("completion searches historical aliases and prefers safe braced aliases with login fallback", () => {
  english(); const app = { plugins: { plugins: { "orbit-identity": { api: { getMembers: members } } } } };
  const suggest = new people.MentionSuggest(app);
  assert.equal(suggest.getSuggestions({ query: "阿青" })[0].id, "alice");
  let inserted; suggest.context = { editor: { replaceRange: text => { inserted = text; } }, start: {}, end: {} };
  suggest.selectSuggestion(members()[0]); assert.equal(inserted, "@{Alice Chen} ");
  assert.equal(people.mentionToken({ id: "alice", label: "Bob" }, members()), "@alice");
  assert.equal(people.mentionToken({ id: "alice", label: "A.B" }, members()), "@{A.B}");
  const editor = { getLine: () => "Hello @{Alice C", getRange: () => "Hello @{Alice C" };
  const match = suggest.onTrigger({ line: 0, ch: 15 }, editor, { path: "Notes/Test.md" });
  assert.equal(match.query, "Alice C");
  assert.equal(suggest.onTrigger({ line: 1, ch: 4 }, { getLine: () => "@ali", getRange: () => "```\n@ali" }, { path: "Notes/Test.md" }), null);
});

test("mention parser receives full members so logins and retained aliases resolve canonically", () => {
  const list = members();
  assert.deepEqual(markdown.mentionSpans("@alice @{Alice Chen} @阿青 @Builder", list).map(span => span.login), ["alice", "alice", "alice", "bob"]);
  assert.equal(markdown.mentionSpans("`@阿青` [@Builder](note.md) ```", list).length, 0);
});

test("member patches retain old and conflicted aliases and expose them without changing actor", () => {
  const f = fixture(), record = { id: "alice", values: { label: "Alice Chen", aliases: ["阿青"] }, conflicts: {}, heads: ["h1"] };
  f.plugin.journal.list = () => [record]; f.plugin.journal.get = () => record;
  const patch = f.plugin.memberPatch("alice", { label: "New Name", aliases: [] });
  assert.deepEqual(patch.aliases, ["阿青", "Alice Chen"]);
  record.values = { ...record.values, ...patch };
  const exposed = Plugin.prototype.getMembers.call(f.plugin)[0]; assert.deepEqual(exposed.aliases, patch.aliases);
  exposed.aliases.push("not persisted"); assert.equal(record.values.aliases.length, 2);
  assert.equal(f.plugin.getActor(), "alice"); assert.throws(() => f.plugin.memberPatch("bob", { label: "Other" }), /own member card/);
  record.conflicts = { label: [{ value: "Branch Name" }], aliases: [{ value: ["Older"] }] };
  assert.ok(f.plugin.memberPatch("alice", { label: "Final" }).aliases.includes("Older"));
  assert.ok(f.plugin.memberPatch("alice", { label: "Final" }).aliases.includes("Branch Name"));
});

test("member mutations recheck alias collisions at the final journal append and run folder setup only after success", async () => {
  const f = fixture(), record = { id: "alice", values: { label: "Alice Chen", aliases: ["阿青"] }, conflicts: {}, heads: ["old"] };
  f.plugin.journal.get = () => record; f.plugin.journal.list = () => [record];
  f.plugin.refresh = async () => {}; f.plugin.withJournal = operation => operation();
  const calls = []; f.plugin.extension = { ready: true, memberFolders: { preflightAlias: async () => calls.push("preflight") }, ensureMemberFolders: async () => calls.push("folders") };
  f.plugin.journal.mutate = async (kind, id, patch, options) => { f.state.members.push({ id: "carol", label: "Next" }); options.beforeWrite(); throw new Error("Must not append"); };
  await assert.rejects(f.plugin.mutate("member", "alice", { label: "Next" }), /another member/); assert.deepEqual(calls, ["preflight"]);
  f.state.members.pop(); calls.length = 0;
  f.plugin.journal.mutate = async (kind, id, patch, options) => { options.beforeWrite(); calls.push("append"); record.values = { ...record.values, ...patch }; return record; };
  await f.plugin.mutate("member", "alice", { label: "Next" }); assert.deepEqual(calls, ["preflight", "append", "folders"]);
  assert.deepEqual(record.values.aliases, ["阿青", "Alice Chen"]);
});

test("recognized self-join creates folders automatically and leaves conflicts blocked", async () => {
  const f = fixture(), extension = new IdentityExtension(f.plugin); let joined;
  f.plugin.mutate = async (kind, id, patch) => { joined = { kind, id, patch }; };
  await extension.join(); assert.deepEqual(joined, { kind: "member", id: "alice", patch: { label: "alice" } });
  assert.ok(f.files.has(folderPaths("alice", "Alice Chen").boardPath));
  f.plugin.journal.get = () => ({ conflicts: { label: [{}] } });
  await extension.join(); assert.match(f.plugin.folderError, /member-card conflicts/);
});

test("person rendering is text-only, alias-centric for mentions, and color-stable by login", () => {
  english(); const parent = new Element();
  const first = people.renderPerson(parent, "alice", { label: "Alice Chen", mention: true });
  const second = people.renderPerson(parent, "alice", { label: "New Name", mention: true });
  assert.equal(first.textContent, "@Alice Chen"); assert.equal(first.title, "Alice Chen · @alice");
  assert.equal(first.styles["--orbit-person-hue"], second.styles["--orbit-person-hue"]);
  const hostile = people.renderPerson(parent, "alice", { label: "<img onerror=attack>", mention: true });
  assert.equal(hostile.textContent, "@<img onerror=attack>"); assert.equal(hostile.children.length, 0);
});

test("a member circle names its member for Obsidian's tooltip only, and a circle in a member list is decoration with the same colour and no tooltip", () => {
  english(); const parent = new Element();
  const avatar = people.renderPerson(parent, "alice", { label: "Alice Chen" });
  assert.equal(avatar.attributes["aria-label"], "Alice Chen · @alice");
  assert.equal(avatar.title, undefined);
  const listed = people.renderPerson(parent, "alice", { label: "Alice Chen", decorative: true });
  assert.equal(listed.attributes["aria-hidden"], "true");
  assert.equal("aria-label" in listed.attributes, false);
  assert.equal(listed.title, undefined);
  assert.equal(listed.styles["--orbit-person-hue"], avatar.styles["--orbit-person-hue"]);
});

test("reading-view decoration keeps excluded nodes untouched and uses the alias roster", () => {
  const f = fixture(), extension = new IdentityExtension(f.plugin);
  const node = { textContent: "Hi @阿青", parentElement: { closest: () => false }, replaceWith(value) { this.replacement = value; } };
  const ignored = { textContent: "@Builder", parentElement: { closest: () => true }, replaceWith() { throw new Error("Link/code must remain unchanged"); } };
  const doc = { createTreeWalker: () => { const nodes = [node, ignored]; return { nextNode: () => nodes.shift() }; },
    createElement: () => { const element = new Element(); element.ownerDocument = doc; return element; },
    createDocumentFragment: () => new Element(), createTextNode: text => ({ textContent: text }) };
  extension.renderMentions({ ownerDocument: doc }, { sourcePath: "Notes/Test.md" });
  assert.equal(node.replacement.children[1].children[0].textContent, "@Alice Chen");
  assert.equal(node.replacement.children[1].children[0].title, "Alice Chen · @alice");
});

test("Live Preview feature-detects host modules and uses the same per-login colors", () => {
  const f = fixture();
  const missing = loadLocal(path.join(root, "identity-extension.js"), host, { overrides: { ...overrides, "@codemirror/view": {} } });
  assert.equal(missing.liveMentionExtension(new missing.IdentityExtension(f.plugin)), null);
  const cm = {
    "@codemirror/view": { ViewPlugin: { fromClass: Class => Class }, Decoration: { none: [], mark: spec => ({ range: (from, to) => ({ from, to, spec }) }), set: values => values } },
    "@codemirror/state": { StateEffect: { define: () => ({ of: value => ({ value }) }) } },
    "@codemirror/language": { syntaxTree: () => ({ resolveInner: () => ({ name: "Paragraph" }) }) },
  };
  const module = loadLocal(path.join(root, "identity-extension.js"), { ...host, editorLivePreviewField: "live", editorInfoField: "info" }, { overrides: { ...overrides, ...cm } });
  const ext = new module.IdentityExtension(f.plugin), Class = module.liveMentionExtension(ext), text = "@阿青";
  const view = { state: { doc: { length: text.length, toString: () => text }, field: field => field === "live" ? true : { file: { path: "Notes/Test.md" } } }, visibleRanges: [{ from: 0, to: text.length }] };
  const instance = new Class(view);
  assert.equal(instance.decorations[0].spec.attributes.title, "Alice Chen · @alice");
  assert.equal(instance.decorations[0].spec.attributes.style, `--orbit-person-hue:${people.personColor("alice", members())}`);
  instance.destroy(); assert.equal(ext.mentionViews.size, 0);
});

test("default language is Simplified Chinese and saving English notifies consumers without losing guards", async () => {
  const f = fixture(); i18n.configureI18n(() => f.plugin.settings.language);
  assert.equal(f.plugin.settings.language, "zh-CN"); assert.equal(i18n.t("My alias"), "我的别名");
  f.plugin.saveData = async data => { f.state.saved = data; };
  const draft = { ...f.plugin.settings, language: "en", excludedFolders: ["Sensitive"], enableFolderAttribution: true, autoAttributeNewNotes: false };
  await f.plugin.savePreferences(draft);
  assert.equal(i18n.t("My alias"), "My alias"); assert.deepEqual(f.state.saved, draft);
  assert.ok(f.events.some(event => event[0] === "orbit-language:changed" && event[1] === "en"));
  assert.throws(() => Plugin.settingsFrom({ language: "unsupported" }), /invalid/);
  f.plugin.saveData = async () => { throw new Error("Disk full"); };
  await assert.rejects(f.plugin.savePreferences({ ...draft, language: "zh-CN" }), /Disk full/);
  assert.equal(f.plugin.settings.language, "en");
});

test("Identity catalogs cover all literal t calls and preserve interpolation variables", () => {
  const catalogNames = ["common", "identity", "storage", "properties", "reviews", "notify", "changes", "store", "board-panels", "board-posts", "decisions", "discussion", "ui-dialogs", "lifecycle"];
  const catalogs = Object.assign({}, ...catalogNames.map(name => require(`../../orbit-core/locales/collab/${name}`)));
  Object.assign(catalogs, {
    "Access rules are still loading. Wait a moment and try again.": "ok",
    "Protected file: {path}{owners}": "ok",
    "Document permissions restrict this edit{owners}.": "ok",
    "Only team administrators can manage access rules{owners}.": "ok",
    "Access rules restrict {action} on {path}{owners}.": "ok",
  });
  const checkedFiles = [
    "people.js",
    "identity-extension.js",
    "member-folders.js",
    "review.js",
    ...fs.readdirSync(path.resolve(__dirname, "../src")).filter(f => f.endsWith(".js")).map(f => `../orbit-identity/src/${f}`),
  ];
  for (const name of checkedFiles) {
    const source = fs.readFileSync(path.join(root, name), "utf8");
    for (const match of source.matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g)) assert.ok(Object.hasOwn(catalogs, JSON.parse(match[1])), `${name}: ${match[1]}`);
  }
  for (const [source, translation] of Object.entries(require("../../orbit-core/locales/collab/identity"))) {
    assert.deepEqual([...source.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort(), [...translation.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort(), source);
    assert.ok(translation.length > 0);
  }
});

test("folder setup creates owned alias paths and agent board, never a task document", async () => {
  const f = fixture(), paths = await f.helper.ensure("alice");
  assert.equal(paths.memberFolder, "团队/成员与分工/Alice Chen (@alice)");
  assert.equal(paths.weeklyFolder, "团队/进展汇报/周报/Alice Chen (@alice)");
  assert.equal(paths.tasksPath, `${paths.memberFolder}/任务与待办.md`);
  assert.equal(f.files.has(paths.tasksPath), false);
  assert.ok(f.plugin.workspaceService.personalPaths.has(paths.tasksPath));
  const board = f.files.get(paths.boardPath).raw;
  assert.match(board, /\nOwner: alice\n/); assert.doesNotMatch(board, /orbit_kind|orbit_member|orbit_folder_token/); assert.doesNotMatch(board, /origin: agent/); assert.ok(board.includes(`obsidian://orbit-board?vault=${encodeURIComponent(f.app.vault.getName())}&member=alice&panel=tasks`));
  assert.ok(f.files.has(`${MAP_ROOT}/alice.json`));
  const before = f.writes.length; assert.deepEqual(await new MemberFolders(f.plugin).ensure("alice"), paths); assert.equal(f.writes.length, before);
});

test("existing handwritten and equivalent-name folders are not adopted or overwritten", async () => {
  const f = fixture(), paths = folderPaths("alice", "Alice Chen"); await addFolder(f, paths.memberFolder);
  await f.app.vault.create(`${paths.memberFolder}/Handwritten.md`, "Keep me");
  await assert.rejects(f.helper.ensure("alice"), /never adopted/);
  assert.equal(f.files.get(`${paths.memberFolder}/Handwritten.md`).raw, "Keep me"); assert.equal(f.files.has(`${MAP_ROOT}/alice.json`), false);
  const g = fixture(); await addFolder(g, paths.memberFolder.toLowerCase());
  await assert.rejects(g.helper.ensure("alice"), /equivalent/); assert.equal(g.renames.length, 0);
});

test("renaming a member folder saves what is typed in an open note, and never writes it over a version that reached the file a moment ago", async () => {
  const f = fixture(); await addFolder(f, "Notes");
  const file = await f.app.vault.create("Notes/Open.md", "Old line.\n"), view = { file, lastSavedData: "Old line.\n", dirty: true, getViewData: () => "Old line, typed.\n", save: async () => { file.raw = view.getViewData(); } };
  view.editor = { getValue: view.getViewData };
  f.state.leaves = [{ view }];
  file.raw = "Team line.\n";
  await assert.rejects(f.helper.settleEds("alice"), /This note changed a moment ago/);
  assert.equal(file.raw, "Team line.\n");
  file.raw = view.lastSavedData;
  await assert.rejects(f.helper.settleEds("alice"), { retryAfter: 2000 });
  assert.equal(file.raw, "Old line, typed.\n");
});

test("an equivalent alias keeps the exact spelling of both owned folders without a rename", async () => {
  const f = fixture(), old = await f.helper.ensure("alice");
  f.state.alwaysUpdateLinks = false;
  for (const label of ["alice chen", "Ａｌｉｃｅ Chen"]) {
    await f.helper.preflightAlias("alice", label, { live: false });
    await f.helper.preflightAlias("alice", label);
    f.state.members[0].label = label;
    const again = await f.helper.ensure("alice");
    assert.equal(again.memberFolder, old.memberFolder);
    assert.equal(again.weeklyFolder, old.weeklyFolder);
    assert.equal(f.renames.length, 0);
  }
  f.files.get(`${old.memberFolder}/${MARKER}`).raw = "{}";
  await assert.rejects(f.helper.preflightAlias("alice", "alice chen"), /ownership cannot be proved/);
});

test("safe alias changes use Obsidian renameFile and preserve personal notes and task data", async () => {
  const f = fixture(), old = await f.helper.ensure("alice");
  await f.app.vault.create(old.tasksPath, "Hand-edited task content");
  await f.helper.preflightAlias("alice", "阿青 同学"); f.state.members[0].label = "阿青 同学";
  const next = await f.helper.ensure("alice"); assert.equal(f.renames.length, 2);
  assert.equal(f.files.has(old.memberFolder), false); assert.equal(f.files.get(next.tasksPath).raw, "Hand-edited task content");
  assert.equal(f.plugin.workspaceService.personalPaths.has(old.tasksPath), false); assert.ok(f.plugin.workspaceService.personalPaths.has(next.tasksPath));
  assert.ok(f.files.get(next.boardPath).raw.includes("&member=alice&panel=tasks"));
});

test("a new alias renames the member folder and finds the weekly folder that moved with it in the same try", async () => {
  for (const [weeklyFolder, before, after, renames] of [
    ["{member}/周报", "团队/Alice Chen (@alice)/周报", "团队/Alicia (@alice)/周报", 1],
    ["{member}/周报/{name}", "团队/Alice Chen (@alice)/周报/Alice Chen (@alice)", "团队/Alicia (@alice)/周报/Alicia (@alice)", 2],
  ]) {
    const f = fixture();
    f.app.vault.getFiles = () => [...f.files.values()].filter(file => !file.children).map(file => Object.assign(file, { name: file.path.split("/").at(-1) }));
    Object.assign(f.plugin.settings, { memberRoot: "团队", weeklyFolder });
    assert.equal((await f.helper.ensure("alice")).weeklyFolder, before);
    f.state.members[0].label = "Alicia";
    const done = await f.helper.ensure("alice");
    assert.deepEqual([done.memberFolder, done.weeklyFolder, f.renames.length], ["团队/Alicia (@alice)", after, renames]);
    const { folders } = JSON.parse(f.files.get(`${MAP_ROOT}/alice.json`).raw);
    assert.deepEqual(folders, { member: { path: done.memberFolder, pending: null }, weekly: { path: after, pending: null } });
  }
});

test("an alias change saves a dirty second tab before retrying, never its stale copy or a hidden reading editor", async () => {
  const f = fixture(), old = await f.helper.ensure("alice");
  const link = await f.app.vault.create("Link.md", "Original"), draft = "Edited [[Note]]";
  const reading = f.files.get(old.boardPath);
  const view = { file: link, getViewData: () => draft, editor: { getValue: () => draft }, lastSavedData: link.raw, dirty: true };
  f.app.metadataCache.resolvedLinks = { [link.path]: { [old.boardPath]: 1 } };
  f.state.leaves = [{ view: { file: reading, getMode: () => "preview", dirty: false, getViewData: () => reading.raw, editor: { getValue: () => "hidden" } } }, { view }];
  await assert.rejects(f.helper.preflightAlias("alice", "Next"), error => error.retryAfter === 2000);
  assert.equal(link.raw, draft);
  assert.equal(view.dirty, false);
  assert.equal(f.renames.length, 0);
  view.dirty = true;
  link.raw = "Another device";
  await assert.rejects(f.helper.preflightAlias("alice", "Next"), /changed a moment ago/);
  assert.equal(link.raw, "Another device");
  assert.equal(f.renames.length, 0);
});

test("a newly edited second pane blocks a rename at the final check, while an excluded pane is not saved", async () => {
  const f = fixture(), old = await f.helper.ensure("alice");
  const file = await f.app.vault.create("Link.md", "Original"), other = await f.app.vault.create("Private.md", "Private");
  f.plugin.workspaceService.scope.excludedFolders = ["Private.md"];
  let text = file.raw;
  const second = { file, lastSavedData: text, getViewData: () => text, editor: { getValue: () => text } };
  f.state.leaves = [{ view: { file: other, dirty: true, lastSavedData: "Private", getViewData: () => "Draft", editor: { getValue: () => "Draft" } } }, { view: second }];
  const { map } = await f.helper.readMap("alice", "alice");
  const pre = await f.helper.renamePreflight("alice", old.memberFolder, folderPaths("alice", "New").memberFolder, map, "member");
  text = "Changed";
  second.dirty = true;
  assert.throws(pre.assertCurrent, /unsaved/);
  assert.equal(other.raw, "Private");
});

test("renames stop for link configuration, unsaved editors, exclusions and protected linking notes, not open files", async () => {
  const f = fixture(), old = await f.helper.ensure("alice");
  f.state.alwaysUpdateLinks = false; await assert.rejects(f.helper.preflightAlias("alice", "New"), /Automatically update/);
  f.state.alwaysUpdateLinks = true; f.state.leaves = [{ view: { file: f.files.get(old.boardPath) } }];
  await f.helper.preflightAlias("alice", "New");
  f.state.leaves = []; await addFolder(f, "Notes"); const file = await f.app.vault.create("Notes/Link.md", "---\norbit_author: bob\norbit_permission: owner\n---\n");
  f.state.leaves = [{ view: { file, editor: { getValue: () => "Unsaved" } } }];
  await assert.rejects(f.helper.preflightAlias("alice", "New"), /unsaved/);
  f.state.leaves = []; f.app.metadataCache.resolvedLinks = { [file.path]: { [old.boardPath]: 1 } };
  await assert.rejects(f.helper.preflightAlias("alice", "New"), /permission/);
  f.app.metadataCache.resolvedLinks = {}; f.plugin.workspaceService.scope.excludedFolders = ["团队/进展汇报/周报"];
  await assert.rejects(f.helper.preflightAlias("alice", "New"), /excluded/);
  assert.equal(f.renames.length, 0);
});

test("a folder rename stops for a linking note that is restricted in the shared records, and says so while those are loading", async t => {
  const { registerShared } = require("../../orbit-core/runtime/shared"), f = fixture(), old = await f.helper.ensure("alice");
  await addFolder(f, "Notes");
  const file = await f.app.vault.create("Notes/Link.md", "---\nOwner: bob\n---\n");
  f.app.metadataCache.resolvedLinks = { [file.path]: { [old.boardPath]: 1 } };
  await f.helper.preflightAlias("alice", "New");
  let state = "ready";
  t.after(registerShared(f.app, "taskStore", { read: (path, facts) => ({ ...facts, state, permission: path === file.path ? "owner" : "team" }) }));
  await assert.rejects(f.helper.preflightAlias("alice", "New"), /permission to edit/);
  state = "loading";
  await assert.rejects(f.helper.preflightAlias("alice", "New"), error => error.code === "NOT_READY");
  assert.equal(f.renames.length, 0);
});

test("a collision in the second destination blocks both renames before changing data", async () => {
  const f = fixture(), old = await f.helper.ensure("alice");
  await addFolder(f, folderPaths("alice", "Next").weeklyFolder); f.state.members[0].label = "Next";
  await assert.rejects(f.helper.ensure("alice"), /destination already exists/);
  assert.equal(f.renames.length, 0); assert.ok(f.files.has(old.memberFolder)); assert.ok(f.files.has(old.weeklyFolder));
});

test("filing for a teammate uses both proven bindings until their device applies an alias change", async () => {
  const f = fixture(), original = await f.helper.ensure("bob");
  f.state.members[1].label = "Next";
  const map = f.files.get(`${MAP_ROOT}/bob.json`), before = map.raw;
  const bound = await f.helper.ensure("bob");
  assert.equal(bound.tasksPath, original.tasksPath);
  assert.equal(bound.weeklyFolder, original.weeklyFolder);
  assert.equal(map.raw, before);
  assert.equal(f.renames.length, 0);
  f.plugin.workspaceService.scope.excludedFolders = [original.tasksPath];
  await assert.rejects(f.helper.ensure("bob"), /excluded/);
  f.plugin.workspaceService.scope.excludedFolders = [];
  f.files.get(`${original.weeklyFolder}/${MARKER}`).raw = "{}";
  await assert.rejects(f.helper.ensure("bob"), /ownership cannot be proved/);
});

test("another member never completes a folder move left pending after the physical rename", async () => {
  const f = fixture();
  await f.helper.ensure("alice");
  f.state.members[0].label = "Next";
  f.state.afterRename = () => { throw new Error("Interrupted"); };
  await assert.rejects(f.helper.ensure("alice"), /Interrupted/);
  const map = f.files.get(`${MAP_ROOT}/alice.json`), before = map.raw;
  f.state.actor = "bob";
  await assert.rejects(f.helper.ensure("alice"), /Only the member/);
  assert.equal(map.raw, before);
  assert.equal(f.renames.length, 1);
});

test("identity switches block the final rename; newly opened non-Markdown views do not", async () => {
  const f = fixture(); await f.helper.ensure("alice");
  f.state.members[0].label = "Next";
  f.state.beforeProcess = () => { f.state.beforeProcess = null; f.state.actor = "bob"; };
  await assert.rejects(f.helper.ensure("alice"), /Identity changed/); assert.equal(f.renames.length, 0);
  f.state.actor = "alice";
  const read = f.app.vault.read; let openAfterMapRead = false;
  f.app.vault.read = async file => {
    const raw = await read(file);
    if (openAfterMapRead && file.path === `${MAP_ROOT}/alice.json`) f.state.leaves = [{ view: { file: { path: "Notes/Open.canvas", extension: "canvas" } } }];
    return raw;
  };
  const preflight = f.helper.renamePreflight.bind(f.helper);
  f.helper.renamePreflight = async (...args) => { const result = await preflight(...args); openAfterMapRead = true; return result; };
  await f.helper.ensure("alice"); assert.equal(f.renames.length, 2);
});

test("partial two-location rename persists a recovery intent and resumes without copying or deleting data", async () => {
  const f = fixture(), old = await f.helper.ensure("alice"); await f.app.vault.create(old.tasksPath, "Keep tasks");
  f.state.members[0].label = "New"; f.state.failRename = 2;
  await assert.rejects(f.helper.ensure("alice"), /interruption/);
  const map = JSON.parse(f.files.get(`${MAP_ROOT}/alice.json`).raw);
  assert.equal(map.folders.member.path, folderPaths("alice", "New").memberFolder);
  assert.equal(map.folders.weekly.pending.from, old.weeklyFolder);
  const next = await new MemberFolders(f.plugin).ensure("alice");
  assert.equal(f.files.get(next.tasksPath).raw, "Keep tasks"); assert.equal(f.renames.length, 3);
  assert.equal(JSON.parse(f.files.get(`${MAP_ROOT}/alice.json`).raw).folders.weekly.pending, null);
});

test("recovery recognizes a completed move if the post-rename mapping write failed", async () => {
  const f = fixture(); await f.helper.ensure("alice"); f.state.members[0].label = "Next";
  f.state.afterRename = () => { f.state.afterRename = null; f.state.beforeProcess = () => { f.state.beforeProcess = null; throw new Error("Map write interrupted"); }; };
  await assert.rejects(f.helper.ensure("alice"), /interrupted/);
  const result = await new MemberFolders(f.plugin).ensure("alice"); assert.equal(f.renames.length, 2); assert.ok(f.files.has(result.boardPath));
});

test("missing ownership markers, corrupt maps and unmanaged board files fail closed", async () => {
  const f = fixture(), old = await f.helper.ensure("alice");
  f.files.get(`${old.memberFolder}/${MARKER}`).raw = "{}";
  await assert.rejects(f.helper.ensure("alice"), /ownership cannot be proved/);
  f.files.get(`${MAP_ROOT}/alice.json`).raw = "<<<<<<<";
  await assert.rejects(f.helper.ensure("alice"), /Invalid member-folder/);
  const g = fixture(), created = await g.helper.ensure("alice"); g.files.get(created.boardPath).raw = "Handwritten board";
  await assert.rejects(g.helper.ensure("alice"), /unmanaged document/); assert.equal(g.files.get(created.boardPath).raw, "Handwritten board");
});

test("folder helper refuses symlinked roots, unavailable identity and shared scope failures", async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-member-folders-")); t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const f = fixture(); f.state.base = base; fs.mkdirSync(path.join(base, "Safe")); fs.symlinkSync("Safe", path.join(base, "团队"));
  await assert.rejects(f.helper.ensure("alice"), /symbolic links/); assert.equal(f.writes.length, 0);
  const g = fixture(); g.state.actor = null; await assert.rejects(g.helper.ensure("alice"), /identity/); assert.equal(g.writes.length, 0);
  g.state.actor = "alice"; g.state.scopeError = true; await assert.rejects(g.helper.ensure("alice"), /scope/); assert.equal(g.writes.length, 0);
});

test("author edits follow the document policy (team by default) and recheck permission at write", async () => {
  const f = fixture(); await addFolder(f, "Notes"); const file = await f.app.vault.create("Notes/Author.md", "---\norbit_author: bob\norbit_permission: owner\n---\n");
  const extension = new IdentityExtension(f.plugin); extension.queueDecorate = () => {};
  await assert.rejects(extension.setAuthor(file.path, "alice"), /permission/); assert.match(file.raw, /bob/);
  file.raw = "---\norbit_author: bob\norbit_permission: team\n---\n";
  f.state.beforeProcess = changed => { changed.raw = changed.raw.replace("orbit_permission: team", "orbit_permission: owner"); };
  await assert.rejects(extension.setAuthor(file.path, "alice"), /permission/);
  file.raw = "---\norbit_author: bob\norbit_permission: team\n---\n";
  f.state.beforeProcess = null; await extension.setAuthor(file.path, "alice");
  assert.match(file.raw, /\nAuthor:\n  - bob\n  - alice\nOwner: bob\norbit_permission: team\n---\n$/);
  assert.doesNotMatch(file.raw, /orbit_author/);
});

test("task comment create/edit/delete project only after successful journal writes; decision comments skip projection", async () => {
  const f = fixture(), projected = [], pinned = [], records = new Map();
  f.plugin.refresh = async () => {}; f.plugin.withJournal = operation => operation();
  f.plugin.journal.get = (kind, id) => records.get(id); f.plugin.workspaceService.get = id => id === "task" ? {} : null;
  f.plugin.workspaceService.pinTask = async id => { pinned.push(id); };
  f.plugin.workspaceService.syncTaskComments = async id => { projected.push(id); };
  f.plugin.journal.mutate = async (kind, id, patch) => { const record = { id, values: { ...records.get(id)?.values, ...patch }, heads: ["h"] }; records.set(id, record); return record; };
  await f.plugin.mutate("comment", "c", { taskId: "task", text: "Hello" });
  await f.plugin.mutate("comment", "c", { text: "Edited" });
  await f.plugin.mutate("comment", "c", { deleted: true });
  assert.deepEqual(projected, ["task", "task", "task"]); assert.equal(pinned.length, 3);
  await f.plugin.mutate("comment", "d", { taskId: "task", decisionId: "decision", text: "Decision comment" });
  await f.plugin.mutate("comment", "d", { deleted: true }); assert.equal(projected.length, 3);
  f.plugin.journal.mutate = async () => { throw new Error("Append failed"); };
  await assert.rejects(f.plugin.mutate("comment", "c", { text: "Unwritten" }), /Append failed/); assert.equal(projected.length, 3);
});

test("a direct decision comment write checks for a deleted page again after waiting to append", async () => {
  const { app, plugin } = fixture();
  const decision = { id: "vote", values: { title: "Vote" } };
  let gone = true, writes = 0;
  plugin.api.documentLifecycle = { version: 1, status: () => ({ state: "live" }) };
  app.plugins.plugins["orbit-decisions"] = { api: { version: 1, documentBound: () => gone ? { path: "Deleted.md" } : null } };
  plugin.refresh = async () => {};
  plugin.withJournal = fn => fn();
  plugin.journal.get = kind => kind === "decision" ? decision : null;
  plugin.journal.mutate = async (_kind, _id, _patch, opts) => { await opts.beforeWrite?.(); writes++; };
  const send = opts => plugin.mutate("comment", "new", { decisionId: decision.id, text: "Comment" }, opts);
  await assert.rejects(send(), { code: "archived" });
  gone = false;
  await assert.rejects(send({ beforeWrite: async () => { gone = true; } }), { code: "archived" });
  assert.equal(writes, 0);
});

test("document.update forwards the reviewed document hash and fails clearly on older workspace providers", async () => {
  const f = fixture(), request = { operation: "document.update", path: "Notes/A.md", patch: { priority: "high" }, expectedHash: "hash" };
  await assert.rejects(f.plugin.request(request), /unavailable/);
  let received; f.plugin.workspaceService.updateDocument = (...args) => { received = args; return "saved"; };
  assert.equal(await f.plugin.request(request), "saved"); assert.deepEqual(received, [request.path, request.patch, request.expectedHash]);
  for (const policyRevision of ["", "0123456789abcdef"]) {
    assert.equal(await f.plugin.request({ ...request, policyRevision }), "saved");
    assert.deepEqual(received, [request.path, request.patch, request.expectedHash, { policyRevision }]);
  }
});

test("the canonical front matter writer matches the golden cases shared with TeamHub", () => {
  const properties = require("../../orbit-collab-core/properties");
  const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, "properties-golden.json"), "utf8"));
  assert.ok(cases.length >= 20);
  for (const { name, options, input, output, report } of cases) {
    const result = properties.plan(input, options);
    assert.equal(result.text, output, name);
    assert.deepEqual({ changed: result.changed, kind: result.kind, changes: result.changes, missing: result.missing, kept: result.kept, refused: result.refused }, report, name);
    assert.equal(properties.plan(result.text, options).changed, false, `${name}: a second pass changes nothing`);
    if (!report.refused && result.changed) assert.ok(output.endsWith(input.slice(properties.span(input)?.to ?? 0)), `${name}: the body is untouched`);
  }
});
