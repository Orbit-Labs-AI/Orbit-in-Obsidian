import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import path from "node:path";

import { printsAs } from "../../orbit-testkit/print.mjs";
import { ComposeDrafts, coreDir, documentFixture, host, loadLocal, storageApp } from "./helpers-margin.mjs";
import { commentRecord, nextFrame, olderBuild, settle, STORED_DRAFTS, threadSandbox, threadService, toastAction } from "./helpers-threads.mjs";

const require = createRequire(import.meta.url);
const { startupScheduler } = require("../../orbit-core/runtime/startup");
const { captureAnchor } = require("../../orbit-core/collab/comment-anchor");
const { legacyEnd } = require("../../orbit-core/collab/comment-origin");
const { digest } = require("../../orbit-core/markdown/markdown");
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { device, disposeDevices, sharedVault } = require("../../orbit-collab-core/test/comment-service-fixture.cjs");
const { CommentsCorePlugin } = loadLocal(path.join(coreDir, "plugin-core.js"), host);

const NOTE = "# Plan\n\nFirst paragraph.\n\nThe budget is 40 percent of sales.\n\nLast paragraph.\n";
const PASSAGE = "The budget is 40 percent of sales.";
const PASSAGE_CHANGED = "The passage changed while you were writing. Select it again; your text is kept.";
const LOST_PASSAGE = "You wrote this text for a passage that is no longer in the note.";
const NOT_SAVED = "Your comment on “a” was not saved. The text is kept.";
const STALE_SOURCE = "Source revision changed. Refresh and review before commenting.";
const UNSAVED_EDITOR = "The source editor has unsaved or newer text. Save it and refresh before a board/API edit.";

test("moving the Comments sidebar keeps its filters and live search without saving them in the workspace", async () => {
  const app = storageApp(documentFixture()), box = threadSandbox();
  box.core("edition.js").useEdition(box.source("team-adapter.js").TEAM_ADAPTER);
  const { CommentsSidebarView } = box.core("sidebar.js");
  const plugin = { app, provider: () => null }, leaf = { app };
  let move, saved;
  const first = new CommentsSidebarView(leaf, plugin);
  first.leaf = leaf;
  leaf.view = first;
  leaf.rebuildView = () => { saved = first.getEphemeralState(); };
  first.contentEl.onWindowMigrated = fn => { move = fn; return () => { move = null; }; };
  await first.onOpen();
  first.state = "resolved";
  first.flags.add("mine");
  first.searchBox.input.value = "Budget";
  move?.();
  await first.onClose();
  first.unload();
  assert.ok(saved && !move);
  const next = new CommentsSidebarView(leaf, plugin);
  await next.onOpen();
  next.setEphemeralState(saved);
  assert.deepEqual([next.state, [...next.flags], next.searchBox.input.value, next.text], ["resolved", ["mine"], "Budget", "budget"]);
  assert.equal(next.flagButtons.get("mine").getAttribute("aria-pressed"), "true");
  await next.onClose();
  next.unload();
});

async function noteScene({ text = NOTE, app: known = null, post = null, records = [] } = {}) {
  const doc = known?.document || documentFixture(), box = threadSandbox(), file = { path: "a.md" }, note = { file, text, typed: null }, handlers = { rename: [] };
  const { api, state } = threadService(records), app = known || storageApp(doc), index = { hash: digest(text) }, captures = [];
  const verify = expected => {
    if (note.typed !== null && note.typed !== note.text) throw new Error(UNSAVED_EDITOR);
    if (index.hash !== expected || digest(note.text) !== expected) throw new Error(STALE_SOURCE);
  };
  const view = { file, editor: { getValue: () => note.typed ?? note.text }, getMode: () => "source", contentEl: doc.createElement("div") };
  Object.assign(api.comments, {
    document: path => (path === file.path ? { path, documentHash: index.hash } : null),
    refresh: async ({ scan = false } = {}) => { if (scan) index.hash = digest(note.text); },
    capture: async ({ path, expectedHash, from = 0, to = 0, mode = "text" }) => {
      verify(expectedHash);
      const anchor = captureAnchor(path, note.text, { from, to: from === to ? to : legacyEnd(note.text, from, to) });
      captures.push({ anchor, from, to, mode });
      return anchor;
    },
    add: async options => {
      verify(options.expectedSourceHash);
      const taken = captures.find(item => item.anchor === options.anchor);
      if (options.anchor.path !== file.path || !taken) throw new Error("The captured document anchor changed. Capture it again.");
      if (post) await post(options);
      state.calls.push(["add", { ...options, words: note.text.slice(taken.from, taken.to), mode: taken.mode }]);
      return { id: "" };
    },
  });
  app.plugins.plugins["orbit-identity"] = { api, settings: { language: "en" } };
  app.vault.read = async () => note.text;
  app.vault.getAbstractFileByPath = path => (path === file.path ? file : null);
  app.vault.on = (name, handler) => { handlers[name]?.push(handler); return { off() {} }; };
  const Plugin = box.source("plugin.js"), plugin = new Plugin();
  Object.assign(plugin, {
    app, manifest: { id: "orbit-comments", version: "0.0.0-test" }, addCommand() {}, registerEditorExtension() {}, registerView() {},
    registerMarkdownPostProcessor() {}, addSettingTab() {}, loadData: async () => null, saveData: async () => {}, loaded: true,
  });
  await plugin.onload();
  startupScheduler(app).signal("identity:journal");
  await settle();
  await nextFrame();
  await settle();
  const composer = () => box.editors.filter(editor => !editor.destroyed).at(-1);
  const select = async (words, { at = note.text.indexOf(words), mode = "text" } = {}) => { await plugin.captureOffsets(view, note.text, at, at + words.length, null, undefined, mode); return composer(); };
  const line = place => plugin.popover.current?.content.querySelectorAll(place).filter(item => !item.hidden).map(item => item.textContent).join(" ") || "";
  return printsAs({
    doc, app, plugin, state, note, view, select, composer, records,
    comment: async () => { await plugin.captureDocument(view); return composer(); },
    send: async () => { const { sender } = plugin.popover.current, done = sender.send(); await settle(); return done; },
    close: () => plugin.popover.close(),
    change: async next => { note.text = next; await api.comments.refresh({ scan: true }); },
    rename: path => { const old = file.path; file.path = path; index.hash = digest(note.text); for (const handler of handlers.rename) handler(file, old); },
    error: () => line(".orbit-discussion-error"),
    shownText: () => plugin.popover.current?.content.textContent || "",
    posted: () => state.calls.filter(([name]) => name === "add").map(([, options]) => ({ text: options.text, path: options.anchor.path, words: options.words })),
    drafts: () => [...plugin.composeDrafts.values()].map(draft => (typeof draft === "string" ? draft : draft.text)).filter(words => words.trim()),
    toast: () => doc.body.querySelector(".orbit-ui-toast"),
    stop: () => plugin.onunload(),
  }, "note scene");
}

test("Comment saves what is typed first, and never writes it over a version that another program put into the note a moment ago", async () => {
  const scene = await noteScene(), { note, view, app, plugin } = scene, typed = NOTE.replace("Last", "Final"), theirs = `${NOTE}\nA colleague's section.\n`;
  Object.assign(view, { lastSavedData: NOTE, dirty: true, getViewData: () => typed, save: async () => { note.text = typed; } });
  view.editor.getValue = view.getViewData;
  app.workspace.getLeavesOfType = () => [{ view }];
  app.vault.process = async (file, change) => (note.text = change(note.text));
  const click = () => plugin.captureOffsets(view, typed, 0, PASSAGE.length, null);
  note.text = theirs;
  await assert.rejects(click(), /This note changed a moment ago/);
  assert.equal(note.text, theirs);
  assert.equal(plugin.popover.current?.content.textContent || "", "", "no composer opens on a passage that may have moved");
  note.text = NOTE;
  await click();
  assert.equal(note.text, typed);
  scene.stop();
});

test("a comment is saved on its passage although the note changed elsewhere while it was written", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("Is this still right?");
  scene.note.text = `> A new line above\n\n${NOTE.replace("Last", "Final")}`;
  await scene.send();
  assert.deepEqual(scene.posted(), [{ text: "Is this still right?", path: "a.md", words: PASSAGE }]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a draft on repeated text is sent to the chosen line after a rename and a title change", async t => {
  const text = "# 周会\n\n张三\n- 状态：待定\n- 备注：无\n\n李四\n- 状态：待定\n- 备注：无\n", words = "备注：无";
  const scene = await noteScene({ text });
  t.after(() => scene.stop());
  (await scene.select(words, { at: text.lastIndexOf(words) })).type("请李四确认");
  scene.rename("会议记录.md");
  scene.note.text = text.replace("# 周会", "# 本周会议记录");
  await scene.send();
  const posted = scene.state.calls.filter(([name]) => name === "add").map(([, { anchor }]) => [anchor.path, anchor.from, anchor.to]);
  const at = scene.note.text.lastIndexOf(words);
  assert.deepEqual(posted, [["会议记录.md", at, at + words.length]]);
  assert.deepEqual(scene.drafts(), []);
});

test("a comment on the whole note is saved although the note changed while it was written", async () => {
  const scene = await noteScene();
  (await scene.comment()).type("Good plan");
  scene.note.text = `${NOTE}\nOne more line.\n`;
  await scene.send();
  assert.deepEqual(scene.posted().map(item => item.text), ["Good plan"]);
  scene.stop();
});

test("a long selection is saved in its whole length after the note changed above it", async () => {
  const long = Array.from({ length: 300 }, (_, line) => `Line ${line} of the long passage.`).join("\n"), scene = await noteScene({ text: `# Plan\n\n${long}\n\nEnd.\n` });
  (await scene.select(long)).type("All of it");
  scene.note.text = `Above\n\n${scene.note.text}`;
  await scene.send();
  assert.equal(scene.posted()[0]?.words === long, true);
  scene.stop();
});

test("a comment on a structure is saved as a structure after the note changed above it", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE, { mode: "structure" })).type("About this paragraph");
  scene.note.text = `Above\n\n${NOTE}`;
  await scene.send();
  assert.deepEqual(scene.state.calls.filter(([name]) => name === "add").map(([, options]) => [options.words, options.mode]), [[PASSAGE, "structure"]]);
  scene.stop();
});

test("a comment whose passage was rewritten says so, and selecting the new words offers the text again", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("Is this still right?");
  scene.note.text = NOTE.replace("40", "45");
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), PASSAGE_CHANGED);
  assert.equal(scene.composer().getValue(), "Is this still right?");
  scene.close();
  await scene.change(scene.note.text);
  assert.equal((await scene.select(PASSAGE.replace("40", "45"))).getValue(), "Is this still right?");
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Is this still right?", PASSAGE.replace("40", "45")]]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a comment is refused, and never moved to another copy, when its own copy of the passage was removed", async () => {
  const twice = "Repeat this sentence twice.\n\nSomething in between.\n\nRepeat this sentence twice.\n", scene = await noteScene({ text: twice });
  (await scene.select("Repeat this sentence twice.")).type("About the first one");
  scene.note.text = twice.slice("Repeat this sentence twice.\n\n".length);
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), PASSAGE_CHANGED);
  assert.deepEqual(scene.drafts(), ["About the first one"]);
  scene.stop();
});

test("a comment is refused when its passage was cut and pasted at two places, since neither is the one that was chosen", async () => {
  const words = "The project is ready for review.", scene = await noteScene({ text: `Opening.\n\n${words}\n\nMiddle.\n\nClosing.\n` });
  (await scene.select(words)).type("Which one?");
  for (const text of [`Opening.\n\nMiddle.\n\nLonger preface by the team: ${words}\n\nClosing.\n\n${words}\n`, `Opening.\n\nMiddle.\n\nClosing.\n\n${words}\n${words}\n`]) {
    scene.note.text = text;
    await scene.send();
    assert.deepEqual(scene.posted(), []);
    assert.equal(scene.error(), PASSAGE_CHANGED);
  }
  scene.stop();
});

test("a comment follows its passage when it was cut and pasted elsewhere in the note", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("Still true down here");
  scene.note.text = "# Plan\n\nFirst paragraph.\n\nLast paragraph.\n\nThe budget is 40 percent of sales.\n";
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Still true down here", PASSAGE]]);
  scene.stop();
});

test("a comment is saved once Obsidian has saved the line that was just typed in the note", async () => {
  const scene = await noteScene();
  scene.app.workspace.getLeavesOfType = type => (type === "markdown" ? [{ view: scene.view }] : []);
  (await scene.select(PASSAGE)).type("Send me at once");
  scene.note.typed = `A line typed a moment ago\n\n${NOTE}`;
  const done = scene.send();
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), "");
  scene.note.text = scene.note.typed;
  await done;
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Send me at once", PASSAGE]]);
  scene.stop();
});

test("an unsent comment comes back at its passage after lines were added above it, also after a restart", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("Half an hour of thought");
  scene.close();
  scene.stop();
  const later = await noteScene({ app: scene.app, text: `> A new line above\n\n${NOTE}` });
  assert.equal((await later.select(PASSAGE)).getValue(), "Half an hour of thought");
  assert.equal(later.shownText().includes(LOST_PASSAGE), false);
  later.stop();
});

test("an unsent comment is not offered at another passage that now stands at its old place, and both are kept, also after a restart", async () => {
  const scene = await noteScene({ text: "Alpha words here.\n\nOmega words there.\n" });
  (await scene.select("Alpha words here.")).type("About alpha");
  scene.close();
  await scene.change("Sigma words here.\n\nOmega words there.\n\nAlpha words here.\n");
  const other = await scene.select("Sigma words here.");
  assert.equal(other.getValue(), "");
  other.type("About sigma");
  scene.close();
  assert.equal((await scene.select("Alpha words here.")).getValue(), "About alpha");
  scene.close();
  scene.stop();
  const later = await noteScene({ app: scene.app, text: scene.note.text });
  assert.equal((await later.select("Sigma words here.")).getValue(), "About sigma");
  later.close();
  assert.equal((await later.select("Alpha words here.")).getValue(), "About alpha");
  later.stop();
});

test("the text of a passage that is gone is offered at the next comment on the note, says so, and stays until it is used", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("Words worth keeping");
  scene.close();
  await scene.change(NOTE.replace(`${PASSAGE}\n\n`, ""));
  for (const open of [() => scene.select("Last paragraph."), () => scene.comment(), () => scene.select("First paragraph.")]) {
    const composer = await open();
    assert.equal(composer.getValue(), "Words worth keeping");
    assert.ok(scene.shownText().includes(LOST_PASSAGE));
    scene.close();
  }
  await scene.select("Last paragraph.");
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Words worth keeping", "Last paragraph."]]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a comment written while its note is renamed is saved on the renamed note and leaves no draft behind", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("Send me once");
  scene.rename("b.md");
  scene.composer().type("Send me once, please");
  assert.deepEqual(scene.drafts(), ["Send me once, please"]);
  await scene.send();
  assert.deepEqual(scene.posted(), [{ text: "Send me once, please", path: "b.md", words: PASSAGE }]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a draft follows the open note's new name when typing continues or a send fails after the rename", async () => {
  for (const send of [false, true]) {
    const scene = await noteScene({ post: async () => { throw new Error("offline"); } });
    (await scene.select(PASSAGE)).type("About the budget");
    scene.rename("b.md");
    if (send) await scene.send();
    else scene.composer().type("About the budget, continued");
    scene.close();
    const words = send ? "About the budget" : "About the budget, continued";
    assert.equal((await scene.select(PASSAGE)).getValue(), words);
    scene.stop();
    const at = NOTE.indexOf(PASSAGE);
    assert.deepEqual([...olderBuild(scene.app).compose], [[`b.md::range::${at}::${at + PASSAGE.length}`, words]]);
  }
});

test("a new note's draft is not offered in a note that used to have its name", async t => {
  t.after(disposeDevices);
  const ideas = "Ask Lin about the draft.", vault = sharedVault({ "Plan.md": NOTE, "Untitled.md": ideas });
  const alice = device(vault), { api } = alice.plugin, moves = new PathMoves({ app: alice.app });
  moves.noteRename("Untitled.md", "Plan.md");
  moves.noteCreation("Untitled.md");
  moves.ready = true;
  api.moves = { ready: () => true, trail: (name, record) => moves.trail(name, record), leftFrom: name => moves.leftFrom(name) };
  const plugin = Object.assign(Object.create(CommentsCorePlugin.prototype), { app: alice.app, provider: () => api, composeDrafts: new ComposeDrafts(), rails: new Set() });
  await alice.workspace.scan();
  const open = async (name, words) => {
    const text = vault.files.get(name), from = text.indexOf(words), to = from + words.length;
    const anchor = await api.comments.capture({ path: name, expectedHash: digest(text), from, to });
    return plugin.openDraft({ anchor, api, actor: "alice", file: vault.objects.get(name), passage: { text, from, to, mode: "text" } });
  };
  const { draft, spot } = await open("Untitled.md", ideas);
  draft.text = "Meant for the ideas";
  plugin.composeDrafts.keep(draft, spot);
  const other = await open("Plan.md", PASSAGE);
  assert.deepEqual([other.draft.text, other.lost], ["", false]);
  assert.equal((await open("Untitled.md", ideas)).draft.text, "Meant for the ideas");
});

test("an unsent comment follows its note when the note or a folder above it is renamed", async () => {
  const kept = new ComposeDrafts(), place = path => ({ anchor: { kind: "document", path } }), textAt = path => kept.open(place(path)).draft.text;
  for (const path of ["Plans/a.md", "Plans/2027/b.md", "Plans 2/c.md"]) { const { draft } = kept.open(place(path)); draft.text = `About ${path}`; kept.keep(draft); }
  kept.renamed("Plans", "Archive/Plans");
  kept.renamed("Archive/Plans/a.md", "a.md");
  assert.deepEqual(["a.md", "Archive/Plans/2027/b.md", "Plans 2/c.md", "Plans/a.md"].map(textAt), ["About Plans/a.md", "About Plans/2027/b.md", "About Plans 2/c.md", ""]);
});

test("an unsent comment comes back at its passage after a colleague's rename of the note arrived", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("Half an hour of thought");
  scene.close();
  scene.note.file.path = "b.md";
  scene.plugin.provider().moves = { ready: () => true, trail: path => (path === "a.md" ? ["b.md"] : [path]), leftFrom: () => ({ gone: "", reused: false }) };
  assert.equal((await scene.select(PASSAGE)).getValue(), "Half an hour of thought");
  assert.equal(scene.shownText().includes(LOST_PASSAGE), false);
  scene.stop();
});

test("a comment is not saved in the name of an account that changed while its passage was looked up", async () => {
  const scene = await noteScene();
  (await scene.select(PASSAGE)).type("From alice");
  scene.note.text = `Above\n\n${NOTE}`;
  const { comments } = scene.plugin.provider(), refresh = comments.refresh;
  comments.refresh = async options => { await refresh(options); scene.state.actor = "bob"; };
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), "Identity or view changed. Recapture the passage; your text is kept.");
  scene.stop();
});

test("a comment that could not be saved after its card was closed says so and opens again with its text", async () => {
  let refuse = null;
  const scene = await noteScene({ post: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  (await scene.select(PASSAGE)).type("Please check this number");
  void scene.plugin.popover.current.sender.send();
  await settle();
  scene.close();
  assert.equal(scene.plugin.hasUnsavedWork(), true);
  refuse();
  await settle();
  await nextFrame();
  assert.equal(scene.plugin.hasUnsavedWork(), true, "the notice must still be able to reopen this draft");
  assert.ok(scene.toast()?.textContent.includes(NOT_SAVED));
  assert.ok(JSON.stringify(scene.app.loadLocalStorage(STORED_DRAFTS)).includes("Please check this number"));
  toastAction(scene.doc).emit("click");
  await settle();
  assert.equal(scene.composer().getValue(), "Please check this number");
  scene.close();
  assert.equal(scene.plugin.hasUnsavedWork(), false, "a stored draft on its own does not hold the reload");
  scene.stop();
});

test("the notice of a comment that was not saved goes away once its text is open again at the passage", async () => {
  const scene = await noteScene({ post: async () => { throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Please check this number");
  const { sender } = scene.plugin.popover.current;
  void sender.send();
  scene.close();
  await settle();
  await nextFrame();
  assert.ok(scene.toast());
  assert.equal((await scene.select(PASSAGE)).getValue(), "Please check this number");
  assert.equal(scene.toast(), null);
  scene.stop();
});

test("a comment that is being sent is not offered a second time at its passage, and is when it failed", async () => {
  let refuse = null;
  const scene = await noteScene({ post: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  (await scene.select(PASSAGE)).type("On its way");
  void scene.plugin.popover.current.sender.send();
  await settle();
  scene.close();
  assert.equal((await scene.select(PASSAGE)).getValue(), "");
  scene.close();
  refuse();
  await settle();
  assert.equal((await scene.select(PASSAGE)).getValue(), "On its way");
  scene.stop();
});

test("a comment is written under one ID however often it is sent", async () => {
  let tries = 0;
  const scene = await noteScene({ post: async options => { scene.ids = [...(scene.ids || []), options.id]; if (++tries < 3) throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Once, please");
  await scene.send();
  scene.close();
  await scene.select(PASSAGE);
  await scene.send();
  scene.stop();
  const later = await noteScene({ app: scene.app, post: async options => { scene.ids.push(options.id); } });
  await later.select(PASSAGE);
  await later.send();
  assert.equal(scene.ids.length, 3);
  assert.match(scene.ids[0], /^[0-9a-f]{8}-/);
  assert.equal(new Set(scene.ids).size, 1);
  assert.deepEqual(later.drafts(), []);
  later.stop();
});

test("a comment whose write reported a failure although the journal holds it counts as saved", async () => {
  const records = [], scene = await noteScene({ records, post: async options => { records.push(commentRecord(options.id, { text: options.text })); throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Written before the failure");
  await scene.send();
  assert.equal(scene.error(), "");
  assert.deepEqual(scene.drafts(), []);
  assert.equal(records.length, 1);
  scene.stop();
});

test("a comment deleted in the journal before its send reports a failure is not offered for retry", async () => {
  const scene = await noteScene({ post: async ({ id }) => {
    scene.plugin.provider().hidden = (_kind, asked) => (id === asked ? { receipt: "gone", actor: "alice", at: new Date(0).toISOString() } : null);
    throw new Error("offline");
  } });
  (await scene.select(PASSAGE)).type("Written and taken back");
  await scene.send();
  assert.equal(scene.error(), "");
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a comment that reached the journal before Obsidian closed is not offered again", async () => {
  let id = "", finish = null;
  const scene = await noteScene({ post: options => { id = options.id; return new Promise(resolve => { finish = resolve; }); } });
  (await scene.select(PASSAGE)).type("Saved after all");
  void scene.plugin.popover.current.sender.send();
  await settle();
  scene.stop();
  const later = await noteScene({ app: scene.app, records: [commentRecord(id, { text: "Saved after all" })] });
  assert.equal((await later.select(PASSAGE)).getValue(), "");
  later.stop();
  assert.equal(scene.app.loadLocalStorage(STORED_DRAFTS), null);
  finish();
  await settle();
});

test("a comment that reached the journal and was deleted there since is not offered again", async () => {
  let id = "", finish = null;
  const scene = await noteScene({ post: options => { id = options.id; return new Promise(resolve => { finish = resolve; }); } });
  (await scene.select(PASSAGE)).type("Said, then taken back");
  void scene.plugin.popover.current.sender.send();
  await settle();
  scene.stop();
  const later = await noteScene({ app: scene.app });
  later.plugin.provider().hidden = (_kind, asked) => (asked === id ? { receipt: "gone", actor: "alice", at: new Date(0).toISOString() } : null);
  assert.equal((await later.select(PASSAGE)).getValue(), "");
  later.stop();
  assert.equal(scene.app.loadLocalStorage(STORED_DRAFTS), null);
  finish();
  await settle();
});

test("two unsent comments on one passage are offered one after the other, the newest first", async () => {
  let refuse = null;
  const scene = await noteScene({ post: () => (refuse ? undefined : new Promise((_, reject) => { refuse = () => reject(new Error("offline")); })) });
  (await scene.select(PASSAGE)).type("The first thought");
  void scene.plugin.popover.current.sender.send();
  await settle();
  scene.close();
  await new Promise(resolve => setTimeout(resolve, 5));
  (await scene.select(PASSAGE)).type("The second thought");
  scene.close();
  refuse();
  await settle();
  for (const words of ["The second thought", "The first thought"]) {
    assert.equal((await scene.select(PASSAGE)).getValue(), words);
    await scene.send();
  }
  assert.deepEqual(scene.posted().map(item => item.text), ["The second thought", "The first thought"]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("an unsent comment is offered at a selection that overlaps its passage, and belongs to that selection from then on", async () => {
  const scene = await noteScene(), words = "budget is 40 percent";
  (await scene.select(PASSAGE)).type("About the number");
  scene.close();
  (await scene.comment()).type("About the whole note");
  scene.close();
  const again = await scene.select(words);
  assert.equal(again.getValue(), "About the number");
  again.type("About the number only");
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["About the number only", words]]);
  assert.equal((await scene.select("First paragraph.")).getValue(), "");
  scene.close();
  assert.equal((await scene.comment()).getValue(), "About the whole note");
  scene.stop();
});

test("a draft has one composer: opening it in a second place closes the first", async () => {
  const scene = await noteScene(), opened = [];
  (await scene.select(PASSAGE)).type("Half a thought");
  const first = scene.plugin.popover.current, rail = {
    alive: true, shown: true, handedOff: false, draft: null, adapter: { kind: "editor", source: () => scene.view }, setHandedOff() {}, requestSync() {}, destroy() {},
    compose(capture) { opened.push(capture.draft.text); this.draft = { capture, busy: false, editor: { getValue: () => capture.draft.text } }; return true; },
    cancelDraft() { this.draft = null; },
  };
  scene.plugin.rails.add(rail);
  await scene.select(PASSAGE);
  assert.deepEqual(opened, ["Half a thought"]);
  assert.equal(scene.plugin.popover.current === null && first.capture.draft === rail.draft.capture.draft, true);
  scene.plugin.commentUnsent(rail.draft.capture);
  await nextFrame();
  toastAction(scene.doc).emit("click");
  await settle();
  assert.equal(rail.draft, null);
  assert.equal(scene.composer().getValue(), "Half a thought");
  scene.stop();
});

test("with the real comments service a comment is saved at its passage after the note changed on disk, once, in its whole length and in its mode", async () => {
  const long = Array.from({ length: 300 }, (_, line) => `Line ${line} of the long passage.`).join("\n"), windows = raw => `\uFEFF${raw.replace(/\n/g, "\r\n")}`, plain = raw => raw;
  for (const [words, mode, encode] of [[PASSAGE, "text", plain], [long, "text", plain], [PASSAGE, "structure", plain], [PASSAGE, "text", windows]]) {
    const text = `# Plan\n\n${words}\n\nEnd.\n`, from = text.indexOf(words), to = from + words.length, vault = sharedVault({ "Notes/a.md": encode(text) }), alice = device(vault), { api } = alice.plugin;
    const plugin = Object.assign(Object.create(CommentsCorePlugin.prototype), { active: true, app: alice.app, provider: () => api, composeDrafts: new ComposeDrafts(), rails: new Set() });
    await alice.workspace.scan();
    const anchor = await api.comments.capture({ path: "Notes/a.md", expectedHash: digest(encode(text)), from, to, mode });
    const capture = plugin.openDraft({ anchor, api, actor: "alice", file: vault.objects.get("Notes/a.md"), passage: { text, from, to, mode } });
    const changed = `A colleague's new line\n\n${text}`;
    vault.put("Notes/a.md", encode(changed));
    const saved = await plugin.postCapture(capture, "Is this still right?");
    assert.equal(saved.id, capture.draft.id);
    assert.deepEqual([saved.values.range.length, saved.values.range.mode, changed.startsWith(saved.values.anchor.quote, saved.values.anchor.from)], [words.length, mode, true]);
    assert.equal((await plugin.postCapture(capture, "Is this still right?")).id, saved.id);
    assert.equal(alice.journal.list("comment").length, 1);
  }
  disposeDevices();
});

test("a build before and after this one offers the other's unsent comments at the same place", async () => {
  const scene = await noteScene(), at = NOTE.indexOf(PASSAGE), key = `a.md::range::${at}::${at + PASSAGE.length}`;
  (await scene.select(PASSAGE)).type("Written here");
  scene.close();
  scene.stop();
  const older = olderBuild(scene.app);
  assert.equal(older.compose.get(key), "Written here");
  older.compose.set(key, "Written here, continued in the older build");
  older.compose.set("a.md::range::8::24", "Begun in the older build");
  older.quit();
  const later = await noteScene({ app: scene.app, text: `Above\n\n${NOTE}` });
  assert.equal((await later.select(PASSAGE)).getValue(), "Written here, continued in the older build");
  later.close();
  assert.equal((await later.select("First paragraph.")).getValue(), "Begun in the older build");
  later.stop();
});
