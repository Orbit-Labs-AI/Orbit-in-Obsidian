import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import { anchorModule, anchors, type Anchors, type EditStep } from "../../../src/contracts/anchor.ts";
import { commentModule, createComment, deleteThread, openThread, reopenThread, replyTo, resolveThread, showResolved, threads, threadStates, type SelectionKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { documentModule, ensureFile, type FileKey } from "../../../src/contracts/document.ts";
import { editorModule, fields, noteMarks, type FieldsService, type NoteEditStep, type NoteMark, type NoteMarkHost, type NoteMarksCode } from "../../../src/contracts/editor.ts";
import { offer, switchModule, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { wireCommentModule } from "../../../src/modules/comment/wire.ts";
import { state } from "../../../src/ui/component.ts";
import { screens, type OpenNote, type Screens } from "../../../src/ui/host.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const NOTE = "Notes/Harbour.md";
const { labels } = commentModule, passage = anchorModule.labels;
const BODY = "# Harbour\n\nThe fee is 40 crowns for every boat. The pump team meets on Monday.\n\nPay 40 now and 40 later.\n\nSkippers report cargo before the northern gate opens.\n";

/** An open note as the editor's host gives it: it carries the marks through each edit by itself. */
class Pane implements NoteMarkHost {
  readonly note: string;
  readonly pane: string;
  readonly mode = "live";
  version = Symbol();
  marks: readonly NoteMark[] = [];
  sets = 0;
  readonly listeners = new Set<Parameters<NoteMarkHost["onChange"]>[0]>();
  #doc: Text;
  /** Reading view tells of a new text, not of the step to it. */
  readonly #steps: boolean;
  constructor(text: string, { note = NOTE, pane = "pane", steps = true } = {}) { this.note = note; this.pane = pane; this.#doc = Text.of(text.split("\n")); this.#steps = steps; }
  get length() { return this.#doc.length; }
  get text() { return this.#doc.toString(); }
  slice(from: number, to: number) { return this.#doc.sliceString(from, to); }
  set(marks: readonly NoteMark[], version: symbol) {
    assert.equal(version === this.version, true, "marks for a text that is gone");
    this.sets++;
    this.marks = marks;
    return true;
  }
  visible() { return [{ from: 0, to: this.length }]; }
  rectOf() { return null; }
  scrollTo() {}
  onViewport() { return () => {}; }
  onChange(listener: Parameters<NoteMarkHost["onChange"]>[0]) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  edit(...changes: readonly { readonly from: number; readonly to?: number; readonly insert?: string }[]) {
    this.change("editor", ...changes);
  }
  change(origin: "editor" | "disk", ...changes: readonly { readonly from: number; readonly to?: number; readonly insert?: string }[]) {
    const step = ChangeSet.of(changes, this.length);
    this.#doc = step.apply(this.#doc);
    this.version = Symbol();
    this.marks = this.#steps ? this.marks.map(mark => ({ ...mark, from: step.mapPos(mark.from, 1), to: step.mapPos(mark.to, -1) })).filter(mark => mark.from < mark.to) : [];
    const changed: { from: number; to: number }[] = [];
    step.iterChangedRanges((_a, _b, from, to) => changed.push({ from, to }));
    for (const listener of this.listeners) listener(changed, (this.#steps ? { origin, mapPos: (at: number, side?: number) => step.mapPos(at, side), invertedDesc: step.invertedDesc } : undefined) as NoteEditStep);
  }
  /** Key by key, before these words. */
  type(before: string, words: string) { let at = this.text.indexOf(before); for (const insert of words) this.edit({ from: at++, insert }); }
  replace(old: string, insert: string) { const from = this.text.indexOf(old); this.edit({ from, to: from + old.length, insert }); }
  get seen() { return this.marks.map(({ from, to, tone }) => `${tone}: ${this.slice(from, to)}`); }
}

async function start(t: TestContext, body = BODY, touch?: Pick<Screens, "host" | "note"> & { notes: Pick<Screens["notes"], "picked" | "selectionBox"> }) {
  const world = new World(41), open: { now: Pane[] } = { now: [] }, opened: unknown[] = [];
  const kit = createTestServices({ person: "me", clock: {
    now: () => world.now, woke: () => {}, frame: () => world.pause(1), idle: () => world.pause(1),
    wait: (ms, signal) => new Promise<void>(resolve => { const stop = world.later(ms, resolve); signal?.addEventListener("abort", () => { stop(); resolve(); }, { once: true }); }),
  } });
  kit.files.seed(NOTE, body);
  const parts: readonly Module[] = [
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: commentModule, load: async () => ({ default: wireCommentModule }) },
  ];
  const ui = (): Screens => ({
    host: touch?.host ?? {} as Screens["host"], here: {} as Screens["here"], note: touch?.note ?? state<OpenNote | null>(null), lines: () => [], pressed: () => undefined,
    again() {},
    stay: signal => device.orbit.stay(device.orbit.me, signal),
    notes: { picked: () => null, ...touch?.notes, cursor: () => null, show: async () => "shown" as const, text: async path => open.now.find(pane => pane.note === path)?.text ?? kit.files.service.read(path) },
    open: async (_, input) => { opened.push(input); },
  });
  class Wired extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, ...kit.setup({ ...base, workspace: { kind: "solo", name: "" }, services: [offer(screens, ui()), offer(fields, (() => ({})) as unknown as FieldsService)] }) };
    }
  }
  const device = new Wired(world, [...kit.modules, ...parts], "me");
  await device.open();
  await world.finish(kit.attach(device.orbit));
  for (const { of } of parts) await world.finish(device.orbit.part(of.id).start());
  await world.run();
  const { orbit } = device, { me } = orbit;
  let code: NoteMarksCode | undefined, engine!: Anchors;
  me.items(noteMarks, items => { code = items.find(item => item.id === "comment.marks")?.code; });
  const spied = new WeakSet<Anchors>(), told: { readonly text: string; readonly edits: number }[] = [];
  me.items(anchors, items => {
    const now = items[0]?.code;
    if (!now || spied.has(now)) return;
    engine = now;
    spied.add(now);
    const { see } = now;
    (now as { see: Anchors["see"] }).see = (file, text, edits?: readonly EditStep[]) => { told.push({ text, edits: edits?.length ?? 0 }); return see(file, text, edits); };
  });
  await world.run();
  assert.ok(code);
  const stops = new Set<() => void>();
  t.after(async () => { for (const stop of stops) stop(); await device.close(); await world.finish(kit.dispose()); });
  const keyOf = async () => (await world.finish(me.call(ensureFile, { path: NOTE }))).out.file as FileKey;
  return {
    world, me, orbit, opened, told, code,
    rests: () => world.run(),
    /** `taken`: the program itself does something with this press once every listener has heard of it. */
    async press(mark: NoteMark, taken = false) {
      const event = { defaultPrevented: false };
      code!.onClick!({ mark, event } as unknown as Parameters<NonNullable<NoteMarksCode["onClick"]>>[0]);
      event.defaultPrevented = taken;
      await world.run();
    },
    async pane(text = body, options: ConstructorParameters<typeof Pane>[1] = {}) {
      const pane = new Pane(text, options), stop = code!.watch(pane);
      open.now.push(pane);
      stops.add(stop);
      await world.run();
      return Object.assign(pane, { close() { stop(); stops.delete(stop); open.now = open.now.filter(one => one !== pane); } });
    },
    /** Comments on these words as they stand in this text now, the nth of several. */
    async comment(text: string, words: string, nth = 0, said = "Why?"): Promise<ThreadKey> {
      let from = text.indexOf(words);
      for (let i = 0; i < nth; i++) from = text.indexOf(words, from + 1);
      assert.ok(from >= 0);
      const file = await keyOf(), { version: since } = engine.see(file, text);
      const { thread } = (await world.finish(me.call(createComment, { on: { passages: [{ at: file, since, span: { from, to: from + words.length } }] }, text: said }))).out;
      await world.run();
      told.length = 0;
      return thread;
    },
    async save(pane: Pane) { kit.files.put(NOTE, pane.text); kit.files.flush(); await world.run(world.now); },
    async disk(text: string) { kit.files.put(NOTE, text); kit.files.flush(); await world.run(); },
    async restart() { for (const stop of stops) stop(); stops.clear(); open.now = []; },
    async turn(module: string, on: boolean) { await world.finish(me.call(switchModule, { module, on, for: "device" }, { press: orbit.press() })); await world.run(); },
  };
}

/** A window at the size of the device in the hand. */
function deviceWindow(width: number, height: number) {
  const { dom, ...rest } = domHost();
  assert.ok("resize" in dom && typeof dom.resize === "function");
  dom.resize({ width, height });
  return rest;
}

for (const [form, width, height] of [["phone", 390, 844], ["tablet", 1180, 820]] as const) {
  test(`a finger on ${form} comments on the chosen occurrence even when tapping collapses the selection`, { tags: ["comment.write", "comment.exact-selection", "comment.marks"] }, async t => {
    const { win, host, errors, dispose } = deviceWindow(width, height);
    t.after(dispose);
    const doc = win.document, note = state<OpenNote | null>({ path: NOTE, selected: false });
    const hands = state(host.hands.peek()), from = BODY.lastIndexOf("40"), to = from + 2;
    let top = 160;
    const h = await start(t, BODY, {
      host: { ...host, hands }, note,
      notes: {
        selectionBox: () => note.peek()?.selected ? { top, bottom: top + 22 } : null,
        picked: () => note.peek()?.selected ? { path: NOTE, text: BODY, spans: [{ from, to }] } : null,
      },
    });
    const pane = await h.pane();
    const select = (selected: boolean) => {
      note.value = { path: NOTE, selected };
      doc.dispatchEvent(new win.Event("selectionchange"));
    };
    select(true);
    assert.ok(!doc.querySelector("button"), "no extra desktop button");
    hands.value = { form, keyboard: "screen" };
    const down = () => new win.PointerEvent("pointerdown", { pointerType: "touch", bubbles: true, cancelable: true });
    const first = doc.querySelector("button");
    assert.deepEqual(errors.map(String), []);
    assert.ok(first, "long-press selection offers Comment without contextmenu");
    first.dispatchEvent(down());
    select(false);
    first.dispatchEvent(new win.PointerEvent("pointercancel", { bubbles: true }));
    assert.ok(!first.isConnected && !h.opened.length, "a cancelled tap releases the selection");
    select(true);
    const button = doc.querySelector("button")!;
    button.dispatchEvent(down());
    note.value = { path: "Other.md", selected: false };
    assert.ok(!button.isConnected, "a pending tap cannot move to another note");
    select(true);
    const action = doc.querySelector("button")!;
    assert.equal(action.textContent?.trim(), "Comment");
    const box = action.closest<HTMLElement>(".orbit-selection-action")!;
    assert.ok(parseFloat(box.style.top) >= height - 100, "a thumb reaches the lower corner");
    top = height - 100;
    doc.dispatchEvent(new win.Event("selectionchange"));
    const moved = parseFloat(box.style.top);
    assert.ok(moved >= height / 2 && moved + 44 <= top - 80, "dragging the handle leaves room for the native menu above the words");
    action.dispatchEvent(down());
    select(false);
    assert.ok(action.isConnected, "selection collapse before click does not remove the target");
    action.click();
    await h.rests();
    assert.deepEqual(errors.map(String), []);
    assert.equal(h.opened.length, 1);
    const { selection } = h.opened[0] as { selection?: SelectionKey };
    assert.ok(selection, "a whole-note composer is not a passage");
    await h.world.finish(h.me.call(createComment, { on: { selection }, text: "Is the second instalment due?" }));
    pane.close();
    const reopened = await h.pane();
    assert.deepEqual(reopened.seen, ["accent: 40"]);
    assert.equal(reopened.marks[0]?.from, from);
    assert.ok(!doc.querySelector("button"));
  });
}

test("a selection that fills the room leaves the Comment trigger on the side with more room, out of the words", { tags: ["comment.write", "comment.exact-selection", "comment.marks"] }, async t => {
  const { win, host, errors, dispose } = deviceWindow(390, 844);
  t.after(dispose);
  const doc = win.document, note = state<OpenNote | null>({ path: NOTE, selected: false });
  const hands = state(host.hands.peek());
  let words = { top: 130, bottom: 800 };
  await start(t, BODY, {
    host: { ...host, hands }, note,
    notes: {
      selectionBox: () => note.peek()?.selected ? words : null,
      picked: () => note.peek()?.selected ? { path: NOTE, text: BODY, spans: [{ from: BODY.lastIndexOf("40"), to: BODY.lastIndexOf("40") + 2 }] } : null,
    },
  });
  hands.value = { form: "phone", keyboard: "screen" };
  const select = (top: number, bottom: number) => {
    words = { top, bottom };
    note.value = { path: NOTE, selected: true };
    doc.dispatchEvent(new win.Event("selectionchange"));
    return parseFloat(doc.querySelector<HTMLElement>(".orbit-selection-action")!.style.top);
  };
  const above = select(130, 800);
  assert.ok(above >= 0 && above + 44 <= words.top, "words near the bottom of the room leave the trigger above them, out of the words");
  const below = select(60, 730);
  assert.ok(below >= words.bottom && below + 44 <= 844, "words near the top of the room leave the trigger below them, out of the words");
  assert.deepEqual(errors.map(String), []);
});

test("words and a block that are discussed are marked as soon as the comment is sent, and a press opens the thread", { tags: ["comment.marks"] }, async t => {
  const h = await start(t), pane = await h.pane();
  assert.deepEqual([pane.sets, pane.listeners.size, h.told.length], [0, 0, 0], "a note without comments costs nothing");
  pane.type("The fee", "x");
  await h.rests();
  assert.deepEqual([pane.sets, h.told.length], [0, 0]);
  pane.replace("xThe", "The");
  const words = await h.comment(pane.text, "40 crowns"), block = await h.comment(pane.text, "Skippers report cargo before the northern gate opens.");
  assert.deepEqual(pane.seen, ["accent: 40 crowns", "accent: Skippers report cargo before the northern gate opens."]);
  assert.deepEqual(pane.marks.map(({ kind, title }) => [kind, title]), [["inline", undefined], ["block", undefined]]);
  await h.press(pane.marks[0]!, true);
  assert.deepEqual(h.opened, [], "a press on a link that is discussed belongs to the link");
  for (const mark of pane.marks) await h.press(mark);
  assert.deepEqual(h.opened, [{ thread: words }, { thread: block }]);
});

test("while somebody types the editor carries the marks and anchor is asked once, when the typing rests", { tags: ["comment.marks"] }, async t => {
  const h = await start(t), pane = await h.pane();
  await h.comment(pane.text, "40 crowns");
  const { sets } = pane;
  pane.type("Pay 40", "Since last year: ");
  await h.world.run(h.world.now + 400);
  pane.type("later.", "in cash ");
  await h.world.run(h.world.now + 400);
  assert.deepEqual([h.told.length, pane.sets - sets, pane.seen], [0, 0, ["accent: 40 crowns"]]);
  await h.rests();
  assert.deepEqual(h.told.map(({ edits }) => edits), [0, 25], "from the text that was told last, with every edit since");
  assert.deepEqual([pane.sets - sets, pane.seen], [0, ["accent: 40 crowns"]], "nothing is drawn again that stands where it was");
  pane.replace("40 crowns", "45 crowns");
  await h.rests();
  assert.deepEqual([pane.seen, pane.marks[0]!.title], [["accent: 45 crowns"], passage.changed.zh]);
});

test("typing goes on after an autosave, also after one in the middle of a word: the mark stays on its words and stays certain", { tags: ["comment.marks", "anchor.follow-typing"] }, async t => {
  const h = await start(t), pane = await h.pane();
  await h.comment(pane.text, "40 crowns");
  await h.comment(pane.text, "40", 2);
  const marked = ["accent: 40 crowns", "accent: 40"];
  for (const word of ["Notice. ", "By the board. ", "Read on. "]) {
    pane.type("The fee", word.slice(0, 3));
    await h.save(pane);
    pane.type("The fee", word.slice(3));
    pane.type("Pay 40", word);
    assert.deepEqual(pane.seen, marked);
    await h.rests();
    assert.deepEqual(pane.seen, marked, word);
    await h.save(pane);
    await h.rests();
    assert.deepEqual(pane.seen, marked, word);
    pane.type(" now and", " (cash)");
    await h.save(pane);
    await h.world.run(h.world.now + 100);
    await h.rests();
    assert.deepEqual(pane.seen, marked, "what anchor said of the saved text before it knew the edits doesn't count");
  }
  assert.equal(pane.marks[1]!.from, pane.text.lastIndexOf("40"), "the second of two equal words is still the second");
});

test("of equal words the chosen one is certain while its surroundings stand or this pane saw every edit, and only possible after others changed the note", { tags: ["comment.marks"] }, async t => {
  const h = await start(t);
  await h.comment(BODY, "40", 2);
  const elsewhere = async (text: string) => {
    await h.disk(text);
    const next = await h.pane(text);
    next.close();
    return next;
  };
  const far = await elsewhere(BODY + "\n" + "A long word about the weather. ".repeat(10) + "\n"), near = await elsewhere(BODY.replace("every boat", "each boat"));
  assert.deepEqual([near.seen, near.marks[0]?.from], [["muted: 40"], near.text.lastIndexOf("40")]);
  assert.deepEqual(near.marks.map(({ kind, title }) => [kind, title]), [["inline", labels.perhaps.zh]], "a broken line and words say it, not the colour alone");
  assert.deepEqual(far.seen, ["muted: 40"], "the note ended close behind these words when they were read, and it doesn't any more");
  const twice = await elsewhere(near.text + "\nPay 40 now and 40 later.\n");
  assert.deepEqual([...new Set(twice.seen)], ["muted: 40"], "likeness never makes it certain");
  const pane = await elsewhere(BODY).then(({ text }) => h.pane(text));
  const last = () => pane.text.lastIndexOf("40");
  assert.deepEqual([pane.seen, pane.marks[0]!.from], [["accent: 40"], last()]);
  pane.type("Pay 40", "Please: ");
  pane.type(" now and", " (cash)");
  await h.rests();
  assert.deepEqual([pane.seen, pane.marks[0]!.from], [["accent: 40"], last()]);
  await h.save(pane);
  pane.close();
  const either = await elsewhere(pane.text.replace("every boat", "each boat"));
  assert.deepEqual([either.seen, either.marks[0]!.title], [["muted: 40", "muted: 40"], passage.alike.zh.replace("{n}", "2")], "where it could be either, both are shown and none is certain");

});

test("a small update from disk never makes a matching number certain, even while the next edit is local", { tags: ["comment.marks", "anchor.follow-typing"] }, async t => {
  const body = "# Fees\n\nFees: 40 rent, paid every May by the skipper.\n\n" + BODY;
  const h = await start(t, body), pane = await h.pane();
  await h.comment(pane.text, "40");
  await h.comment(pane.text, "cargo");
  const from = pane.text.indexOf(" rent");
  pane.change("disk", { from, insert: " food, 40" });
  await h.save(pane);
  pane.type("Skippers", "Watch: ");
  await h.rests();
  assert.equal(pane.seen.filter(word => word === "muted: 40").length, 2);
  assert.ok(pane.seen.includes("accent: cargo"));
});

test("a change from the disk replaces the whole text in one step: the passages are looked up afresh, without waiting for a pause in the typing", { tags: ["comment.marks"] }, async t => {
  const h = await start(t), pane = await h.pane();
  await h.comment(pane.text, "40 crowns");
  await h.comment(pane.text, "The pump team meets on Monday.");
  const next = "# Harbour\n\nA first paragraph from another device.\n\n" + BODY.slice(BODY.indexOf("The fee")).replace("The pump team meets on Monday.", "");
  pane.edit({ from: 0, to: pane.length, insert: next });
  assert.deepEqual(pane.marks, []);
  await h.save(pane);
  await h.world.run(h.world.now + 100);
  assert.deepEqual(h.told.map(({ edits }) => edits), [0], "such a step says nothing of where the words went");
  assert.ok(pane.seen.some(one => one.endsWith("40 crowns")), pane.seen.join());
  assert.ok(!pane.seen.some(one => one.startsWith("accent") && !one.endsWith("40 crowns")), pane.seen.join());
});

test("words that are gone leave their paragraph as a possible place, and a lost paragraph leaves no mark", { tags: ["comment.marks"] }, async t => {
  const h = await start(t);
  await h.comment(BODY, "40 crowns");
  await h.comment(BODY, "Skippers report cargo before the northern gate opens.");
  const next = BODY.replace("The fee is 40 crowns for every boat.", "The fee is waived for every boat.").replace("Skippers report cargo before the northern gate opens.\n", "");
  await h.disk(next);
  const pane = await h.pane(next);
  assert.deepEqual(pane.marks.map(({ tone, kind }) => [tone, kind]), [["muted", "inline"]]);
  assert.match(pane.seen[0]!, /The fee is waived/);
  assert.equal(pane.marks[0]!.title, passage.rewritten.zh);
});

test("the second pane on a note never spoils what the first one followed", { tags: ["comment.marks", "anchor.follow-typing"] }, async t => {
  const h = await start(t), one = await h.pane(), two = await h.pane(undefined, { pane: "two" });
  await h.comment(one.text, "40 crowns");
  await h.comment(one.text, "40", 2);
  const both = (edit: (pane: Pane) => void) => { edit(one); edit(two); };
  for (const word of ["Since May: ", "Then: "]) {
    both(pane => { pane.type("The fee", word); pane.type("for every", "in cash "); pane.type(" now and", " (cash)"); });
    await h.rests();
    for (const pane of [one, two]) assert.deepEqual([pane.seen, pane.marks[1]!.from], [["accent: 40 crowns", "accent: 40"], pane.text.lastIndexOf("40")]);
  }
  const third = await h.pane(one.text, { pane: "three" });
  assert.deepEqual(third.seen, ["accent: 40 crowns", "accent: 40"], "a pane that is opened now knows what the others are certain of");
  third.close();
  await h.save(one);
  one.type("The fee", "Now: ");
  await h.rests();
  two.edit({ from: 0, to: two.length, insert: one.text });
  await h.rests();
  one.type("The fee", "Here: ");
  await h.rests();
  assert.deepEqual([one.seen, one.marks[1]!.from], [["accent: 40 crowns", "accent: 40"], one.text.lastIndexOf("40")], "also when the other one gets the text only when it is saved");
});

test("resolved threads are marked only while the setting says so, a deleted one never", { tags: ["comment.marks", "comment.delete"] }, async t => {
  const h = await start(t), pane = await h.pane();
  const first = await h.comment(pane.text, "40 crowns"), second = await h.comment(pane.text, "pump team");
  const expect = (thread: ThreadKey) => ({ expect: h.me.get(threads, thread)!.$.revision });
  await h.world.finish(h.me.call(resolveThread, { thread: first }, expect(first)));
  await h.rests();
  assert.deepEqual(pane.seen, ["accent: pump team"]);
  const turn = async (on: boolean) => { await h.world.finish(h.me.call(updateSettings, { set: { [showResolved.id]: on }, for: "device" })); await h.rests(); };
  await turn(true);
  assert.deepEqual([pane.seen, pane.marks[0]!.title], [["resolved: 40 crowns", "accent: pump team"], threadStates.resolved.zh]);
  await turn(false);
  assert.deepEqual(pane.seen, ["accent: pump team"]);
  await h.world.finish(h.me.call(reopenThread, { thread: first }));
  await h.rests();
  assert.deepEqual(pane.seen, ["accent: 40 crowns", "accent: pump team"]);
  await h.world.finish(h.me.call(deleteThread, { thread: second }, expect(second)));
  await h.world.finish(h.me.call(resolveThread, { thread: first }, expect(first)));
  await h.rests();
  assert.deepEqual(pane.seen, []);
  await h.world.finish(h.me.call(replyTo, { thread: first, text: "Not yet" }));
  await h.rests();
  assert.deepEqual(pane.seen, ["accent: 40 crowns"], "an answer opens it again");
});

test("several threads on the same words are one mark, which says so and leads to the oldest that is open", { tags: ["comment.marks"] }, async t => {
  const h = await start(t), pane = await h.pane();
  const [first, second] = [await h.comment(pane.text, "40 crowns"), await h.comment(pane.text, "40 crowns"), await h.comment(pane.text, "crowns")];
  const press = async (nth: number) => { h.opened.length = 0; await h.press(pane.marks[nth]!); return h.opened; };
  assert.deepEqual([pane.seen, pane.marks.map(({ title }) => title)], [["accent: 40 crowns", "accent: crowns"], [labels["several-here"].zh, undefined]]);
  assert.deepEqual(await press(0), [{ thread: first }]);
  await h.world.finish(h.me.call(resolveThread, { thread: first }, { expect: h.me.get(threads, first)!.$.revision }));
  await h.rests();
  assert.deepEqual(await press(0), [{ thread: second }]);
});

test("without anchor nothing is marked, and it comes back with it", { tags: ["comment.marks"] }, async t => {
  const h = await start(t), pane = await h.pane();
  await h.comment(pane.text, "40 crowns");
  pane.type("Skippers", "Now: ");
  await h.turn("anchor", false);
  assert.deepEqual([pane.seen, pane.listeners.size], [[], 0]);
  pane.type("Skippers", "Here: ");
  await h.turn("anchor", true);
  assert.deepEqual(pane.seen, ["accent: 40 crowns"]);
  pane.close();
  assert.equal(pane.listeners.size, 0);
  pane.type("The fee", "Late: ");
  await h.rests();
});

test("a host that names no steps, as in Reading view, is asked for its text afresh", { tags: ["comment.marks"] }, async t => {
  const h = await start(t), pane = await h.pane(undefined, { steps: false });
  await h.comment(pane.text, "40 crowns");
  assert.deepEqual(pane.seen, ["accent: 40 crowns"]);
  pane.replace("# Harbour", "# The old harbour");
  await h.rests();
  assert.deepEqual([pane.seen, h.told.at(-1)!.edits], [["accent: 40 crowns"], 0]);
});
