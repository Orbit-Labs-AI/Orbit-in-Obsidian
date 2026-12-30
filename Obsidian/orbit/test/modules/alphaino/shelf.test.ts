import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { requests, stopRequest, type RequestRow } from "../../../src/contracts/agent.ts";
import {
  alphainoModule, chats, createQuestion, deleteChat, limits, NEW, nextOf, nexts, restoreChat, setNext, turns,
  type Chat, type ChatKey, type Turn, type TurnKey,
} from "../../../src/contracts/alphaino.ts";
import { anchorModule, anchors } from "../../../src/contracts/anchor.ts";
import { answers } from "../../../src/contracts/answer.ts";
import { drafts, fields } from "../../../src/contracts/editor.ts";
import { eraseLimits, pendingErases } from "../../../src/contracts/erase.ts";
import { storeInspection, storeModule } from "../../../src/contracts/store.ts";
import { showStoreDiagnostics } from "../../../src/modules/store/screen.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { listModels, modelModule } from "../../../src/contracts/model.ts";
import { privateFiles, surroundings, workers, type PrivateFiles } from "../../../src/contracts/services.ts";
import { contract, implement, offer, Orbit, undo, writes, operation, shape, key, list, text, one, type Context, type Stay } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { mount, screens, state, type Screens } from "../../../src/ui/index.ts";
import { standingOfHandle, subjectsOf } from "../../../src/modules/alphaino/page/about.ts";
import { drawAlong, inspectAttachment, MAX_FILE_BYTES } from "../../../src/modules/alphaino/page/attach.ts";
import { chatPage } from "../../../src/modules/alphaino/page/index.ts";
import { drawList, groupChats } from "../../../src/modules/alphaino/page/list.ts";
import type { Around, FileCheck } from "../../../src/modules/alphaino/page/parts.ts";
import { words } from "../../../src/modules/alphaino/page/words.ts";
import { createFakeSurroundings } from "../../kit/services/surroundings.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { domHost } from "../../ui/dom-host.ts";

const makeRequest = operation({
  id: "agent.make-request", feature: "agent.progress", does: "write", silent: true, agent: "asks",
  name: { zh: "记录请求", en: "Record request" }, what: { zh: "测试用", en: "For test" },
  input: shape({ request: key("request"), on: list(text(200), 10), state: one(["working", "answered", "stopped"]) }),
  writes: [writes(requests, { create: true, fields: ["state"] })],
});

interface ModelEntry {
  readonly model: string;
  readonly name: string;
  readonly seesPictures: boolean;
  readonly chosen: boolean;
}

async function openShelfEnv(t: TestContext, options: {
  readonly team?: boolean;
  readonly withPrivateFiles?: boolean;
  readonly models?: readonly ModelEntry[];
  readonly probe?: FileCheck;
  readonly now?: number;
  readonly withFields?: boolean;
  readonly withStore?: boolean;
} = {}) {
  const { win, ground, host, life, clock, flushFrames, dispose } = domHost();
  const baseNow = options.now ?? Date.parse("2026-12-29T12:00:00Z");
  clock.pass(baseNow);
  const pick = random(7);
  const disk = new Disk();
  const local = new Disk();
  const time = new Time();
  time.date = baseNow;
  const stored = new Map<string, Uint8Array>();
  const stoppedRequests: string[] = [];
  let modelList: readonly ModelEntry[] = options.models ?? [
    { model: "anthropic/opus", name: "Claude Opus", seesPictures: true, chosen: true },
    { model: "local/text-only", name: "Plain Text", seesPictures: false, chosen: false },
  ];

  const agentStub = contract({
    id: "agent",
    collections: [requests, answers],
    operations: { makeRequest, stopRequest },
  });
  const editorStub = contract({ id: "editor", collections: [drafts] });
  const modelStub = contract({ id: "model", uses: [workers, surroundings], operations: { listModels } });

  const privateService: PrivateFiles = {
    reach: "my-devices",
    async put(bytes) {
      const name = `pf:${hash(Buffer.from(bytes).toString("base64")).slice(0, 16)}`;
      stored.set(name, new Uint8Array(bytes));
      return name;
    },
    async get(name) {
      const bytes = stored.get(name);
      return bytes ? new Uint8Array(bytes) : undefined;
    },
  };

  let orbit!: Orbit;
  let capturedContext!: Context;
  const noteTexts = new Map<string, string>();
  const shownNotes: string[] = [];
  const ui: Screens = {
    host,
    here: ground,
    note: state(null),
    notes: {
      picked: () => null, cursor: () => null,
      text: async path => noteTexts.get(path) ?? null,
      show: async path => { shownNotes.push(path); },
    },
    stay: signal => orbit.stay(orbit.me, signal),
    pressed: () => orbit.press(),
    again() {},
    open: async () => {},
    lines: () => [],
  };

  const alphainoWrapper = {
    of: alphainoModule,
    load: async () => {
      const mod = await import("../../../src/modules/alphaino/index.ts");
      return {
        default: (context: Context, caller: Parameters<typeof mod.default>[1]) => {
          capturedContext = context;
          return mod.default(context, caller);
        },
      };
    },
  };

  const services = [
    offer(screens, ui),
    ...options.withStore ? [offer(storeInspection, {
      async health() { return { aside: [], missing: [], unwritten: 0, held: [] }; },
      logStats: () => ({ files: 0, totalBytes: 0, largestBytes: 0, limitBytes: 1_000_000, carrierKind: "none" as const }),
      collections: () => [], async legacyFolders() { return []; },
      async readReadme() { return undefined; }, async writeReadme() { assert.fail("unexpected write"); },
    })] : [],
    offer(workers, { start() { throw new Error("unused"); } }),
    offer(surroundings, createFakeSurroundings({ signal: t.signal, emit() {} }).service),
    ...(options.withPrivateFiles === false ? [] : [offer(privateFiles, privateService)]),
    ...(options.withFields ? [offer(fields, (() => ({
      composer(el: HTMLElement) {
        const area = el.ownerDocument.createElement("textarea");
        el.append(area);
        return { state: "idle", field: { empty: true, focus() {}, insert() {} }, settle: async () => "saved", atWork() {} };
      },
      show(el: HTMLElement, { text: words }: { text: string }) { el.textContent = words; return { update(next: string) { el.textContent = next; } }; },
    })) as never)] : []),
  ];

  orbit = await Orbit.open(
    {
      disk,
      local,
      clock: time,
      hash: async s => hash(s),
      random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""),
      privacy: { tell() {} },
    },
    [
      {
        of: agentStub,
        load: async () => ({
          default: implement(agentStub, () => ({
            operations: {
              makeRequest(tx, { request, on, state: st }) {
                if (tx.get(requests, request)) tx.change(requests, request, { state: st });
                else tx.create(requests, { state: st, on: on as readonly never[], digest: "", session: "s", until: "2099-01-01T00:00:00Z", run: null }, { key: request });
              },
              stopRequest(tx, { request }) {
                stoppedRequests.push(request);
                if (tx.get(requests, request)) tx.change(requests, request, { state: "stopped" });
              },
            },
          })),
        }),
      },
      { of: editorStub, load: async () => ({ default: implement(editorStub, () => ({})) }) },
      {
        of: modelStub,
        load: async () => ({
          default: implement(modelStub, () => ({
            operations: {
              listModels() {
                return {
                  models: modelList.map(m => ({
                    model: m.model, name: m.name, provider: "test", providerName: "Test",
                    levels: ["medium"], seesPictures: m.seesPictures, window: 100_000, longest: 8_000,
                    price: { read: 0, written: 0 }, dearest: { read: 0, written: 0 }, chosen: m.chosen, blocked: null,
                  })),
                  blocked: null,
                };
              },
            },
          })),
        }),
      },
      ...(options.withStore ? [{ of: storeModule, load: () => import("../../../src/modules/store/index.ts") }] : []),
      alphainoWrapper,
    ],
    { person: "ann", workspace: { kind: options.team ? "team" : "solo", name: "" }, environment: { device: "computer" }, services },
  );
  t.after(async () => { dispose(); await orbit.close(); });
  await orbit.caughtUp();
  await Promise.all(["alphaino", "model", "agent"].map(id => orbit.part(id).start()));

  const wait = async (ms = 20) => {
    for (let i = 0; i < 4; i += 1) {
      await new Promise(done => setTimeout(done, ms));
      flushFrames();
    }
  };

  return {
    win, ground, host, life, clock, time, orbit, me: orbit.me, context: capturedContext,
    ui, stored, stoppedRequests, noteTexts, shownNotes, flushFrames, wait,
    setModels(next: readonly ModelEntry[]) { modelList = next; },
  };
}

test("team chat rows show the member and shared audience without private rename or deletion controls", { tags: ["alphaino.chat-list"] }, async t => {
  const env = await openShelfEnv(t, { team: true });
  const { me, win, host, ui, context, wait } = env;
  const { out } = await me.call(createQuestion, { words: "Mooring fees", share: "review" });
  const box = win.document.createElement("div"), stay = orbitStay(env, t);
  win.document.body.append(box);
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface =>
    drawList({ context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) }, () => {}).draw);
  t.after(() => mounted.end());
  await wait();
  assert.match(box.textContent!, /Team.*ann.*Mooring fees/);
  assert.doesNotMatch(box.textContent!, /Delete chat|Rename/);
  assert.equal(me.get(chats, out.chat)?.member, "ann");
});

test("chats group into Now, Today, Earlier and Deleted, and match letters and Pinyin", { tags: ["alphaino.chat-list"] }, async t => {
  const env = await openShelfEnv(t);
  const { me, time, context, ui, host, win, wait } = env;

  time.date = Date.parse("2026-12-27T09:00:00Z");
  const older = (await me.call(createQuestion, { words: "港口费用说明" })).out;
  time.date = Date.parse("2026-12-29T08:00:00Z");
  const today = (await me.call(createQuestion, { words: "Harbour tide notes" })).out;
  time.date = Date.parse("2026-12-29T10:00:00Z");
  const working = (await me.call(createQuestion, { words: "潮汐时刻表" })).out;
  await me.call(makeRequest, { request: "request:work1", on: [working.turn], state: "working" });
  time.date = Date.parse("2026-12-29T11:00:00Z");
  const removed = (await me.call(createQuestion, { words: "Old harbour draft" })).out;
  await me.call(deleteChat, { chat: removed.chat }, { expect: me.get(chats, removed.chat)!.$.revision });

  const grouped = groupChats(
    [...me.all(chats)].filter(c => c.$.private),
    [...context.deletedOf(chats)].filter(c => c.$.private),
    [...me.all(turns)].filter(row => row.$.private),
    [...me.all(requests)],
    Date.parse("2026-12-29T12:00:00Z"),
  );
  assert.deepEqual(
    grouped.map(row => [row.chat, row.group]),
    [
      [working.chat, "now"],
      [today.chat, "today"],
      [older.chat, "earlier"],
      [removed.chat, "deleted"],
    ],
  );

  const opened: (ChatKey | null)[] = [];
  const box = win.document.createElement("div");
  win.document.body.append(box);
  const stay = orbitStay(env, t);
  let findState!: { value: { value: string } };
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    const listed = drawList(around, chat => { opened.push(chat); });
    findState = listed.find;
    return listed.draw;
  });
  t.after(() => mounted.end());
  await wait();

  assert.match(box.textContent!, /潮汐时刻表/);
  assert.match(box.textContent!, /Harbour tide notes/);
  assert.match(box.textContent!, /港口费用说明/);

  findState.value.value = "gkfy";
  await wait();
  assert.match(box.textContent!, /港口费用说明/, "Pinyin initials find Chinese chat titles");
  assert.doesNotMatch(box.textContent!, /Harbour tide notes/);

  findState.value.value = "gangkou";
  await wait();
  assert.match(box.textContent!, /港口费用说明/, "Full Pinyin finds Chinese chat titles");

  findState.value.value = "tide";
  await wait();
  assert.match(box.textContent!, /Harbour tide notes/);
  assert.doesNotMatch(box.textContent!, /港口费用说明/);

  findState.value.value = "zzzznohit";
  await wait();
  assert.match(box.textContent!, /No chat matches/);
});

function orbitStay(env: Awaited<ReturnType<typeof openShelfEnv>>, t: TestContext): Stay {
  const ctl = new AbortController();
  t.after(() => ctl.abort());
  return env.orbit.stay(env.me, ctl.signal);
}

test("deleting a chat from the list offers Undo, a reviewed erasure schedule, cancellation and Restore", { tags: ["alphaino.chat-list", "store.erase-private"] }, async t => {
  const env = await openShelfEnv(t, { withStore: true });
  const { me, context, ui, host, win, wait } = env;
  const { chat } = (await me.call(createQuestion, { words: "Harbour charter" })).out;
  await me.call(createQuestion, { chat, words: "Second question" });

  const box = win.document.createElement("div");
  win.document.body.append(box);
  const stay = orbitStay(env, t);
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    return drawList(around, () => {}).draw;
  });
  t.after(() => mounted.end());
  await wait();

  const moreBtn = box.querySelector<HTMLButtonElement>(".orbit-list-actions button");
  assert.ok(moreBtn, "row actions trigger exists");
  moreBtn.click();
  await wait();

  const deleteItem = [...win.document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find(el => /Delete chat/i.test(el.textContent ?? ""));
  assert.ok(deleteItem, "Delete chat action is in the row menu");
  deleteItem.click();
  await wait(40);

  assert.equal(win.document.querySelector("[role=alertdialog]"), null, "no confirmation dialog for undoable deletion");
  assert.equal(me.get(chats, chat), undefined, "chat is deleted immediately");
  assert.ok([...context.deletedOf(chats)].some(row => row.chat === chat), "chat stands in deleted records");

  const undoBtn = [...win.document.querySelectorAll<HTMLButtonElement>("button")].find(el => /^Undo$/i.test(el.textContent?.trim() ?? ""));
  assert.ok(undoBtn, "Undo button stands in the quiet toast");
  undoBtn.click();
  await wait(40);

  assert.ok(me.get(chats, chat), "Undo brings the chat back through ops.undo");
  assert.equal([...me.all(turns)].filter(row => row.chat === chat).length, 2, "all turns of the chat return");

  await me.call(deleteChat, { chat }, { expect: me.get(chats, chat)!.$.revision });
  await wait(40);
  const deletedGroup = [...box.querySelectorAll<HTMLElement>("[role=row]")].find(el => /Deleted/i.test(el.textContent ?? ""));
  assert.ok(deletedGroup, "Deleted group is shown");
  assert.ok(deletedGroup.querySelector(".orbit-stem-fold"), "Deleted group fold toggle exists");
  assert.equal(deletedGroup.getAttribute("aria-expanded"), "true", "Deleted opens as the only populated group");
  const restoreBtn = [...box.querySelectorAll<HTMLButtonElement>(".orbit-list-actions button")].find(el => el.textContent?.trim() === "Restore");
  assert.ok(restoreBtn, "Restore action is shown on deleted chat row");
  const button = (text: string) => {
    const found = [...win.document.querySelectorAll("button")].find(el => el.textContent?.trim() === text);
    assert.ok(found, text + ": " + win.document.body.textContent);
    return found;
  };
  const tickets = () => [...me.all(pendingErases)];
  const gone = context.deleted(chats, chat)!;
  const before = stay.now();
  button("Schedule erasure…").click();
  await wait();
  const dialog = win.document.querySelector('[role="alertdialog"]')?.textContent ?? "";
  assert.match(dialog, /Harbour charter/);
  assert.match(dialog, /Chat message/);
  assert.match(dialog, /1 hour/);
  assert.match(dialog, /cannot be undone/);
  assert.doesNotMatch(dialog, /turn:/);
  assert.equal(tickets().length, 0);
  button("Schedule erasure").click();
  await wait();
  const row = tickets()[0]!;
  assert.ok(row, win.document.body.textContent ?? "");
  assert.deepEqual(row.deleteActs, [gone.$.last.act]);
  assert.equal(row.targets.length, 3);
  assert.deepEqual(row.targets[0], { of: chats.id, key: chat, revision: gone.$.revision });
  assert.equal(Date.parse(row.eraseAt), before + eraseLimits.defaultGraceMs);
  const el = win.document.createElement("div");
  win.document.body.append(el);
  showStoreDiagnostics({ el, host, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay);
  await wait();
  assert.match(el.textContent ?? "", /Harbour charter/);
  button("Cancel erasure").click();
  await wait();
  assert.equal(tickets().length, 1);
  button("Stop erasure").click();
  await wait();
  assert.equal(tickets().length, 0);
  assert.ok(context.deleted(chats, chat), "canceling leaves the deleted chat intact");
  assert.doesNotMatch(el.textContent ?? "", /Harbour charter/);
  restoreBtn.click();
  await wait(40);
  assert.ok(me.get(chats, chat), "Restore brings the deleted chat back");
  assert.equal([...me.all(turns)].filter(row => row.chat === chat).length, 2, "Restore brings both turns back");
});

test("pictures come in by button, drop and paste, survive a kill, and blind models say so before Send", { tags: ["alphaino.attach"] }, async t => {
  const env = await openShelfEnv(t, { withPrivateFiles: true });
  const { me, context, ui, host, win, stored, wait } = env;
  const chatSig = state<ChatKey | null>(null);
  const modelSig = state<string | null>("anthropic/opus");
  const box = win.document.createElement("div");
  const composer = win.document.createElement("div");
  win.document.body.append(box, composer);
  const stay = orbitStay(env, t);

  let alongHandle!: ReturnType<typeof drawAlong>;
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    alongHandle = drawAlong(around, chatSig, modelSig);
    alongHandle.hear(composer, surface.life);
    return () => [alongHandle.clip(), alongHandle.chips([])];
  });
  await wait();

  const makeFile = (name: string, type: string, data: Uint8Array<ArrayBuffer>) => {
    const file = new win.File([data], name, { type });
    if (typeof file.arrayBuffer !== "function") {
      Object.defineProperty(file, "arrayBuffer", { value: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });
    }
    return file;
  };

  // 1. Button (file input)
  const png1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const input = box.querySelector<HTMLInputElement>("input[type=file]");
  assert.ok(input, "file input exists for Attach button");
  Object.defineProperty(input, "files", { value: [makeFile("harbour.png", "image/png", png1)], configurable: true });
  input.dispatchEvent(new win.Event("change", { bubbles: true }));
  await wait(40);

  // 2. Drop
  const png2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]);
  const dropEvent = new win.Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
  dropEvent.dataTransfer = { files: [makeFile("tide.png", "image/png", png2)] };
  composer.dispatchEvent(dropEvent);
  await wait(40);
  assert.equal(dropEvent.defaultPrevented, true, "drop with files is handled by chat attach");

  // 3. Paste
  const png3 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 8, 9]);
  const pasteEvent = new win.Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData?: unknown };
  pasteEvent.clipboardData = { files: [makeFile("boat.png", "image/png", png3)] };
  composer.dispatchEvent(pasteEvent);
  await wait(40);
  assert.equal(pasteEvent.defaultPrevented, true, "paste with image is handled by chat attach");

  assert.deepEqual(alongHandle.now.peek().files.map(f => f.title), ["harbour.png", "tide.png", "boat.png"]);
  assert.equal(stored.size, 3, "each picture was stored in privateFiles");
  assert.equal(alongHandle.sendable.peek().files.length, 3, "vision model sends all pictures");

  // Blind model warning before Send
  modelSig.value = "local/text-only";
  await wait(40);
  for (const file of alongHandle.now.peek().files) {
    const label = [...box.querySelectorAll(".orbit-chip")].find(chip => chip.textContent?.includes(file.title));
    assert.match(label?.closest(".orbit-sentence-pattern")?.textContent ?? "", /Not sent because Plain Text can’t read images\./, file.title);
  }
  assert.equal(alongHandle.sendable.peek().files.length, 0, "blind model excludes pictures from sendable files");
  assert.equal(alongHandle.now.peek().files.length, 3, "pictures stay kept if user switches back to a vision model");

  // Kill & remount (same kernel store + privateFiles): pictures survive!
  mounted.end();
  const box2 = win.document.createElement("div");
  win.document.body.append(box2);
  let alongAfter!: ReturnType<typeof drawAlong>;
  modelSig.value = "anthropic/opus";
  const mounted2 = mount(host, { el: box2, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    alongAfter = drawAlong(around, chatSig, modelSig);
    return () => [alongAfter.clip(), alongAfter.chips([])];
  });
  t.after(() => mounted2.end());
  await wait(40);
  assert.deepEqual(alongAfter.now.peek().files.map(f => f.title), ["harbour.png", "tide.png", "boat.png"]);
  assert.match(box2.textContent!, /harbour.png/);
  for (const file of alongAfter.now.peek().files) {
    assert.ok(stored.has(file.name), "private file bytes survive restart");
  }
});

test("scan, locked, too large and unreadable files each say so before Send and are not sent", { tags: ["alphaino.attach"] }, async t => {
  const lockedPdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF");
  const scanPdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj << /Type /XObject /Subtype /Image >> endobj\n%%EOF");
  const textPdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj << /Font << /F1 2 0 R >> >> stream\nBT (Hello) Tj ET\nendstream\n%%EOF");
  const lockedDocx = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);

  assert.equal(inspectAttachment("secret.pdf", "application/pdf", lockedPdf, lockedPdf.length), "locked");
  assert.equal(inspectAttachment("scan.pdf", "application/pdf", scanPdf, scanPdf.length), "no-text");
  assert.equal(inspectAttachment("secret.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", lockedDocx, lockedDocx.length), "locked");
  assert.equal(inspectAttachment("huge.pdf", "application/pdf", new Uint8Array(4), MAX_FILE_BYTES + 1), "too-large");
  assert.equal(inspectAttachment("notes.pdf", "application/pdf", textPdf, textPdf.length), "ok");

  // Without privateFiles / excerpt reader: chip says file can't be read yet and is not sent
  const env = await openShelfEnv(t, { withPrivateFiles: false });
  const { context, ui, host, win, wait } = env;
  const chatSig = state<ChatKey | null>(null);
  const modelSig = state<string | null>("anthropic/opus");
  const box = win.document.createElement("div");
  const composer = win.document.createElement("div");
  win.document.body.append(box, composer);
  const stay = orbitStay(env, t);

  let alongHandle!: ReturnType<typeof drawAlong>;
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    alongHandle = drawAlong(around, chatSig, modelSig);
    alongHandle.hear(composer, surface.life);
    return () => [alongHandle.clip(), alongHandle.chips([])];
  });
  t.after(() => mounted.end());
  await wait();

  const drop = (name: string, type: string, data: Uint8Array, size = data.length) => {
    const file = { name, type, size, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
    const ev = new win.Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
    ev.dataTransfer = { files: [file] };
    composer.dispatchEvent(ev);
  };

  drop("scan.pdf", "application/pdf", scanPdf);
  drop("locked.pdf", "application/pdf", lockedPdf);
  drop("huge.png", "image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]), MAX_FILE_BYTES + 1);
  drop("plain.pdf", "application/pdf", textPdf);
  await wait(40);

  assert.match(box.textContent!, /scan/i, "scan PDF says so before Send");
  const item = (name: string) => [...box.querySelectorAll(".orbit-chip")].find(chip => chip.textContent?.includes(name))?.closest(".orbit-sentence-pattern")?.textContent ?? "";
  assert.match(item("locked.pdf"), /locked with a password/i);
  assert.match(item("scan.pdf"), /scan and will not be sent/i);
  assert.match(item("huge.png"), /too large/i);
  assert.doesNotMatch(item("locked.pdf"), /too large|scan and will not be sent/i);
  assert.match(box.textContent!, /too large/i, "too large file says so before Send");
  assert.match(box.textContent!, /can’t be read yet/i, "without reader/privateFiles, readable PDF says it cannot be read yet");
  assert.equal(alongHandle.sendable.peek().files.length, 0, "none of the rejected or unread files are sent");
});

test("passage standing uses anchor labels when unchanged, changed, gone or missing", { tags: ["alphaino.attach"] }, () => {
  const original = "The harbour council sets the annual mooring fee according to the spring tide and the length of the wooden hull.";
  const note = `# Harbour\n\n${original}\n\nTwelve boats lie here.\n`;
  const tree = parse(note);
  const block = tree.roots[1]!;
  const place = placeOf(tree, "file:harbour", spotOf([block]));
  const handle: Handle = { on: { to: "place", place }, seen: "v1", words: original, why: "here" };

  assert.deepEqual(standingOfHandle(handle, "here", note), { says: null, lost: false });

  const edited = "# Harbour\n\nThe harbour council sets the annual mooring fee according to the winter tide and the length of the wooden hull.\n\nTwelve boats lie here.\n";
  const changedStanding = standingOfHandle(handle, "here", edited);
  assert.deepEqual(changedStanding, { says: [anchorModule.labels.changed.zh, anchorModule.labels.changed.en], lost: false });

  const removed = "# Harbour\n\nCompletely different paragraph about weather.\n";
  const goneStanding = standingOfHandle(handle, "here", removed);
  assert.deepEqual(goneStanding, { says: [anchorModule.labels.gone.zh, anchorModule.labels.gone.en], lost: true });

  assert.deepEqual(standingOfHandle(handle, "deleted", null), { says: [anchorModule.labels.deleted.zh, anchorModule.labels.deleted.en], lost: true });
  assert.deepEqual(standingOfHandle(handle, "on-its-way", null), { says: [anchorModule.labels["on-its-way"].zh, anchorModule.labels["on-its-way"].en], lost: true });
  assert.deepEqual(standingOfHandle(handle, "unknown", null), { says: [anchorModule.labels.unknown.zh, anchorModule.labels.unknown.en], lost: true });
});

test("deleting a working chat refuses with at-work toast and Stop button, then succeeds once stopped", { tags: ["alphaino.chat-list"] }, async t => {
  const env = await openShelfEnv(t);
  const { me, context, ui, host, win, stoppedRequests, wait } = env;
  const { chat, turn } = (await me.call(createQuestion, { words: "Active harbour query" })).out;
  await me.call(makeRequest, { request: "request:busy1", on: [turn], state: "working" });

  const box = win.document.createElement("div");
  win.document.body.append(box);
  const stay = orbitStay(env, t);
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    return drawList(around, () => {}).draw;
  });
  t.after(() => mounted.end());
  await wait();

  const moreBtn = box.querySelector<HTMLButtonElement>(".orbit-list-actions button");
  assert.ok(moreBtn);
  moreBtn.click();
  await wait();
  const deleteItem = [...win.document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find(el => /Delete chat/i.test(el.textContent ?? ""));
  assert.ok(deleteItem);
  deleteItem.click();
  await wait(40);

  assert.ok(me.get(chats, chat), "working chat is not deleted while at work");
  const stopBtn = [...win.document.querySelectorAll<HTMLButtonElement>("button")].find(el => /^Stop$/i.test(el.textContent?.trim() ?? ""));
  assert.ok(stopBtn, "at-work refusal toast offers Stop");
  stopBtn.click();
  await wait(40);
  assert.deepEqual(stoppedRequests, ["request:busy1"]);

  const moreBtn2 = box.querySelector<HTMLButtonElement>(".orbit-list-actions button");
  assert.ok(moreBtn2);
  moreBtn2.click();
  await wait();
  const deleteItem2 = [...win.document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find(el => /Delete chat/i.test(el.textContent ?? ""));
  assert.ok(deleteItem2);
  deleteItem2.click();
  await wait(40);
  assert.equal(me.get(chats, chat), undefined, "chat deletes cleanly once active request is stopped");
});

test("renaming a chat from the list row menu updates the title and search index", { tags: ["alphaino.chat-list"] }, async t => {
  const env = await openShelfEnv(t);
  const { me, context, ui, host, win, wait } = env;
  const { chat } = (await me.call(createQuestion, { words: "Original chat title" })).out;

  const box = win.document.createElement("div");
  win.document.body.append(box);
  const stay = orbitStay(env, t);
  let findState!: { value: { value: string } };
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    const listed = drawList(around, () => {});
    findState = listed.find;
    return listed.draw;
  });
  t.after(() => mounted.end());
  await wait();

  const moreBtn = box.querySelector<HTMLButtonElement>(".orbit-list-actions button");
  assert.ok(moreBtn);
  moreBtn.click();
  await wait();
  const renameItem = [...win.document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find(el => /^Rename$/i.test(el.textContent?.trim() ?? ""));
  assert.ok(renameItem, "Rename action stands in row menu");
  renameItem.click();
  await wait(40);

  const dialog = win.document.querySelector<HTMLElement>("[role=dialog]");
  assert.ok(dialog, "rename dialog opens");
  const input = dialog.querySelector<HTMLInputElement>("input");
  assert.ok(input);
  input.value = "潮汐记录";
  input.dispatchEvent(new win.Event("input", { bubbles: true }));
  await wait();
  const saveBtn = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(el => /^Rename$/i.test(el.textContent?.trim() ?? ""));
  assert.ok(saveBtn);
  saveBtn.click();
  await wait(40);

  assert.equal(me.get(chats, chat)?.title, "潮汐记录");
  findState.value.value = "cxjl";
  await wait();
  assert.match(box.textContent!, /潮汐记录/, "renamed title is immediately searchable by Pinyin initials");
});

test("vault attachment probe filters unreadable handles out of sendable and shows warnings before Send", { tags: ["alphaino.attach"] }, async t => {
  const env = await openShelfEnv(t, { withPrivateFiles: true });
  const { me, context, ui, host, win, wait } = env;
  const verdicts: Record<string, "ok" | "no-text" | "locked" | "too-large"> = {
    "file:scan": "no-text",
    "file:locked": "locked",
    "file:huge": "too-large",
    "file:good": "ok",
  };
  const paths: Record<string, string> = {
    "file:scan": "Docs/scan.pdf",
    "file:locked": "Docs/secret.pdf",
    "file:huge": "Docs/archive.pdf",
    "file:good": "Docs/report.pdf",
  };
  const handles: Handle[] = (Object.keys(verdicts) as (`file:${string}`)[]).map(file => ({
    on: { to: "file", file }, seen: null, words: null, why: "chosen",
  }));
  await me.call(setNext, { chat: NEW, about: handles, files: [], model: null, thinking: null });

  const chatSig = state<ChatKey | null>(null);
  const modelSig = state<string | null>("anthropic/opus");
  const box = win.document.createElement("div");
  win.document.body.append(box);
  const stay = orbitStay(env, t);
  const baseSubjects = subjectsOf(context, () => ui);
  const subjects = {
    ...baseSubjects,
    pathOf: (handle: Handle) => handle.on.to === "file" ? paths[handle.on.file] ?? null : null,
    nameOf: (handle: Handle) => {
      const p = handle.on.to === "file" ? paths[handle.on.file] : null;
      const name = p ? p.slice(p.lastIndexOf("/") + 1) : "file";
      return [`“${name}”`, `“${name}”`] as const;
    },
  };
  const probe: FileCheck = async file => verdicts[file] ?? "unavailable";

  let alongHandle!: ReturnType<typeof drawAlong>;
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects, probe };
    alongHandle = drawAlong(around, chatSig, modelSig);
    return () => [alongHandle.clip(), alongHandle.chips([])];
  });
  t.after(() => mounted.end());
  await wait(40);

  assert.deepEqual(alongHandle.sendable.peek().about.map(h => h.on.to === "file" ? h.on.file : ""), ["file:good"]);
  assert.match(box.textContent!, /scan.pdf.*scan/i);
  assert.match(box.textContent!, /secret.pdf.*locked with a password/i);
  assert.match(box.textContent!, /archive.pdf.*too large/i);
});

test("exceeding limits.along attachments shows attachLimit warning and rejects excess files", { tags: ["alphaino.attach"] }, async t => {
  const env = await openShelfEnv(t, { withPrivateFiles: true });
  const { context, ui, host, win, wait } = env;
  const chatSig = state<ChatKey | null>(null);
  const modelSig = state<string | null>("anthropic/opus");
  const box = win.document.createElement("div");
  const composer = win.document.createElement("div");
  win.document.body.append(box, composer);
  const stay = orbitStay(env, t);

  let alongHandle!: ReturnType<typeof drawAlong>;
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    alongHandle = drawAlong(around, chatSig, modelSig);
    alongHandle.hear(composer, surface.life);
    return () => [alongHandle.clip(), alongHandle.chips([])];
  });
  t.after(() => mounted.end());
  await wait();

  const files = Array.from({ length: limits.along + 2 }, (_, idx) => {
    const data = new Uint8Array([0x89, 0x50, 0x4e, 0x47, idx + 1]);
    return { name: `pic-${idx + 1}.png`, type: "image/png", size: data.length, arrayBuffer: async () => data.buffer };
  });
  const ev = new win.Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
  ev.dataTransfer = { files };
  composer.dispatchEvent(ev);
  await wait(60);

  assert.equal(alongHandle.now.peek().files.length, limits.along);
  assert.match(box.textContent!, new RegExp(`At most ${limits.along} files can go along at once`));
});

test("concurrent button, drop and paste ingestions serialize without dropping earlier pictures", { tags: ["alphaino.attach"] }, async t => {
  const env = await openShelfEnv(t, { withPrivateFiles: true });
  const { context, ui, host, win, wait } = env;
  const chatSig = state<ChatKey | null>(null);
  const modelSig = state<string | null>("anthropic/opus");
  const box = win.document.createElement("div");
  const composer = win.document.createElement("div");
  win.document.body.append(box, composer);
  const stay = orbitStay(env, t);

  let alongHandle!: ReturnType<typeof drawAlong>;
  const mounted = mount(host, { el: box, signal: stay.signal, input: undefined, title() {}, close() {}, pressed: ui.pressed }, stay, surface => {
    const around: Around = { context, surface, screens: ui, fields: undefined as never, box: state(null), subjects: subjectsOf(context, () => ui) };
    alongHandle = drawAlong(around, chatSig, modelSig);
    alongHandle.hear(composer, surface.life);
    return () => [alongHandle.clip(), alongHandle.chips([])];
  });
  t.after(() => mounted.end());
  await wait();

  const mk = (name: string, b: number) => {
    const data = new Uint8Array([0x89, 0x50, 0x4e, 0x47, b]);
    return { name, type: "image/png", size: data.length, arrayBuffer: async () => data.buffer };
  };
  const input = box.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [mk("one.png", 1)], configurable: true });
  input.dispatchEvent(new win.Event("change", { bubbles: true }));
  const drop = new win.Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
  drop.dataTransfer = { files: [mk("two.png", 2)] };
  composer.dispatchEvent(drop);
  const paste = new win.Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData?: unknown };
  paste.clipboardData = { files: [mk("three.png", 3)] };
  composer.dispatchEvent(paste);
  await wait(80);

  assert.deepEqual(alongHandle.now.peek().files.map(f => f.title), ["one.png", "two.png", "three.png"]);
});

test("every sentence in alphaino words is bilingual and non-empty", { tags: ["alphaino.chat-list", "alphaino.attach"] }, () => {
  for (const [k, [zh, en]] of Object.entries(words)) {
    assert.ok(zh.trim().length > 0 && en.trim().length > 0, `words.${k} must be non-empty`);
    assert.equal(/\p{Script=Han}/u.test(en), false, `words.${k} English side must not contain Han: ${en}`);
  }
});

test("chat attachment remove buttons stay in static flex flow on hover devices without overriding touch display:none", { tags: ["alphaino.attach"] }, () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../../src/modules/alphaino/page/page.css"), "utf8");
  const media = css.match(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\.orbit-thread-foot\s+\.orbit-action-row\s*>\s*\.orbit-sentence-pattern\s*>\s*\.orbit-sentence-pattern-place\s*>\s*\.orbit-unfolding-action\s*\{([^}]*)\}[\s\S]*?\}/);
  assert.ok(media, "page.css must scope attachment remove static-flow override to @media (hover: hover)");
  assert.match(media[1]!, /position\s*:\s*static\b/);
  assert.match(media[1]!, /inset\s*:\s*auto\b/);
  assert.match(media[1]!, /opacity\s*:\s*1\b/);
  assert.match(media[1]!, /background\s*:\s*none\b/);
  assert.doesNotMatch(media[1]!, /\bdisplay\s*:/, "must not override sentence-pattern.css @media (hover: none) display: none on touch devices");
});

test("chat no-account notice stands above the field, hides the empty hint, and keeps clip and send on one line below", { tags: ["alphaino.chat"] }, () => {
  const pageCss = readFileSync(resolve(import.meta.dirname, "../../../src/modules/alphaino/page/page.css"), "utf8");
  const defaultsCss = readFileSync(resolve(import.meta.dirname, "../../../src/ui/defaults.css"), "utf8");
  const sharedCss = readFileSync(resolve(import.meta.dirname, "../../../src/ui/shared.css"), "utf8");
  assert.match(pageCss, /\.orbit-chat-line:has\(\.orbit-action-row\)\s*\{[^}]*grid-area:\s*1\s*\/\s*1\s*\/\s*2\s*\/\s*-1;[^}]*margin-block-end:\s*16px;/);
  assert.match(pageCss, /\.orbit-chat-writing \.orbit-composer-foot\s*\{[^}]*grid-area:\s*5\s*\/\s*3;/);
  assert.match(pageCss, /\.orbit-chat-clip\s*\{[^}]*grid-area:\s*5\s*\/\s*1;/);
  assert.match(pageCss, /\.orbit-chat-line\s*\{[^}]*grid-area:\s*5\s*\/\s*2;/);
  assert.match(defaultsCss, /\.orbit-thread:has\(\.orbit-chat-line \.orbit-action-row\)\s*:is\(\.orbit-empty-state,\s*\.orbit-thread-starters\)/);
  assert.match(sharedCss, /:is\(\.orbit-chat-line,\s*\.orbit-composer-strip,\s*\.orbit-note-panel\)\s*\.orbit-sentence-pattern\s*\+\s*\.orbit-action-row\s*\{[^}]*margin-block-start:\s*8px;/);
});

test("duplicating an AlphainO chat tab preserves All chats list view and header search input via screen.keep", { tags: ["alphaino.chat-list"] }, async t => {
  const env = await openShelfEnv(t, { withPrivateFiles: true, withFields: true });
  const { context, ui, win, wait } = env;
  const page = chatPage(context, { list: drawList });
  let kept: unknown = null;
  const firstEl = win.document.createElement("div");
  win.document.body.append(firstEl);
  const stay1 = orbitStay(env, t);
  await page.draw({ el: firstEl, signal: stay1.signal, input: undefined, look: null, keep(next) { kept = next; }, title() {}, close() {}, pressed: ui.pressed }, stay1);
  await wait(40);
  assert.equal(firstEl.querySelector(".orbit-page-second"), null, "a chat has one line above it");
  const toList = [...firstEl.querySelectorAll<HTMLElement>(".orbit-page-bar button")].find(el => el.textContent?.trim() === "All chats");
  assert.ok(toList, `one press leads to all chats: ${firstEl.textContent}`);
  toList.click();
  await wait(40);
  assert.equal(firstEl.querySelectorAll(".orbit-page-top input").length, 1, "original tab shows list search input");
  assert.ok(kept && typeof kept === "object" && (kept as Record<string, unknown>).view === "list", `screen.keep must save view:"list", got ${JSON.stringify(kept)}`);

  const secondEl = win.document.createElement("div");
  win.document.body.append(secondEl);
  const stay2 = orbitStay(env, t);
  await page.draw({ el: secondEl, signal: stay2.signal, input: undefined, look: kept as never, keep() {}, title() {}, close() {}, pressed: ui.pressed }, stay2);
  await wait(40);
  assert.equal(secondEl.querySelectorAll(".orbit-page-top input").length, 1, "duplicated tab preserves list search input");
  assert.equal(secondEl.querySelector(".orbit-page-title")?.textContent?.trim(), "All chats");
  assert.equal([...secondEl.querySelectorAll(".orbit-page-bar button")].some(el => el.textContent?.trim() === "All chats"), false, "the list is the first level and names itself once");
});
