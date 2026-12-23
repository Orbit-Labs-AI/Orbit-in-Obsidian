import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const PLAN = "Notes/Plan.md", MEMBERS = ["alice", "bob", "carol"], ADMINS = ["alice", "bob"];
const FILES = {
  [PLAN]: "---\nOwner: alice\n---\n\nText\n",
  "Collaboration/store.json": "{\"schema\":1}\n",
  "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ADMINS }),
  "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: false, rules: { "Notes/": { owners: ["carol"], duty: "Meeting notes" } } }),
};

async function device(t) {
  const host = createObsidian({ files: FILES }), { app, clock, dom } = host;
  await host.start();
  const { source } = host.sandbox(), listeners = new Set(), saved = [], told = [];
  source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  let actor = "alice";
  const plugin = {
    app, dialogs: new Set(), settings: { language: "en" }, journal: { get: () => null, errors: () => [] }, logger: { warn() {} },
    getActor: () => actor, getMembers: () => MEMBERS.map(id => ({ id, label: id, aliases: [], joined: true })), admins: () => ADMINS, isAdmin: login => ADMINS.includes(login),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    registerEvent: ref => t.after(() => app.workspace.offref(ref)), setIssue() {}, localValue: () => null, saveLocalValue() {}, notifyError: error => told.push(error.message),
    assertActive() {}, validateNotePath() {}, refresh: async () => {},
    mutate: async (_kind, id, patch) => { saved.push([id, patch.label]); },
    async createAttributedNote(path, login) { if (login !== actor) throw new Error("Your Git identity changed. Review it and try again."); saved.push([login, path]); return null; },
  };
  app.plugins.plugins["orbit-identity"] = { api: { version: 1, workspace: { version: 1 }, getActor: plugin.getActor, getMembers: plugin.getMembers } };
  const access = plugin.access = new (source("orbit-identity/src/access.js").AccessHost)(plugin), store = source("orbit-core/collab/document-store.js");
  const closeStore = store.openTaskStore(app, { actor: () => actor, device: () => "device", isAdmin: plugin.isAdmin });
  t.after(async () => {
    for (const modal of [...host.modals]) modal.close();
    access.dispose();
    await closeStore();
    await host.dispose();
  });
  access.start();
  await clock.until(access.ready());
  await clock.until(store.taskStoreOf(app).whenReady());
  await clock.advance(1000);
  const dialogs = source("orbit-identity/src/dialogs.js");
  return {
    app, clock, dom, saved, told, plugin, access, store: store.taskStoreOf(app), last: () => [...host.modals].at(-1),
    async signIn(login) {
      actor = login;
      app.workspace.trigger("orbit-identity:changed");
      for (const listener of [...listeners]) listener();
      await clock.advance(100);
    },
    async open(show) {
      show({ dialogs, plugin, access, file: app.vault.getAbstractFileByPath(PLAN) });
      await clock.advance(1000);
      return [...host.modals].at(-1);
    },
    async type(input, text) { input.value = ""; await dom.user.click(input); await dom.user.type(text); },
    becomes(login) { actor = login; },
  };
}

const fieldOf = (modal, name) => modal.contentEl.querySelector(`[data-field="${name}"]`);
const wordsIn = modal => [modal.contentEl.textContent, ...[...modal.contentEl.querySelectorAll("input")].map(input => input.value)].join("\n");
const DIALOGS = {
  "My member card": {
    open: ({ dialogs, plugin }) => new dialogs.MemberCardModal(plugin).open(), field: "alias",
    save: modal => modal.saveButton.click(), saved: ["alice", "Private words"], waitsFor: d => [d.plugin, "refresh"],
  },
  "New attributed note": {
    open: ({ dialogs, plugin }) => new dialogs.NewNoteModal(plugin, "Notes").open(), field: "title",
    save: modal => modal.createButton.click(), saved: ["alice", "Notes/Private words.md"], waitsFor: d => [d.access, "ready"],
  },
};

async function changeAccountWhile(d, [owner, step], start) {
  let release;
  const held = new Promise(resolve => { release = resolve; }), usual = owner[step];
  owner[step] = () => held;
  start();
  await d.signIn("bob");
  release();
  owner[step] = usual;
  await d.clock.advance(1000);
}

describe("a dialog of Orbit Identity while the Git account changes", () => {
  for (const [name, { open, field, save, saved }] of Object.entries(DIALOGS)) it(`${name} shows and saves what one account typed for that account only`, async t => {
    const d = await device(t), modal = await d.open(open);
    await d.type(fieldOf(modal, field), "Private words");
    await d.signIn(null);
    assert.match(wordsIn(modal), /Private words/, "an account that cannot be read for a moment changes nothing");
    await d.signIn("bob");
    assert.doesNotMatch(wordsIn(modal), /Private words/);
    assert.match(modal.contentEl.textContent, /@alice started this dialog/);
    modal.contentEl.querySelector("button").focus();
    for (const keys of [{ meta: true }, { ctrl: true }]) await d.dom.user.press("Enter", keys);
    await d.clock.advance(1000);
    assert.deepEqual(d.saved, [], "the keyboard saves nothing in the next account's name");
    await d.signIn("alice");
    assert.equal(fieldOf(modal, field).value, "Private words");
    save(modal);
    await d.clock.advance(1000);
    assert.deepEqual(d.saved, [saved]);
  });

  for (const [name, { open, field, save, saved, waitsFor }] of Object.entries(DIALOGS)) it(`${name} refuses a save that is under way when the account changes, and keeps the words for another try`, async t => {
    const d = await device(t), modal = await d.open(open);
    await d.type(fieldOf(modal, field), "Private words");
    await changeAccountWhile(d, waitsFor(d), () => save(modal));
    assert.deepEqual(d.saved, []);
    await d.signIn("alice");
    assert.match(modal.errorEl.textContent, /identity .*changed/);
    save(modal);
    await d.clock.advance(1000);
    assert.deepEqual(d.saved, [saved]);
  });

  for (const [name, { open, field, save, saved }] of Object.entries(DIALOGS)) it(`${name} saves in nobody else's name while the next account is not announced yet`, async t => {
    const d = await device(t), modal = await d.open(open);
    await d.type(fieldOf(modal, field), "Private words");
    d.becomes("bob");
    save(modal);
    await d.clock.advance(1000);
    assert.deepEqual(d.saved, []);
    assert.equal(modal.closed, false);
    await d.signIn("alice");
    assert.match(modal.errorEl.textContent, /identity .*changed/);
    save(modal);
    await d.clock.advance(1000);
    assert.deepEqual(d.saved, [saved]);
  });

  it("Document priority and permission keeps a choice for the account that made it, and a save that is under way does not change hands", async t => {
    const d = await device(t), modal = await d.open(({ dialogs, plugin, file }) => new dialogs.DocumentPolicyModal(plugin, file).open());
    const high = () => modal.contentEl.querySelector('[data-priority="high"]');
    high().click();
    await d.signIn("bob");
    assert.ok(!high(), "the next account does not see the choice");
    await d.signIn("alice");
    assert.equal(high().getAttribute("aria-pressed") || high().getAttribute("aria-checked"), "true");
    await changeAccountWhile(d, [d.access, "ready"], () => modal.saveButton.click());
    assert.deepEqual(d.store.recordsAt(PLAN), []);
    await d.signIn("alice");
    assert.match(modal.errorEl.textContent, /identity changed/);
    modal.saveButton.click();
    await d.clock.advance(1000);
    assert.equal(modal.closed, true);
    assert.equal(d.store.recordsAt(PLAN).length, 1);
  });

  it("a rule that the system does not let Orbit save is refused in plain words, with what was typed kept and the cause in the diagnostics", async t => {
    const d = await device(t), modal = await d.open(({ access }) => access.openDialog("Notes")), records = [], busy = "EBUSY: resource busy or locked, open 'C:\\Users\\alice\\access.json'";
    d.app.orbitDiagnostics = { push: record => records.push([record.event, record.data.action, record.data.error.message]) };
    await d.type(fieldOf(modal, "rule-duty").querySelector("input"), "Minutes");
    d.access.set = async () => { throw Object.assign(new Error(busy), { code: "EBUSY", errno: -4082, syscall: "open" }); };
    modal.contentEl.querySelector('[data-action="save-rule"]').click();
    await d.clock.advance(1000);
    assert.equal(modal.contentEl.querySelector(".orbit-identity-inline-error").textContent, "This did not work (EBUSY). Orbit's diagnostics hold the details.");
    assert.equal(fieldOf(modal, "rule-duty").querySelector("input").value, "Minutes");
    assert.deepEqual(records, [["identity.action-failed", "folder-rule", busy]]);
  });

  it("Owners and permissions keeps an unsaved duty for the account that typed it, also when the rules change meanwhile", async t => {
    const d = await device(t), modal = await d.open(({ access }) => access.openDialog("Notes")), duty = () => fieldOf(modal, "rule-duty").querySelector("input");
    await d.type(duty(), "Private words");
    await d.signIn("bob");
    assert.equal(duty().value, "Meeting notes", "the next maintainer sees the rule as it is saved");
    await d.type(duty(), "Bob's words");
    await d.signIn("alice");
    assert.equal(duty().value, "Private words");
    await d.clock.until(d.access.set("Notes/", { owners: ["bob"], duty: "Minutes" }));
    await d.clock.advance(1000);
    assert.equal(duty().value, "Private words");
    assert.match(fieldOf(modal, "rule-owners").textContent, /bob/, "a field that nobody touched follows the saved rule");
    modal.contentEl.querySelector('[data-action="save-rule"]').click();
    await d.clock.advance(1000);
    assert.deepEqual({ ...d.access.rules()["Notes/"] }, { owners: ["bob"], duty: "Private words" });
    await d.signIn("bob");
    assert.equal(duty().value, "Bob's words");
  });

  it("Owners and permissions shows the people that Save rule will write, also when the rules changed while they were being chosen", async t => {
    const d = await device(t), modal = await d.open(({ access }) => access.openDialog("Notes")), shown = field => fieldOf(modal, field).querySelector(".orbit-access-value").textContent;
    const click = async selector => { modal.contentEl.querySelector(selector).click(); await d.clock.advance(300); };
    const choose = async (login, meanwhile = async () => {}) => {
      const picker = d.last();
      await meanwhile();
      for (const box of picker.contentEl.querySelectorAll("input[type=checkbox]")) if (box.checked !== box.closest("label").textContent.includes("@" + login)) await d.dom.user.click(box);
      await d.dom.user.click([...picker.contentEl.querySelectorAll("button")].find(button => button.textContent === "Apply"));
      await d.clock.advance(500);
    };
    const ruleArrives = path => async () => { await d.clock.until(d.access.set(path, { owners: ["bob"] })); await d.clock.advance(1000); };
    modal.contentEl.querySelector('[data-action="choose-owners"]').focus();
    await click('[data-action="choose-owners"]');
    await choose("alice");
    assert.match(shown("rule-owners"), /alice/);
    assert.ok(d.dom.document.activeElement?.dataset.action === "choose-owners", "the keyboard stays where the choice began");
    await click('[data-action="choose-owners"]');
    await choose("bob", ruleArrives("Other/"));
    assert.match(shown("rule-owners"), /bob/);
    await click('[data-field="rule-editors"] [data-id="people"]');
    await choose("carol", ruleArrives("Drafts/"));
    assert.match(shown("rule-editors"), /carol/);
    await click('[data-action="save-rule"]');
    await d.clock.advance(1000);
    const { owners, editors } = d.access.rules()["Notes/"];
    assert.deepEqual([[...owners], [...editors]], [["bob"], ["carol"]]);
  });
});
