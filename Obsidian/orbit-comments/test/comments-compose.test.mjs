import { test } from "node:test";
import assert from "node:assert/strict";
import { createIdentityFake } from "../../orbit-testkit/fakes/providers.mjs";
import { commentsHost } from "./helpers-host.mjs";
import { commentRecord, olderBuild, STORED_DRAFTS, toastAction } from "./helpers-threads.mjs";

const NOTE = "# Plan\n\nFirst paragraph.\n\nThe budget is 40 percent of sales.\n\nLast paragraph.\n";
const PASSAGE = "The budget is 40 percent of sales.";
const PASSAGE_CHANGED = "The passage changed while you were writing. Select it again; your text is kept.";
const LOST_PASSAGE = "You wrote this text for a passage that is no longer in the note.";
const NOT_SAVED = "Your comment on “a” was not saved. The text is kept.";

test("moving the Comments sidebar keeps its filters and live search without saving them in the workspace", async t => {
  const box = commentsHost(t), { app } = box;
  await box.start();
  box.core("edition.js").useEdition(box.source("team-adapter.js").TEAM_ADAPTER);
  const { CommentsSidebarView } = box.core("sidebar.js");
  const plugin = { app, provider: () => null }, leaf = app.workspace.getLeaf();
  let saved, calls = 0;
  const first = new CommentsSidebarView(leaf, plugin);
  first.load();
  leaf.view = first;
  leaf.rebuildView = () => { calls++; saved = first.getEphemeralState(); };
  await first.onOpen();
  first.state = "resolved";
  first.flags.add("mine");
  first.searchBox.input.value = "Budget";
  const other = box.dom.openWindow();
  other.document.body.appendChild(first.containerEl);
  await box.clock.frame();
  leaf.containerEl.appendChild(first.containerEl);
  await box.clock.frame();
  box.dom.closeWindow(other);
  await first.onClose();
  first.unload();
  assert.equal(calls, 1);
  assert.ok(saved);
  const next = new CommentsSidebarView(leaf, plugin);
  leaf.view = next;
  next.load();
  await next.onOpen();
  next.setEphemeralState(saved);
  assert.deepEqual([next.state, [...next.flags], next.searchBox.input.value, next.text], ["resolved", ["mine"], "Budget", "budget"]);
  assert.equal(next.flagButtons.get("mine").getAttribute("aria-pressed"), "true");
  await leaf.detach();
});

async function serviceScene(t, files, { storage, records = [] } = {}) {
  const host = commentsHost(t, { files, localStorage: storage }), { app, vault, clock, box } = host;
  await host.start();
  const { WorkspaceService } = box.source("orbit-collab-core/workspace.js");
  const { Journal } = box.source("orbit-core/collab/journal.js");
  const { safePath } = box.source("orbit-core/markdown/markdown.js");
  const identity = new host.obsidian.Plugin(app, { id: "orbit-identity" });
  await identity.load();
  const state = { actor: "alice" };
  Object.assign(identity, {
    settings: { language: "en" }, settingsTrusted: true,
    getActor: () => state.actor, getMembers: () => [{ id: "alice" }, { id: "bob" }],
    validateNotePath: path => assert.ok(safePath(path)),
    withJournal: write => write(),
  });
  const workspace = identity.workspaceService = new WorkspaceService(identity);
  const journal = identity.journal = new Journal({
    adapter: vault.adapter, actor: identity.getActor,
    externalTask: id => workspace.get(id),
    externalDocument: (values, id) => identity.commentsService.journalSource(values, id),
  });
  const registration = createIdentityFake({ actor: state.actor, journal });
  const api = identity.api = {
    ...registration, workspace, getActor: identity.getActor, getMembers: identity.getMembers, admins: () => [],
    registerCommentsProvider: factory => registration.registerCommentsProvider(() => (identity.commentsService = factory(identity))),
    get comments() { return identity.commentsService; },
    get: (kind, id) => registration.get(kind, id) || records.find(item => item.id === id),
    journalRevision: () => journal.revision(),
  };
  app.plugins.plugins["orbit-identity"] = identity;
  host.cleanup.push(() => { workspace.dispose(); identity.unload(); });
  await clock.until(workspace.scan());
  const plugin = await host.boot();
  plugin.ensureProvider();
  plugin.startup.signal("identity:journal");
  await clock.frame();
  return { host, plugin, api, state };
}

async function noteScene(t, { text = NOTE, post, ...options } = {}) {
  const { host, plugin, api, state } = await serviceScene(t, { "a.md": text }, options);
  const { app, doc, workspace, vault, clock } = host, file = vault.getFileByPath("a.md");
  const leaf = workspace.getLeaf();
  await leaf.openFile(file);
  const { view } = leaf, { editor } = view;
  const composer = () => host.editors.findLast(editor => !editor.destroyed);
  const add = api.comments.add.bind(api.comments), posted = [];
  api.comments.add = async request => {
    if (post) await post(request);
    const saved = await add(request);
    const { text, anchor, range } = saved.values;
    const words = range ? editor.getValue().slice(anchor.from, anchor.from + range.length) : "";
    posted.push({ text, path: anchor.path, words, mode: range?.mode, from: anchor.from, to: anchor.to });
    return saved;
  };
  const select = async (words, { at = editor.getValue().indexOf(words), mode = "text" } = {}) => {
    editor.setSelection(editor.offsetToPos(at), editor.offsetToPos(at + words.length));
    assert.equal(editor.getSelection(), words);
    if (mode === "text") await plugin.captureEditor(editor, view);
    else await plugin.captureOffsets(view, editor.getValue(), at, at + words.length, null, undefined, mode);
    return composer();
  };
  const write = async next => {
    await vault.modify(file, next);
    await clock.settle();
    assert.ok(editor.getValue() === next);
  };
  return {
    doc, app, plugin, state, view, select, composer, clock, write, disk: host.disk, storage: host.dom.localStorage,
    comment: async () => { await plugin.captureDocument(view); return composer(); },
    send: () => plugin.popover.current.sender.send(),
    close: () => plugin.popover.close(),
    change: async next => { await write(next); await api.comments.refresh({ scan: true }); },
    rename: async path => { await vault.rename(file, path); await api.comments.refresh({ scan: true }); },
    error: () => [...(plugin.popover.current?.content.querySelectorAll(".orbit-discussion-error") || [])].filter(item => !item.hidden).map(item => item.textContent).join(" "),
    shownText: () => plugin.popover.current?.content.textContent || "",
    posted: () => posted.map(({ text, path, words }) => ({ text, path, words })),
    passages: () => posted.map(({ words, mode }) => [words, mode]),
    places: () => posted.map(({ path, from, to }) => [path, from, to]),
    drafts: () => [...plugin.composeDrafts.values()].map(draft => (typeof draft === "string" ? draft : draft.text)).filter(words => words.trim()),
    toast: () => doc.body.querySelector(".orbit-ui-toast"),
    stop: () => plugin.unload(),
  };
}

test("Comment saves what is typed first, and never writes it over a version that another program put into the note a moment ago", async t => {
  const scene = await noteScene(t), { disk, clock, view: { editor } } = scene, typed = NOTE.replace("Last", "Final");
  editor.setValue(typed);
  await scene.select(PASSAGE);
  assert.equal(disk.text("a.md"), typed);
  scene.close();
  const theirs = `${typed}\nA colleague's section.\n`;
  editor.setValue(typed.replace("First", "Opening"));
  disk.outside.write("a.md", theirs);
  await assert.rejects(scene.select(PASSAGE), /This note changed a moment ago/);
  assert.equal(disk.text("a.md"), theirs);
  assert.equal(scene.shownText(), "", "no composer opens on a passage that may have moved");
  await clock.advance(1000);
  await scene.select(PASSAGE);
  assert.equal(disk.text("a.md"), theirs.replace("First", "Opening"));
  scene.stop();
});

test("a comment is saved on its passage although the note changed elsewhere while it was written", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Is this still right?");
  await scene.write(`> A new line above\n\n${NOTE.replace("Last", "Final")}`);
  await scene.send();
  assert.deepEqual(scene.posted(), [{ text: "Is this still right?", path: "a.md", words: PASSAGE }]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a draft on repeated text is sent to the chosen line after a rename and a title change", async t => {
  const text = "# 周会\n\n张三\n- 状态：待定\n- 备注：无\n\n李四\n- 状态：待定\n- 备注：无\n", words = "备注：无";
  const scene = await noteScene(t, { text });
  (await scene.select(words, { at: text.lastIndexOf(words) })).type("请李四确认");
  await scene.rename("会议记录.md");
  await scene.write(text.replace("# 周会", "# 本周会议记录"));
  await scene.send();
  const at = scene.view.editor.getValue().lastIndexOf(words);
  assert.deepEqual(scene.places(), [["会议记录.md", at, at + words.length]]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a comment on the whole note is saved although the note changed while it was written", async t => {
  const scene = await noteScene(t);
  (await scene.comment()).type("Good plan");
  await scene.write(`${NOTE}\nOne more line.\n`);
  await scene.send();
  assert.deepEqual(scene.posted().map(item => item.text), ["Good plan"]);
  scene.stop();
});

test("a long selection is saved in its whole length after the note changed above it", async t => {
  const long = Array.from({ length: 300 }, (_, line) => `Line ${line} of the long passage.`).join("\n"), scene = await noteScene(t, { text: `# Plan\n\n${long}\n\nEnd.\n` });
  (await scene.select(long)).type("All of it");
  await scene.write(`Above\n\n${scene.view.editor.getValue()}`);
  await scene.send();
  assert.equal(scene.posted()[0]?.words === long, true);
  scene.stop();
});

test("a comment on a structure is saved as a structure after the note changed above it", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE, { mode: "structure" })).type("About this paragraph");
  await scene.write(`Above\n\n${NOTE}`);
  await scene.send();
  assert.deepEqual(scene.passages(), [[PASSAGE, "structure"]]);
  scene.stop();
});

test("a comment whose passage was rewritten says so, and selecting the new words offers the text again", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Is this still right?");
  await scene.write(NOTE.replace("40", "45"));
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), PASSAGE_CHANGED);
  assert.equal(scene.composer().getValue(), "Is this still right?");
  scene.close();
  await scene.change(scene.view.editor.getValue());
  assert.equal((await scene.select(PASSAGE.replace("40", "45"))).getValue(), "Is this still right?");
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Is this still right?", PASSAGE.replace("40", "45")]]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a comment is refused, and never moved to another copy, when its own copy of the passage was removed", async t => {
  const twice = "Repeat this sentence twice.\n\nSomething in between.\n\nRepeat this sentence twice.\n", scene = await noteScene(t, { text: twice });
  (await scene.select("Repeat this sentence twice.")).type("About the first one");
  await scene.write(twice.slice("Repeat this sentence twice.\n\n".length));
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), PASSAGE_CHANGED);
  assert.deepEqual(scene.drafts(), ["About the first one"]);
  scene.stop();
});

test("a comment is refused when its passage was cut and pasted at two places, since neither is the one that was chosen", async t => {
  const words = "The project is ready for review.", scene = await noteScene(t, { text: `Opening.\n\n${words}\n\nMiddle.\n\nClosing.\n` });
  (await scene.select(words)).type("Which one?");
  for (const text of [`Opening.\n\nMiddle.\n\nLonger preface by the team: ${words}\n\nClosing.\n\n${words}\n`, `Opening.\n\nMiddle.\n\nClosing.\n\n${words}\n${words}\n`]) {
    await scene.write(text);
    await scene.send();
    assert.deepEqual(scene.posted(), []);
    assert.equal(scene.error(), PASSAGE_CHANGED);
  }
  scene.stop();
});

test("a comment follows its passage when it was cut and pasted elsewhere in the note", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Still true down here");
  await scene.write("# Plan\n\nFirst paragraph.\n\nLast paragraph.\n\nThe budget is 40 percent of sales.\n");
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Still true down here", PASSAGE]]);
  scene.stop();
});

test("a comment is saved once Obsidian has saved the line that was just typed in the note", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Send me at once");
  scene.view.editor.setValue(`A line typed a moment ago\n\n${NOTE}`);
  const done = scene.send();
  await scene.clock.advance(300);
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), "");
  await scene.view.save();
  await scene.clock.advance(300);
  await done;
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Send me at once", PASSAGE]]);
  scene.stop();
});

test("an unsent comment comes back at its passage after lines were added above it, also after a restart", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Half an hour of thought");
  scene.close();
  scene.stop();
  const later = await noteScene(t, { storage: scene.storage, text: `> A new line above\n\n${NOTE}` });
  assert.equal((await later.select(PASSAGE)).getValue(), "Half an hour of thought");
  assert.equal(later.shownText().includes(LOST_PASSAGE), false);
  later.stop();
});

test("an unsent comment is not offered at another passage that now stands at its old place, and both are kept, also after a restart", async t => {
  const scene = await noteScene(t, { text: "Alpha words here.\n\nOmega words there.\n" });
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
  const later = await noteScene(t, { storage: scene.storage, text: scene.view.editor.getValue() });
  assert.equal((await later.select("Sigma words here.")).getValue(), "About sigma");
  later.close();
  assert.equal((await later.select("Alpha words here.")).getValue(), "About alpha");
  later.stop();
});

test("the text of a passage that is gone is offered at the next comment on the note, says so, and stays until it is used", async t => {
  const scene = await noteScene(t);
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

test("a comment written while its note is renamed is saved on the renamed note and leaves no draft behind", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Send me once");
  await scene.rename("b.md");
  scene.composer().type("Send me once, please");
  assert.deepEqual(scene.drafts(), ["Send me once, please"]);
  await scene.send();
  assert.deepEqual(scene.posted(), [{ text: "Send me once, please", path: "b.md", words: PASSAGE }]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a draft follows the open note's new name when typing continues or a send fails after the rename", async t => {
  for (const send of [false, true]) {
    const scene = await noteScene(t, { post: async () => { throw new Error("offline"); } });
    (await scene.select(PASSAGE)).type("About the budget");
    await scene.rename("b.md");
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
  const ideas = "Ask Lin about the draft.";
  const { host, api, plugin } = await serviceScene(t, { "Plan.md": NOTE, "Untitled.md": ideas });
  const { PathMoves } = host.box.source("orbit-collab-core/path-moves.js");
  const moves = new PathMoves({ app: host.app });
  host.cleanup.push(() => moves.dispose());
  moves.noteRename("Untitled.md", "Plan.md");
  moves.noteCreation("Untitled.md");
  moves.ready = true;
  api.moves = { ready: () => true, trail: (name, record) => moves.trail(name, record), leftFrom: name => moves.leftFrom(name) };
  const open = async (name, words) => {
    const file = host.vault.getFileByPath(name), text = await host.vault.read(file), from = text.indexOf(words), to = from + words.length;
    const anchor = await api.comments.capture({ path: name, expectedHash: api.comments.document(name).documentHash, from, to });
    return plugin.openDraft({ anchor, api, actor: "alice", file, passage: { text, from, to, mode: "text" } });
  };
  const { draft, spot } = await open("Untitled.md", ideas);
  draft.text = "Meant for the ideas";
  plugin.composeDrafts.keep(draft, spot);
  const other = await open("Plan.md", PASSAGE);
  assert.deepEqual([other.draft.text, other.lost], ["", false]);
  assert.equal((await open("Untitled.md", ideas)).draft.text, "Meant for the ideas");
});

test("an unsent comment follows its note when the note or a folder above it is renamed", async t => {
  const { ComposeDrafts } = commentsHost(t).core("drafts.js");
  const kept = new ComposeDrafts(), place = path => ({ anchor: { kind: "document", path } }), textAt = path => kept.open(place(path)).draft.text;
  for (const path of ["Plans/a.md", "Plans/2027/b.md", "Plans 2/c.md"]) { const { draft } = kept.open(place(path)); draft.text = `About ${path}`; kept.keep(draft); }
  kept.renamed("Plans", "Archive/Plans");
  kept.renamed("Archive/Plans/a.md", "a.md");
  assert.deepEqual(["a.md", "Archive/Plans/2027/b.md", "Plans 2/c.md", "Plans/a.md"].map(textAt), ["About Plans/a.md", "About Plans/2027/b.md", "About Plans 2/c.md", ""]);
});

test("an unsent comment comes back at its passage after a colleague's rename of the note arrived", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Half an hour of thought");
  scene.close();
  const { vault } = scene.app;
  const next = await vault.create("b.md", NOTE);
  await scene.view.leaf.openFile(next);
  await vault.delete(vault.getFileByPath("a.md"));
  await scene.plugin.provider().comments.refresh({ scan: true });
  scene.plugin.provider().moves = { ready: () => true, trail: path => (path === "a.md" ? ["b.md"] : [path]), leftFrom: () => ({ gone: "", reused: false }) };
  assert.equal((await scene.select(PASSAGE)).getValue(), "Half an hour of thought");
  assert.equal(scene.shownText().includes(LOST_PASSAGE), false);
  scene.stop();
});

test("a comment is not saved in the name of an account that changed while its passage was looked up", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("From alice");
  await scene.write(`Above\n\n${NOTE}`);
  const { comments } = scene.plugin.provider(), refresh = comments.refresh;
  comments.refresh = async options => { await refresh.call(comments, options); scene.state.actor = "bob"; };
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), "Identity or view changed. Recapture the passage; your text is kept.");
  scene.stop();
});

test("a comment that could not be saved after its card was closed says so and opens again with its text", async t => {
  let refuse = null;
  const scene = await noteScene(t, { post: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  (await scene.select(PASSAGE)).type("Please check this number");
  void scene.plugin.popover.current.sender.send();
  await scene.clock.settle();
  scene.close();
  assert.equal(scene.plugin.hasUnsavedWork(), true);
  refuse();
  await scene.clock.settle();
  await scene.clock.frame();
  assert.equal(scene.plugin.hasUnsavedWork(), true, "the notice must still be able to reopen this draft");
  assert.ok(scene.toast()?.textContent.includes(NOT_SAVED));
  assert.ok(JSON.stringify(scene.app.loadLocalStorage(STORED_DRAFTS)).includes("Please check this number"));
  toastAction(scene.doc).click();
  await scene.clock.settle();
  assert.equal(scene.composer().getValue(), "Please check this number");
  scene.close();
  assert.equal(scene.plugin.hasUnsavedWork(), false, "a stored draft on its own does not hold the reload");
  scene.stop();
});

test("the notice of a comment that was not saved goes away once its text is open again at the passage", async t => {
  const scene = await noteScene(t, { post: async () => { throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Please check this number");
  const { sender } = scene.plugin.popover.current;
  void sender.send();
  scene.close();
  await scene.clock.settle();
  await scene.clock.frame();
  assert.ok(scene.toast());
  assert.equal((await scene.select(PASSAGE)).getValue(), "Please check this number");
  assert.ok(scene.toast() === null);
  scene.stop();
});

test("a comment that is being sent is not offered a second time at its passage, and is when it failed", async t => {
  let refuse = null;
  const scene = await noteScene(t, { post: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  (await scene.select(PASSAGE)).type("On its way");
  void scene.plugin.popover.current.sender.send();
  await scene.clock.settle();
  scene.close();
  assert.equal((await scene.select(PASSAGE)).getValue(), "");
  scene.close();
  refuse();
  await scene.clock.settle();
  assert.equal((await scene.select(PASSAGE)).getValue(), "On its way");
  scene.stop();
});

test("a comment is written under one ID however often it is sent", async t => {
  let tries = 0;
  const scene = await noteScene(t, { post: async options => { scene.ids = [...(scene.ids || []), options.id]; if (++tries < 3) throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Once, please");
  await scene.send();
  scene.close();
  await scene.select(PASSAGE);
  await scene.send();
  scene.stop();
  const later = await noteScene(t, { storage: scene.storage, post: async options => { scene.ids.push(options.id); } });
  await later.select(PASSAGE);
  await later.send();
  assert.equal(scene.ids.length, 3);
  assert.match(scene.ids[0], /^[0-9a-f]{8}-/);
  assert.equal(new Set(scene.ids).size, 1);
  assert.deepEqual(later.drafts(), []);
  later.stop();
});

test("a comment whose write reported a failure although the journal holds it counts as saved", async t => {
  const records = [], scene = await noteScene(t, { records, post: async options => { records.push(commentRecord(options.id, { text: options.text })); throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Written before the failure");
  await scene.send();
  assert.equal(scene.error(), "");
  assert.deepEqual(scene.drafts(), []);
  assert.equal(records.length, 1);
  scene.stop();
});

test("a comment deleted in the journal before its send reports a failure is not offered for retry", async t => {
  const scene = await noteScene(t, { post: async ({ id }) => {
    scene.plugin.provider().hidden = (_kind, asked) => (id === asked ? { receipt: "gone", actor: "alice", at: new Date(0).toISOString() } : null);
    throw new Error("offline");
  } });
  (await scene.select(PASSAGE)).type("Written and taken back");
  await scene.send();
  assert.equal(scene.error(), "");
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("a comment that reached the journal before Obsidian closed is not offered again", async t => {
  let id = "", finish = null;
  const scene = await noteScene(t, { post: options => { id = options.id; return new Promise(resolve => { finish = resolve; }); } });
  (await scene.select(PASSAGE)).type("Saved after all");
  void scene.plugin.popover.current.sender.send();
  await scene.clock.settle();
  scene.stop();
  const later = await noteScene(t, { storage: scene.storage, records: [commentRecord(id, { text: "Saved after all" })] });
  assert.equal((await later.select(PASSAGE)).getValue(), "");
  later.stop();
  assert.equal(scene.app.loadLocalStorage(STORED_DRAFTS), null);
  finish();
  await scene.clock.settle();
});

test("a comment that reached the journal and was deleted there since is not offered again", async t => {
  let id = "", finish = null;
  const scene = await noteScene(t, { post: options => { id = options.id; return new Promise(resolve => { finish = resolve; }); } });
  (await scene.select(PASSAGE)).type("Said, then taken back");
  void scene.plugin.popover.current.sender.send();
  await scene.clock.settle();
  scene.stop();
  const later = await noteScene(t, { storage: scene.storage });
  later.plugin.provider().hidden = (_kind, asked) => (asked === id ? { receipt: "gone", actor: "alice", at: new Date(0).toISOString() } : null);
  assert.equal((await later.select(PASSAGE)).getValue(), "");
  later.stop();
  assert.equal(scene.app.loadLocalStorage(STORED_DRAFTS), null);
  finish();
  await scene.clock.settle();
});

test("two unsent comments on one passage are offered one after the other, the newest first", async t => {
  let refuse = null;
  const scene = await noteScene(t, { post: () => (refuse ? undefined : new Promise((_, reject) => { refuse = () => reject(new Error("offline")); })) });
  (await scene.select(PASSAGE)).type("The first thought");
  void scene.plugin.popover.current.sender.send();
  await scene.clock.settle();
  scene.close();
  await scene.clock.advance(5);
  (await scene.select(PASSAGE)).type("The second thought");
  scene.close();
  refuse();
  await scene.clock.settle();
  for (const words of ["The second thought", "The first thought"]) {
    assert.equal((await scene.select(PASSAGE)).getValue(), words);
    await scene.send();
  }
  assert.deepEqual(scene.posted().map(item => item.text), ["The second thought", "The first thought"]);
  assert.deepEqual(scene.drafts(), []);
  scene.stop();
});

test("an unsent comment is offered at a selection that overlaps its passage, and belongs to that selection from then on", async t => {
  const scene = await noteScene(t), words = "budget is 40 percent";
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

test("a draft has one composer: opening it in a second place closes the first", async t => {
  const scene = await noteScene(t), opened = [];
  (await scene.select(PASSAGE)).type("Half a thought");
  const first = scene.plugin.popover.current, rail = {
    alive: true, shown: true, handedOff: false, draft: null, adapter: { kind: "editor", source: () => scene.view }, setHandedOff() {}, requestSync() {}, destroy() {},
    compose(capture) { opened.push(capture.draft.text); this.draft = { capture, busy: false, editor: scene.composer() }; return true; },
    cancelDraft() { this.draft = null; },
  };
  scene.plugin.rails.add(rail);
  await scene.select(PASSAGE);
  assert.deepEqual(opened, ["Half a thought"]);
  assert.equal(scene.plugin.popover.current === null && first.capture.draft === rail.draft.capture.draft, true);
  scene.plugin.commentUnsent(rail.draft.capture);
  await scene.clock.frame();
  toastAction(scene.doc).click();
  await scene.clock.settle();
  assert.ok(rail.draft === null);
  assert.equal(scene.composer().getValue(), "Half a thought");
  scene.stop();
});

test("with the real comments service a comment is saved at its passage after the note changed on disk, once, in its whole length and in its mode", async t => {
  const long = Array.from({ length: 300 }, (_, line) => `Line ${line} of the long passage.`).join("\n"), windows = raw => `\uFEFF${raw.replace(/\n/g, "\r\n")}`, plain = raw => raw;
  for (const [words, mode, encode] of [[PASSAGE, "text", plain], [long, "text", plain], [PASSAGE, "structure", plain], [PASSAGE, "text", windows]]) {
    const text = `# Plan\n\n${words}\n\nEnd.\n`, from = text.indexOf(words), to = from + words.length, name = "Notes/a.md";
    const { host, api, plugin } = await serviceScene(t, { [name]: encode(text) });
    const file = host.vault.getFileByPath(name);
    assert.equal(host.disk.text(name), encode(text));
    const { digest } = host.box.source("orbit-core/markdown/markdown.js");
    const anchor = await api.comments.capture({ path: "Notes/a.md", expectedHash: digest(await host.vault.read(file)), from, to, mode });
    const capture = plugin.openDraft({ anchor, api, actor: "alice", file, passage: { text, from, to, mode } });
    const changed = `A colleague's new line\n\n${text}`;
    await host.vault.modify(file, encode(changed));
    assert.equal(host.disk.text(name), encode(changed));
    const saved = await plugin.postCapture(capture, "Is this still right?");
    assert.equal(saved.id, capture.draft.id);
    assert.deepEqual([saved.values.range.length, saved.values.range.mode, changed.startsWith(saved.values.anchor.quote, saved.values.anchor.from)], [words.length, mode, true]);
    assert.equal((await plugin.postCapture(capture, "Is this still right?")).id, saved.id);
    assert.equal(api.list("comment").length, 1);
  }
});

test("a build before and after this one offers the other's unsent comments at the same place", async t => {
  const scene = await noteScene(t), at = NOTE.indexOf(PASSAGE), key = `a.md::range::${at}::${at + PASSAGE.length}`;
  (await scene.select(PASSAGE)).type("Written here");
  scene.close();
  scene.stop();
  const older = olderBuild(scene.app);
  assert.equal(older.compose.get(key), "Written here");
  older.compose.set(key, "Written here, continued in the older build");
  older.compose.set("a.md::range::8::24", "Begun in the older build");
  older.quit();
  const later = await noteScene(t, { storage: scene.storage, text: `Above\n\n${NOTE}` });
  assert.equal((await later.select(PASSAGE)).getValue(), "Written here, continued in the older build");
  later.close();
  assert.equal((await later.select("First paragraph.")).getValue(), "Begun in the older build");
  later.stop();
});
