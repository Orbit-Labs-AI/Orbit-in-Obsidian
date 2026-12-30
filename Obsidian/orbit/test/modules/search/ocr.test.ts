import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsTab } from "../../../src/contracts/config.ts";
import { limits as indexLimits, listExcerpts, type FindInput, type LeftOut } from "../../../src/contracts/search.ts";
import { ocr, pdf, type Ocr, type Pdf, type PdfPageImage } from "../../../src/contracts/services.ts";
import { files, Refusal, type Context, type FileChange, type Files, type Item, type Point, type Service } from "../../../src/kernel/index.ts";
import { memoryKeep, SearchFiles, searchFiles, type WordKeep, type KeptWords } from "../../../src/modules/search/files.ts";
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

test("PNG, JPEG, WebP, HEIC and BMP words come from local OCR at page 1, once per content, anew after change, gone on deletion", async () => {
  const vault = new VaultMem(), life = new AbortController(), calls: Uint8Array[] = [];
  const engine = fakeOcr(image => image[0] === 7 ? "旧的潮汐" : "harbour lantern 星光", calls);
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, ocr: engine });
  const formats = ["png", "jpg", "jpeg", "webp", "heic", "BMP"];
  for (const [index, ext] of formats.entries()) {
    const path = "Pics/photo." + ext;
    const bytes = Uint8Array.of(1, 2, 3, ext.length);
    const meta = vault.seed(path, bytes);
    const first = await files.words(meta, life.signal);
    assert.equal(first.text, "harbour lantern 星光", ext);
    assert.deepEqual(first.parts, [{ from: 0, at: "page=1", page: 1 }], ext);
    const again = await files.words(meta, life.signal);
    assert.equal(again.text, first.text);
    assert.equal(calls.length, index + 1);
    const list = await files.listExcerpts({ file: path }, life.signal);
    assert.deepEqual(list.excerpts, [{ at: "page=1", page: 1, text: "harbour lantern 星光" }]);
    assert.equal(list.pages, 1);
    assert.deepEqual(list.unread, []);
  }
  assert.equal(calls.length, formats.length);

  const pngPath = "Pics/photo.png";
  const changed = vault.seed(pngPath, Uint8Array.of(7, 9, 9), vault.meta(pngPath)!.changed + 10);
  assert.equal((await files.words(changed, life.signal)).text, "旧的潮汐");
  assert.equal(calls.length, formats.length + 1);

  const renamedPath = "Pics/moved.png";
  await files.forget({ files: [], moved: [{ from: pngPath, to: renamedPath, folder: false, origin: { is: "other" } }] });
  vault.drop(pngPath);
  vault.seed(renamedPath, Uint8Array.of(7, 9, 9));
  const movedMeta = vault.meta(renamedPath)!;
  assert.equal((await files.words(movedMeta, life.signal)).text, "旧的潮汐");
  assert.equal(calls.length, formats.length + 1, "rename of the same bytes does not run OCR again");

  await files.forget(changeOf(renamedPath, "deleted"));
  vault.drop(renamedPath);
  vault.seed(renamedPath, Uint8Array.of(7, 9, 9));
  const reseeded = vault.meta(renamedPath)!;
  assert.equal((await files.words(reseeded, life.signal)).text, "旧的潮汐");
  assert.equal(calls.length, formats.length + 2, "deletion forgets the kept words so a later file of the same bytes is read fresh");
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

test("blank pictures and scans and unsupported files match only by name; phones never call OCR", async () => {
  const runLeft = async (options: { readonly mobile: boolean; readonly ocr?: Ocr }) => {
    const world = new World(), clock = new Device(world, []).clock, life = new AbortController();
    const events: FromIndex[] = [];
    const post = createIndex({
      store: new VectorDisk().store(), ...sheetEngine(), now: () => clock.now(), later: (ms, run) => { world.later(ms, run); },
      send: event => { events.push(event); },
    });
    const vault = new VaultMem();
    const wanted = [vault.seed("A/photo.BMP", Uint8Array.of(1)), vault.seed("A/scan.pdf", Uint8Array.of(2)), vault.seed("A/layout.psd", Uint8Array.of(3))];
    const pdfService = fakePdf([null, null]);
    const ocrFiles = new SearchFiles({
      vaultFiles: vault.vaultFiles, closed: () => false, mobile: options.mobile, signal: life.signal, pdf: pdfService,
      ...(options.ocr ? { ocr: options.ocr } : {}), store: memoryKeep(),
    });
    post({ do: "hold", room: 40_000, ahead: true, inside: !options.mobile });
    post({ do: "files", files: wanted, gone: [] });
    await new Promise(resolve => setImmediate(resolve));
    for (const meta of wanted) {
      const read = await ocrFiles.words(meta, life.signal);
      post(read.text === null
        ? { do: "text", ...meta, text: null, left: read.why }
        : { do: "text", ...meta, text: read.text, parts: read.parts });
    }
    post({ do: "ask", ask: 1, set: null, today: "2026-12-30", limits: indexLimits, input: { words: "photo OR scan OR layout" } });
    for (let turn = 0; turn < 5; turn++) { await world.run(); await new Promise(resolve => setImmediate(resolve)); }
    const answer = events.filter((event): event is Extract<FromIndex, { is: "found" }> => event.is === "found" && event.last).at(-1)!.answer;
    life.abort();
    assert.deepEqual(answer.found.map(hit => [hit.file, hit.places[0]?.in]).sort(), wanted.map(file => [file.path, "name"]).sort());
    return answer.left.map(entry => entry.why + "/" + entry.what).sort();
  };

  const calls: Uint8Array[] = [];
  const names = ["names-only/picture", "names-only/psd", "no-text/pdf"];
  assert.deepEqual(await runLeft({ mobile: false, ocr: fakeOcr(() => "should not run", calls, false) }), names);
  assert.deepEqual(calls, []);
  assert.deepEqual(await runLeft({ mobile: false }), names);

  const blank = await runLeft({ mobile: false, ocr: fakeOcr(() => "", calls) });
  assert.deepEqual(blank, ["names-only/psd", "no-text/pdf", "no-text/picture"]);
  assert.equal(calls.length, 3, "one picture and two scanned pages, never the unsupported file");

  const phoneCalls: Uint8Array[] = [];
  const phone = await runLeft({ mobile: true, ocr: fakeOcr(() => "must not run on phone", phoneCalls, true) });
  assert.deepEqual(phoneCalls, [], "phones and tablets do not run local OCR");
  assert.ok(phone.includes("inside-on-computer/picture"));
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
  vault.seed("P/b.BMP", Uint8Array.of(3));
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
  assert.equal(await showPlace(context, { file: "P/b.BMP", at: "page=1" }, () => false), true);
  const pdfExact = await showPlace(context, { file: "D/a.pdf", at: "page=2" }, () => false);
  assert.equal(pdfExact, true);
  assert.deepEqual(shown, [{ path: "P/a.png", page: undefined }, { path: "P/b.BMP", page: undefined }, { path: "D/a.pdf", page: 2 }]);
});

test("searchFiles gives SearchFiles the gate of the host ocr service and foreground reads never park on it", async () => {
  const gateLife = new AbortController();
  gateLife.abort();
  let ocrCalls = 0;
  const service = {
    ...fakeOcr(() => { ocrCalls++; return "gated words"; }, []),
    gate: { paused: true, signal: gateLife.signal, pause() {}, onOpen() { return () => {}; } },
  };
  const life = new AbortController(), vault = new VaultMem();
  const meta = vault.seed("P/gated.png", Uint8Array.of(4, 5));
  const context = Object.assign({} as Context, {
    device: "d", me: "me", workspace: { kind: "solo", name: "w" }, signal: life.signal,
    has: (s: Service) => s === files || s === pdf || s === ocr || s === settingsTab,
    use: (s: Service) => s === files ? vault.vaultFiles : s === ocr ? service : s === pdf ? fakePdf([]) : { device: { form: "computer" } },
    defer: () => {}, items: (_p: Point<unknown, unknown>, cb: (items: readonly Item<unknown, unknown>[]) => void) => { cb([]); return () => {}; },
  }) as Context;
  const found = searchFiles(context, { closed: () => false });
  const out = await Promise.race([found.words(meta, life.signal, false), new Promise<string>(r => setTimeout(() => r("HUNG"), 250))]);
  assert.equal(out !== "HUNG" && typeof out !== "string" ? out.text : null, "gated words");
  assert.equal(ocrCalls, 1);
  life.abort();
});

test("a PDF page that fails to render is not kept as textless and the next read retries it, without paths or words in the log", async () => {
  const vault = new VaultMem(), life = new AbortController();
  const meta = vault.seed("Scans/secret-folder-scan.pdf", Uint8Array.of(31, 32));
  let renders = 0, ocrCalls = 0;
  const pdfService: Pdf = {
    async *read() { yield { page: 1, text: "Typed words" }; yield { page: 2, text: "" }; },
    async render(_bytes, pages) {
      renders++;
      if (renders === 1) throw new Error("renderer failed on secret-folder-scan.pdf");
      return pages.map(page => ({ page, image: Uint8Array.of(44) }));
    },
  };
  const engine = fakeOcr(() => { ocrCalls++; return "SecretOcrLantern words"; }, []);
  const storeMap = new Map<string, KeptWords>();
  let puts = 0;
  const store: WordKeep = {
    async get(key) { return storeMap.get(key); },
    async put(key, value) { puts++; storeMap.set(key, value); },
    async evict(keys) { for (const key of keys) storeMap.delete(key); },
    async clear() { storeMap.clear(); },
  };
  const reports: string[] = [];
  const files = new SearchFiles({
    vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: pdfService, ocr: engine, store,
    report: (where: string, error: unknown) => reports.push(where + " " + (error instanceof Error ? error.message : String(error))),
  } as ConstructorParameters<typeof SearchFiles>[0] & { report: (where: string, error: unknown) => void });

  const first = await files.words(meta, life.signal);
  assert.equal(first.text, null, "failed render is not returned as partial words and never called no-text");
  assert.notEqual(first.text, "");
  assert.equal(puts, 0, "nothing from a failed read is cached in the store");
  assert.equal(storeMap.size, 0);

  const second = await files.words(meta, life.signal);
  assert.ok(second.text?.includes("Typed words") && second.text?.includes("SecretOcrLantern"), "next occasion retries and gets page 2 words");
  assert.equal(renders, 2, "render ran again on the next read");
  assert.equal(ocrCalls, 1);
  const third = await files.words(meta, life.signal);
  assert.equal(third.text, second.text);
  assert.equal(renders, 2, "a complete successful read is cached once");

  assert.ok(reports.length >= 1, "the failure reached the log report hook");
  const logText = reports.join("\n");
  assert.ok(!logText.includes("secret-folder-scan") && !logText.includes("Typed words") && !logText.includes("SecretOcrLantern"), "log carries neither file names nor page words: " + logText);
  life.abort();
});

test("a PDF page whose OCR fails once is retried on the next words() and not cached as no-text", async () => {
  const vault = new VaultMem(), life = new AbortController();
  const meta = vault.seed("Scans/transient-ocr.pdf", Uint8Array.of(41));
  const pdfService = fakePdf([null], { images: new Map([[1, Uint8Array.of(77)]]) });
  let ocrCalls = 0;
  const engine: Ocr = {
    kind: "flaky-ocr",
    async supported() { return true; },
    async recognize() {
      ocrCalls++;
      if (ocrCalls === 1) throw new Error("transient OCR failure");
      return "Recovered harbour beacon";
    },
  };
  let puts = 0;
  const store = memoryKeep();
  const counted: WordKeep = { ...store, async put(key, value) { puts++; await store.put(key, value); } };
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: pdfService, ocr: engine, store: counted });

  const first = await files.words(meta, life.signal);
  assert.equal(first.text, null, "failed OCR returns no words and is not reported as no-text words");
  assert.notEqual(first.why, "no-text");
  assert.equal(puts, 0);

  const second = await files.words(meta, life.signal);
  assert.equal(second.text, "Recovered harbour beacon");
  assert.equal(ocrCalls, 2, "second words() called OCR again");
  await files.words(meta, life.signal);
  assert.equal(ocrCalls, 2, "after success the completed content is cached");
  life.abort();
});

test("an attachment part whose text has no adjacent letters or digits keeps the title fallback piece", async () => {
  const { piecesOf } = await import("../../../src/workers/index/cut.ts");
  const blocks = { from: Uint32Array.of(0), to: Uint32Array.of(3), kind: Uint8Array.of(2), level: Uint8Array.of(0) };
  const parts = [{ from: 0, at: "page=1", page: 1 }];
  const pieces = [...piecesOf("Receipt", { text: "3.1", blocks, parts }, 64)];
  assert.deepEqual(pieces.map(p => p.words), ["Receipt"]);
  assert.deepEqual(pieces.map(p => [p.from, p.to]), [[0, 0]]);

  const twoParts = [{ from: 5, at: "page=2", page: 2 }];
  const shifted = [...piecesOf("Invoice", { text: "0.0 3.1", blocks: { from: Uint32Array.of(4), to: Uint32Array.of(7), kind: Uint8Array.of(2), level: Uint8Array.of(0) }, parts: twoParts }, 64)];
  assert.deepEqual(shifted.map(p => [p.words, p.from, p.to]), [["Invoice", 5, 5]]);
});

test("feature row says plainly what Windows and phones cannot read there", async () => {
  const { features } = await import("../../../src/modules/search/features.ts");
  const row = features.find(f => f.id === "search.files")!;
  assert.equal(typeof row.platforms, "object");
  if (typeof row.platforms !== "object") assert.fail("expected platform exceptions");
  const notes = row.platforms as Record<string, string | undefined>;
  assert.ok(notes.windows?.includes("language") && notes.windows.includes("codec"), "Windows row says language packs and image codecs limit what can be read");
  assert.ok(row.platformsZh && (row.platformsZh as Record<string, string>).windows, "Chinese Windows platform note present");
  assert.ok(notes.mobile?.includes("picture") && /name/.test(notes.mobile), "mobile row says pictures are found by name, not read inside on phones");
});

test("words from a private picture stay private: never OCR'd or stored, evicted when privacy changes, never vectorized", async () => {
  const vault = new VaultMem(), life = new AbortController();
  const privates = new Set<string>(["Private/secret.png"]);
  const calls: Uint8Array[] = [];
  const engine = fakeOcr(() => "private lantern phrase", calls);
  const storeMap = new Map<string, KeptWords>();
  const store: WordKeep = {
    async get(key) { return storeMap.get(key); },
    async put(key, value) { storeMap.set(key, value); },
    async evict(keys) { for (const key of keys) storeMap.delete(key); },
    async clear() { storeMap.clear(); },
  };
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: path => privates.has(path) || path.startsWith("Private/"), mobile: false, signal: life.signal, ocr: engine, store });
  const secret = vault.seed("Private/secret.png", Uint8Array.of(91));
  assert.deepEqual(await files.words(secret, life.signal), { text: null, why: "closed" });
  assert.equal(calls.length, 0, "private picture never sent to OCR process");
  assert.equal(storeMap.size, 0, "private picture never cached");

  const pub = vault.seed("Shared/pub.png", Uint8Array.of(92));
  assert.equal((await files.words(pub, life.signal)).text, "private lantern phrase");
  assert.ok(storeMap.size >= 1);
  privates.add(pub.path);
  await files.forget();
  assert.equal(storeMap.size, 0, "turning private clears cached words");
  assert.deepEqual(await files.words(pub, life.signal), { text: null, why: "closed" });
  assert.equal(calls.length, 1, "no second OCR after it became private");
  life.abort();
});

test("Windows no-reader is remembered for the session and mixed PDF typed pages stay found", async () => {
  const vault = new VaultMem(), life = new AbortController();
  let ocrAttempts = 0;
  const pdfService = fakePdf(["", "Quarterly budget report typed text"], { images: new Map([[1, Uint8Array.of(12)]]) });
  const engine: Ocr = {
    kind: "win-no-lang",
    async supported() { return true; },
    async recognize() { ocrAttempts++; throw new Refusal("no-reader", { en: "no reader", zh: "no reader" }); },
  };
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: pdfService, ocr: engine });
  const m1 = vault.seed("Docs/mixed-one.pdf", Uint8Array.of(101));
  const w1 = await files.words(m1, life.signal, false);
  assert.ok(w1.text?.includes("Quarterly budget report typed text"), "typed page words survive missing OCR engine: " + JSON.stringify(w1));
  const list1 = await files.listExcerpts({ file: "Docs/mixed-one.pdf" }, life.signal);
  assert.ok(list1.excerpts.some(row => row.page === 2 && row.text.includes("Quarterly budget report typed text")));
  assert.equal(ocrAttempts, 1);

  const m2 = vault.seed("Docs/mixed-two.pdf", Uint8Array.of(102));
  await files.words(m2, life.signal, false);
  assert.equal(ocrAttempts, 1, "no-reader remembered for the session: no second OCR call for the next file");
  life.abort();
});

test("pdf.read refusals like locked never log search.ocr and never disable OCR for other files", async () => {
  const vault = new VaultMem(), life = new AbortController();
  const reports: string[] = [];
  const ocrCalls: Uint8Array[] = [];
  const pdfService: Pdf = {
    async *read(bytes) {
      if (bytes[0] === 9) throw new Refusal("locked", listExcerpts.refuses.locked);
      yield { page: 1, text: "" };
    },
    async render(_bytes, pages) { return pages.map(page => ({ page, image: Uint8Array.of(55) })); },
  };
  const engine = fakeOcr(() => "fresh scanned beacon", ocrCalls);
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: pdfService, ocr: engine, report: (w: string) => { reports.push(w); } } as ConstructorParameters<typeof SearchFiles>[0]);
  vault.seed("Docs/locked.pdf", Uint8Array.of(9));
  await assert.rejects(files.listExcerpts({ file: "Docs/locked.pdf" }, life.signal), (e: unknown) => e instanceof Refusal && e.code === "locked");
  assert.equal(reports.length, 0, "locked PDF refusal is not an OCR engine failure and is not logged under search.ocr");

  const good = vault.seed("Scans/good-scan.pdf", Uint8Array.of(8));
  assert.equal((await files.words(good, life.signal, false)).text, "fresh scanned beacon");
  assert.equal(ocrCalls.length, 1);
  life.abort();
});

test("OCR page cap bounds OCR calls and one render pass, and pages beyond cap are reported in file unread state", async () => {
  const vault = new VaultMem(), life = new AbortController();
  let renders = 0, ocrCalls = 0;
  const pdfService: Pdf = {
    async *read() { for (let i = 0; i < 45; i++) yield { page: i + 1, text: "" }; },
    async render(_bytes, asked) { renders++; return asked.map(page => ({ page, image: Uint8Array.of(page) })); },
  };
  const engine: Ocr = {
    kind: "cap-test",
    async supported() { return true; },
    async recognize() { ocrCalls++; return "page word " + ocrCalls; },
  };
  const files = new SearchFiles({ vaultFiles: vault.vaultFiles, closed: () => false, mobile: false, signal: life.signal, pdf: pdfService, ocr: engine });
  vault.seed("Scans/big-scan.pdf", Uint8Array.of(1, 2, 3));
  const list = await files.listExcerpts({ file: "Scans/big-scan.pdf" }, life.signal);
  assert.ok(ocrCalls <= 40, "at most 40 scanned pages OCR'd per pass, got " + ocrCalls);
  assert.equal(renders, 1, "PDF rendered in one pass for the cap batch, got " + renders);
  assert.ok(list.excerpts.length > 0, "recognized pages are searchable");
  const listed = new Set(list.unread.map(row => row.page));
  for (let p = ocrCalls + 1; p <= 45; p++) assert.ok(listed.has(p), "page " + p + " beyond cap is listed as unread");
  assert.ok(list.unread.every(row => (row.page ?? 0) <= ocrCalls || row.why !== "no-text"), "pages beyond cap are not called pages with no words");
  life.abort();
});
