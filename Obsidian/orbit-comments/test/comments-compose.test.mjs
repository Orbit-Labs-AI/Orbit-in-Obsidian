import { test } from "node:test";
import assert from "node:assert/strict";
import { printsAs } from "../../orbit-testkit/print.mjs";
import { commentsHost } from "./helpers-host.mjs";
import { openMargin } from "./helpers-margin.mjs";
import { serviceScene } from "./helpers-service.mjs";
import { olderBuild, STORED_DRAFTS, toastAction } from "./helpers-threads.mjs";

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

async function noteScene(t, { path = "a.md", text = NOTE, post, device } = {}) {
  const service = await serviceScene(t, { [path]: text }, { device }), { host, app, vault, disk, clock, plugin, api, journal, scan } = service;
  let view = null;
  const show = async name => {
    const leaf = app.workspace.getLeaf();
    await leaf.openFile(vault.getFileByPath(name));
    view = leaf.view;
  };
  await show(path);
  const composer = () => host.editors.findLast(editor => !editor.destroyed), current = () => plugin.popover.current;
  const add = api.comments.add.bind(api.comments), posted = [];
  api.comments.add = request => {
    const write = async () => {
      const saved = await add(request), { text, anchor, range } = saved.values;
      const words = range ? view.editor.getValue().slice(anchor.from, anchor.from + range.length) : "";
      posted.push({ text, path: anchor.path, words, mode: range?.mode, from: anchor.from, to: anchor.to });
      return saved;
    };
    return post ? post(write, request) : write();
  };
  const write = async next => {
    await vault.modify(view.file, next);
    await clock.settle();
    assert.ok(view.editor.getValue() === next);
  };
  return printsAs({
    ...service, doc: host.doc, show, composer, write,
    get editor() { return view.editor; },
    get view() { return view; },
    async select(words, { at = view.editor.getValue().indexOf(words), mode = "text" } = {}) {
      const { editor } = view;
      editor.setSelection(editor.offsetToPos(at), editor.offsetToPos(at + words.length));
      assert.equal(editor.getSelection(), words);
      if (mode === "text") await plugin.captureEditor(editor, view);
      else await plugin.captureOffsets(view, editor.getValue(), at, at + words.length, null, undefined, mode);
      return composer();
    },
    comment: async () => { await plugin.captureDocument(view); return composer(); },
    send: () => current().sender.send(),
    close: () => plugin.popover.close(),
    change: async next => { await write(next); await scan(); },
    rename: async name => { await vault.rename(view.file, name); await scan(); },
    remove: id => api.comments.remove(id, { expectedHeads: journal.get("comment", id).heads }),
    async restart({ text: next, ...options } = {}) {
      await host.quit();
      if (next !== undefined) disk.outside.write(path, next);
      return noteScene(t, { path, ...options, device: service.device });
    },
    error: () => [...(current()?.content.querySelectorAll(".orbit-discussion-error") || [])].filter(item => !item.hidden).map(item => item.textContent).join(" "),
    shownText: () => current()?.content.textContent || "",
    posted: () => posted.map(({ text, path, words }) => ({ text, path, words })),
    passages: () => posted.map(({ words, mode }) => [words, mode]),
    places: () => posted.map(({ path, from, to }) => [path, from, to]),
    drafts: () => [...plugin.composeDrafts.values()].map(draft => (typeof draft === "string" ? draft : draft.text)).filter(words => words.trim()),
    stored: () => JSON.stringify(app.loadLocalStorage(STORED_DRAFTS)),
    toast: () => host.doc.body.querySelector(".orbit-ui-toast"),
    stop: () => plugin.unload(),
  }, "note scene");
}

test("Comment saves what is typed first, and never writes it over a version that another program put into the note a moment ago", async t => {
  const scene = await noteScene(t), { disk, clock, editor } = scene, typed = NOTE.replace("Last", "Final");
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
});

test("a comment is saved on its passage although the note changed elsewhere while it was written", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Is this still right?");
  await scene.write(`> A new line above\n\n${NOTE.replace("Last", "Final")}`);
  await scene.send();
  assert.deepEqual(scene.posted(), [{ text: "Is this still right?", path: "a.md", words: PASSAGE }]);
  assert.deepEqual(scene.drafts(), []);
});

test("a draft on repeated text is sent to the chosen line after a rename and a title change", async t => {
  const text = "# 周会\n\n张三\n- 状态：待定\n- 备注：无\n\n李四\n- 状态：待定\n- 备注：无\n", words = "备注：无";
  const scene = await noteScene(t, { text });
  (await scene.select(words, { at: text.lastIndexOf(words) })).type("请李四确认");
  await scene.rename("会议记录.md");
  await scene.write(text.replace("# 周会", "# 本周会议记录"));
  await scene.send();
  const at = scene.editor.getValue().lastIndexOf(words);
  assert.deepEqual(scene.places(), [["会议记录.md", at, at + words.length]]);
  assert.deepEqual(scene.drafts(), []);
});

test("a comment on the whole note is saved although the note changed while it was written", async t => {
  const scene = await noteScene(t);
  (await scene.comment()).type("Good plan");
  await scene.write(`${NOTE}\nOne more line.\n`);
  await scene.send();
  assert.deepEqual(scene.posted().map(item => item.text), ["Good plan"]);
});

test("a long selection is saved in its whole length after the note changed above it", async t => {
  const long = Array.from({ length: 300 }, (_, line) => `Line ${line} of the long passage.`).join("\n"), scene = await noteScene(t, { text: `# Plan\n\n${long}\n\nEnd.\n` });
  (await scene.select(long)).type("All of it");
  await scene.write(`Above\n\n${scene.editor.getValue()}`);
  await scene.send();
  assert.equal(scene.posted()[0]?.words === long, true);
});

test("a comment on a structure is saved as a structure after the note changed above it", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE, { mode: "structure" })).type("About this paragraph");
  await scene.write(`Above\n\n${NOTE}`);
  await scene.send();
  assert.deepEqual(scene.passages(), [[PASSAGE, "structure"]]);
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
  await scene.change(scene.editor.getValue());
  assert.equal((await scene.select(PASSAGE.replace("40", "45"))).getValue(), "Is this still right?");
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Is this still right?", PASSAGE.replace("40", "45")]]);
  assert.deepEqual(scene.drafts(), []);
});

test("a comment is refused, and never moved to another copy, when its own copy of the passage was removed", async t => {
  const twice = "Repeat this sentence twice.\n\nSomething in between.\n\nRepeat this sentence twice.\n", scene = await noteScene(t, { text: twice });
  (await scene.select("Repeat this sentence twice.")).type("About the first one");
  await scene.write(twice.slice("Repeat this sentence twice.\n\n".length));
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), PASSAGE_CHANGED);
  assert.deepEqual(scene.drafts(), ["About the first one"]);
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
});

test("a comment follows its passage when it was cut and pasted elsewhere in the note", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Still true down here");
  await scene.write("# Plan\n\nFirst paragraph.\n\nLast paragraph.\n\nThe budget is 40 percent of sales.\n");
  await scene.send();
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Still true down here", PASSAGE]]);
});

test("a comment is saved once Obsidian has saved the line that was just typed in the note", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Send me at once");
  scene.editor.setValue(`A line typed a moment ago\n\n${NOTE}`);
  const done = scene.send();
  await scene.clock.advance(1900);
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), "");
  await scene.clock.until(done);
  assert.deepEqual(scene.posted().map(item => [item.text, item.words]), [["Send me at once", PASSAGE]]);
});

test("an unsent comment comes back at its passage after lines were added above it, also after a restart", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Half an hour of thought");
  scene.close();
  const later = await scene.restart({ text: `> A new line above\n\n${NOTE}` });
  assert.equal((await later.select(PASSAGE)).getValue(), "Half an hour of thought");
  assert.equal(later.shownText().includes(LOST_PASSAGE), false);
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
  const later = await scene.restart();
  assert.equal((await later.select("Sigma words here.")).getValue(), "About sigma");
  later.close();
  assert.equal((await later.select("Alpha words here.")).getValue(), "About alpha");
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
  const ideas = "Ask Lin about the draft.", scene = await noteScene(t, { path: "Untitled.md" });
  await scene.rename("Plan.md");
  await scene.vault.create("Untitled.md", ideas);
  await scene.scan();
  await scene.show("Untitled.md");
  (await scene.select(ideas)).type("Meant for the ideas");
  scene.close();
  await scene.show("Plan.md");
  assert.deepEqual([(await scene.select(PASSAGE)).getValue(), scene.shownText().includes(LOST_PASSAGE)], ["", false]);
  scene.close();
  await scene.show("Untitled.md");
  assert.equal((await scene.select(ideas)).getValue(), "Meant for the ideas");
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
  await scene.pull([[["R", "b.md", NOTE, "a.md"]]]);
  await scene.show("b.md");
  assert.equal((await scene.select(PASSAGE)).getValue(), "Half an hour of thought");
  assert.equal(scene.shownText().includes(LOST_PASSAGE), false);
});

test("a comment is not saved in the name of an account that changed while its passage was looked up", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("From alice");
  await scene.write(`Above\n\n${NOTE}`);
  const { comments } = scene.api, refresh = comments.refresh;
  comments.refresh = async options => { await refresh.call(comments, options); scene.state.actor = "bob"; };
  await scene.send();
  assert.deepEqual(scene.posted(), []);
  assert.equal(scene.error(), "Identity or view changed. Recapture the passage; your text is kept.");
});

test("a comment that could not be saved after its card was closed says so and opens again with its text", async t => {
  let refuse = null;
  const scene = await noteScene(t, { post: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  (await scene.select(PASSAGE)).type("Please check this number");
  void scene.send();
  await scene.clock.settle();
  scene.close();
  assert.equal(scene.plugin.hasUnsavedWork(), true);
  refuse();
  await scene.clock.settle();
  await scene.clock.frame();
  assert.equal(scene.plugin.hasUnsavedWork(), true, "the notice must still be able to reopen this draft");
  assert.ok(scene.toast()?.textContent.includes(NOT_SAVED));
  assert.ok(scene.stored().includes("Please check this number"));
  toastAction(scene.doc).click();
  await scene.clock.settle();
  assert.equal(scene.composer().getValue(), "Please check this number");
  scene.close();
  assert.equal(scene.plugin.hasUnsavedWork(), false, "a stored draft on its own does not hold the reload");
});

test("the notice of a comment that was not saved goes away once its text is open again at the passage", async t => {
  const scene = await noteScene(t, { post: async () => { throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Please check this number");
  void scene.send();
  scene.close();
  await scene.clock.settle();
  await scene.clock.frame();
  assert.ok(scene.toast());
  assert.equal((await scene.select(PASSAGE)).getValue(), "Please check this number");
  assert.ok(scene.toast() === null);
});

test("a comment that is being sent is not offered a second time at its passage, and is when it failed", async t => {
  let refuse = null;
  const scene = await noteScene(t, { post: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) });
  (await scene.select(PASSAGE)).type("On its way");
  void scene.send();
  await scene.clock.settle();
  scene.close();
  assert.equal((await scene.select(PASSAGE)).getValue(), "");
  scene.close();
  refuse();
  await scene.clock.settle();
  assert.equal((await scene.select(PASSAGE)).getValue(), "On its way");
});

test("a comment is written under one ID however often it is sent", async t => {
  const ids = [], scene = await noteScene(t, { post: async (_write, { id }) => { ids.push(id); throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Once, please");
  await scene.send();
  scene.close();
  await scene.select(PASSAGE);
  await scene.send();
  const later = await scene.restart({ post: (write, { id }) => { ids.push(id); return write(); } });
  await later.select(PASSAGE);
  await later.send();
  assert.equal(ids.length, 3);
  assert.match(ids[0], /^[0-9a-f]{8}-/);
  assert.equal(new Set(ids).size, 1);
  assert.deepEqual(later.journal.list("comment").map(({ id }) => id), [ids[0]]);
  assert.deepEqual(later.drafts(), []);
});

test("a comment whose write reported a failure although the journal holds it counts as saved", async t => {
  const scene = await noteScene(t, { post: async write => { await write(); throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Written before the failure");
  await scene.send();
  assert.equal(scene.error(), "");
  assert.deepEqual(scene.drafts(), []);
  assert.deepEqual(scene.posted().map(item => item.text), ["Written before the failure"]);
});

test("a comment deleted in the journal before its send reports a failure is not offered for retry", async t => {
  const scene = await noteScene(t, { post: async (write, { id }) => { await write(); await scene.remove(id); throw new Error("offline"); } });
  (await scene.select(PASSAGE)).type("Written and taken back");
  await scene.send();
  assert.equal(scene.error(), "");
  assert.deepEqual(scene.drafts(), []);
  assert.deepEqual([scene.posted().length, scene.journal.list("comment").length], [1, 0]);
});

test("a comment that reached the journal before Obsidian closed is not offered again", async t => {
  const answer = Promise.withResolvers(), scene = await noteScene(t, { post: async write => { await write(); return answer.promise; } });
  (await scene.select(PASSAGE)).type("Saved after all");
  void scene.send();
  await scene.clock.settle();
  scene.stop();
  assert.ok(scene.stored().includes("Saved after all"));
  const later = await scene.restart();
  assert.deepEqual(later.journal.list("comment").map(({ values }) => values.text), ["Saved after all"]);
  assert.equal((await later.select(PASSAGE)).getValue(), "");
  later.stop();
  assert.equal(later.stored(), "null");
  answer.resolve();
  await later.clock.settle();
});

test("a comment that reached the journal and was deleted there since is not offered again", async t => {
  const answer = Promise.withResolvers(), scene = await noteScene(t, { post: async write => { await write(); return answer.promise; } });
  (await scene.select(PASSAGE)).type("Said, then taken back");
  void scene.send();
  await scene.clock.settle();
  scene.stop();
  assert.ok(scene.stored().includes("Said, then taken back"));
  await scene.remove(scene.journal.list("comment")[0].id);
  const later = await scene.restart();
  assert.equal(later.journal.list("comment").length, 0);
  assert.equal((await later.select(PASSAGE)).getValue(), "");
  later.stop();
  assert.equal(later.stored(), "null");
  answer.resolve();
  await later.clock.settle();
});

test("two unsent comments on one passage are offered one after the other, the newest first", async t => {
  let refuse = null;
  const scene = await noteScene(t, { post: write => (refuse ? write() : new Promise((_, reject) => { refuse = () => reject(new Error("offline")); })) });
  (await scene.select(PASSAGE)).type("The first thought");
  void scene.send();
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
});

test("a draft has one composer: opening it in a second place closes the first", async t => {
  const scene = await noteScene(t);
  (await scene.select(PASSAGE)).type("Half a thought");
  const { draft } = scene.plugin.popover.current.capture, rail = openMargin(scene, scene.view);
  await scene.select(PASSAGE);
  assert.ok(scene.plugin.popover.current === null);
  assert.ok(rail.draft.capture.draft === draft);
  assert.equal(rail.draft.editor.getValue(), "Half a thought");
  scene.plugin.commentUnsent(rail.draft.capture);
  await scene.clock.frame();
  toastAction(scene.doc).click();
  await scene.clock.settle();
  assert.ok(rail.draft === null);
  assert.equal(scene.composer().getValue(), "Half a thought");
});

test("with the real comments service a comment is saved at its passage after the note changed on disk, once, in its whole length and in its mode", async t => {
  const long = Array.from({ length: 300 }, (_, line) => `Line ${line} of the long passage.`).join("\n"), windows = raw => `\uFEFF${raw.replace(/\n/g, "\r\n")}`, plain = raw => raw;
  for (const [words, mode, encode] of [[PASSAGE, "text", plain], [long, "text", plain], [PASSAGE, "structure", plain], [PASSAGE, "text", windows]]) {
    const text = `# Plan\n\n${words}\n\nEnd.\n`, from = text.indexOf(words), to = from + words.length, name = "Notes/a.md";
    const { host, vault, disk, api, plugin } = await serviceScene(t, { [name]: encode(text) }), file = vault.getFileByPath(name);
    assert.equal(disk.text(name), encode(text));
    const { digest } = host.box.source("orbit-core/markdown/markdown.js");
    const anchor = await api.comments.capture({ path: name, expectedHash: digest(await vault.read(file)), from, to, mode });
    const capture = plugin.openDraft({ anchor, api, actor: "alice", file, passage: { text, from, to, mode } });
    const changed = `A colleague's new line\n\n${text}`;
    await vault.modify(file, encode(changed));
    assert.equal(disk.text(name), encode(changed));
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
  const later = await scene.restart({ text: `Above\n\n${NOTE}` });
  assert.equal((await later.select(PASSAGE)).getValue(), "Written here, continued in the older build");
  later.close();
  assert.equal((await later.select("First paragraph.")).getValue(), "Begun in the older build");
});
