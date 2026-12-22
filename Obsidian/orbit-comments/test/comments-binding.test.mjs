import { test } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { createDom } from "../../orbit-testkit/dom.mjs";
import { createIdentityFake } from "../../orbit-testkit/fakes/providers.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const PLAN = "Notes/Plan.md", ASIDE = "Notes/Last year's plan.md", LINE = "Please check the budget.", WORDS = "Alice's unfinished thought";
const pageOf = (year, id = "") => `${id ? `---\norbit_document_id: ${id}\n---\n` : ""}# Plan ${year}\n\n${LINE}\n\nThe goals of ${year}.\n`;
const LAST = pageOf(2026), THIS = pageOf(2027), IDS = ["3f0c6c1e-5a55-4c7e-9d0b-0f6f1f3c1a11", "8b1d2f4a-7c3e-4b6a-8f5d-2c9e7a6b5d22"];
const GONE = "The page you wrote this for was moved, replaced or deleted. Nothing was sent; your text is kept.";
const DOUBT = "You wrote this text for a page that had this name before. Check it before you send it.";
const minutes = count => count * 60000;

function createHistory(files) {
  const commits = [], shaOf = count => count.toString(16).padStart(40, "a"), blobOf = text => [...text].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 2 ** 40, 7).toString(16).padStart(40, "b");
  const at = sha => commits.findIndex(commit => commit.sha === sha);
  const commit = (changes, login, time) => commits.push({ sha: shaOf(commits.length + 1), email: `${login}@users.noreply.github.com`, login, at: time, changes: changes.map(([status, path, text = "", oldPath = path]) => ({ status, path, oldPath: status === "A" ? "" : oldPath, oldBlob: blobOf(text), newBlob: blobOf(text) })) });
  commit(Object.entries(files).map(([path, text]) => ["A", path, text]), "bob", 0);
  return {
    commit,
    git: () => ({
      available: async () => true, head: async () => commits.at(-1).sha, isAncestor: async () => true,
      changes: async (base, head) => commits.slice(at(base) + 1, at(head) + 1), dispose() {},
    }),
  };
}

async function openVault(t, files = { [PLAN]: LAST }, { storage, history = createHistory(files), actor = "alice", indexed = true } = {}) {
  const clock = createClock(), dom = createDom({ clock, language: "en", reducedMotion: true, ...(storage ? { localStorage: storage } : {}) });
  const host = createObsidian({ files, clock, dom, obsidian: { MarkdownRenderer: { async render(_app, text, el) { el.textContent = text; } } } }), { app, vault } = host, box = host.sandbox();
  const closing = [];
  t.after(async () => { for (const close of closing.reverse()) await close(); await host.dispose(); dom.dispose(); clock.dispose(); });
  await host.start();
  box.source("orbit-core/ui/kit-styles-runtime.js").ensureKitStyles = () => null;
  const source = name => box.source(name), state = { actor }, identity = new host.obsidian.Plugin(app, { id: "orbit-identity" });
  await identity.load();
  Object.assign(identity, { settings: { language: "en" }, settingsTrusted: true, getActor: () => state.actor, getMembers: () => [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }], validateNotePath() {}, withJournal: write => write() });
  const { WorkspaceService } = source("orbit-collab-core/workspace.js"), { Journal } = source("orbit-core/collab/journal.js"), { PathMoves } = source("orbit-collab-core/path-moves.js"), { DocumentLifecycle } = source("orbit-collab-core/document-lifecycle.js"), { openTaskStore, taskStoreOf } = source("orbit-core/collab/document-store.js");
  const moves = new PathMoves({ app, actor: identity.getActor, git: history.git(), index: null, onChange: () => app.workspace.trigger("orbit-moves:changed") });
  const lifecycle = new DocumentLifecycle({ app, moves, documents: () => identity.workspaceService?.documents, onChange: () => app.workspace.trigger("orbit-identity:lifecycle") });
  if (indexed) await moves.start();
  closing.push(() => { lifecycle.dispose(); moves.dispose(); });
  closing.push(openTaskStore(app, { actor: identity.getActor, device: () => "test-device", isAdmin: () => false, moves: () => moves }));
  await clock.until(taskStoreOf(app).whenReady());
  const workspace = identity.workspaceService = new WorkspaceService(identity);
  closing.push(() => workspace.dispose());
  const journal = identity.journal = new Journal({ adapter: vault.adapter, actor: identity.getActor, externalTask: id => workspace.get(id), externalDocument: (values, id) => identity.commentsService.journalSource(values, id) });
  const provider = createIdentityFake({ actor, journal }), call = name => (...args) => moves[name](...args);
  const api = identity.api = {
    ...provider, workspace, getActor: identity.getActor, getMembers: identity.getMembers, admins: () => [], errors: () => [], refresh: async () => {}, journalRevision: () => journal.revision(),
    documentLifecycle: { version: 1, status: (path, record) => lifecycle.status(path, record), history: path => lifecycle.history(path), deletedPaths: () => lifecycle.deletedPaths() },
    registerCommentsProvider: factory => provider.registerCommentsProvider(() => (identity.commentsService = factory(identity))), get comments() { return identity.commentsService; },
    moves: { ...Object.fromEntries(["resolve", "history", "list", "trail", "leftFrom", "current"].map(name => [name, call(name)])), ready: path => moves.isRead(path) },
  };
  app.plugins.plugins["orbit-identity"] = identity;
  await clock.until(workspace.scan());
  const plugin = await clock.until(host.load({ id: "orbit-comments", Plugin: source("orbit-comments/src/plugin.js") }));
  plugin.ensureProvider();
  plugin.startup.signal("identity:journal");
  await clock.frame();
  const { document } = dom, { InputEvent, KeyboardEvent } = dom.window;
  const card = () => plugin.popover.current, press = button => { button.click(); return clock.settle(); };
  const offer = () => document.querySelector('.orbit-ui-toast:not(.is-leaving) button[data-action="toast-action"]');
  const type = (input, text) => { input.value = text; input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text })); };
  return {
    app, vault, clock, plugin, api, document, history, journal, type, card, offer, press, storage: dom.localStorage,
    shown: () => [Boolean(card()), Boolean(offer())],
    async margin(path) {
      const leaf = app.workspace.getLeaf(), { MarginRail } = source("orbit-core/comments/margin.js"), marked = [];
      await leaf.openFile(vault.getFileByPath(path));
      const { view } = leaf, root = document.body.createDiv(), scroller = root.createDiv(), content = scroller.createDiv();
      dom.place(scroller, { left: 0, top: 0, width: 1400, height: 700 });
      dom.place(content, { left: 100, top: 0, width: 700, height: 600 });
      const rail = new MarginRail(plugin, {
        kind: "editor", scroller, root, path: () => view.file.path, source: () => view, content: () => content, extent: () => content, scale: () => [1, 1], ref: () => 40,
        draftRef: () => 40, setDraft() {}, highlight() {}, focus() {}, request() {}, anchors: () => new Map(), provisional: id => marked.push(id),
      });
      closing.push(() => rail.destroy());
      rail.setHandedOff(false);
      rail.sync();
      rail.write(rail.read());
      const { editor } = view, from = editor.getValue().indexOf(LINE);
      editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + LINE.length));
      await clock.until(plugin.captureEditor(editor, view));
      type(rail.draft.editor.input, WORDS);
      return { rail, marked };
    },
    async open(path, words = "") {
      const leaf = app.workspace.getLeaf();
      await leaf.openFile(vault.getFileByPath(path));
      const { view } = leaf, { editor } = view, from = editor.getValue().indexOf(words);
      if (words) editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + words.length));
      await clock.until(words ? plugin.captureEditor(editor, view) : plugin.captureDocument(view));
      return card();
    },
    write: text => type(card().editor.input, text),
    async send() { await clock.until(card().sender.send()); await clock.settle(); },
    async pull(commits, { read = true, time = clock.now() } = {}) {
      const texts = new Map();
      for (const [status, path, text, from] of commits.flat()) {
        if (status === "R") texts.set(from, null);
        texts.set(path, status === "D" ? null : text);
      }
      for (const [path, text] of texts) {
        const file = vault.getFileByPath(path);
        if (text !== null) await (file ? vault.modify(file, text) : vault.create(path, text));
        else if (file) await vault.delete(file);
      }
      for (const changes of commits) history.commit(changes, "bob", time);
      if (read) { await moves.refresh(); await clock.until(workspace.scan()); }
    },
    async readMoves() { await moves.refresh(); await clock.settle(); },
    async signIn(login) { state.actor = login; app.workspace.trigger("orbit-identity:changed"); plugin.changed("identity.actor", {}); await clock.advance(50); },
    comments: () => journal.list("comment").map(({ values }) => [values.anchor.path, values.text]),
    said: () => host.notices.map(notice => notice.message ?? notice.noticeEl?.textContent ?? ""),
    error: () => [...card().content.querySelectorAll(".orbit-discussion-error")].filter(line => !line.hidden).map(line => line.textContent).join(),
    line: () => card().content.querySelector(".orbit-comments-follow-line")?.textContent || "",
    rename: (from, to) => app.fileManager.renameFile(vault.getFileByPath(from), to),
    async giveId(path) {
      await clock.until(taskStoreOf(app).saveDocument(path, { priority: "high", documentId: IDS[0] }));
      workspace.documentsChanged([path]);
      await clock.until(workspace.scan());
    },
    stop: () => plugin.unload(),
    async thread({ keep = plugin.drafts } = {}) {
      await clock.until(api.comments.add({ topicKind: "document", anchor: await api.comments.capture({ path: PLAN, expectedHash: api.comments.document(PLAN).documentHash }), text: "Short", expectedSourceHash: api.comments.document(PLAN).documentHash, expectedTopicHeads: [] }));
      const [{ id }] = journal.list("comment"), slot = document.body.appendChild(document.createElement("div")), owner = new host.obsidian.Component();
      owner.load();
      closing.push(() => owner.unload());
      const view = plugin.renderDiscussion(slot, { owner, topicKind: "document", topicId: id, drafts: keep, initiallyOpen: true, collapsed: false, foldStyle: "none" });
      const field = place => slot.querySelector(`${place} textarea`), button = label => [...slot.querySelectorAll("button")].find(item => item.getAttribute("aria-label") === label || item.textContent === label);
      return { id, view, field, button, escape: () => { field(".orbit-discussion-edit").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return clock.frame(); } };
    },
    embedded: () => { const kept = source("orbit-core/comments/draft-store.js").discussionDrafts(app, identity.getActor); closing.push(() => kept.dispose()); return kept.open("orbit-board"); },
    clipboard: () => dom.clipboard.text,
  };
}

const MOVED_ASIDE = [["R", ASIDE, LAST, PLAN]], NEW_PLAN = [["A", PLAN, THIS]];
const threadOf = async scene => {
  await scene.clock.until(scene.api.comments.refresh());
  const [{ id }] = scene.journal.list("comment"), { status, path } = scene.api.comments.location(id), listed = async at => (await scene.clock.until(scene.api.comments.threads({ path: at }))).threads.length;
  return [status, path ?? null, await listed(PLAN), await listed(ASIDE)];
};
const commentedPage = async (t, text) => {
  const scene = await openVault(t, { [PLAN]: text });
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  await scene.send();
  assert.deepEqual(await threadOf(scene), ["attached", PLAN, 1, 0]);
  return scene;
};
const restarted = async (t, { vault, storage, history, stop }) => {
  const files = Object.fromEntries(await Promise.all(vault.getFiles().map(async file => [file.path, await vault.read(file)])));
  stop();
  const later = await openVault(t, files, { storage, history });
  await later.clock.until(later.journal.load());
  return later;
};

for (const words of [LINE, ""]) for (const ids of [["", ""], IDS]) {
  test(`a comment on ${words ? "a passage" : "a whole page"} ${ids[0] ? "with" : "without"} an ID goes to the page it was written for after a pull moved that page aside and gave its name to a new one`, async t => {
    const scene = await openVault(t, { [PLAN]: pageOf(2026, ids[0]) });
    await scene.open(PLAN, words);
    scene.write(WORDS);
    await scene.pull([[["R", ASIDE, pageOf(2026, ids[0]), PLAN]], [["A", PLAN, pageOf(2027, ids[1])]]], { read: false });
    await scene.send();
    assert.deepEqual(scene.comments(), [[ASIDE, WORDS]]);
    assert.ok(scene.said().includes("This page is now “Last year's plan”. Your comment goes there."));
  });
}

test("a move that a colleague committed an hour before the comment was begun is followed when it arrives, whatever the clocks say", async t => {
  const scene = await openVault(t);
  await scene.open(PLAN);
  scene.write(WORDS);
  await scene.pull([MOVED_ASIDE, NEW_PLAN], { time: scene.clock.now() - minutes(60) });
  await scene.send();
  assert.deepEqual(scene.comments(), [[ASIDE, WORDS]]);
});

test("unsent words wait on the page they were written for, also after a restart, and never on the new page that has its name", async t => {
  const scene = await openVault(t), look = async ({ open, plugin, line }, path) => {
    const card = await open(path, LINE), seen = [card.editor.getValue(), line()];
    plugin.popover.close();
    return seen;
  };
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  scene.plugin.popover.close();
  await scene.pull([MOVED_ASIDE, NEW_PLAN]);
  assert.deepEqual([await look(scene, PLAN), await look(scene, ASIDE)], [["", ""], [WORDS, ""]]);
  scene.stop();
  const later = await openVault(t, { [PLAN]: THIS, [ASIDE]: LAST }, { storage: scene.storage, history: scene.history });
  assert.deepEqual([await look(later, PLAN), await look(later, ASIDE)], [["", ""], [WORDS, ""]]);
});

for (const together of [true, false]) test(`words for a page that was deleted are not sent to the next page of its name; they stay in the card and are offered there with a warning (${together ? "one pull" : "two pulls"})`, async t => {
  const scene = await openVault(t), gone = [["D", PLAN, LAST]];
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  for (const commits of together ? [[gone, NEW_PLAN]] : [[gone], [NEW_PLAN]]) await scene.pull(commits);
  await scene.send();
  assert.deepEqual([scene.comments(), scene.error(), scene.card().editor.getValue()], [[], GONE, WORDS]);
  scene.plugin.popover.close();
  assert.deepEqual([(await scene.open(PLAN, LINE)).editor.getValue(), scene.line()], [WORDS, DOUBT]);
  await scene.send();
  assert.deepEqual(scene.comments(), [[PLAN, WORDS]]);
});

test("a comment begun on the new page while the index of moves is still behind stays with that page", async t => {
  const scene = await openVault(t);
  await scene.pull([MOVED_ASIDE, NEW_PLAN], { read: false });
  await scene.clock.until(scene.api.workspace.scan());
  await scene.open(PLAN);
  scene.write(WORDS);
  await scene.pull([]);
  await scene.send();
  assert.deepEqual(scene.comments(), [[PLAN, WORDS]]);
});

test("a comment on a page whose ID stands in the shared records goes to that page after a pull moved it aside", async t => {
  const scene = await openVault(t);
  await scene.giveId(PLAN);
  await scene.open(PLAN);
  scene.write(WORDS);
  await scene.pull([MOVED_ASIDE, NEW_PLAN]);
  await scene.send();
  assert.deepEqual(scene.comments(), [[ASIDE, WORDS]]);
});

for (const [change, path] of [["moves its whole folder", "Team/Plan.md"], ["changes only the case of its name", "Notes/plan.md"]]) test(`a comment follows its page when a pull ${change}`, async t => {
  const scene = await openVault(t);
  if (path.startsWith("Team/")) await scene.vault.createFolder("Team");
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  await scene.pull([[["R", path, LAST, PLAN]]]);
  await scene.send();
  assert.deepEqual(scene.comments(), [[path, WORDS]]);
});

test("a margin card closes once its comment went to the page's new place, and nothing is marked in the page that is shown", async t => {
  const scene = await openVault(t), { rail, marked } = await scene.margin(PLAN);
  await scene.pull([MOVED_ASIDE, NEW_PLAN]);
  await scene.clock.until(rail.draft.post());
  assert.deepEqual([scene.comments(), marked, Boolean(rail.draft)], [[[ASIDE, WORDS]], [], false]);
});

test("a margin card closes when another account signs in, and comes back to its author", async t => {
  const scene = await openVault(t), { rail } = await scene.margin(PLAN);
  await scene.signIn("bob");
  assert.deepEqual([Boolean(rail.draft), scene.shown()], [false, [false, false]]);
  await scene.signIn("alice");
  await scene.press(scene.offer());
  assert.equal(scene.card().editor.getValue(), WORDS);
});

test("a comment follows its page when a pull only renamed it", async t => {
  const scene = await openVault(t);
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  await scene.pull([MOVED_ASIDE]);
  await scene.send();
  assert.deepEqual(scene.comments(), [[ASIDE, WORDS]]);
});

test("a comment follows its page when the member renames it and starts a new page of the old name before anything is committed", async t => {
  const scene = await openVault(t);
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  await scene.rename(PLAN, ASIDE);
  await scene.vault.create(PLAN, THIS);
  await scene.send();
  assert.deepEqual(scene.comments(), [[ASIDE, WORDS]]);
  assert.equal(scene.said().some(words => words.startsWith("This page is now")), false);
});

test("a file that something replaced without a trace is the same page only while it holds the same bytes", async t => {
  for (const [text, sent, error] of [[THIS, [], GONE], [LAST, [[PLAN, WORDS]], ""]]) {
    const scene = await openVault(t);
    await scene.open(PLAN);
    scene.write(WORDS);
    await scene.vault.delete(scene.vault.getFileByPath(PLAN));
    await scene.vault.create(PLAN, text);
    await scene.send();
    assert.deepEqual([scene.comments(), error && scene.error()], [sent, error]);
  }
});

test("a comment is sent although the page got its ID while it was written", async t => {
  const scene = await openVault(t);
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  await scene.giveId(PLAN);
  assert.equal(scene.api.comments.document(PLAN).documentKey, IDS[0]);
  await scene.send();
  assert.deepEqual(scene.comments(), [[PLAN, WORDS]]);
});

test("when another account signs in, an open card closes, its words stay with their author, and only the author is told and gets them back", async t => {
  const scene = await openVault(t), stored = login => JSON.stringify(scene.app.loadLocalStorage(`orbit-comments-drafts:${login}`) || "");
  await scene.open(PLAN, LINE);
  scene.write(WORDS);
  await scene.signIn("bob");
  assert.deepEqual(scene.shown(), [false, false]);
  assert.equal((await scene.open(PLAN, LINE)).editor.getValue(), "");
  scene.write("Bob's own words");
  scene.plugin.draftKeeper.flush();
  assert.deepEqual(["alice", "bob"].map(login => [stored(login).includes(WORDS), stored(login).includes("Bob's own words")]), [[true, false], [false, true]]);
  await scene.signIn("alice");
  assert.deepEqual(scene.shown(), [false, true]);
  await scene.press(scene.offer());
  assert.deepEqual([scene.card().editor.getValue(), scene.shown()], [WORDS, [true, false]]);
  await scene.send();
  assert.deepEqual(scene.journal.list("comment").map(({ values }) => [values.owner, values.text]), [["alice", WORDS]]);
});

test("an empty card closes when another account signs in, and its author gets no notice about it", async t => {
  const scene = await openVault(t);
  await scene.open(PLAN, LINE);
  await scene.signIn("bob");
  await scene.signIn("alice");
  assert.deepEqual(scene.shown(), [false, false]);
});

for (const when of ["before", "after"]) test(`a comment whose send fails ${when} another account signs in waits for its author and is shown to nobody else`, async t => {
  const scene = await openVault(t), { comments } = scene.api, failed = Promise.withResolvers();
  comments.add = () => failed.promise;
  const { sender } = await scene.open(PLAN, LINE);
  scene.write(WORDS);
  const sending = sender.send();
  await scene.clock.settle();
  scene.plugin.popover.close();
  if (when === "after") await scene.signIn("bob");
  failed.reject(new Error("offline"));
  await scene.clock.until(sending);
  await scene.clock.frame();
  const early = scene.offer();
  if (when === "before") { assert.ok(early); await scene.signIn("bob"); await scene.press(early); }
  assert.deepEqual(scene.shown(), [false, false]);
  await scene.signIn("alice");
  await scene.press(scene.offer());
  assert.deepEqual([scene.card().editor.getValue(), scene.shown()], [WORDS, [true, false]]);
});

test("an account that cannot be read for a moment closes nothing, and what is typed meanwhile stays in the same draft", async t => {
  const scene = await openVault(t), { editor } = await scene.open(PLAN, LINE);
  scene.write("Half a");
  await scene.signIn("");
  scene.write(WORDS);
  await scene.send();
  assert.deepEqual([scene.comments(), scene.card()?.editor === editor, editor.getValue()], [[], true, WORDS]);
  await scene.signIn("alice");
  assert.deepEqual(scene.shown(), [true, false]);
  await scene.send();
  assert.deepEqual(scene.comments(), [[PLAN, WORDS]]);
});

test("Undo gives a discarded edit back to its author only, also when another account signs in before it is pressed", async t => {
  const scene = await openVault(t), { field, button, escape } = await scene.thread();
  await scene.press(button("Edit"));
  scene.type(field(".orbit-discussion-edit"), WORDS);
  await escape();
  assert.ok(!field(".orbit-discussion-edit"));
  await scene.signIn("bob");
  await scene.press(scene.offer());
  scene.plugin.draftKeeper.flush();
  assert.equal(JSON.stringify(scene.storage).includes(WORDS), false);
  assert.ok(scene.said().includes("Reopen drafts with the account that wrote them."));
  await scene.signIn("alice");
  await scene.press(scene.offer());
  assert.equal(field(".orbit-discussion-edit").value, WORDS);
  assert.ok(!scene.offer());
});

for (const embedded of [true, false]) test(`a reply that fails after its ${embedded ? "Board" : "note"} thread was closed gives its words to nobody who signs in later, and keeps them for its author`, async t => {
  const scene = await openVault(t), keep = embedded ? scene.embedded() : scene.plugin.drafts, { view, field, button } = await scene.thread({ keep }), failed = Promise.withResolvers();
  scene.api.comments.add = () => failed.promise;
  view.compose();
  scene.type(field(".orbit-discussion-editor"), WORDS);
  await scene.press(button("Send"));
  view();
  failed.reject(new Error("offline"));
  await scene.clock.frame();
  const offer = scene.offer();
  assert.equal(offer.textContent, embedded ? "Copy comment" : "Open");
  await scene.signIn("bob");
  await scene.press(scene.offer() || offer);
  assert.equal(scene.clipboard(), "");
  assert.equal([...scene.document.querySelectorAll("textarea")].some(input => input.value.includes(WORDS)), false);
  await scene.signIn("alice");
  assert.equal([...(embedded ? keep.current() : scene.plugin.drafts).values()].map(draft => draft.text).join(), WORDS);
});

test("an edit whose save fails after its thread was closed and another account signed in is told to nobody else, and is open again for its author", async t => {
  const scene = await openVault(t), { view, field, button } = await scene.thread(), failed = Promise.withResolvers();
  scene.api.comments.edit = () => failed.promise;
  await scene.press(button("Edit"));
  scene.type(field(".orbit-discussion-edit"), WORDS);
  await scene.press(button("Save comment"));
  view();
  await scene.signIn("bob");
  failed.reject(new Error("offline"));
  await scene.clock.frame();
  assert.ok(!scene.offer());
  await scene.signIn("alice");
  assert.deepEqual([...scene.plugin.drafts.values()].flatMap(draft => Object.values(draft.editDrafts || {})).map(edit => edit.text), [WORDS]);
});

test("a thread on another page keeps its draft in view while the account cannot be read", async t => {
  const scene = await openVault(t), keep = scene.embedded(), { view, field } = await scene.thread({ keep });
  view.compose();
  scene.type(field(".orbit-discussion-editor"), WORDS);
  await scene.signIn("");
  view.refresh();
  assert.ok(keep.current() === keep);
  assert.equal(field(".orbit-discussion-editor").value, WORDS);
  await scene.signIn("bob");
  view.refresh();
  assert.equal(keep.current() === keep, false);
  assert.notEqual(field(".orbit-discussion-editor")?.value, WORDS);
});

for (const ids of [["", ""], IDS]) for (const together of [true, false]) test(`a thread on a page ${ids[0] ? "with" : "without"} an ID goes with its page when a pull moves that page aside and gives its name to a new one, also after a restart (${together ? "one pull" : "two pulls"})`, async t => {
  const last = pageOf(2026, ids[0]), moved = [["R", ASIDE, last, PLAN]], next = [["A", PLAN, pageOf(2027, ids[1])]], scene = await commentedPage(t, last);
  for (const commits of together ? [[moved, next]] : [[moved], [next]]) await scene.pull(commits);
  assert.deepEqual(await threadOf(scene), ["attached", ASIDE, 0, 1]);
  assert.deepEqual(await threadOf(await restarted(t, scene)), ["attached", ASIDE, 0, 1]);
});

test("a thread goes with its page in this session although a colleague's clock says that the page moved before the comment was written", async t => {
  const scene = await commentedPage(t, LAST);
  await scene.pull([MOVED_ASIDE, NEW_PLAN], { time: scene.clock.now() - minutes(60) });
  assert.deepEqual(await threadOf(scene), ["attached", ASIDE, 0, 1]);
});

test("a thread goes with its page after a restart too when its writer was offline while the page moved", async t => {
  const scene = await commentedPage(t, LAST), [{ heads: [event] }] = scene.journal.list("comment"), record = scene.vault.getFiles().find(file => file.name === `${event}.json`).path, hour = scene.clock.now() - minutes(60);
  scene.history.commit([["A", record, "{}"]], "alice", scene.clock.now());
  await scene.pull([MOVED_ASIDE, NEW_PLAN], { time: hour });
  assert.deepEqual(await threadOf(await restarted(t, scene)), ["attached", ASIDE, 0, 1]);
});

test("a thread stays where it is while a pull has written the new page and its commits are not read yet, and goes with its page once they are", async t => {
  const scene = await commentedPage(t, LAST), pulled = [MOVED_ASIDE, NEW_PLAN];
  await scene.pull(pulled, { read: false });
  await scene.clock.until(scene.api.comments.refresh({ scan: true }));
  await scene.readMoves();
  assert.deepEqual(await threadOf(scene), ["attached", ASIDE, 0, 1]);
});

test("a thread on the next page of a name stays there", async t => {
  const scene = await commentedPage(t, LAST);
  await scene.journal.mutate("comment", scene.journal.list("comment")[0].id, { deleted: true });
  await scene.pull([MOVED_ASIDE, NEW_PLAN], { time: scene.clock.now() - minutes(5) });
  const { comments } = scene.api, { documentHash } = comments.document(PLAN);
  const { id } = await scene.clock.until(comments.add({ topicKind: "document", anchor: await comments.capture({ path: PLAN, expectedHash: documentHash }), text: "On the new page", expectedSourceHash: documentHash, expectedTopicHeads: [] }));
  const placeOf = async each => { await each.clock.until(each.api.comments.refresh()); return each.api.comments.location(id).path; };
  assert.equal(await placeOf(scene), PLAN);
  assert.equal(await placeOf(await restarted(t, scene)), PLAN);
});

test("a thread stays with a page that was deleted and written anew under its name", async t => {
  const scene = await commentedPage(t, LAST);
  await scene.pull([[["D", PLAN, LAST]], NEW_PLAN]);
  assert.deepEqual(await threadOf(scene), ["attached", PLAN, 1, 0]);
  assert.deepEqual(await threadOf(await restarted(t, scene)), ["attached", PLAN, 1, 0]);
});

test("a thread whose page was renamed and then deleted is a thread of a deleted page, and not one of the page that has its first name now", async t => {
  const scene = await commentedPage(t, LAST);
  await scene.pull([MOVED_ASIDE, NEW_PLAN]);
  await scene.pull([[["D", ASIDE, LAST]]]);
  assert.deepEqual(await threadOf(scene), ["deleted", ASIDE, 0, 0]);
  assert.deepEqual(await threadOf(await restarted(t, scene)), ["deleted", ASIDE, 0, 0]);
});
