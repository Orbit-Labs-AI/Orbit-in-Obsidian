import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  commentSideView, createComment, deleteThread, draftOf, openList, openNew, openThread, replyTo, resolveThread, threads,
  type CommentKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import { ensureFile, type FileKey } from "../../../src/contracts/document.ts";
import { setDraft, type ComposerOptions, type FieldsService } from "../../../src/contracts/editor.ts";
import { views, type Draw, type Json, type Module, type Screen, type Stay } from "../../../src/kernel/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { createHarness, type HarnessOptions } from "./wired.ts";

const A = "Notes/Harbour.md", B = "Notes/Tide.md", C = "Notes/Quay.md";
const TEXTS = { [A]: "# Harbour\n\nThe fee is 40 crowns.\n", [B]: "# Tide\n\nHigh water at six.\n", [C]: "# Quay\n\nNobody has said anything here.\n" };

interface Box { readonly area: HTMLTextAreaElement; readonly options: ComposerOptions; focused: number; ended: boolean }

function boxes() {
  const all: Box[] = [];
  const fields = (() => ({
    field: () => { throw new Error("no field here"); },
    text: () => { throw new Error("no text here"); },
    show: (el: HTMLElement, { text }: { readonly text: string }) => { el.textContent = text; return { unload() {}, async update() {} }; },
    composer: (el: HTMLElement, options: ComposerOptions) => {
      const area = el.ownerDocument.createElement("textarea"), send = el.ownerDocument.createElement("button"), box: Box = { area, options, focused: 0, ended: false };
      send.textContent = options.sendLabel ?? "";
      el.append(area, send);
      all.push(box);
      return { el, field: { focus: () => { box.focused += 1; area.focus(); } }, get state() { return area.value ? "draft" : "empty"; }, unload: () => { box.ended = true; } };
    },
  })) as unknown as FieldsService;
  return { fields, all, get here() { return all.filter(({ area }) => area.isConnected); } };
}

async function side(t: TestContext, options: HarnessOptions = {}) {
  const dom = domHost(), write = boxes(), watched = new Map<Element, (seen: boolean) => void>();
  (dom.win as unknown as Record<string, unknown>)["IntersectionObserver"] = class {
    readonly #tell: (entries: readonly { readonly isIntersecting: boolean }[]) => void;
    constructor(tell: (entries: readonly { readonly isIntersecting: boolean }[]) => void) { this.#tell = tell; }
    observe(element: Element) { watched.set(element, seen => this.#tell([{ isIntersecting: seen }])); this.#tell([{ isIntersecting: true }]); }
    disconnect() {}
  };
  const h = await createHarness({ seed: 71, withAnchors: true, texts: TEXTS, ...options, drawnIn: { host: dom.host, fields: write.fields } });
  for (const [path, text] of Object.entries(TEXTS)) h.services.files.put(path, text);
  h.services.files.flush();
  await h.open();
  const { me } = h.device.orbit, ending = new AbortController();
  t.after(async () => { ending.abort(); await h.dispose(); dom.dispose(); });
  const settle = async () => { for (let i = 0; i < 8; i += 1) { await h.world.run(); dom.flushFrames(); await new Promise(done => setImmediate(done)); } };
  const keyOf = async (path: string): Promise<FileKey> => (await h.world.finish(me.call(ensureFile, { path }))).out.file;
  let draw: Draw | undefined;
  h.device.orbit.stay(me, ending.signal).items(views, items => { const found = items.find(({ id }) => id === commentSideView.id); void found?.load().then(code => { draw = code; }); });
  await settle();
  const open = async (look?: Json) => {
    const el = dom.win.document.createElement("div"), closing = new AbortController(), kept: Json[] = [], stay = h.device.orbit.stay(me, closing.signal) as Stay;
    dom.win.document.body.append(el);
    el.getBoundingClientRect = () => ({ width: 300, height: 800, top: 0, left: 800, right: 1100, bottom: 800, x: 800, y: 0, toJSON() {} });
    const screen: Screen = { el, signal: closing.signal, input: undefined, host: dom.host, title() {}, close() { throw new Error("the sidebar never closes itself"); }, pressed: () => h.device.orbit.press(), ...look !== undefined && { look }, keep: next => { kept.push(next); } };
    await draw!(screen, stay);
    await settle();
    const all = (selector: string) => [...el.querySelectorAll<HTMLElement>(selector)];
    return {
      el, kept, all,
      text: () => el.textContent ?? "",
      title: () => el.querySelector(".orbit-page-title")?.textContent ?? "",
      rows: () => all("[data-id^='thread:']").map(row => row.dataset["id"] as ThreadKey),
      row: (thread: ThreadKey) => el.querySelector<HTMLElement>(`[data-id="${thread}"]`)!,
      entries: () => all("[data-entry]").map(entry => entry.dataset["entry"] as CommentKey),
      seen: (now: boolean) => { watched.get(el)?.(now); },
      async press(label: string) {
        const button = all("button, [role='button'], a").find(one => [one.textContent?.trim(), one.getAttribute("aria-label")].includes(label));
        assert.ok(button, `no "${label}" in: ${el.textContent}`);
        button.click();
        await settle();
      },
      async key(at: HTMLElement, key: string) { at.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); await settle(); },
      async close() { closing.abort(); el.remove(); await settle(); },
    };
  };
  const say = async (on: FileKey, ...said: readonly string[]) => {
    const { thread } = (await h.world.finish(me.call(createComment, { on: { item: on }, text: said[0]! }))).out;
    for (const text of said.slice(1)) await h.world.finish(me.call(replyTo, { thread, text }));
    await settle();
    return thread;
  };
  return { ...h, me, dom, write, settle, keyOf, open, say, go: async (path: string | null) => { h.activeNote.value = path === null ? null : { path, selected: false }; await settle(); } };
}

test("the list follows the note from one to the next, and a note without comments says what to do", { tags: ["comment.side-view"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B);
  const fee = await h.say(a, "Is 40 right?", "The sheet says so"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  const view = await h.open();
  assert.deepEqual([view.title(), view.rows()], ["Harbour", [fee]]);
  assert.match(view.text(), /1 open thread/);
  assert.match(view.text(), /Is 40 right\?.*The sheet says so/s, "how it began and what was said last");
  await h.go(B);
  assert.deepEqual([view.title(), view.rows()], ["Tide", [tide]]);
  await h.go(C);
  assert.deepEqual([view.title(), view.rows()], ["Quay", []]);
  assert.match(view.text(), /No comments on this note yet/);
  assert.equal([...h.me.all(threads)].length, 2);
  assert.equal(await h.services.files.service.read(C), TEXTS[C]);
  await h.go(null);
  assert.equal(view.title(), "Quay", "something that is no note covers it, and its threads stay");
  await h.go(A);
  assert.deepEqual(view.rows(), [fee]);
});

test("a reply that is being written keeps its box and its place, whatever arrives", { tags: ["comment.side-view", "comment.drafts"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), thread = await h.say(a, "Is 40 right?");
  await h.go(A);
  const view = await h.open();
  view.row(thread).click();
  await h.settle();
  assert.equal(view.entries().length, 1);
  const [box] = h.write.here;
  assert.ok(box);
  assert.equal(box.focused, 0, "reading a thread takes the keyboard nowhere");
  box.area.focus();
  box.area.dispatchEvent(new h.dom.win.FocusEvent("focusin", { bubbles: true }));
  box.area.value = "Half a rep";
  await h.world.finish(h.me.call(replyTo, { thread, text: "The sheet says so" }));
  await h.settle();
  assert.equal(view.entries().length, 2, "what arrived is there");
  await h.world.finish(h.me.call(resolveThread, { thread }, { expect: h.me.get(threads, thread)!.$.revision }));
  await h.settle();
  assert.match(view.text(), /resolved; a reply opens it again/);
  assert.equal(h.write.here[0], box, "somebody resolved it meanwhile, and the box is still the same one");
  assert.equal(h.dom.win.document.activeElement, box.area);
  assert.equal(box.area.value, "Half a rep");
  box.area.dispatchEvent(new h.dom.win.FocusEvent("focusout", { bubbles: true }));
  await h.settle();
  assert.equal(h.write.here[0]!.options.sendLabel, "Reply and reopen", "the button says what it does once nobody writes there");
});

test("each note keeps the thread that was open in it, and the way back leads to the list", { tags: ["comment.side-view"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?"), other = await h.say(a, "Which year?"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  const view = await h.open();
  view.row(fee).click();
  await h.settle();
  await h.go(B);
  assert.deepEqual(view.rows(), [tide]);
  await h.go(A);
  assert.deepEqual(view.entries().map(entry => h.me.get(threads, fee)!.last === entry), [true]);
  await view.press("All threads on this note");
  assert.deepEqual(view.rows(), [fee, other]);
  view.row(other).click();
  await h.settle();
  await view.key(view.all("[data-entry]")[0]!, "Escape");
  assert.deepEqual(view.rows(), [fee, other]);
  await h.go(B);
  await h.go(A);
  assert.deepEqual(view.rows(), [fee, other], "one had left the thread");
});

test("a link, a mark and the command show their thread where the person can see the list, else in the dialog", { tags: ["comment.jump"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?", "The sheet says so"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  const view = await h.open(), first = [...h.me.all(threads)].find(({ thread }) => thread === fee)!;
  await h.world.finish(h.me.call(openThread, { thread: fee }));
  await h.settle();
  assert.equal(view.entries().length, 2);
  assert.equal(h.openedDialogs.length, 0);
  await h.world.finish(h.me.call(openThread, { thread: tide }));
  await h.settle();
  assert.deepEqual([view.title(), view.entries().length], ["Tide", 1]);
  assert.deepEqual(h.shownPlaces.map(({ path, quiet }) => [path, quiet]), [[B, true]], "its note comes beside it, and the keyboard stays");
  view.seen(false);
  await h.world.finish(h.me.call(openThread, { thread: fee, comment: first.last! }));
  assert.deepEqual(h.openedDialogs.map(({ id }) => id), ["comment.window"], "folded away it can't be read there");
  await view.close();
  await h.world.finish(h.me.call(openThread, { thread: fee }));
  assert.equal(h.openedDialogs.length, 2);
});

test("a new comment is written in the list that can be seen, about this note and no other", { tags: ["comment.side-view", "comment.write"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B);
  await h.go(A);
  const view = await h.open();
  assert.equal(h.write.here.length, 0, "nothing to fill in stands there before somebody wants to write");
  await view.press("Write a comment");
  const [box] = h.write.here;
  assert.deepEqual([box?.focused, box?.options.draft], [1, draftOf(h.me.me, { on: a })]);
  assert.equal(h.openedDialogs.length, 0);
  await h.world.finish(h.me.call(openNew, { on: b }));
  assert.equal(h.openedDialogs.length, 1, "another note is not the one that is shown here");
  await h.go(B);
  await h.go(A);
  assert.equal(h.write.here.length, 0);
  await h.world.finish(h.me.call(setDraft, { draft: JSON.stringify(draftOf(h.me.me, { on: a })), module: "comment", parts: [...draftOf(h.me.me, { on: a })], preview: "Half", text: "Half", sending: "k1" }));
  await h.settle();
  assert.equal(h.write.here.length, 1, "words that were not sent are found again");
});

test("resolved and deleted threads are one line each, and what a person resolves here can be taken back", { tags: ["comment.side-view", "comment.resolve"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), fee = await h.say(a, "Is 40 right?"), year = await h.say(a, "Which year?"), gone = await h.say(a, "Never mind");
  await h.world.finish(h.me.call(deleteThread, { thread: gone }, { expect: h.me.get(threads, gone)!.$.revision }));
  await h.go(A);
  const view = await h.open();
  assert.deepEqual(view.rows(), [fee, year]);
  assert.doesNotMatch(view.text(), /Never mind/, "nothing deleted stands among the threads");
  assert.match(view.text(), /Deleted 1/);
  await view.key(view.row(fee), "e");
  assert.equal(h.me.get(threads, fee)!.resolved, true);
  assert.deepEqual(view.rows(), [year]);
  assert.match(view.text(), /Resolved threads 1/);
  await view.key(view.row(year), "r");
  assert.deepEqual([h.write.here.length, h.write.here[0]?.focused], [1, 1], "R answers at once");
});

test("the command opens the sidebar with this note or with all of them, and an agent only offers it", { tags: ["comment.side-view", "comment.all-threads"] }, async t => {
  const h = await side(t), a = await h.keyOf(A), b = await h.keyOf(B), fee = await h.say(a, "Is 40 right?"), tide = await h.say(b, "Six or half past?");
  await h.go(A);
  assert.deepEqual((await h.world.finish(h.me.call(openList, { all: true }))).out, { shown: "here" });
  assert.deepEqual(h.openedDialogs.map(({ id }) => id), ["comment.side"]);
  const view = await h.open();
  assert.equal(view.title(), "All comments", "asked for before it was drawn");
  assert.deepEqual(new Set(view.rows()), new Set([fee, tide]));
  assert.match(view.text(), /Harbour.*Tide|Tide.*Harbour/s);
  await h.world.finish(h.me.call(openList, { path: B }));
  await h.settle();
  assert.deepEqual([h.shownPlaces.at(-1)?.path, view.title(), view.rows()], [B, "Tide", [tide]]);
});
