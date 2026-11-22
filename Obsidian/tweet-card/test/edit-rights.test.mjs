import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { refusalOf, pasteLink, STRINGS } = loadPlugin(["refusalOf", "pasteLink", "STRINGS"]);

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
