import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { drivers, requests, type RequestRow } from "../../../src/contracts/agent.ts";
import { alphainoModule, chatView, createQuestion, draftOf, listChats, NEW, nextOf, nexts, openChat, openNew, setNext, type Turn } from "../../../src/contracts/alphaino.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { answers, type KeptAnswer } from "../../../src/contracts/answer.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { drafts, fields, type BoundFields } from "../../../src/contracts/editor.ts";
import type { Handle, RequestKey } from "../../../src/contracts/mention.ts";
import { privateFiles } from "../../../src/contracts/services.ts";
import { contract, implement, offer, operation, Orbit, Refusal, shape, text, ways, writes, type Draw, type Given, type Json } from "../../../src/kernel/index.ts";
import { askedOf, exchangesOf } from "../../../src/modules/alphaino/page/exchange.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import type { Picked } from "../../../src/ui/host.ts";
import { goes, type AnyWay } from "../../../src/ui/shell/ways.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Disk, hash, random, Time, turn } from "../../kernel/store/disk.ts";

const HERE = "this-device";
let count = 0;
const turnOf = (turn: string, more: Partial<Pick<Turn, "after" | "whole" | "request">> & { readonly device?: string } = {}) =>
  ({ turn: `turn:${turn}`, after: null, whole: true, request: null, $: { made: { n: ++count, device: more.device ?? HERE } }, ...more }) as unknown as Turn;
const requestOf = (name: string, state: RequestRow["state"], more: Partial<RequestRow> = {}) => {
  const n = count += 2;
  return { request: `request:${name}`, state, session: "s", on: [], $: { made: { n: n - 1 }, last: { n, at: new Date(n * 1000).toISOString() } }, ...more } as unknown as RequestRow;
};
const keptOf = (name: string, state: KeptAnswer["state"], whole: boolean) => new Map([[`request:${name}` as RequestKey, { request: `request:${name}`, state, whole } as unknown as KeptAnswer]]);
const at = (question: Turn, answers: readonly Turn[], rows: readonly RequestRow[], kept = new Map<RequestKey, KeptAnswer>(), session = "s") => askedOf(question, answers, rows, kept, session, HERE);

test("a question says what holds for it: at work, answered, nobody asked, or asked on another device", { tags: ["alphaino.live-answer", "alphaino.follow-devices"] }, () => {
  const question = turnOf("q"), one = requestOf("one", "working"), whole = turnOf("a", { after: question.turn, request: one.request });
  assert.deepEqual(at(question, [], [one]), { shown: [{ request: one.request, under: question.turn }], working: [one.request], next: null, unasked: null });
  assert.deepEqual(at(question, [whole], [{ ...one, state: "publishing" }]).shown, [], "the answer stands in the chat, so its growing words are not shown a second time");
  assert.deepEqual(at(question, [whole], [{ ...one, state: "answered" }]), { shown: [], working: [], next: null, unasked: null });
  assert.equal(at(question, [], []).unasked, "here");
  assert.equal(at(turnOf("far", { device: "phone" }), [], []).unasked, "elsewhere");
  assert.equal(at(turnOf("far", { device: "phone" }), [whole], []).unasked, null, "the answer came with the records of the other device");
});

test("what broke off can go on from its words, what left none can be asked again, and only the newest attempt counts", { tags: ["alphaino.keep-unfinished"] }, () => {
  const question = turnOf("q"), stopped = requestOf("one", "stopped"), part = turnOf("part", { after: question.turn, request: stopped.request, whole: false });
  assert.deepEqual(at(question, [part], [stopped], keptOf("one", "placed", false)), { shown: [{ request: stopped.request, under: part.turn }], working: [], next: { how: "go-on", from: stopped.request }, unasked: null }, "below the words that it left");
  assert.deepEqual(at(question, [], [stopped]).next, { how: "again", from: stopped.request });
  assert.deepEqual(at(question, [], [requestOf("lost", "working")], new Map(), "another session").next?.how, "again", "Orbit was closed while it was at work");
  const second = requestOf("two", "working");
  assert.deepEqual(at(question, [part], [stopped, second]), { shown: [{ request: second.request, under: question.turn }], working: [second.request], next: null, unasked: null });
  assert.equal(at(question, [part, turnOf("whole", { after: question.turn, request: second.request })], [stopped, { ...second, state: "answered" }]).next, null);
  assert.equal(at(question, [], [requestOf("kept", "failed")], keptOf("kept", "kept", true)).next, null, "a finished answer that has no place yet is not asked for twice");
});

test("an answer stands below its question, and one whose question is not here stands for itself", { tags: ["alphaino.chat"] }, () => {
  const [q1, a1, a2, lost, q2] = [turnOf("q1"), turnOf("a1", { after: "turn:q1" }), turnOf("a2", { after: "turn:q1" }), turnOf("lost", { after: "turn:elsewhere" }), turnOf("q2")];
  assert.deepEqual(exchangesOf([q1!, a1!, a2!, lost!, q2!]).map(({ question, answers }) => [question.turn, ...answers.map(({ turn }) => turn)]), [["turn:q1", "turn:a1", "turn:a2"], ["turn:lost"], ["turn:q2"]]);
});

const label = { en: "Write a draft", zh: "写草稿" }, write = operation({
  id: "editor.write", feature: "editor.composer", does: "write", silent: true, agent: "asks", name: label, what: label,
  input: shape({ key: text(240), words: text(200) }), writes: [writes(drafts, { create: true })],
});
const agent = contract({ id: "agent", collections: [requests, answers], points: [drivers] }), editor = contract({ id: "editor", collections: [drafts], operations: { write } });
const boundFields: BoundFields = {
  field: () => { throw new Error("no plain field in this test"); },
  text: () => { throw new Error("no text field in this test"); },
  show: () => ({ unload() {}, async update() {} }),
  composer: parent => {
    const el = parent.ownerDocument.createElement("div");
    parent.append(el);
    return {
      field: { el, text: "", empty: true, composing: false, locked: false, kind: "plain", focus() {}, insert() {}, unload() { el.remove(); } },
      state: "empty", async send() {}, async discard() {}, changed() {}, async settle() { return {} as never; }, atWork() {}, unload() { el.remove(); },
    };
  },
};
async function open(t: TestContext, cold?: { load(): Promise<void>; picked(): Picked; text(path: string): Promise<string | null> }) {
  const opened: string[] = [], pick = random(3), disk = new Disk(), dom = domHost();
  let orbit!: Orbit, page!: Draw;
  const note = state(cold ? { path: cold.picked().path, selected: true } : null);
  const ui = {
    host: dom.host, here: dom.ground, note, notes: cold ?? { picked: () => null },
    stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), async open(what: Given, input?: unknown) { opened.push(`${what.id} ${JSON.stringify(input) ?? "without an input"}`); },
  } as unknown as Screens;
  orbit = await Orbit.open({ disk, local: new Disk(), clock: new Time(), hash: async s => hash(s), random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""), privacy: { tell() {} } }, [
    { of: agent, load: async () => ({ default: implement(agent, () => ({})) }) },
    { of: editor, load: async () => ({ default: implement(editor, () => ({ operations: { write(tx, { key, words }) { tx.create(drafts, { module: "alphaino", parts: JSON.parse(key), preview: words, text: words, picks: [] }, { key }); } } })) }) },
    ...cold ? [
      { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
      { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    ] : [],
    { of: alphainoModule, load: async () => {
      if (cold) await cold.load();
      const real = (await import("../../../src/modules/alphaino/index.ts")).default as unknown as (context: unknown, caller: unknown) => Promise<{ readonly gives: Record<string, unknown> }>;
      return { default: implement(alphainoModule, async (context, caller) => {
        const handlers = await real(context, caller);
        page = handlers.gives["alphaino.chat"] as Draw;
        return handlers as never;
      }) };
    } },
  ], { person: "ann", workspace: { kind: "solo", name: "" }, services: [offer(screens, ui), offer(fields, () => boundFields)] });
  t.after(() => { orbit.close(); dom.dispose(); });
  await orbit.caughtUp();
  if (!cold) await orbit.part("alphaino").start();
  const kept: Json[] = [];
  const show = (look?: unknown) => {
    const stop = new AbortController(), place = dom.win.document.createElement("div");
    t.after(() => stop.abort());
    dom.win.document.body.append(place);
    const screen = { el: place, signal: stop.signal, input: undefined, title() {}, close() {}, pressed: () => undefined, look, keep: (value: Json) => { kept.push(value); } };
    page(screen as never, orbit.stay(orbit.me, stop.signal) as never);
    return { stop, place, above: () => place.querySelectorAll(".orbit-page-top input").length };
  };
  return { orbit, me: orbit.me, disk, opened, dom, note, notes: ui.notes, show, kept };
}
const on = (item: string): Handle => ({ on: { to: "item", item: `task:${item}` }, seen: null, words: item, why: "here" });

for (const during of ["same note", "another note", "new selection", "closed workspace"]) {
  test("one cold Ask keeps the selected words: " + during, { tags: ["alphaino.chat", "alphaino.attach"] }, async t => {
    const loading = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const first = { path: "Harbour.md", text: "A tide rises here.", spans: [{ from: 2, to: 12 }] };
    const other = { path: "Tides.md", text: "Other passage", spans: [{ from: 0, to: 5 }] };
    let current = first;
    const { orbit, me, dom, opened, note, notes, show } = await open(t, {
      load() { loading.resolve(); return release.promise; }, picked: () => current,
      async text(path) { return [first, other].find(note => note.path === path)?.text ?? null; },
    });
    let commands: readonly AnyWay[] = [];
    const stop = me.items(ways, items => { commands = items; });
    await orbit.still();
    const command = commands.find(one => one.id === openNew.id && one.data.kind === "command");
    assert.ok(command);
    stop();
    const ask = goes({ orbit, note: first.path, notes, dialogs: [], async open() { assert.fail("no dialog"); } }, command);
    assert.ok(!(ask instanceof Refusal));
    const result = ask(undefined, dom.ground);
    await loading.promise;
    dom.clock.pass(500);
    await turn();
    const busy = () => dom.win.document.querySelector(".orbit-way-progress")?.textContent ?? "";
    const loadingText = busy();
    if (during === "closed workspace") {
      const refused = assert.rejects(result);
      dom.life.end();
      const closed = orbit.close();
      await turn();
      release.resolve();
      await Promise.all([closed, refused]);
      assert.match(loadingText, /Ask AlphainO about this/);
      assert.equal(busy(), "");
      assert.deepEqual(opened, []);
      return;
    }
    if (during === "another note") current = other;
    if (during === "new selection") current = { ...first, spans: [{ from: 13, to: 17 }] };
    note.value = { path: current.path, selected: true };
    release.resolve();
    await result;
    assert.equal(busy(), "");
    assert.deepEqual(opened, ["alphaino.chat without an input"]);
    assert.equal([...me.all(requests)].length, 0);
    const { place } = show();
    await orbit.still();
    await turn();
    dom.flushFrames();
    assert.equal(place.querySelectorAll(".orbit-chat-writing").length, 1);
    assert.deepEqual(me.get(nexts, nextOf(NEW))?.about.map(({ on, words }) => [on.to, words]), [["place", "tide rises"]]);
    assert.match(loadingText, /Ask AlphainO about this/);
  });
}

test("Ask requests a fresh selection instead of attaching the whole note when the span is uncertain", { tags: ["alphaino.attach"] }, async t => {
  const path = "Harbour.md", text = "A tide rises here.";
  const { me, opened } = await open(t, {
    async load() {}, picked: () => ({ path, text, spans: [] }), async text() { return text; },
  });
  await assert.rejects(Promise.resolve(me.call(openNew, { path })), { code: "unproven", message: /select the passage again/i });
  assert.deepEqual(opened, []);
  assert.equal(me.get(nexts, nextOf(NEW)), undefined);
  assert.equal([...me.all(requests)].length, 0);
});

test("a new chat on something keeps it on this device and opens the page without a word for the layout of the vault", { tags: ["alphaino.chat", "alphaino.attach"] }, async t => {
  const { me, opened, disk } = await open(t), kept = () => me.get(nexts, nextOf(NEW))?.about.map(({ words }) => words);
  assert.equal("input" in chatView, false);
  assert.deepEqual((await me.call(openNew, { about: [on("Mast")] })).out, { shown: "here" });
  await me.call(openNew, { about: [on("Keel")] });
  assert.deepEqual([kept(), opened], [["Keel"], ["alphaino.chat without an input", "alphaino.chat without an input"]], "nothing was written about the first one, so it makes way");
  await me.call(write, { key: JSON.stringify(draftOf(me.me, NEW)), words: "How long is it?" });
  await me.call(openNew, { about: [on("Sail"), on("Keel")] });
  assert.deepEqual(kept(), ["Keel", "Sail"], "a question that is being written keeps what it is about");
  assert.equal([...disk.data.values()].some(file => file.includes("Keel")), false, "nothing of it goes to the other devices");
});

test("a picture that was brought in for the next question isn't lost when another one begins", { tags: ["alphaino.attach"] }, async t => {
  const { me } = await open(t), files = [{ name: "keel", title: "Keel.jpg", type: "image/jpeg" }];
  await me.call(setNext, { chat: NEW, about: [on("Mast")], files });
  await me.call(openNew, { about: [on("Sail")] });
  const row = me.get(nexts, nextOf(NEW))!;
  assert.deepEqual([row.about.map(({ words }) => words), row.files], [["Mast", "Sail"], files]);
});

test("opening writes nothing and asks nobody", { tags: ["alphaino.chat"] }, async t => {
  const { me, opened } = await open(t);
  await me.call(createQuestion, { words: "What is a keel?" });
  assert.deepEqual((await me.call(openChat, {})).out, { shown: "here" });
  assert.deepEqual([opened.length, (await me.call(listChats, {})).out.chats.length, [...me.all(requests)].length], [1, 1, 0]);
});

test("a module that names a guarded service in its contract finds it outside an operation too, and no other module does", { tags: ["alphaino.follow-devices"] }, async t => {
  const found: string[] = [], named = contract({ id: "named", uses: [privateFiles] }), other = contract({ id: "other" });
  const look = (of: typeof named | typeof other) => ({ of, load: async () => ({ default: implement(of, context => { found.push(`${of.id} ${context.has(privateFiles) ? context.use(privateFiles).reach : "nothing"}`); return {}; }) }) });
  const orbit = await Orbit.open({ disk: new Disk(), local: new Disk(), clock: new Time(), hash: async s => hash(s), random: n => "a".repeat(n) }, [look(named), look(other)], {
    person: "ann", workspace: { kind: "team", name: "" }, services: [offer(privateFiles, { reach: "this-device", put: async () => "", get: async () => undefined })],
  });
  t.after(() => orbit.close());
  await orbit.caughtUp();
  await Promise.all(["named", "other"].map(id => orbit.part(id).start()));
  assert.deepEqual(found.sort(), ["named this-device", "other nothing"]);
});

test("a tab keeps the chat it shows and which of the two views stands, and a copy of it begins there", { tags: ["alphaino.chat"] }, async t => {
  const { orbit, dom, show, kept } = await open(t);
  const turn = async () => { await orbit.still(); await Promise.resolve(); dom.flushFrames(); };
  const until = async (done: () => boolean) => { for (let i = 0; i < 40 && !done(); i += 1) await turn(); assert.ok(done(), "the page never came"); };
  const first = show();
  await until(() => !!first.place.querySelector(".orbit-page-top"));
  assert.equal(first.above(), 0, "the chat itself has no field above it");
  const all = [...first.place.querySelectorAll<HTMLElement>(".orbit-page-bar button")].find(one => one.textContent === "All chats" || one.textContent === "全部对话");
  assert.ok(all, "one press leads from a chat to all of them");
  all.click();
  await until(() => first.above() === 1);
  assert.deepEqual(kept.at(-1), { chat: NEW, view: "list" });
  first.stop.abort();
  const copy = show(kept.at(-1));
  await until(() => !!copy.place.querySelector(".orbit-page-top"));
  assert.equal(copy.above(), 1, "a copy of the tab begins in the list");
});
