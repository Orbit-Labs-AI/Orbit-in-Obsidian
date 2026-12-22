import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

import { describeView, printsAs } from "../../orbit-testkit/print.mjs";
import { installGlobals } from "./fake-dom.mjs";
import { MANIFEST, makeApp, settle, startPlugin } from "./plugin-host.mjs";

const overrides = { "@codemirror/language": { syntaxTree: () => ({ resolveInner: () => null }) } };
const { refusalOf, pasteLink, STRINGS, OrbitCardsPlugin, resolve } = loadPlugin(["refusalOf", "pasteLink", "STRINGS", "OrbitCardsPlugin", "resolve"], { overrides });

test("an edit verdict is read by its reason alone: loading and an unknown account under rules wait, refusals name valid owners", () => {
  const waits = STRINGS.en.rulesLoading;
  const refuses = (owners) => STRINGS.en.noEditRight(owners);
  const rows = [
    [{ ok: true }, null],
    [{ ok: false, reason: "loading", owners: ["maint"], enforced: true }, waits],
    [{ ok: false, reason: "loading", owners: ["maint"], enforced: false }, waits],
    [{ ok: false, reason: "unknown", owners: [], enforced: true }, STRINGS.en.accountUnknown],
    [{ ok: false, reason: "unknown", owners: [], enforced: false }, null],
    [{ ok: false, reason: "folder", owners: ["alice", "not a login!", "alice"], enforced: true }, refuses("@alice")],
    [{ ok: false, reason: "folder", owners: ["alice"], enforced: false }, null],
    [{ ok: false, reason: "document", owners: ["bob"] }, refuses("@bob")],
    [{ ok: false, reason: "protected", owners: ["maint"], enforced: false }, refuses("@maint")],
    [{ allowed: false, reason: "unknown" }, waits],
    [Promise.resolve({ ok: true }), waits],
    [null, waits],
  ];
  for (const [verdict, expected] of rows) {
    const plugin = { app: { plugins: { plugins: { "orbit-identity": { api: { access: { can: () => verdict } } } } } } };
    assert.equal(refusalOf(plugin, "Note.md"), expected, JSON.stringify(verdict));
  }
  const standalone = { app: { plugins: { plugins: {} }, vault: { getAbstractFileByPath: () => null } } };
  assert.equal(refusalOf(standalone, "Note.md"), null);
  assert.equal(refusalOf({ ...standalone, _managedVault: true }, "Note.md"), waits);
});

test("while the rules load the member is asked to wait, and Identity's private fields are never read", () => {
  const identity = {
    get access() { throw new Error("the private access host is read"); },
    api: { access: { can: () => ({ ok: false, reason: "loading", owners: ["maint"], enforced: true }) } },
  };
  const plugin = { _managedVault: true, app: { plugins: { plugins: { "orbit-identity": identity } } } };
  assert.equal(refusalOf(plugin, "Note.md"), STRINGS.en.rulesLoading);
});

test("Identity's own refusal reading wins when it offers one", () => {
  const plugin = { app: { plugins: { plugins: { "orbit-identity": { api: { access: { editRefusal: () => ({ reason: "folder", owners: ["carol"], pending: false }), can: () => ({ ok: true }) } } } } } } };
  assert.match(refusalOf(plugin, "Note.md"), /@carol/);
});

test("a paste that is not one URL never asks for edit rights", () => {
  let asked = 0;
  const plugin = {
    settings: { pasteLinks: true },
    skips: () => false,
    app: { plugins: { plugins: { "orbit-identity": { api: { access: { can: () => { asked += 1; return { ok: true }; } } } } } } },
  };
  const evt = { defaultPrevented: false, clipboardData: { getData: () => "just some words" }, preventDefault() {} };
  const editor = { listSelections: () => [{}], somethingSelected: () => false };
  assert.equal(pasteLink(plugin, evt, editor, { file: { path: "Note.md" } }), false);
  assert.equal(asked, 0);
});

test("a refusal reading of Identity that fails counts as no answer, so a managed vault refuses", () => {
  const access = { editRefusal: () => { throw new Error("broken"); }, can: () => { throw new Error("broken too"); } };
  const plugin = { _managedVault: true, app: { plugins: { plugins: { "orbit-identity": { api: { access } } } } } };
  assert.equal(refusalOf(plugin, "Note.md"), STRINGS.en.rulesLoading);
  access.editRefusal = () => "not a reading";
  access.can = () => ({ ok: false, reason: "folder", owners: ["maint"], enforced: true });
  assert.match(refusalOf(plugin, "Note.md"), /@maint/);
});

test("a verdict that cannot be read leaves the member waiting: an error never lets an edit through", () => {
  const verdict = { ok: false, reason: "folder", enforced: true, get owners() { throw new Error("unreadable"); } };
  const plugin = { app: { plugins: { plugins: { "orbit-identity": { api: { access: { can: () => verdict } } } } } } };
  assert.equal(refusalOf(plugin, "Note.md"), STRINGS.en.rulesLoading);
});

const path = "Note.md";
const note = "https://x.com/user/status/1234567890";
const request = { operation: "cards.switch", path, line: 1, card: false };

function toggle(plugin, file) {
  let wrote = false;
  const command = plugin.registered.commands.find(c => c.id.endsWith(":toggle-line-card"));
  command.editorCheckCallback(false, {
    getCursor: () => ({ line: 0 }), getLine: () => note, replaceRange: () => { wrote = true; },
  }, { file });
  return wrote;
}

test("card commands never edit before the vault check and bridge requests wait without blocking onload", async (t) => {
  const restore = installGlobals();
  const app = makeApp({ notes: { [path]: note } });
  const gate = Promise.withResolvers();
  app.vault.adapter.exists = async name => name === "Tools/obsidian/access.json" ? gate.promise : false;
  const plugin = new OrbitCardsPlugin(app, MANIFEST);
  t.after(() => { gate.resolve(true); plugin.onunload(); restore(); });
  assert.equal(plugin.onload(), undefined);
  const pending = plugin.api.request(request);
  const denied = assert.rejects(pending, { code: "refused" });
  let ready = false;
  plugin.ready.then(() => { ready = true; });
  await settle();
  const wrote = toggle(plugin, { path });
  assert.equal(toggle(plugin, null), false);
  const early = ready;
  gate.resolve(true);
  await denied;
  assert.equal(wrote, false);
  assert.equal(early, false);
  assert.equal(app.vault.notes.get(path), note);
});

test("a team file in either store layout or an unreadable marker never grants standalone editing", async (t) => {
  t.after(installGlobals());
  for (const marker of ["Agent/collaboration/team.json", "Collaboration/store.json", "collaboration/team/team.json",
    "Tools/obsidian/protection.json", "tools/obsidian/sync.json", "COLLABORATION/team/team.json", "error"]) {
    const app = makeApp({ notes: { [path]: note }, files: { [marker]: "{}" } });
    app.vault.getRoot = () => ({ children: [{ name: marker.split("/")[0] }] });
    if (marker === "error") app.vault.adapter.exists = async name => {
      if (name === "Tools/obsidian/access.json") throw new Error("I/O");
      return false;
    };
    const plugin = await startPlugin(OrbitCardsPlugin, app);
    try {
      assert.equal(toggle(plugin, { path }), false, marker);
      assert.equal(toggle(plugin, undefined), false, marker);
      assert.equal(toggle(plugin, null), marker !== "error", marker);
      await assert.rejects(plugin.api.request(request), { code: "refused" }, marker);
      assert.equal(app.vault.notes.get(path), note);
    } finally { plugin.onunload(); }
  }
});

test("team editors accept a paste in a page or a fileless buffer but not with missing or unreadable file info", async (t) => {
  const restore = installGlobals();
  const access = { editRefusal: name => name === path ? null : { pending: true } };
  const app = makeApp({ plugins: { "orbit-identity": { api: { access } } }, files: { "Tools/obsidian/access.json": "{}" } });
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { plugin.onunload(); restore(); });
  const url = "https://github.com/acme/widgets/issues/3";
  const paste = info => {
    let pasted = "";
    const editor = {
      listSelections: () => [0], somethingSelected: () => false, getCursor: () => ({ line: 0, ch: 0 }), getLine: () => "",
      posToOffset: () => 0, replaceSelection: text => { pasted = text; }, cm: { state: {} },
    };
    app.workspace.trigger("editor-paste", { clipboardData: { getData: () => url }, preventDefault() {} }, editor, info);
    return pasted;
  };
  for (const file of [{ path }, null]) assert.equal(paste({ file }), '[acme/widgets#3](' + url + ' "card")');
  for (const info of [undefined, {}, { file: {} }, { file: { path: "Protected.md" } }, { get file() { throw new Error("closed"); } }]) {
    assert.equal(paste(info), "");
  }
});

test("Live Preview lets a fileless editor resize a card but rechecks the editor before switching it", async (t) => {
  const restore = installGlobals();
  const plugin = await startPlugin(OrbitCardsPlugin, makeApp({ files: { "Tools/obsidian/access.json": "{}" } }));
  t.after(() => { plugin.onunload(); restore(); });
  const line = { number: 1, text: note, from: 0 };
  let info = { file: null };
  const edits = [];
  const view = printsAs({
    state: { doc: { line: () => line, lineAt: () => line }, field: () => info },
    posAtDOM: () => 0, dispatch: change => edits.push(change.changes.insert),
  }, describeView);
  const host = document.body.createDiv({ cls: "tweet-card-host" });
  host.orbitCard = { ref: resolve(note, false), where: { view }, width: null };
  assert.equal(await plugin.resizeCard(host, 360), true);
  assert.match(edits[0], /\|360\]/);
  info = undefined;
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(edits.length, 1);
});

test("a rule change while a card edit waits for vault.process leaves the note alone", async (t) => {
  const restore = installGlobals();
  const access = { editRefusal: () => null };
  const app = makeApp({ notes: { [path]: note }, plugins: { "orbit-identity": { api: { access } } } });
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { plugin.onunload(); restore(); });
  const process = app.vault.process;
  app.vault.process = async (...args) => {
    access.editRefusal = () => ({ pending: false, reason: "document", owners: ["alice"] });
    return process(...args);
  };
  await assert.rejects(plugin.api.request(request), { code: "refused" });
  assert.equal(app.vault.notes.get(path), note);
});

test("a click on a card checks the rights again inside the write", async (t) => {
  const restore = installGlobals();
  const access = { editRefusal: () => null };
  const app = makeApp({ notes: { [path]: note }, plugins: { "orbit-identity": { api: { access } } } });
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { plugin.onunload(); restore(); });
  const process = app.vault.process;
  app.vault.process = async (...args) => {
    access.editRefusal = () => ({ pending: false, reason: "document", owners: ["alice"] });
    return process(...args);
  };
  const host = { isConnected: true, orbitCard: { ref: resolve(note, false), where: { sourcePath: path } } };
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(app.vault.notes.get(path), note);
});

test("an agent's edit never lands in a page that moved into a protected folder while it waited", async (t) => {
  const restore = installGlobals();
  const moved = "Policies/Note.md";
  const access = { editRefusal: name => name === moved ? { pending: false, reason: "folder", owners: ["alice"] } : null };
  const app = makeApp({ notes: { [path]: note }, plugins: { "orbit-identity": { api: { access } } } });
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { plugin.onunload(); restore(); });
  const process = app.vault.process;
  app.vault.process = async (file, edit) => {
    app.vault.notes.set(moved, note);
    file.path = moved;
    return process(file, edit);
  };
  await assert.rejects(plugin.api.request(request), { code: "refused" });
  assert.equal(app.vault.notes.get(moved), note);
});
