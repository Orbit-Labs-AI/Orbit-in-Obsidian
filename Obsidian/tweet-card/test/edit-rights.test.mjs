import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { cards, ID, startCards } from "./cards.mjs";

const marker = "Tools/obsidian/access.json";
const overrides = { "@codemirror/language": { syntaxTree: () => ({ resolveInner: () => null }) } };

async function withRights(t, access) {
  const plugins = access ? { "orbit-identity": { api: { access } } } : {};
  const host = await startCards(t, { files: { [path]: note }, data: { settings: { language: "en" } }, plugins });
  const { refusalOf } = host.source("controls");
  const { STRINGS } = host.source("strings");
  return Object.assign(host, { refusalOf, STRINGS });
}

test("an edit verdict is read by its reason alone: loading and an unknown account under rules wait, refusals name valid owners", async (t) => {
  const { app, plugin, refusalOf, STRINGS } = await withRights(t);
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
    app.plugins.plugins["orbit-identity"] = { api: { access: { can: () => verdict } } };
    assert.equal(refusalOf(plugin, "Note.md"), expected, JSON.stringify(verdict));
  }
  delete app.plugins.plugins["orbit-identity"];
  assert.equal(refusalOf(plugin, "Note.md"), null);
  plugin._managedVault = true;
  assert.equal(refusalOf(plugin, "Note.md"), waits);
});

test("while the rules load the member is asked to wait, and Identity's private fields are never read", async (t) => {
  const identity = {
    get access() { throw new Error("the private access host is read"); },
    api: { access: { can: () => ({ ok: false, reason: "loading", owners: ["maint"], enforced: true }) } },
  };
  const { app, plugin, refusalOf, STRINGS } = await withRights(t);
  plugin._managedVault = true;
  app.plugins.plugins["orbit-identity"] = identity;
  assert.equal(refusalOf(plugin, "Note.md"), STRINGS.en.rulesLoading);
});

test("Identity's own refusal reading wins when it offers one", async (t) => {
  const { plugin, refusalOf } = await withRights(t, {
    editRefusal: () => ({ reason: "folder", owners: ["carol"], pending: false }), can: () => ({ ok: true }),
  });
  assert.match(refusalOf(plugin, "Note.md"), /@carol/);
});

test("a paste that is not one URL never asks for edit rights", async (t) => {
  let asked = 0;
  const { plugin, source } = await withRights(t, { can: () => { asked += 1; return { ok: true }; } });
  const { pasteLink } = source("live-preview");
  plugin.settings.pasteLinks = true;
  const evt = { defaultPrevented: false, clipboardData: { getData: () => "just some words" }, preventDefault() {} };
  const editor = createEditor();
  assert.equal(pasteLink(plugin, evt, editor, { file: { path: "Note.md" } }), false);
  assert.equal(asked, 0);
});

test("a refusal reading of Identity that fails counts as no answer, so a managed vault refuses", async (t) => {
  const access = { editRefusal: () => { throw new Error("broken"); }, can: () => { throw new Error("broken too"); } };
  const { plugin, refusalOf, STRINGS } = await withRights(t, access);
  plugin._managedVault = true;
  assert.equal(refusalOf(plugin, "Note.md"), STRINGS.en.rulesLoading);
  access.editRefusal = () => "not a reading";
  access.can = () => ({ ok: false, reason: "folder", owners: ["maint"], enforced: true });
  assert.match(refusalOf(plugin, "Note.md"), /@maint/);
});

test("a verdict that cannot be read leaves the member waiting: an error never lets an edit through", async (t) => {
  const verdict = { ok: false, reason: "folder", enforced: true, get owners() { throw new Error("unreadable"); } };
  const { plugin, refusalOf, STRINGS } = await withRights(t, { can: () => verdict });
  assert.equal(refusalOf(plugin, "Note.md"), STRINGS.en.rulesLoading);
});

const path = "Note.md";
const note = "https://x.com/user/status/1234567890";
const request = { operation: "cards.switch", path, line: 1, card: false };

function toggle(plugin, file) {
  const editor = createEditor({ text: note });
  const command = plugin.app.commands.findCommand(`${ID}:toggle-line-card`);
  command.editorCheckCallback(false, editor, { file });
  return editor.getValue() !== note;
}

test("card commands never edit before the vault check and bridge requests wait without blocking onload", async (t) => {
  const { loadCards, source, disk, vault } = cards(t, { files: { [path]: note } });
  await vault.load();
  disk.outside.write(marker, "{}");
  const gate = disk.faults.hold("access", { path: marker });
  const onload = t.mock.method(source("plugin").prototype, "onload");
  const plugin = await loadCards();
  assert.equal(onload.mock.calls[0].result, undefined);
  const pending = plugin.api.request(request);
  const denied = assert.rejects(pending, { code: "refused" });
  let ready = false;
  plugin.ready.then(() => { ready = true; });
  await gate.reached;
  const wrote = toggle(plugin, { path });
  assert.equal(toggle(plugin, null), false);
  const early = ready;
  gate.release();
  await denied;
  assert.equal(wrote, false);
  assert.equal(early, false);
  assert.equal(disk.text(path), note);
});

test("a team file in either store layout or an unreadable marker never grants standalone editing", async (t) => {
  for (const entry of ["Agent/collaboration/team.json", "Collaboration/store.json", "collaboration/team/team.json",
    "Tools/obsidian/protection.json", "tools/obsidian/sync.json", "COLLABORATION/team/team.json", "error"]) {
    const { loadCards, vault, disk } = cards(t, { files: { [path]: note, [entry]: "{}" } });
    await vault.load();
    if (entry === "error") {
      const exists = vault.adapter.exists;
      t.mock.method(vault.adapter, "exists", async name => {
        if (name === marker) throw new Error("I/O");
        return exists(name);
      });
    }
    const plugin = await loadCards();
    await plugin.ready;
    assert.equal(toggle(plugin, { path }), false, entry);
    assert.equal(toggle(plugin, undefined), false, entry);
    assert.equal(toggle(plugin, null), entry !== "error", entry);
    await assert.rejects(plugin.api.request(request), { code: "refused" }, entry);
    assert.equal(disk.text(path), note);
  }
});

test("team editors accept a paste in a page or a fileless buffer but not with missing or unreadable file info", async (t) => {
  const access = { editRefusal: name => name === path ? null : { pending: true } };
  const { app } = await startCards(t, { overrides, plugins: { "orbit-identity": { api: { access } } }, files: { [marker]: "{}" } });
  const url = "https://github.com/acme/widgets/issues/3";
  const paste = info => {
    const editor = createEditor();
    app.workspace.trigger("editor-paste", { clipboardData: { getData: () => url }, preventDefault() {} }, editor, info);
    return editor.getValue();
  };
  for (const file of [{ path }, null]) assert.equal(paste({ file }), '[acme/widgets#3](' + url + ' "card")');
  for (const info of [undefined, {}, { file: {} }, { file: { path: "Protected.md" } }, { get file() { throw new Error("closed"); } }]) {
    assert.equal(paste(info), "");
  }
});

test("Live Preview lets a fileless editor resize a card but rechecks the editor before switching it", async (t) => {
  const { plugin, dom, source } = await startCards(t, { files: { [marker]: "{}" } });
  const { resolve } = source("registry");
  const edits = [];
  const { cm: view } = createEditor({ text: note, livePreview: true, onChange: (_, spec) => edits.push(spec.changes.insert) });
  view.posAtDOM = () => 0;
  view.state.field = () => ({ file: null });
  const host = dom.document.body.createDiv("tweet-card-host");
  host.orbitCard = { ref: resolve(note, false), where: { view }, width: null };
  assert.equal(await plugin.resizeCard(host, 360), true);
  assert.match(edits[0], /\|360\]/);
  view.state.field = () => undefined;
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(edits.length, 1);
});

async function denyDuringWrite(t, act) {
  const access = { editRefusal: () => null };
  const { plugin, dom, disk, source } = await withRights(t, access);
  const gate = disk.faults.hold("readFile", { path });
  const pending = act(plugin, dom, source);
  await gate.reached;
  access.editRefusal = () => ({ pending: false, reason: "document", owners: ["alice"] });
  gate.release();
  await pending;
  assert.equal(disk.text(path), note);
}

test("a rule change while a card edit waits for vault.process leaves the note alone", async (t) => {
  await denyDuringWrite(t, plugin => assert.rejects(plugin.api.request(request), { code: "refused" }));
});

test("a click on a card checks the rights again inside the write", async (t) => {
  await denyDuringWrite(t, async (plugin, dom, source) => {
    const host = dom.document.body.createDiv("tweet-card-host");
    host.orbitCard = { ref: source("registry").resolve(note, false), where: { sourcePath: path, inPage: () => true } };
    assert.equal(await plugin.switchCard(host, false), false);
  });
});

test("an agent's edit never lands in a page that moved into a protected folder while it waited", async (t) => {
  const moved = "Policies/Note.md";
  const access = { editRefusal: name => name === moved ? { pending: false, reason: "folder", owners: ["alice"] } : null };
  const { plugin, vault, disk } = await withRights(t, access);
  await vault.createFolder("Policies");
  const process = vault.process.bind(vault);
  t.mock.method(vault, "process", async (file, edit) => {
    await vault.rename(file, moved);
    return process(file, edit);
  });
  await assert.rejects(plugin.api.request(request), { code: "CONFLICT" });
  assert.equal(disk.text(moved), note);
});

test("a managed note cannot be switched to a link while Identity is missing, loading or unable to explain a refusal", async (t) => {
  const { plugin, app, dom, source, menus, vault } = await startCards(t, {
    files: { "note.md": "https://x.com/a/status/1", [marker]: "{}" }, data: { settings: { language: "en", namedLinks: true } },
  });
  const { refusalOf, openMenu } = source("controls");
  const { STRINGS } = source("strings");
  const path = "note.md";
  assert.ok(refusalOf(plugin, path), "missing Identity in a managed vault must refuse edits");
  app.plugins.plugins["orbit-identity"] = { access: { state: {}, loadedKey: null }, api: null };
  assert.ok(refusalOf(plugin, path), "loading access in a managed vault must refuse edits");
  app.plugins.plugins["orbit-identity"] = { api: { access: { can: () => ({ allowed: false, reason: "unknown" }) } } };
  assert.ok(refusalOf(plugin, path), "an unknown denial reason must fail closed");
  const host = dom.document.body.createDiv("tweet-card-host");
  const ref = source("registry").resolve("https://x.com/a/status/1", false);
  host.orbitCard = { ref, width: null, where: { sourcePath: path } };
  openMenu(plugin, host, new dom.window.MouseEvent("contextmenu"));
  const [menu] = menus;
  const item = menu.items.find(item => item.title === STRINGS.en.showAsLink);
  assert.ok(item?.disabled, "the switch item is present and disabled");
  menu.hide();
  delete app.plugins.plugins["orbit-identity"];
  await vault.delete(vault.getFileByPath(marker));
  await plugin.probeManagedVault();
  assert.equal(refusalOf(plugin, path), null, "a standalone vault allows card edits");
});
