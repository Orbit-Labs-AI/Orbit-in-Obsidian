import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsTab } from "../../../src/contracts/config.ts";
import { limits as indexLimits, type FindInput, type LeftOut } from "../../../src/contracts/search.ts";
import { ocr, pdf, type Ocr, type Pdf, type PdfPageImage } from "../../../src/contracts/services.ts";
import { files, Refusal, type Context, type FileChange, type Files, type Item, type Point, type Service } from "../../../src/kernel/index.ts";
import * as searchModule from "../../../src/modules/search/files.ts";
import { memoryKeep, SearchFiles, searchFiles } from "../../../src/modules/search/files.ts";
import { showPlace } from "../../../src/modules/search/place.ts";
import { screens } from "../../../src/ui/index.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { FromIndex, NamedFile, Sheet, Wanted } from "../../../src/shared/search/types.ts";
import { createIndex, type Engine } from "../../../src/workers/index/held.ts";
import { meaningOf } from "../../kit/model-server.ts";
import { VectorDisk } from "../../kit/vectors.ts";
import { Device, World } from "../../kit/world/world.ts";


const encoder = new TextEncoder();
const STOP = (e: unknown) => e instanceof Refusal && e.code === "stopped";
const refuses = (code: string) => (e: unknown) => e instanceof Refusal && e.code === code;

class VaultMem {
  readonly #rows = new Map<string, { bytes: Uint8Array; changed: number }>();
  #tick = 100;
  seed(path: string, bytes: Uint8Array, changed?: number) {
    const stamp = changed ?? ++this.#tick;
    this.#rows.set(path, { bytes, changed: stamp });
    return this.meta(path)!;
  }
  drop(path: string) { this.#rows.delete(path); }
  meta(path: string): NamedFile | undefined {
    const row = this.#rows.get(path);
    return row ? { path, changed: row.changed, bytes: row.bytes.byteLength, created: row.changed } : undefined;
  }
  get vaultFiles(): Pick<Files, "get" | "bytes"> {
    return {
      get: path => {
        const row = this.#rows.get(path);
        return row ? { path, bytes: row.bytes.byteLength, changed: row.changed, folder: false } : undefined;
      },
      bytes: async path => {
        const row = this.#rows.get(path);
        if (!row) throw new Refusal("missing", { en: "missing", zh: "missing" });
        return new Uint8Array(row.bytes);
      },
    };
  }
}

function fakePdf(pages: readonly (string | null)[], options: { readonly renderable?: boolean; readonly images?: ReadonlyMap<number, Uint8Array> } = {}): Pdf {
  const read: Pdf["read"] = async function* (_bytes, signal) {
    for (let index = 0; index < pages.length; index++) {
      if (signal.aborted) throw new Refusal("stopped", { en: "stopped", zh: "stopped" });
      yield { page: index + 1, text: pages[index] ?? "" };
    }
  };
  if (options.renderable === false) return { read };
  return {
    read,
    async render(_bytes: Uint8Array, asked: readonly number[], signal: AbortSignal): Promise<readonly PdfPageImage[]> {
      if (signal.aborted) throw new Refusal("stopped", { en: "stopped", zh: "stopped" });
      return asked.map(page => ({ page, image: options.images?.get(page) ?? Uint8Array.of(page, 255) }));
    },
  };
}

function fakeOcr(map: (image: Uint8Array) => string, calls: Uint8Array[], supported = true): Ocr {
  return {
    kind: "stand-in-ocr-1",
    async supported() { return supported; },
    async recognize(image, signal) {
      calls.push(new Uint8Array(image));
      if (signal.aborted) throw new Refusal("stopped", { en: "stopped", zh: "stopped" });
      return map(image);
    },
  };
}

const changeOf = (path: string, is: "changed" | "deleted" | "created"): FileChange =>
  ({ files: [{ path, is, origin: { is: "other" } }], moved: [] });

const worldVault = () => {
  const world = new World();
  return new Device(world, []).clock;
};

test("PNG, JPEG, WebP and HEIC words come from local OCR at page 1, once per content, anew after change, gone on deletion", async () => {
  const vault = new VaultMem(), life = new AbortController(), calls: Uint8Array[] = [];
  const engine = fakeOcr(image => image[0] === 7 ? "旧的潮汐" : "harbour lantern 星光", calls);
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, ocr: engine });
  for (const ext of ["png", "jpg", "jpeg", "webp", "heic"]) {
    const path = "Pics/photo." + ext;
    const bytes = Uint8Array.of(1, 2, 3, ext.length);
    const meta = vault.seed(path, bytes);
    const first = await files.words(meta, life.signal);
    assert.equal(first.text, "harbour lantern 星光", ext);
    assert.deepEqual(first.parts, [{ from: 0, at: "page=1", page: 1 }], ext);
    const again = await files.words(meta, life.signal);
    assert.equal(again.text, first.text);
    assert.equal(calls.length, ext === "png" ? 1 : ext === "jpg" ? 2 : ext === "jpeg" ? 3 : ext === "webp" ? 4 : 5);
    const list = await files.listExcerpts({ file: path }, life.signal);
    assert.deepEqual(list.excerpts, [{ at: "page=1", page: 1, text: "harbour lantern 星光" }]);
    assert.equal(list.pages, 1);
    assert.deepEqual(list.unread, []);
  }
  assert.equal(calls.length, 5);

  const pngPath = "Pics/photo.png";
  const changed = vault.seed(pngPath, Uint8Array.of(7, 9, 9), vault.meta(pngPath)!.changed + 10);
  assert.equal((await files.words(changed, life.signal)).text, "旧的潮汐");
  assert.equal(calls.length, 6);

  const renamedPath = "Pics/moved.png";
  await files.forget({ files: [], moved: [{ from: pngPath, to: renamedPath, folder: false, origin: { is: "other" } }] });
  vault.drop(pngPath);
  vault.seed(renamedPath, Uint8Array.of(7, 9, 9));
  const movedMeta = vault.meta(renamedPath)!;
  assert.equal((await files.words(movedMeta, life.signal)).text, "旧的潮汐");
  assert.equal(calls.length, 6, "rename of the same bytes does not run OCR again");

  await files.forget(changeOf(renamedPath, "deleted"));
  vault.drop(renamedPath);
  vault.seed(renamedPath, Uint8Array.of(7, 9, 9));
  const reseeded = vault.meta(renamedPath)!;
  assert.equal((await files.words(reseeded, life.signal)).text, "旧的潮汐");
  assert.equal(calls.length, 7, "deletion forgets the kept words so a later file of the same bytes is read fresh");
  life.abort();
});

test("only PDF pages without text are recognized, in page order, and pages with text never reach OCR", async () => {
  const images = new Map<number, Uint8Array>([[2, Uint8Array.of(22)], [3, Uint8Array.of(33)], [4, Uint8Array.of(44)]]);
  const pdfService = fakePdf(["Typed agenda", null, "   ", null], { images });
  const calls: Uint8Array[] = [], rendered: number[][] = [];
  const engine = fakeOcr(image => image[0] === 22 ? "Harbour chapter" : image[0] === 33 ? "第三章 灯光" : "", calls);
  const life = new AbortController(), vault = new VaultMem();
  const path = "Docs/mixed.pdf";
  const meta = vault.seed(path, Uint8Array.of(5, 5, 5));
  const wrappedPdf: Pdf = { read: (b, s) => pdfService.read(b, s), render: (b, p, s) => { rendered.push([...p]); return pdfService.render!(b, p, s); } };
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: wrappedPdf, ocr: engine });

  const list = await files.listExcerpts({ file: path }, life.signal);
  assert.deepEqual(rendered, [[2, 3, 4]], "only textless pages are rendered for OCR");
  assert.deepEqual(calls.map(c => c[0]), [22, 33, 44]);
  assert.deepEqual(list.excerpts, [
    { at: "page=1", page: 1, text: "Typed agenda" },
    { at: "page=2", page: 2, text: "Harbour chapter" },
    { at: "page=3", page: 3, text: "第三章 灯光" },
  ]);
  assert.deepEqual(list.unread, [{ page: 4, why: "no-text" }]);
  assert.equal(list.pages, 4);

  const beforeReads = calls.length;
  await files.words(meta, life.signal);
  assert.equal(calls.length, beforeReads, "second read for the same content comes from cache");

  const plainPdf = fakePdf(["Has words", null], { renderable: false });
  const filesNoRender = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: plainPdf, ocr: engine });
  const p2 = vault.seed("Docs/no-render.pdf", Uint8Array.of(9));
  const words = await filesNoRender.words(p2, life.signal);
  assert.equal(words.text, "Has words");
  assert.equal(calls.length, beforeReads, "without page rendering no picture is sent to OCR");
  life.abort();
});

function sheetEngine(): Engine {
  const sheetOf = (path: string, text: string): Sheet => ({
    path, text, title: path.split("/").pop()!.replace(/\.[^.]+$/, ""), aliases: [], links: [], tags: [], properties: {},
    blocks: { from: Uint32Array.from(text ? [0] : []), to: Uint32Array.from(text ? [text.length] : []), kind: Uint8Array.from(text ? [2] : []), level: Uint8Array.from(text ? [0] : []) },
  });
  return {
    sheetOf, readQuestion,
    nameFit: (sheet, names) => {
      const at = sheet.title.toLowerCase().indexOf(names.toLowerCase());
      return at < 0 ? null : { title: [{ from: at, to: at + names.length }], text: [] };
    },
    scoreOf: () => 0,
    placesOf: (sheet, fit) => ({ version: "rev", places: fit.text.map(span => ({ at: "/p", in: "text" as const, under: [], excerpt: sheet.text, marks: [span] })) }),
  };
}

const vectorOf = (words: string) => { const all = meaningOf(words), most = Math.max(...all); return Int8Array.from(all, value => Math.round(value / most * 127)); };

test("OCR words stand in search by words and by meaning with their page, and vanish with the file", async () => {
  const world = new World(), life = new AbortController(), clock = worldVault();
  const vault = new VaultMem(), disk = new VectorDisk(), calls: Uint8Array[] = [];
  const picBytes = Uint8Array.of(71), scanBytes = Uint8Array.of(72, 73);
  const picMeta = vault.seed("Attachments/Beacon.png", picBytes), pdfMeta = vault.seed("Attachments/WhaleScan.pdf", scanBytes);
  const pdfService = fakePdf([null, null], { images: new Map([[1, Uint8Array.of(81)], [2, Uint8Array.of(82)]]) });
  const engine = fakeOcr(image => {
    if (image[0] === 71) return "Lighthouse over the quay";
    if (image[0] === 82) return "Whales rest in the deep harbour.";
    return "Front cover drawing";
  }, calls);
  const ocrFiles = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: pdfService, ocr: engine });

  const events: FromIndex[] = [], passages: Wanted[] = [];
  const post = createIndex({
    store: disk.store(), ...sheetEngine(), now: () => clock.now(), later: (ms, run) => { world.later(ms, run); },
    send(event) { events.push(event); if (event.is === "passages") passages.push(...event.passages); },
  });
  const settle = async () => { for (let turn = 0; turn < 4; turn++) { await world.run(); await new Promise(resolve => setImmediate(resolve)); await world.run(); } };
  post({ do: "hold", room: 40_000, ahead: true, inside: true });
  post({ do: "meaning", home: "home", by: { fingerprint: "ocr-test", most: 400 } });
  post({ do: "files", files: [picMeta, pdfMeta], gone: [] });
  await settle();
  for (const meta of [picMeta, pdfMeta]) {
    const read = await ocrFiles.words(meta, life.signal);
    if (read.text === null) assert.fail("expected OCR words");
    post({ do: "text", ...meta, text: read.text, parts: read.parts });
  }
  await settle();
  for (let round = 0; round < 4; round++) {
    post({ do: "lacking", most: 64, characters: 48_000 });
    await settle();
    if (!passages.length) break;
    const batch = passages.splice(0);
    post({ do: "vectors", made: batch.map(({ digest, words }) => [digest, vectorOf(words)] as const), refused: [] });
    await settle();
  }

  const ask = async (n: number, input: FindInput, sense?: Int8Array) => {
    post({ do: "ask", ask: n, set: null, today: "2026-12-30", limits: indexLimits, input, ...(sense ? { sense } : {}) });
    await settle();
    return events.filter((event): event is Extract<FromIndex, { is: "found" }> => event.is === "found" && event.ask === n && event.last).at(-1)?.answer ?? { found: [], left: [] };
  };

  const picHits = await ask(1, { words: "Lighthouse", kinds: ["file"] });
  assert.deepEqual(picHits.found.map(row => [row.file, row.places[0]?.at]), [["Attachments/Beacon.png", "page=1"]]);

  const scanWord = await ask(2, { words: "harbour", kinds: ["file"] });
  assert.deepEqual(scanWord.found.map(row => [row.file, row.places[0]?.at]), [["Attachments/WhaleScan.pdf", "page=2"]]);

  const meant = await ask(3, { words: "cetacean nap", kinds: ["file"] }, vectorOf("cetacean nap"));
  assert.deepEqual(meant.found.map(row => [row.file, row.matches, row.places[0]?.at]), [["Attachments/WhaleScan.pdf", 0, "page=2"]]);
  assert.match(meant.found[0]!.places[0]!.excerpt, /Whales rest in the deep harbour/);
  assert.ok(calls.length === 3, "three images OCR'd once");

  post({ do: "files", files: [], gone: [pdfMeta.path, picMeta.path] });
  await settle();
  assert.equal(disk.size("notes"), 0);
  assert.deepEqual((await ask(4, { words: "harbour", kinds: ["file"] })).found, []);
  assert.deepEqual((await ask(5, { words: "cetacean nap", kinds: ["file"] }, vectorOf("cetacean nap"))).found, []);
  life.abort();
});

test("without local OCR on a computer pictures and scans are found by name and reported, and phones never call local OCR", async () => {
  const runLeft = async (options: { readonly mobile: boolean; readonly ocr?: Ocr }) => {
    const world = new World(), clock = new Device(world, []).clock, life = new AbortController();
    const events: FromIndex[] = [];
    const post = createIndex({
      store: new VectorDisk().store(), ...sheetEngine(), now: () => clock.now(), later: (ms, run) => { world.later(ms, run); },
      send: event => { events.push(event); },
    });
    const vault = new VaultMem(), calls: Uint8Array[] = [];
    const picMeta = vault.seed("A/photo.png", Uint8Array.of(1)), pdfMeta = vault.seed("A/scan.pdf", Uint8Array.of(2));
    const pdfService = fakePdf([null, null]);
    const ocrFiles = new SearchFiles({
      vaultFiles: vault.vaultFiles, closed: () => false, mobile: options.mobile, signal: life.signal, pdf: pdfService,
      ...(options.ocr ? { ocr: options.ocr } : {}), store: memoryKeep(),
    });
    post({ do: "hold", room: 40_000, ahead: true, inside: !options.mobile });
    post({ do: "files", files: [picMeta, pdfMeta], gone: [] });
    await new Promise(resolve => setImmediate(resolve));
    const wanted: NamedFile[] = [picMeta, pdfMeta];
    for (const meta of wanted) {
      const read = await ocrFiles.words(meta, life.signal);
      post(read.text === null
        ? { do: "text", ...meta, text: null, left: read.why }
        : { do: "text", ...meta, text: read.text, parts: read.parts });
    }
    post({ do: "ask", ask: 1, set: null, today: "2026-12-30", limits: indexLimits, input: { words: "photo OR scan" } });
    for (let turn = 0; turn < 5; turn++) { await world.run(); await new Promise(resolve => setImmediate(resolve)); }
    const answer = events.filter((event): event is Extract<FromIndex, { is: "found" }> => event.is === "found" && event.last).at(-1)!.answer;
    life.abort();
    return { answer, calls };
  };

  const unsupported = await runLeft({ mobile: false, ocr: fakeOcr(() => "should not run", [], false) });
  assert.deepEqual(unsupported.calls, []);
  const leftKeys = unsupported.answer.left.map(entry => entry.why + "/" + entry.what).sort();
  assert.deepEqual(leftKeys, ["names-only/picture", "no-text/pdf"]);
  assert.equal(unsupported.answer.found.length, 2, "both files are still found by name");

  const absent = await runLeft({ mobile: false });
  assert.deepEqual(absent.answer.left.map(entry => entry.why + "/" + entry.what).sort(), ["names-only/picture", "no-text/pdf"]);

  const phoneCalls: Uint8Array[] = [];
  const phone = await runLeft({ mobile: true, ocr: fakeOcr(() => "must not run on phone", phoneCalls, true) });
  assert.deepEqual(phoneCalls, [], "phones and tablets do not run local OCR");
  assert.ok(phone.answer.left.some(entry => entry.why === "inside-on-computer"));
});

test("searchFiles wires the host ocr service and leaves it off on mobile", async () => {
  const calls: Uint8Array[] = [];
  const service = fakeOcr(() => "wired words", calls);
  const build = (form: "computer" | "phone") => {
    const life = new AbortController(), vault = new VaultMem();
    const meta = vault.seed("P/a.png", Uint8Array.of(4, 5));
    const context = Object.assign({} as Context, {
      device: "d", me: "me", workspace: { kind: "solo", name: "w" }, signal: life.signal,
      has: (s: Service) => s === files || s === pdf || s === ocr || s === settingsTab,
      use: (s: Service) => s === files ? vault.vaultFiles : s === ocr ? service : s === pdf ? fakePdf([]) : { device: { form } },
      defer: () => {}, items: (_p: Point<unknown, unknown>, cb: (items: readonly Item<unknown, unknown>[]) => void) => { cb([]); return () => {}; },
    }) as Context;
    return { found: searchFiles(context, { closed: () => false }), meta, life };
  };
  const desktop = build("computer");
  assert.equal((await desktop.found.words(desktop.meta, desktop.life.signal)).text, "wired words");
  desktop.life.abort();
  const phone = build("phone");
  assert.deepEqual(await phone.found.words(phone.meta, phone.life.signal), { text: null, why: "names-only" satisfies LeftOut });
  assert.equal(calls.length, 1);
  phone.life.abort();
});

class FakeTarget extends EventTarget {
  hidden = false;
}

class FakeBattery extends EventTarget {
  charging: boolean;
  constructor(charging: boolean) { super(); this.charging = charging; }
}

test("OCR stops its running work on battery or a sleeping window and resumes only when every cause clears", async () => {
  const gateClass = searchModule.OcrGate;
  assert.equal(typeof gateClass, "function", "OcrGate is provided");
  const gate = new gateClass();
  const life = new AbortController(), vault = new VaultMem();
  const meta = vault.seed("P/battery.png", Uint8Array.of(11));
  const started: AbortSignal[] = [];
  let attempts = 0;
  const engine: Ocr = {
    kind: "gate-test",
    async supported() { return true; },
    recognize(_image, signal) {
      attempts++;
      const attempt = attempts;
      started.push(signal);
      if (attempt > 1) return Promise.resolve("resumed quay words");
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Refusal("stopped", { en: "stopped", zh: "stopped" })), { once: true });
      });
    },
  };
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, ocr: engine, gate });
  const reading = files.words(meta, life.signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);

  gate.pause("battery", true);
  assert.equal(started[0]!.aborted, true, "switching to battery aborts the running recognition");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1, "nothing new starts while on battery");

  gate.pause("window", true);
  gate.pause("battery", false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1, "still paused while the window sleeps even after AC returns");

  gate.pause("window", false);
  assert.deepEqual(await reading, { text: "resumed quay words", parts: [{ from: 0, at: "page=1", page: 1 }] });
  assert.equal(attempts, 2);
  assert.equal((await files.words(meta, life.signal)).text, "resumed quay words");
  assert.equal(attempts, 2, "only completed content is cached once");
  life.abort();
});

test("browserOcrGate follows battery charging and window visibility with event listeners, never polling", async () => {
  const factory = searchModule.browserOcrGate;
  assert.equal(typeof factory, "function", "browserOcrGate is provided");
  const life = new AbortController();
  const doc = new FakeTarget(), battery = new FakeBattery(false);
  const gate = factory(life.signal, { doc, battery: async () => battery });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(gate.paused, true, "starts paused on battery");

  battery.charging = true;
  battery.dispatchEvent(new Event("chargingchange"));
  assert.equal(gate.paused, false, "AC power unpauses");

  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, true, "hidden sleeping window pauses");

  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, false);

  battery.charging = false;
  doc.hidden = true;
  battery.dispatchEvent(new Event("chargingchange"));
  doc.dispatchEvent(new Event("visibilitychange"));
  battery.charging = true;
  battery.dispatchEvent(new Event("chargingchange"));
  assert.equal(gate.paused, true, "battery cause clears but window cause still holds");

  life.abort();
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, true, "after lifetime ends listeners are detached");
});

test("excluded and closed places are never recognized, and closing one mid-OCR stops it and keeps nothing", async () => {
  const closed = new Set<string>(["Private/secret.png"]), vault = new VaultMem(), life = new AbortController(), calls: Uint8Array[] = [];
  const engine = fakeOcr(() => "private words", calls);
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: path => closed.has(path), mobile: false, signal: life.signal, ocr: engine });
  const secret = vault.seed("Private/secret.png", Uint8Array.of(3));
  assert.deepEqual(await files.words(secret, life.signal), { text: null, why: "closed" });
  await assert.rejects(files.listExcerpts({ file: "Private/secret.png" }, life.signal), refuses("closed"));
  assert.equal(calls.length, 0);

  const victim = vault.seed("Docs/closing.png", Uint8Array.of(4));
  let inFlight: AbortSignal | undefined;
  const slowOcr: Ocr = {
    kind: "slow",
    async supported() { return true; },
    recognize(_image, signal) {
      inFlight = signal;
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Refusal("stopped", { en: "stopped", zh: "stopped" })), { once: true });
      });
    },
  };
  const slowFiles = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: path => closed.has(path), mobile: false, signal: life.signal, ocr: slowOcr });
  const pending = slowFiles.words(victim, life.signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(inFlight && !inFlight.aborted);
  closed.add(victim.path);
  const policyForget = slowFiles.forget();
  await assert.rejects(pending, STOP);
  await policyForget;
  assert.equal(inFlight!.aborted, true, "recognition signal aborted when the place closed");
  assert.deepEqual(await slowFiles.words(victim, life.signal), { text: null, why: "closed" });
  life.abort();
});

test("opening a picture hit at page=1 counts as an exact place, while a PDF hit still passes its page", async () => {
  const vault = new VaultMem();
  vault.seed("P/a.png", Uint8Array.of(1));
  vault.seed("D/a.pdf", Uint8Array.of(2));
  const shown: { path: string; page: number | undefined }[] = [];
  const context = Object.assign({} as Context, {
    use: (s: Service) => s === files ? vault.vaultFiles : s === screens ? {
      host: { clearDrawers() {} },
      here: { host: { life: { ended: true } }, win: { peek: () => undefined } },
      notes: { show: async (path: string, _place?: unknown, _how?: unknown, target?: { readonly page?: number }) => { shown.push({ path, page: target?.page }); return "shown"; } },
    } : undefined,
  }) as Context;
  const picExact = await showPlace(context, { file: "P/a.png", at: "page=1" }, () => false);
  assert.equal(picExact, true);
  const pdfExact = await showPlace(context, { file: "D/a.pdf", at: "page=2" }, () => false);
  assert.equal(pdfExact, true);
  assert.deepEqual(shown, [{ path: "P/a.png", page: undefined }, { path: "D/a.pdf", page: 2 }]);
});
