import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsHost } from "./helpers-host.mjs";
import { threadScene } from "./helpers-threads.mjs";

async function sidebar(t, ids = ["t1"]) {
  const path = "notes/a.md";
  const s = threadScene(t, { files: { [path]: path, "private.md": "private", "other.md": "other" } }), { app, api, box, state, clock } = s;
  await box.start();
  const file = app.vault.getFileByPath(path);
  const positions = new Map(ids.map((id, i) => [id, i + 1]));
  Object.assign(api.comments, {
    threadsRevision: () => String(state.revision),
    healthy: () => !state.offline,
    document: p => p === file.path && !state.offline && !state.scanning ? { path: p } : null,
    pathThreads: async path => path !== file.path || state.offline || state.scanning ? [] : ids.map(id => ({
      id, path, state: "open", anchor: { mode: "text", from: positions.get(id), headings: [], quote: id, original: id },
      comments: [{ id, author: "bob", authors: ["bob"], body: "Reply" }],
    })),
  });
  const { CommentsSidebarView } = box.core("sidebar.js"), { renderDiscussion } = box.core("discussion.js");
  const plugin = {
    adapter: box.source("team-adapter.js").TEAM_ADAPTER, drafts: new Map(),
    provider: () => state.missing ? null : api, renderDiscussion: (el, options) => renderDiscussion(el, { ...options, app }),
  };
  const view = new CommentsSidebarView(app.workspace.getLeaf(), plugin);
  view.load();
  box.cleanup.push(async () => { await view.onClose(); view.unload(); });
  await view.onOpen();
  view.setPath(file.path);
  await clock.settle();
  await view.reload();
  assert.equal(view.cards.size, ids.length);
  return { ...s, view, file, positions };
}

async function replying(t) {
  const scene = await sidebar(t);
  scene.view.cards.get("t1").discussion.compose();
  const editor = scene.composer();
  editor.focus();
  editor.type("Half a reply");
  return { ...scene, editor };
}

test("a reply being typed in the sidebar stays where it is while the comment service is unavailable for a moment", async t => {
  const { view, state, editor } = await replying(t);
  editor.beginComposition();
  assert.ok(editor.composing);
  state.offline = true;
  await view.reload();
  assert.ok(!editor.destroyed && editor.el.isConnected && editor.hasFocus(), "the reply box was removed during the interruption");
  state.offline = false;
  await view.reload();
  assert.ok(!editor.destroyed && editor.el.isConnected && editor.hasFocus(), "the reply box was removed after the interruption");
  assert.equal(editor.getValue(), "Half a reply");
});

test("after a rename the sidebar keeps the threads until the new path is indexed and does not call the note unshared", async t => {
  const { view, state, file, app, editor, clock } = await replying(t);
  state.scanning = true;
  await app.vault.rename(file, "notes/b.md");
  await clock.settle();
  assert.equal(view.path, "notes/b.md");
  assert.match(view.status.textContent, /not ready/);
  assert.ok(view.addButton.disabled && view.structureButton.disabled);
  assert.equal(view.cards.size, 1);
  assert.ok(!editor.destroyed && editor.hasFocus(), "the reply box was removed by the rename");
  state.scanning = false;
  await view.reload();
  assert.ok(!editor.destroyed && editor.hasFocus());
  assert.equal(view.cards.get("t1").thread_.path, file.path);
  assert.ok(!view.addButton.disabled && !view.structureButton.disabled);
});

test("during a scan the sidebar never keeps another note's threads or those of a note that has left the workspace", async t => {
  const { view, state, api, clock } = await sidebar(t);
  state.scanning = true;
  api.workspace.allowedSource = path => path !== "private.md";
  view.setPath("private.md");
  await clock.settle();
  assert.equal(view.cards.size, 0);
  assert.match(view.status.textContent, /outside the shared workspace/);
  state.scanning = false;
  view.setPath("notes/a.md");
  await clock.settle();
  assert.equal(view.cards.size, 1);
  state.offline = true;
  view.setPath("notes/other.md");
  await clock.settle();
  assert.equal(view.cards.size, 0);
  assert.equal(view.threads.length, 0);
  assert.ok(view.countEl.hidden);
  assert.match(view.status.textContent, /not ready/);
});

test("the sidebar follows the open file and its parent folder without losing the selected thread or filter", async t => {
  const { view, app, file, state } = await sidebar(t);
  view.focusThread("t1");
  view.quoteToggled("t1", true);
  view.state = "all";
  for (const [from, to] of [["notes/a.md", "notes/b.md"], ["notes", "folder"]]) {
    state.scanning = true;
    await app.vault.rename(app.vault.getAbstractFileByPath(from), to);
    await app.vault.modify(file, file.path);
    await app.vault.clock.settle();
    assert.equal(view.path, file.path);
    state.scanning = false;
    await view.reload();
    assert.equal(view.titleEl.title, file.path);
    assert.equal(view.noteText(), file.path);
    assert.equal(view.focusId, "t1");
    assert.equal(view.state, "all");
    assert.ok(view.openQuotes.has("t1"));
    assert.equal(view.cards.get("t1")?.thread_.path, file.path);
  }
});

test("a move pulled as a deletion and creation follows the recorded destination only after the original is gone", async t => {
  const { view, api, app } = await sidebar(t);
  api.moves = { resolve: () => "other.md" };
  await view.reload();
  assert.equal(view.path, "notes/a.md");
  await app.vault.delete(app.vault.getFileByPath(view.path));
  api.comments.document = p => ({ path: p });
  const threads = await api.comments.pathThreads(view.path);
  api.comments.pathThreads = async path => threads.map(th => ({ ...th, path }));
  await view.reload();
  assert.equal(view.path, "other.md");
  assert.equal(view.cards.get("t1")?.thread_.path, "other.md");
});

for (const outage of ["offline", "missing"]) test(`the sidebar recovers at the same revision after the comment service is ${outage}`, async t => {
  const { view, state } = await sidebar(t);
  state[outage] = true;
  await view.reload();
  assert.equal(view.cards.size, outage === "missing" ? 0 : 1);
  assert.ok(view.addButton.disabled);
  assert.match(view.status.textContent, /not ready|Identity/);
  state[outage] = false;
  await view.reload();
  assert.equal(view.cards.size, 1);
  assert.ok(!view.addButton.disabled);
});

test("the sidebar shows the threads again on its own once the workspace reports that it has recovered", async t => {
  const { view, state, app, clock } = await sidebar(t);
  const report = async () => { app.workspace.trigger("orbit-workspace:changed"); await clock.advance(100); await clock.settle(); };
  state.offline = true;
  await report();
  assert.ok(view.addButton.disabled);
  assert.match(view.status.textContent, /not ready/);
  state.offline = false;
  await report();
  assert.ok(!view.addButton.disabled);
  assert.ok(view.status.hidden);
  assert.equal(view.cards.size, 1);
});

test("threads that arrive from a comment service replaced meanwhile are read again from its successor", async t => {
  const { view, api, state } = await sidebar(t), former = api.comments, late = Promise.withResolvers();
  const rows = await former.pathThreads(view.path);
  state.revision++;
  api.comments = { ...former, pathThreads: () => late.promise };
  const reading = view.reload();
  api.comments = { ...former, pathThreads: async () => [] };
  late.resolve(rows);
  await reading;
  assert.equal(view.cards.size, 0);
});

test("a replacement comment service owns its revision even if the counters match", async t => {
  const { view, api } = await sidebar(t);
  api.comments = { ...api.comments, pathThreads: async () => [] };
  await view.reload();
  assert.equal(view.cards.size, 0);
});

test("moving an earlier passage does not move the reply editor or interrupt composition in the sidebar", async t => {
  const { view, state, positions, doc, composer } = await sidebar(t, ["t2", "t1", "t3"]);
  const card = view.cards.get("t1");
  card.discussion.compose();
  const editor = composer();
  editor.focus();
  editor.type("Composing");
  positions.set("t2", 4);
  state.revision++;
  await view.reload();
  assert.deepEqual([...view.list.children].map(c => c.dataset.topicId), ["t1", "t3", "t2"]);
  assert.ok(editor.hasFocus());
  editor.beginComposition();
  assert.ok(editor.composing);
  doc.activeElement.blur();
  const remove = card.el.remove;
  let interrupted = false;
  card.el.remove = function () { interrupted = true; return remove.call(this); };
  positions.set("t1", 5);
  state.revision++;
  await view.reload();
  assert.deepEqual([...view.list.children].map(c => c.dataset.topicId), ["t3", "t2", "t1"]);
  assert.equal(interrupted, false);
  assert.equal(editor.getValue(), "Composing");
});

test("a reply keeps focus even when new threads push its card past the first page", async t => {
  const ids = ["t1"];
  const { view, state, positions, composer } = await sidebar(t, ids);
  view.cards.get("t1").discussion.compose();
  const editor = composer();
  editor.focus();
  for (let i = 2; i <= 31; i++) { ids.push(`t${i}`); positions.set(`t${i}`, i); }
  positions.set("t1", 32);
  state.revision++;
  await view.reload();
  assert.ok(!editor.destroyed && editor.el.isConnected && editor.hasFocus());
  assert.equal([...view.list.children].at(-1).dataset.topicId, "t1");
});

test("an old sidebar read cannot restore cards after close", async t => {
  const { view, state, api } = await sidebar(t);
  const { promise, resolve } = Promise.withResolvers();
  state.revision++;
  const rows = await api.comments.pathThreads(view.path);
  api.comments.pathThreads = () => promise;
  const loading = view.reload();
  await view.onClose();
  resolve(rows);
  await loading;
  assert.equal(view.cards.size, 0);
});

test("a change of the language draws the sidebar's buttons, filters and search again and keeps what was chosen and typed in them", async t => {
  const host = commentsHost(t), { app } = host;
  await host.start();
  host.source("plugin.js");
  host.core("edition.js").useEdition(host.source("team-adapter.js").TEAM_ADAPTER);
  const { SIDEBAR_VIEW, CommentsSidebarView } = host.core("sidebar.js"), leaf = app.workspace.getLeaf(), { rebuildView } = leaf;
  let language = "zh-CN";
  host.box.source("orbit-core/runtime/i18n.js").configureI18n(() => language);
  app.viewRegistry.registerView(SIDEBAR_VIEW, tab => new CommentsSidebarView(tab, { app, provider: () => null }));
  leaf.rebuildView = async () => { const kept = leaf.getEphemeralState(); await rebuildView.call(leaf); leaf.setEphemeralState(kept); };
  await leaf.setViewState({ type: SIDEBAR_VIEW });
  const labels = () => {
    const { contentEl, searchBox } = leaf.view, named = [...contentEl.querySelectorAll("button[aria-label], [role=group][aria-label]")].map(el => el.getAttribute("aria-label"));
    return [...named, ...[...contentEl.querySelectorAll("[data-group=state] button")].map(el => el.textContent), searchBox.input.placeholder];
  };
  assert.ok(labels().length > 8 && labels().every(label => /[\u4e00-\u9fff]/.test(label)), labels().join());
  leaf.view.stateControl.el.querySelector("[data-id=resolved]").click();
  leaf.view.flagButtons.get("mine").click();
  leaf.view.searchBox.input.value = "Budget";
  language = "en";
  app.workspace.trigger("orbit-language:changed");
  await host.clock.settle();
  const { state, flags, searchBox, flagButtons } = leaf.view;
  assert.ok(labels().every(label => !/[\u4e00-\u9fff]/.test(label)), labels().join());
  assert.deepEqual([state, [...flags], searchBox.input.value, flagButtons.get("mine").getAttribute("aria-pressed")], ["resolved", ["mine"], "Budget", "true"]);
  await leaf.detach();
});
