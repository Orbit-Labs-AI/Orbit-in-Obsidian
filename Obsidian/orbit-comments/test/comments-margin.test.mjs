import { test, mock } from "node:test";
import assert from "node:assert/strict";

import { keptTexts, loadMargin, loadPlugin, railScene, topicOf, tick } from "./helpers-margin.mjs";

test("a background tab cannot consume the new-changes mark before the history button is shown", async t => {
  const { margin } = loadMargin(), scene = railScene({ settings: { marginAutoFold: true } });
  const head = "a".repeat(40), visits = [];
  const Plugin = loadPlugin({ "../../orbit-collab-core/changes": {
    lastLook: (_app, actor) => ({ actor, at: 0, head: visits.at(-1)?.[2] }),
    afterLook: change => change.afterLook,
    readHistory: async (_app, _path, { look }) => ({ look, head, changes: [{ editor: "bob", afterLook: look.head !== head }] }),
    markSeen: (_app, actor, path, _at, revision) => visits.push([actor, path, revision]),
  } });
  const plugin = Object.assign(new Plugin(), scene.plugin, {
    active: true, bubbles: new Map(), changesOf: Plugin.prototype.changesOf, changesGit: async () => null, syncReadingRails() {},
  });
  const open = async () => {
    const rail = new margin.MarginRail(plugin, scene.adapter);
    t.after(() => rail.destroy());
    rail.sync();
    await tick();
    return rail;
  };
  const close = rail => { rail.destroy(); plugin.endVisits(); };
  scene.scroller.clientWidth = 0;
  const background = await open();
  background.write(background.read());
  close(background);
  assert.deepEqual(visits, []);
  scene.scroller.clientWidth = 1400;
  scene.doc.hidden = true;
  const minimized = await open();
  minimized.write(minimized.read());
  close(minimized);
  assert.deepEqual(visits, []);
  scene.doc.hidden = false;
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

for (const way of ["pointer", "keyboard"]) test(`in a margin that stays open, changes count as seen once the ${way} brings up the history button`, () => {
  const { margin } = loadMargin(), scene = railScene({ settings: { marginAutoFold: false } }), seen = [];
  Object.assign(scene.plugin, { changesOf: () => ({ others: [{}], unseen: true }), markChangesSeen: name => seen.push(name) });
  const rail = new margin.MarginRail(scene.plugin, scene.adapter), measure = () => { while (rail.write(rail.read())); };
  rail.sync();
  measure();
  assert.deepEqual(seen, []);
  const asked = scene.state.measures;
  if (way === "pointer") rail.setHeader(true);
  else { scene.doc.activeElement = rail.changesTool; rail.header.emit("focusin"); }
  assert.ok(scene.state.measures > asked, "nothing measures the margin again");
  measure();
  assert.deepEqual(seen, ["a.md"]);
  rail.destroy();
});

test("changes read for one account are not marked as seen once another account is signed in", async () => {
  const marks = [], scene = railScene();
  const Plugin = loadPlugin({ "../../orbit-collab-core/changes": {
    lastLook: (_app, actor) => ({ actor, at: 0 }), afterLook: () => true, markSeen: (_app, actor, name) => marks.push([actor, name]),
    readHistory: async (_app, _path, { look }) => ({ look, head: "a".repeat(40), changes: [{ editor: "carol" }] }),
  } });
  let account = "alice";
  const plugin = Object.assign(new Plugin(), scene.plugin, {
    active: true, bubbles: new Map(), account: () => account, changesOf: Plugin.prototype.changesOf, changesGit: async () => null, syncReadingRails() {},
  });
  plugin.changesOf("a.md");
  await tick();
  account = "bob";
  plugin.markChangesSeen("a.md");
  assert.deepEqual(marks, []);
  account = "alice";
  plugin.markChangesSeen("a.md");
  assert.deepEqual(marks, [["alice", "a.md"]]);
});

test("The margin keeps reserve mode when reserving room makes a scrollbar appear, and asks for no endless measure", () => {
  const { margin } = loadMargin();
  const scene = railScene({ topics: [topicOf("t1")], width: 900, contentRight: 800 });
  Object.defineProperty(scene.scroller, "clientWidth", { get: () => (scene.root.classList.contains("orbit-comments-reserve") ? 888 : 900) });
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync();
  const modes = [];
  for (let frame = 0; frame < 6; frame++) modes.push(`${rail.mode || "-"}${rail.write(rail.read()) ? "*" : ""}`);
  assert.deepEqual(modes.slice(-4), ["reserve", "reserve", "reserve", "reserve"]);
  rail.destroy();
});

test("Margin notes move by a transform offset and never by top", () => {
  const { margin } = loadMargin();
  const scene = railScene({ topics: [topicOf("t1")] });
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync();
  rail.write(rail.read());
  const card = rail.cards.get("t1");
  assert.match(card.el.style.values["--orbit-comments-note-top"], /^\d+px$/);
  assert.equal(card.el.style.top, undefined);
  rail.destroy();
});

test("A margin without threads, draft or changes does not follow the text", () => {
  const { margin } = loadMargin();
  const scene = railScene({ topics: [] });
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync();
  assert.equal(rail.followsText, false);
  scene.state.topics = [topicOf("t1")];
  rail.sync();
  assert.equal(rail.followsText, true);
  rail.destroy();
});

function draftScene(posted) {
  const { margin, live } = loadMargin();
  const scene = railScene({ topics: [], posted });
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  const capture = { anchor: { kind: "range", path: "a.md", from: 3, to: 9 }, api: scene.api, actor: "alice", file: scene.state.file };
  assert.equal(rail.compose(capture, 3), true);
  const editor = live.editors.at(-1);
  editor.type("A comment worth keeping");
  return { margin, live, scene, rail, editor, draft: rail.draft };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

test("opening the sidebar moves the margin draft with its capture and text to a single popover", async t => {
  const { scene, rail, draft } = draftScene();
  t.after(() => rail.destroy());
  const opened = [];
  scene.plugin.popover = { compose: capture => opened.push(capture) };
  rail.setHandedOff(true);
  rail.setHandedOff(true);
  await tick();
  assert.equal(opened.length, 1);
  assert.ok(opened[0] === draft.capture);
  assert.equal(opened[0].draft.text, "A comment worth keeping");
  assert.ok(!rail.draft);
  rail.setHandedOff(false);
  assert.ok(!rail.draft);
});

for (const hidden of ["background tab", "hidden window"]) test(`opening the sidebar offers to reopen a draft in a ${hidden} without taking focus`, async t => {
  const { scene, rail } = draftScene();
  t.after(() => rail.destroy());
  const opened = [];
  scene.plugin.popover = { compose: capture => opened.push(capture) };
  if (hidden === "background tab") scene.scroller.clientWidth = scene.scroller.clientHeight = 0;
  else scene.doc.hidden = true;
  rail.setHandedOff(true);
  await tick();
  assert.equal(opened.length, 0);
  assert.deepEqual(keptTexts(scene.plugin), ["A comment worth keeping"]);
  assert.deepEqual(scene.plugin.unsent, ["A comment worth keeping"]);
});

test("an empty draft needs no notice when a different draft occupies the popover", async t => {
  const { scene, rail, editor } = draftScene();
  t.after(() => rail.destroy());
  scene.plugin.popover = { current: { capture: {} } };
  editor.type("  ");
  rail.setHandedOff(true);
  await tick();
  assert.deepEqual(scene.plugin.unsent, []);
  assert.deepEqual(keptTexts(scene.plugin), []);
});

test("opening the sidebar never replaces a different draft already open in the popover", async t => {
  const { scene, rail } = draftScene();
  t.after(() => rail.destroy());
  const opened = [];
  scene.plugin.popover = { current: { capture: {} }, compose: capture => opened.push(capture) };
  rail.setHandedOff(true);
  await tick();
  assert.equal(opened.length, 0);
  assert.deepEqual(scene.plugin.unsent, ["A comment worth keeping"]);
});

test("a margin comment already being sent is not offered to send a second time when the sidebar opens", async t => {
  const write = deferred();
  const { scene, rail, draft } = draftScene(() => write.promise);
  t.after(() => rail.destroy());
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

test("Sending a margin comment shows it in place at once and keeps its text until the journal holds the thread", async () => {
  const write = deferred();
  const { scene, rail, editor, draft } = draftScene(() => write.promise);
  void draft.post();
  assert.equal(draft.el.classList.contains("is-sent"), true);
  assert.equal(editor.el.hidden, true);
  assert.equal(draft.sent.hidden, false);
  assert.equal(draft.sent.classList.contains("is-pending"), true);
  assert.deepEqual(keptTexts(scene.plugin), ["A comment worth keeping"]);
  void draft.post();
  await tick();
  assert.equal(scene.plugin.posts.length, 1);
  write.resolve({ id: "new-thread" });
  await tick(); await tick();
  assert.deepEqual(keptTexts(scene.plugin), []);
  assert.equal(scene.state.provisional.id, "new-thread");
  assert.equal(rail.draft, draft);
  scene.state.topics = [topicOf("new-thread")];
  rail.sync();
  assert.equal(rail.draft, null);
  assert.ok(rail.cards.has("new-thread"));
  assert.equal(rail.cards.get("new-thread").expanded, true);
  rail.destroy();
});

test("A failed send returns to the composer with the text and the reason", async () => {
  const { rail, editor, draft, scene } = draftScene(() => Promise.reject(new Error("Identity or view changed. Recapture the passage; your text is kept.")));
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

test("A send that outlives the deadline waits for the same write instead of posting twice", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const write = deferred();
    const { rail, draft, scene } = draftScene(() => write.promise);
    void draft.post();
    await Promise.resolve();
    mock.timers.tick(15000);
    await tick();
    assert.equal(draft.sent.classList.contains("is-failed"), true);
    void draft.post();
    assert.equal(scene.plugin.posts.length, 1);
    write.resolve({ id: "late-thread" });
    await tick(); await tick();
    assert.equal(scene.state.provisional.id, "late-thread");
    assert.equal(scene.plugin.posts.length, 1);
    rail.destroy();
  } finally {
    mock.timers.reset();
  }
});

test("Arrowing through underlined text opens no thread until the caret rests on one", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const { margin } = loadMargin();
    const scene = railScene({ topics: [topicOf("t1"), topicOf("t2", { line: 3 })], settings: { marginAutoFold: true } });
    const rail = new margin.MarginRail(scene.plugin, scene.adapter);
    rail.sync(); rail.write(rail.read());
    const activated = [];
    rail.activate = id => { activated.push(id); return true; };
    rail.cursorAt("t1"); mock.timers.tick(50);
    rail.cursorAt("t2"); mock.timers.tick(50);
    rail.cursorAt(""); mock.timers.tick(500);
    assert.deepEqual(activated, []);
    rail.cursorAt("t2"); mock.timers.tick(200);
    assert.deepEqual(activated, ["t2"]);
    rail.destroy();
  } finally {
    mock.timers.reset();
  }
});

test("A burst of scroll events keeps one quiet timer and ends the scrolling state once", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const { margin } = loadMargin();
    const scene = railScene({ topics: [topicOf("t1")] });
    let timers = 0;
    const start = scene.win.setTimeout;
    scene.win.setTimeout = (fn, ms) => { timers++; return start(fn, ms); };
    const rail = new margin.MarginRail(scene.plugin, scene.adapter);
    for (let index = 0; index < 50; index++) { rail.scrolled(); mock.timers.tick(10); }
    assert.equal(rail.el.classList.contains("is-scrolling"), true);
    const during = timers;
    mock.timers.tick(700);
    assert.equal(rail.el.classList.contains("is-scrolling"), false);
    assert.ok(during <= 2, `scrolling armed ${during} timers`);
    rail.destroy();
  } finally {
    mock.timers.reset();
  }
});

test("An open draft keeps its card when its note is renamed", () => {
  const { rail, draft, scene } = draftScene(() => Promise.resolve({ id: "x" }));
  scene.state.file.path = "renamed.md"; scene.state.path = "renamed.md";
  rail.sync();
  assert.ok(rail.draft === draft);
  scene.state.file = { path: "other.md" }; scene.state.path = "other.md";
  rail.sync();
  assert.ok(rail.draft === null);
  rail.destroy();
});

test("Loading older threads marks its button busy through the kit and refuses a second press", async () => {
  const { margin } = loadMargin();
  const scene = railScene({ topics: [topicOf("t1")], settings: { showResolved: true } });
  const thaw = deferred(), inFlight = new Map();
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
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  rail.showOlder();
  assert.equal(rail.olderButton.classList.contains("is-pressed"), true);
  assert.equal(rail.olderButton.getAttribute("aria-disabled"), "true");
  rail.olderButton.emit("click");
  assert.equal(thaws, 1);
  thaw.resolve(2);
  await tick(); await tick();
  assert.equal(rail.olderButton.classList.contains("is-pressed"), false);
  assert.equal(rail.olderButton.getAttribute("aria-busy"), null);
  rail.destroy();
});

test("A comment sent from a draft that was closed meanwhile leaves no kept text behind", async () => {
  const write = deferred();
  const { rail, draft, scene } = draftScene(() => write.promise);
  void draft.post();
  await tick();
  rail.cancelDraft(false);
  write.resolve({ id: "posted-anyway" });
  await tick(); await tick();
  assert.deepEqual(keptTexts(scene.plugin), []);
  assert.deepEqual(scene.plugin.unsent, []);
  rail.destroy();
});

test("A comment that fails after its card was closed is reported with its text, before and after the deadline", async () => {
  for (const [closed, passed] of [["at once", false], ["at once", true], ["after the deadline", true]]) {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
    try {
      const write = deferred(), { rail, draft, scene } = draftScene(() => write.promise);
      void draft.post();
      await Promise.resolve();
      if (closed === "at once") rail.cancelDraft(false);
      if (passed) { mock.timers.tick(15000); await tick(); }
      if (closed !== "at once") rail.cancelDraft(false);
      assert.deepEqual(scene.plugin.unsent, [], closed);
      write.reject(new Error("offline"));
      await tick(); await tick();
      assert.deepEqual(scene.plugin.unsent, ["A comment worth keeping"], closed);
      assert.deepEqual(keptTexts(scene.plugin), ["A comment worth keeping"]);
      rail.destroy();
    } finally {
      mock.timers.reset();
    }
  }
});

test("A comment that fails while its card stands in a hidden tab is reported too, and the card keeps its text and the reason", async () => {
  for (const [boxes, reported] of [[[], ["A comment worth keeping"]], [[{}], []]]) {
    const write = deferred(), { rail, draft, editor, scene } = draftScene(() => write.promise);
    draft.el.getClientRects = () => boxes;
    void draft.post();
    write.reject(new Error("offline"));
    await tick(); await tick();
    assert.deepEqual(scene.plugin.unsent, reported);
    assert.equal(editor.getValue(), "A comment worth keeping");
    assert.equal(draft.error.hidden, false);
    rail.destroy();
  }
});

test("Notes stack by anchor without overlapping, the active note stays at its anchor, and the group never crosses the rail top", () => {
  const { margin } = loadMargin();
  const placed = margin.layoutNotes([
    { id: "a", anchor: 100, height: 60 }, { id: "b", anchor: 110, height: 40 }, { id: "c", anchor: 300, height: 30 }, { id: "doc", document: true, height: 20 },
  ], { gap: 8, top: 0 });
  assert.deepEqual(placed.map(note => [note.id, note.top]), [["doc", 0], ["a", 100], ["b", 168], ["c", 300]]);
  const active = margin.layoutNotes([{ id: "a", anchor: 20, height: 60 }, { id: "b", anchor: 30, height: 40 }], { activeId: "b", gap: 8, top: 0 });
  assert.deepEqual(active.map(note => [note.id, note.top]), [["a", 0], ["b", 68]]);
});

test("Overlapping underlines pick the innermost thread, then the earliest start, then the earliest creation", () => {
  const { margin } = loadMargin();
  assert.equal(margin.pickThread([{ id: "outer", from: 0, to: 50 }, { id: "inner", from: 10, to: 20 }]), "inner");
  assert.equal(margin.pickThread([{ id: "later", from: 12, to: 22 }, { id: "earlier", from: 10, to: 20 }]), "earlier");
  assert.equal(margin.pickThread([{ id: "new", from: 10, to: 20, created: "2026-02-01" }, { id: "old", from: 10, to: 20, created: "2026-01-01" }]), "old");
  assert.equal(margin.pickThread([]), "");
});

test("The folded margin's count chip, not the complementary landmark, says whether the margin is open", () => {
  const { margin } = loadMargin();
  const scene = railScene({ topics: [topicOf("t1")], settings: { marginAutoFold: true } });
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  assert.equal(rail.el.getAttribute("aria-expanded"), null);
  assert.equal(rail.chip.getAttribute("aria-expanded"), "false");
  rail.setOpen(true);
  assert.equal(rail.chip.getAttribute("aria-expanded"), "true");
  assert.equal(rail.el.getAttribute("aria-expanded"), null);
  rail.destroy();
});

test("A collapsed note builds no kit button until a part of it is needed", () => {
  const { margin } = loadMargin();
  const scene = railScene({ topics: [topicOf("t1"), topicOf("t2", { line: 3 })] });
  const rail = new margin.MarginRail(scene.plugin, scene.adapter);
  rail.sync(); rail.write(rail.read());
  const card = rail.cards.get("t1");
  assert.equal(card.el.querySelectorAll("button").length, 0);
  assert.equal(rail.activate("t1"), true);
  assert.equal(card.el.querySelectorAll("button").filter(button => button.dataset.action === "collapse").length, 1);
  assert.equal(rail.cards.get("t2").el.querySelectorAll("button").length, 0);
  rail.destroy();
});
