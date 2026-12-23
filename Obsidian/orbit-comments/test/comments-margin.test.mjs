import { test } from "node:test";
import assert from "node:assert/strict";

import { commentsHost } from "./helpers-host.mjs";
import { keptTexts, railScene, topicOf } from "./helpers-margin.mjs";

test("a background tab cannot consume the new-changes mark before the history button is shown", async t => {
  const scene = railScene(t, { settings: { marginAutoFold: true } });
  const head = "a".repeat(40), visits = [];
  Object.assign(scene.host.box.source("orbit-collab-core/changes.js"), {
    lastLook: (_app, actor) => ({ actor, at: 0, head: visits.at(-1)?.[2] }),
    afterLook: change => change.afterLook,
    readHistory: async (_app, _path, { look }) => ({ look, head, changes: [{ editor: "bob", afterLook: look.head !== head }] }),
    markSeen: (_app, actor, path, _at, revision) => visits.push([actor, path, revision]),
  });
  const Plugin = scene.host.source("plugin.js");
  const plugin = Object.assign(new Plugin(scene.host.app, { id: "orbit-comments" }), scene.plugin, {
    active: true, bubbles: new Map(), changesOf: Plugin.prototype.changesOf, changesGit: async () => null, syncReadingRails() {},
  });
  const open = async () => {
    const rail = new scene.margin.MarginRail(plugin, scene.adapter);
    scene.host.cleanup.push(() => rail.destroy());
    rail.sync();
    await scene.clock.settle();
    return rail;
  };
  const close = rail => { rail.destroy(); plugin.endVisits(); };
  scene.dom.place(scene.scroller, { width: 0 });
  const background = await open();
  background.write(background.read());
  close(background);
  assert.deepEqual(visits, []);
  scene.dom.place(scene.scroller, { width: 1400 });
  scene.dom.hide();
  const minimized = await open();
  minimized.write(minimized.read());
  close(minimized);
  assert.deepEqual(visits, []);
  scene.dom.show();
  plugin.settings.marginAutoFold = false;
  const hiddenButton = await open();
  hiddenButton.write(hiddenButton.read());
  close(hiddenButton);
  assert.deepEqual(visits, []);
  plugin.settings.marginAutoFold = true;
  const shown = await open();
  assert.equal(shown.changesUnseen, true);
  assert.deepEqual(visits, []);
  shown.write(shown.read());
  shown.sync();
  shown.write(shown.read());
  assert.equal(shown.changesUnseen, true);
  assert.deepEqual(visits, [["alice", "a.md", head]]);
  close(shown);
  assert.equal((await open()).changesUnseen, false);
});

for (const way of ["pointer", "keyboard"]) test(`in a margin that stays open, changes count as seen once the ${way} brings up the history button`, t => {
  const scene = railScene(t, { settings: { marginAutoFold: false } }), seen = [];
  Object.assign(scene.plugin, { changesOf: () => ({ others: [{}], unseen: true }), markChangesSeen: name => seen.push(name) });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter), measure = () => { while (rail.write(rail.read())); };
  rail.sync();
  measure();
  assert.deepEqual(seen, []);
  const asked = scene.state.measures;
  if (way === "pointer") rail.setHeader(true);
  else rail.changesTool.focus();
  assert.ok(scene.state.measures > asked, "nothing measures the margin again");
  measure();
  assert.deepEqual(seen, ["a.md"]);
  rail.destroy();
});

test("changes read for one account are not marked as seen once another account is signed in", async t => {
  const marks = [], scene = railScene(t);
  Object.assign(scene.host.box.source("orbit-collab-core/changes.js"), {
    lastLook: (_app, actor) => ({ actor, at: 0 }), afterLook: () => true, markSeen: (_app, actor, name) => marks.push([actor, name]),
    readHistory: async (_app, _path, { look }) => ({ look, head: "a".repeat(40), changes: [{ editor: "carol" }] }),
  });
  const Plugin = scene.host.source("plugin.js");
  let account = "alice";
  const plugin = Object.assign(new Plugin(scene.host.app, { id: "orbit-comments" }), scene.plugin, {
    active: true, bubbles: new Map(), account: () => account, changesOf: Plugin.prototype.changesOf, changesGit: async () => null, syncReadingRails() {},
  });
  plugin.changesOf("a.md");
  await scene.clock.settle();
  account = "bob";
  plugin.markChangesSeen("a.md");
  assert.deepEqual(marks, []);
  account = "alice";
  plugin.markChangesSeen("a.md");
  assert.deepEqual(marks, [["alice", "a.md"]]);
});

test("The margin keeps reserve mode when reserving room makes a scrollbar appear, and asks for no endless measure", t => {
  const scene = railScene(t, { topics: [topicOf("t1")], width: 900, contentRight: 800 });
  Object.defineProperty(scene.scroller, "clientWidth", { get: () => (scene.root.classList.contains("orbit-comments-reserve") ? 888 : 900) });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync();
  const modes = [];
  for (let frame = 0; frame < 6; frame++) modes.push(`${rail.mode || "-"}${rail.write(rail.read()) ? "*" : ""}`);
  assert.deepEqual(modes.slice(-4), ["reserve", "reserve", "reserve", "reserve"]);
  rail.destroy();
});

test("Margin notes move by a transform offset and never by top", t => {
  const scene = railScene(t, { topics: [topicOf("t1")] });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync();
  rail.write(rail.read());
  const card = rail.cards.get("t1");
  assert.match(card.el.style.getPropertyValue("--orbit-comments-note-top"), /^\d+px$/);
  assert.equal(card.el.style.top, "");
  rail.destroy();
});

test("A margin without threads, draft or changes does not follow the text", t => {
  const scene = railScene(t, { topics: [] });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync();
  assert.equal(rail.followsText, false);
  scene.state.topics = [topicOf("t1")];
  rail.sync();
  assert.equal(rail.followsText, true);
  rail.destroy();
});

function draftScene(t, posted) {
  const scene = railScene(t, { topics: [], posted });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  const capture = { anchor: { kind: "range", path: "a.md", from: 3, to: 9 }, api: scene.api, actor: "alice", file: scene.state.file };
  assert.equal(rail.compose(capture, 3), true);
  const editor = scene.editors.at(-1);
  editor.type("A comment worth keeping");
  return { scene, rail, editor, draft: rail.draft };
}

test("opening the sidebar moves the margin draft with its capture and text to a single popover", async t => {
  const { scene, rail, draft } = draftScene(t);
  scene.host.cleanup.push(() => rail.destroy());
  const opened = [];
  scene.plugin.popover = { compose: capture => opened.push(capture) };
  rail.setHandedOff(true);
  rail.setHandedOff(true);
  await scene.clock.settle();
  assert.equal(opened.length, 1);
  assert.ok(opened[0] === draft.capture);
  assert.equal(opened[0].draft.text, "A comment worth keeping");
  assert.ok(!rail.draft);
  rail.setHandedOff(false);
  assert.ok(!rail.draft);
});

for (const hidden of ["background tab", "hidden window"]) test(`opening the sidebar offers to reopen a draft in a ${hidden} without taking focus`, async t => {
  const { scene, rail } = draftScene(t);
  scene.host.cleanup.push(() => rail.destroy());
  const opened = [];
  scene.plugin.popover = { compose: capture => opened.push(capture) };
  if (hidden === "background tab") scene.dom.place(scene.scroller, { width: 0, height: 0 });
  else scene.dom.hide();
  rail.setHandedOff(true);
  await scene.clock.settle();
  assert.equal(opened.length, 0);
  assert.deepEqual(keptTexts(scene.plugin), ["A comment worth keeping"]);
  assert.deepEqual(scene.plugin.unsent, ["A comment worth keeping"]);
});

test("an empty draft needs no notice when a different draft occupies the popover", async t => {
  const { scene, rail, editor } = draftScene(t);
  scene.host.cleanup.push(() => rail.destroy());
  scene.plugin.popover = { current: { capture: {} } };
  editor.type("  ");
  rail.setHandedOff(true);
  await scene.clock.settle();
  assert.deepEqual(scene.plugin.unsent, []);
  assert.deepEqual(keptTexts(scene.plugin), []);
});

test("opening the sidebar never replaces a different draft already open in the popover", async t => {
  const { scene, rail } = draftScene(t);
  scene.host.cleanup.push(() => rail.destroy());
  const opened = [];
  scene.plugin.popover = { current: { capture: {} }, compose: capture => opened.push(capture) };
  rail.setHandedOff(true);
  await scene.clock.settle();
  assert.equal(opened.length, 0);
  assert.deepEqual(scene.plugin.unsent, ["A comment worth keeping"]);
});

test("a margin comment already being sent is not offered to send a second time when the sidebar opens", async t => {
  const write = Promise.withResolvers();
  const { scene, rail, draft } = draftScene(t, () => write.promise);
  scene.host.cleanup.push(() => rail.destroy());
  const opened = [];
  scene.plugin.popover = { compose: capture => opened.push(capture) };
  const sending = draft.post();
  rail.setHandedOff(true);
  write.resolve({ id: "saved" });
  await sending;
  assert.equal(opened.length, 0);
  assert.equal(scene.plugin.posts.length, 1);
  assert.deepEqual(keptTexts(scene.plugin), []);
});

test("Sending a margin comment shows it in place at once and keeps its text until the journal holds the thread", async t => {
  const write = Promise.withResolvers();
  const { scene, rail, editor, draft } = draftScene(t, () => write.promise);
  void draft.post();
  assert.equal(draft.el.classList.contains("is-sent"), true);
  assert.equal(editor.el.hidden, true);
  assert.equal(draft.sent.hidden, false);
  assert.equal(draft.sent.classList.contains("is-pending"), true);
  assert.deepEqual(keptTexts(scene.plugin), ["A comment worth keeping"]);
  void draft.post();
  await scene.clock.settle();
  assert.equal(scene.plugin.posts.length, 1);
  write.resolve({ id: "new-thread" });
  await scene.clock.settle();
  assert.deepEqual(keptTexts(scene.plugin), []);
  assert.equal(scene.state.provisional.id, "new-thread");
  assert.ok(rail.draft === draft);
  scene.state.topics = [topicOf("new-thread")];
  rail.sync();
  assert.ok(rail.draft === null);
  assert.ok(rail.cards.has("new-thread"));
  assert.equal(rail.cards.get("new-thread").expanded, true);
  rail.destroy();
});

test("A failed send returns to the composer with the text and the reason", async t => {
  const { rail, editor, draft, scene } = draftScene(t, () => Promise.reject(new Error("Identity or view changed. Recapture the passage; your text is kept.")));
  await draft.post();
  assert.equal(editor.el.hidden, false);
  assert.equal(draft.sent.hidden, true);
  assert.equal(draft.el.classList.contains("is-sent"), false);
  assert.equal(draft.error.hidden, false);
  assert.equal(editor.getValue(), "A comment worth keeping");
  assert.deepEqual(keptTexts(scene.plugin), ["A comment worth keeping"]);
  assert.deepEqual(scene.plugin.unsent, []);
  assert.equal(rail.draft === draft, true);
  rail.destroy();
});

test("A send that outlives the deadline waits for the same write instead of posting twice", async t => {
  const write = Promise.withResolvers();
  const { rail, draft, scene } = draftScene(t, () => write.promise);
  void draft.post();
  await Promise.resolve();
  scene.clock.advanceSync(15000);
  await scene.clock.settle();
  assert.equal(draft.sent.classList.contains("is-failed"), true);
  void draft.post();
  assert.equal(scene.plugin.posts.length, 1);
  write.resolve({ id: "late-thread" });
  await scene.clock.settle();
  assert.equal(scene.state.provisional.id, "late-thread");
  assert.equal(scene.plugin.posts.length, 1);
  rail.destroy();
});

test("Arrowing through underlined text opens no thread until the caret rests on one", t => {
  const scene = railScene(t, { topics: [topicOf("t1"), topicOf("t2", { line: 3 })], settings: { marginAutoFold: true } });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  const activated = [];
  rail.activate = id => { activated.push(id); return true; };
  rail.cursorAt("t1"); scene.clock.advanceSync(50);
  rail.cursorAt("t2"); scene.clock.advanceSync(50);
  rail.cursorAt(""); scene.clock.advanceSync(500);
  assert.deepEqual(activated, []);
  rail.cursorAt("t2"); scene.clock.advanceSync(200);
  assert.deepEqual(activated, ["t2"]);
  rail.destroy();
});

test("A burst of scroll events keeps one quiet timer and ends the scrolling state once", t => {
  const scene = railScene(t, { topics: [topicOf("t1")] });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  scene.clock.frameSync();
  const timers = t.mock.method(scene.win, "setTimeout");
  for (let index = 0; index < 50; index++) { rail.scrolled(); scene.clock.advanceSync(10); }
  assert.equal(rail.el.classList.contains("is-scrolling"), true);
  const during = timers.mock.callCount();
  scene.clock.advanceSync(700);
  assert.equal(rail.el.classList.contains("is-scrolling"), false);
  assert.ok(during <= 2, `scrolling armed ${during} timers`);
  rail.destroy();
});

test("An open draft keeps its card when its note is renamed", t => {
  const { rail, draft, scene } = draftScene(t, () => Promise.resolve({ id: "x" }));
  scene.state.file.path = "renamed.md"; scene.state.path = "renamed.md";
  rail.sync();
  assert.ok(rail.draft === draft);
  scene.state.file = { path: "other.md" }; scene.state.path = "other.md";
  rail.sync();
  assert.ok(rail.draft === null);
  rail.destroy();
});

test("Loading older threads marks its button busy through the kit and refuses a second press", async t => {
  const scene = railScene(t, { topics: [topicOf("t1")], settings: { showResolved: true } });
  const thaw = Promise.withResolvers(), inFlight = new Map();
  let thaws = 0;
  scene.plugin.coldThreads = () => 2;
  scene.plugin.thawingThreads = path => inFlight.get(path) || null;
  scene.plugin.thawThreads = path => {
    if (inFlight.has(path)) return inFlight.get(path);
    thaws++;
    const work = thaw.promise.finally(() => inFlight.delete(path));
    inFlight.set(path, work);
    return work;
  };
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  rail.showOlder();
  assert.equal(rail.olderButton.classList.contains("is-pressed"), true);
  assert.equal(rail.olderButton.getAttribute("aria-disabled"), "true");
  rail.olderButton.click();
  assert.equal(thaws, 1);
  thaw.resolve(2);
  await scene.clock.settle();
  assert.equal(rail.olderButton.classList.contains("is-pressed"), false);
  assert.equal(rail.olderButton.getAttribute("aria-busy"), null);
  rail.destroy();
});

test("Older threads that the system does not let Orbit read say so in plain words", async t => {
  const scene = railScene(t, { topics: [topicOf("t1")], settings: { showResolved: true } }), records = [];
  scene.plugin.app.orbitDiagnostics = { push: record => records.push([record.event, record.data.action]) };
  let work = null;
  Object.assign(scene.plugin, { coldThreads: () => 2, thawingThreads: () => work, thawThreads: () => (work ||= Promise.reject(Object.assign(new Error("EBUSY: resource busy or locked, open 'C:\\a.json'"), { code: "EBUSY", syscall: "open" }))) });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  rail.showOlder();
  await scene.clock.settle();
  assert.equal(rail.olderError.textContent, "没有完成（EBUSY）。详细信息已记入 Orbit 诊断。");
  assert.deepEqual([rail.olderError.hidden, records], [false, [["comments.action-failed", "older-threads"]]]);
  rail.destroy();
});

test("A comment sent from a draft that was closed meanwhile leaves no kept text behind", async t => {
  const write = Promise.withResolvers();
  const { rail, draft, scene } = draftScene(t, () => write.promise);
  void draft.post();
  await scene.clock.settle();
  rail.cancelDraft(false);
  write.resolve({ id: "posted-anyway" });
  await scene.clock.settle();
  assert.deepEqual(keptTexts(scene.plugin), []);
  assert.deepEqual(scene.plugin.unsent, []);
  rail.destroy();
});

test("A comment that fails after its card was closed is reported with its text, before and after the deadline", async t => {
  for (const [closed, passed] of [["at once", false], ["at once", true], ["after the deadline", true]]) {
    const write = Promise.withResolvers(), { rail, draft, scene } = draftScene(t, () => write.promise);
    void draft.post();
    await Promise.resolve();
    if (closed === "at once") rail.cancelDraft(false);
    if (passed) { await scene.clock.advance(15000); }
    if (closed !== "at once") rail.cancelDraft(false);
    assert.deepEqual(scene.plugin.unsent, [], closed);
    write.reject(new Error("offline"));
    await scene.clock.settle();
    assert.deepEqual(scene.plugin.unsent, ["A comment worth keeping"], closed);
    assert.deepEqual(keptTexts(scene.plugin), ["A comment worth keeping"]);
    rail.destroy();
  }
});

test("A comment that fails while its card stands in a hidden tab is reported too, and the card keeps its text and the reason", async t => {
  for (const [boxes, reported] of [[[], ["A comment worth keeping"]], [[{}], []]]) {
    const write = Promise.withResolvers(), { rail, draft, editor, scene } = draftScene(t, () => write.promise);
    if (!boxes.length) scene.root.hide();
    void draft.post();
    write.reject(new Error("offline"));
    await scene.clock.settle();
    assert.deepEqual(scene.plugin.unsent, reported);
    assert.equal(editor.getValue(), "A comment worth keeping");
    assert.equal(draft.error.hidden, false);
    rail.destroy();
  }
});

test("Notes stack by anchor without overlapping, the active note stays at its anchor, and the group never crosses the rail top", t => {
  const margin = commentsHost(t).core("margin.js");
  const placed = margin.layoutNotes([
    { id: "a", anchor: 100, height: 60 }, { id: "b", anchor: 110, height: 40 }, { id: "c", anchor: 300, height: 30 }, { id: "doc", document: true, height: 20 },
  ], { gap: 8, top: 0 });
  assert.deepEqual(placed.map(note => [note.id, note.top]), [["doc", 0], ["a", 100], ["b", 168], ["c", 300]]);
  const active = margin.layoutNotes([{ id: "a", anchor: 20, height: 60 }, { id: "b", anchor: 30, height: 40 }], { activeId: "b", gap: 8, top: 0 });
  assert.deepEqual(active.map(note => [note.id, note.top]), [["a", 0], ["b", 68]]);
});

test("Overlapping underlines pick the innermost thread, then the earliest start, then the earliest creation", t => {
  const margin = commentsHost(t).core("margin.js");
  assert.equal(margin.pickThread([{ id: "outer", from: 0, to: 50 }, { id: "inner", from: 10, to: 20 }]), "inner");
  assert.equal(margin.pickThread([{ id: "later", from: 12, to: 22 }, { id: "earlier", from: 10, to: 20 }]), "earlier");
  assert.equal(margin.pickThread([{ id: "new", from: 10, to: 20, created: "2026-02-01" }, { id: "old", from: 10, to: 20, created: "2026-01-01" }]), "old");
  assert.equal(margin.pickThread([]), "");
});

test("The folded margin's count chip, not the complementary landmark, says whether the margin is open", t => {
  const scene = railScene(t, { topics: [topicOf("t1")], settings: { marginAutoFold: true } });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  assert.equal(rail.el.getAttribute("aria-expanded"), null);
  assert.equal(rail.chip.getAttribute("aria-expanded"), "false");
  rail.setOpen(true);
  assert.equal(rail.chip.getAttribute("aria-expanded"), "true");
  assert.equal(rail.el.getAttribute("aria-expanded"), null);
  rail.destroy();
});

test("A collapsed note builds no kit button until a part of it is needed", t => {
  const scene = railScene(t, { topics: [topicOf("t1"), topicOf("t2", { line: 3 })] });
  const rail = new scene.margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  const card = rail.cards.get("t1");
  assert.equal(card.el.querySelectorAll("button").length, 0);
  assert.equal(rail.activate("t1"), true);
  assert.equal(card.el.querySelectorAll('button[data-action="collapse"]').length, 1);
  assert.equal(rail.cards.get("t2").el.querySelectorAll("button").length, 0);
  rail.destroy();
});
