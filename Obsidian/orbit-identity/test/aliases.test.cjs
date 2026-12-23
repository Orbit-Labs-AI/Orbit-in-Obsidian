"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createPageHost } = require("./helpers/page-host.cjs");

const NOTE = "Notes/Test.md";

async function open(t, options) {
  const members = [{ id: "alice", label: "Alice Chen", aliases: ["阿青"] }, { id: "bob", label: "Builder", aliases: ["Old Bob"] }];
  const host = await createPageHost(t, { members, ...options });
  return { ...host, members, people: host.load("orbit-core/collab/people.js"), document: host.dom.document };
}
const hueOf = element => element.style.getPropertyValue("--orbit-person-hue");
const cardOf = plugin => {
  const card = { id: "alice", values: { label: "Alice Chen", aliases: ["阿青"] }, conflicts: {}, heads: ["h1"] };
  Object.assign(plugin.journal, { get: () => card, list: () => [card] });
  return card;
};

test("aliases reject unsafe names, normalized collisions and historical login impersonation", async t => {
  const { people, members } = await open(t);
  for (const value of ["", " alice", ".hidden", "../note", "Alice/Notes", "Alice@Bob", "<script>", "x\u202Ey", "x\u200by", "x\nBob", "a".repeat(61), "𐐀".repeat(60), "ending.", "a｛b", "Bob", "ＢＯＢ", "builder", "old bob"]) {
    assert.throws(() => people.validateAlias(value, "alice", members), undefined, value);
  }
  assert.equal(people.validateAlias("阿青 同学", "alice", members), "阿青 同学");
  assert.equal(people.validateAlias("Alice Chen", "alice", members), "Alice Chen");
  assert.equal(people.validateAlias("Jose\u0301", "alice", []), "José");
});

test("completion searches historical aliases and prefers safe braced aliases with login fallback", async t => {
  const { app, people, members, workspace, fileAt } = await open(t, { files: { [NOTE]: "Hello @{Alice C" } });
  const suggest = new people.MentionSuggest(app), leaf = workspace.getLeaf("tab");
  assert.equal(suggest.getSuggestions({ query: "阿青" })[0].id, "alice");
  await leaf.openFile(fileAt(NOTE));
  const { editor } = leaf.view;
  editor.setCursor({ line: 0, ch: 15 });
  const context = suggest.onTrigger(editor.getCursor(), editor, leaf.view.file);
  assert.equal(context.query, "Alice C");
  suggest.context = { ...context, editor };
  suggest.selectSuggestion(members[0]);
  assert.equal(editor.getValue(), "Hello @{Alice Chen} ");
  assert.equal(people.mentionToken({ id: "alice", label: "Bob" }, members), "@alice");
  assert.equal(people.mentionToken({ id: "alice", label: "A.B" }, members), "@{A.B}");
  editor.setValue("```\n@ali");
  assert.equal(suggest.onTrigger({ line: 1, ch: 4 }, editor, leaf.view.file), null);
});

test("mention parser receives full members so logins and retained aliases resolve canonically", async t => {
  const { load, members } = await open(t), { mentionSpans } = load("orbit-collab-core/markdown.js");
  assert.deepEqual(mentionSpans("@alice @{Alice Chen} @阿青 @Builder", members).map(span => span.login), ["alice", "alice", "alice", "bob"]);
  assert.equal(mentionSpans("`@阿青` [@Builder](note.md) ```", members).length, 0);
});

test("member patches retain old and conflicted aliases and expose them without changing actor", async t => {
  const { plugin, load } = await open(t), card = cardOf(plugin);
  const patch = plugin.memberPatch("alice", { label: "New Name", aliases: [] });
  assert.deepEqual(patch.aliases, ["阿青", "Alice Chen"]);
  Object.assign(card.values, patch);
  const exposed = load("orbit-identity/src/plugin.js").prototype.getMembers.call(plugin)[0];
  assert.deepEqual(exposed.aliases, patch.aliases);
  exposed.aliases.push("not persisted");
  assert.equal(card.values.aliases.length, 2);
  assert.equal(plugin.getActor(), "alice");
  assert.throws(() => plugin.memberPatch("bob", { label: "Other" }), /own member card/);
  card.conflicts = { label: [{ value: "Branch Name" }], aliases: [{ value: ["Older"] }] };
  const { aliases } = plugin.memberPatch("alice", { label: "Final" });
  assert.ok(aliases.includes("Older") && aliases.includes("Branch Name"), aliases.join());
});

test("member mutations recheck alias collisions at the final journal append and run folder setup only after success", async t => {
  const { plugin, extension, members } = await open(t), card = cardOf(plugin), calls = [];
  plugin.refresh = async () => {};
  plugin.withJournal = work => work();
  extension.memberFolders.preflightAlias = async () => { calls.push("preflight"); };
  extension.syncFolders = async () => { calls.push("folders"); };
  plugin.journal.mutate = async (kind, id, patch, options) => { members.push({ id: "carol", label: "Next" }); options.beforeWrite(); throw new Error("Must not append"); };
  await assert.rejects(plugin.mutate("member", "alice", { label: "Next" }), /another member/);
  assert.deepEqual(calls, ["preflight"]);
  members.pop();
  calls.length = 0;
  plugin.journal.mutate = async (kind, id, patch, options) => { options.beforeWrite(); calls.push("append"); return Object.assign(card, { values: { ...card.values, ...patch } }); };
  await plugin.mutate("member", "alice", { label: "Next" });
  assert.deepEqual(calls, ["preflight", "append", "folders"]);
  assert.deepEqual(card.values.aliases, ["阿青", "Alice Chen"]);
  extension.ready = false;
  calls.length = 0;
  await plugin.mutate("member", "alice", { label: "Later" });
  assert.deepEqual(calls, ["append"], "folders wait until Identity is ready");
});

test("person rendering is text-only, alias-centric for mentions, and color-stable by login", async t => {
  const { people, document } = await open(t), parent = document.createElement("p");
  const first = people.renderPerson(parent, "alice", { label: "Alice Chen", mention: true });
  const second = people.renderPerson(parent, "alice", { label: "New Name", mention: true });
  assert.equal(first.textContent, "@Alice Chen");
  assert.equal(first.title, "Alice Chen · @alice");
  assert.match(hueOf(first), /^\d+$/);
  assert.equal(hueOf(first), hueOf(second));
  const hostile = people.renderPerson(parent, "alice", { label: "<img onerror=attack>", mention: true });
  assert.equal(hostile.textContent, "@<img onerror=attack>");
  assert.equal(hostile.childElementCount, 0);
});

test("a member circle names its member for Obsidian's tooltip only, and a circle in a member list is decoration with the same colour and no tooltip", async t => {
  const { people, document } = await open(t), parent = document.createElement("p");
  const avatar = people.renderPerson(parent, "alice", { label: "Alice Chen" });
  assert.equal(avatar.getAttribute("aria-label"), "Alice Chen · @alice");
  assert.equal(avatar.hasAttribute("title"), false);
  const listed = people.renderPerson(parent, "alice", { label: "Alice Chen", decorative: true });
  assert.equal(listed.getAttribute("aria-hidden"), "true");
  assert.equal(listed.hasAttribute("aria-label"), false);
  assert.equal(listed.hasAttribute("title"), false);
  assert.equal(hueOf(listed), hueOf(avatar));
});

test("reading-view decoration keeps excluded nodes untouched and uses the alias roster", async t => {
  const { extension, document } = await open(t), root = document.createElement("div");
  const text = root.createEl("p", { text: "Hi @阿青" }), link = root.createEl("a", { text: "@Builder" }), code = root.createEl("code", { text: "@Builder" });
  extension.drawing.renderMentions(root, { sourcePath: NOTE });
  const person = text.querySelector(".orbit-mention .orbit-person");
  assert.deepEqual([person.textContent, person.title, text.textContent], ["@Alice Chen", "Alice Chen · @alice", "Hi @Alice Chen"]);
  for (const kept of [link, code]) assert.deepEqual([kept.textContent, kept.childElementCount], ["@Builder", 0]);
});

function registered({ plugin, extension }) {
  const found = [];
  plugin.registerEditorExtension = registration => found.push(registration);
  extension.registerEditor();
  return found;
}

test("Live Preview feature-detects host modules and uses the same per-login colors", async t => {
  for (const missing of [undefined, {}]) {
    assert.deepEqual(registered(await open(t, { overrides: { "@codemirror/view": missing } })), []);
  }
  const overrides = {
    "@codemirror/view": { ViewPlugin: { define: (create, spec) => ({ create, spec }) }, Decoration: { none: [], mark: spec => ({ range: (from, to) => ({ from, to, spec }) }), set: values => values } },
    "@codemirror/state": { StateEffect: { define: () => ({ of: value => ({ value }) }) } },
    "@codemirror/language": { syntaxTree: () => ({ resolveInner: () => ({ name: "Paragraph" }) }) },
  };
  const host = await open(t, { overrides }), { extension, people, members, obsidian } = host, text = "@阿青";
  const [{ create, spec }] = registered(host), mentions = create({
    state: { doc: { length: text.length, toString: () => text }, field: field => (field === obsidian.editorLivePreviewField ? true : { file: { path: NOTE } }) },
    visibleRanges: [{ from: 0, to: text.length }],
  });
  const { attributes } = spec.decorations(mentions)[0].spec;
  assert.equal(attributes.title, "Alice Chen · @alice");
  assert.equal(attributes.style, "--orbit-person-hue:" + people.personColor("alice", members));
  mentions.destroy();
  assert.equal(extension.drawing.mentionViews.size, 0);
});
