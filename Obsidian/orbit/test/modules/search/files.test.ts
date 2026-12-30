import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsTab } from "../../../src/contracts/config.ts";
import { registeredFiles } from "../../../src/contracts/document.ts";
import { fileReaders, find, limits, listExcerpts, type FilePart, type FindInput } from "../../../src/contracts/search.ts";
import { pdf } from "../../../src/contracts/services.ts";
import { files, Refusal, type Context, type Eye, type Item, type Point, type Service } from "../../../src/kernel/index.ts";
import { Work } from "../../../src/kernel/work.ts";
import { indexedKeep, listExcerptsOf, memoryKeep, searchFiles, SearchFiles, type Source, type WordKeep } from "../../../src/modules/search/files.ts";
import { SearchKeep } from "../../../src/modules/search/keep.ts";
import { createPdf } from "../../../src/platform/services/pdf.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { ToIndex } from "../../../src/shared/search/types.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { noVectors } from "../../kit/vectors.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";

const encoder = new TextEncoder();

function fakePdf(calls: { count: number } = { count: 0 }) {
  return createPdf(async () => ({
    getDocument: ({ data }: { readonly data: Uint8Array }) => ({
      promise: (async () => {
        calls.count++;
        const spec = JSON.parse(new TextDecoder().decode(data)) as { readonly locked?: boolean; readonly damaged?: boolean; readonly pages?: readonly (string | null)[] };
        if (spec.locked) { const error = new Error("locked"); error.name = "PasswordException"; throw error; }
        if (spec.damaged) { const error = new Error("bad"); error.name = "InvalidPDFException"; throw error; }
        const pages = spec.pages ?? [];
        return {
          numPages: pages.length,
          async getPage(page: number) {
            return {
              async getTextContent() {
                const line = pages[page - 1] ?? null;
                return { items: line === null ? [] : [{ str: line, hasEOL: true }] };
              },
            };
          },
          async destroy() {},
        };
      })(),
    }),
  }));
}

const pdfBytes = (spec: unknown) => encoder.encode(JSON.stringify(spec));

function zip(entries: readonly { readonly name: string; readonly data: Uint8Array; readonly method?: number; readonly body?: Uint8Array; readonly flags?: number }[]) {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name), body = entry.body ?? entry.data, method = entry.method ?? 0, flags = entry.flags ?? 0;
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, flags, true); lv.setUint16(8, method, true);
    lv.setUint32(18, body.length, true); lv.setUint32(22, entry.data.length, true); lv.setUint16(26, name.length, true);
    local.set(name, 30);
    parts.push(local, body);
    const cen = new Uint8Array(46 + name.length), cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, flags, true); cv.setUint16(10, method, true);
    cv.setUint32(20, body.length, true); cv.setUint32(24, entry.data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
    cen.set(name, 46);
    central.push(cen);
    offset += local.length + body.length;
  }
  const centered = central.reduce((n, c) => n + c.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centered, true); ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end], out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}

async function deflate(data: Uint8Array) {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function docx(words: string) {
  const xml = `<w:document><w:body><w:p><w:r><w:t>${words}</w:t></w:r></w:p></w:body></w:document>`;
  const raw = encoder.encode(xml);
  return zip([{ name: "word/document.xml", data: raw, method: 8, body: await deflate(raw) }]);
}

function plain(pdfCalls = { count: 0 }, extra: { readonly mobile?: boolean; readonly given?: readonly Source[]; readonly store?: WordKeep; readonly closed?: Set<string> } = {}) {
  const world = new World(), clock = new Device(world, []).clock, life = new AbortController();
  const closed = extra.closed ?? new Set<string>();
  const disk = new MemoryFiles({ clock, signal: life.signal, emit: () => {}, coalesceMs: 2 });
  const files = new SearchFiles({
    vaultFiles: disk.service, closed: path => closed.has(path), mobile: extra.mobile ?? false, signal: life.signal, pdf: fakePdf(pdfCalls),
    ...(extra.given ? { given: () => extra.given! } : {}), store: extra.store ?? memoryKeep(),
  });
  return { world, clock, life, disk, files, closed, calls: pdfCalls };
}

function searching(options: { readonly mobile?: boolean; readonly pdfCalls?: { count: number }; readonly store?: WordKeep; readonly source?: Source } = {}) {
  const world = new World(), clock = new Device(world, []).clock, life = new AbortController();
  const pool = createFakeWorkers({ signal: life.signal });
  const errors: unknown[] = [];
  const work = new Work(clock, (_, error) => errors.push(error));
  const state: { keep?: SearchKeep } = {};
  const sent: ToIndex[] = [];
  const disk = new MemoryFiles({ clock, signal: life.signal, emit: (_, change) => state.keep?.changed(change), coalesceMs: 2 });
  const calls = options.pdfCalls ?? { count: 0 };
  const files = new SearchFiles({
    vaultFiles: disk.service, closed: path => state.keep?.closed(path) ?? false, mobile: options.mobile ?? false,
    signal: life.signal, pdf: fakePdf(calls), store: options.store ?? memoryKeep(),
    ...(options.source ? { given: () => [options.source!] } : {}),
  });
  pool.register("index", worker => {
    const post = createIndex({
      store: noVectors(),
      readQuestion, now: clock.now, send: worker.post, later: (ms, run) => world.later(ms, run),
      nameFit: (sheet, names) => {
        const at = sheet.title.toLowerCase().indexOf(names.toLowerCase());
        return at < 0 ? null : { title: [{ from: at, to: at + names.length }], text: [] };
      },
      scoreOf: () => 0,
      sheetOf: (path, text) => ({
        path, text, title: path.split("/").pop()!.replace(/\.md$/, ""), aliases: [], links: [], tags: [], properties: {},
        blocks: { from: Uint32Array.from(text ? [0] : []), to: Uint32Array.from(text ? [text.length] : []), kind: Uint8Array.from(text ? [2] : []), level: Uint8Array.from(text ? [0] : []) },
      }),
      placesOf: (sheet, fit) => ({ version: "rev", places: fit.text.map(span => ({ at: "/p", in: "text" as const, under: [], excerpt: sheet.text, marks: [span] })) }),
    });
    worker.onMessage(message => { sent.push(message as ToIndex); post(message as ToIndex); });
  });
  const keep = new SearchKeep({
    vault: disk.service, workers: pool.service, mobile: options.mobile ?? false, signal: life.signal, work, now: clock.now,
    readWords: (file, signal) => files.words(file, signal), forgetWords: change => files.forget(change), moved() {},
  });
  state.keep = keep;
  keep.guard({ privacy: path => path.startsWith("Private/") ? "private" : "shared" });
  const excluded = new Set<string>();
  keep.scope({ why: path => excluded.has(path) ? "excluded" : null, watch: () => () => {} });
  const find = async (words: string, input: Partial<FindInput> = {}, signal = life.signal) => {
    const pages = keep.find({ words, ...input }, signal);
    for (;;) {
      const page = await pages.next();
      if (page.done) return page.value;
    }
  };
  const end = () => {
    life.abort();
    assert.deepEqual(errors, []);
    work.end();
  };
  return { world, disk, files, keep, find, sent, calls, end };
}

test("attachment cache evicts changed, deleted and restricted paths even while search sleeps, and clears on policy and rebuild", { tags: ["search.files", "search.closed-folders"] }, async () => {
  const keys = new Set<string>();
  const store: WordKeep = {
    async get() { return undefined; },
    async put(key) { keys.add(key); },
    async evict(gone) { for (const key of gone) keys.delete(key); },
    async clear() { keys.clear(); },
  };
  const v = searching({ store });
  const file = "Files/a.pdf", bytes = pdfBytes({ pages: ["private"] });
  const read = () => v.files.listExcerpts({ file }, new AbortController().signal);
  v.keep.folders(["Closed"]);
  const flush = () => v.world.run(v.world.now + 5);
  for (const invalidate of [
    () => v.disk.remove(file), () => v.disk.put(file, "new"),
    () => v.disk.rename(file, "Closed/a.pdf"), () => v.disk.rename(file, "Private/a.pdf"),
    () => v.keep.folders(["Closed", "Files"]), () => v.keep.policyChanged(), () => v.keep.rebuild(),
  ]) {
    v.disk.seed(file, bytes);
    const before = v.calls.count;
    await read();
    assert.equal(v.calls.count, before + 1);
    assert.equal(keys.size, 1);
    await invalidate();
    await flush();
    assert.equal(keys.size, 0);
    v.keep.folders(["Closed"]);
  }
  v.disk.seed(file, bytes);
  await read();
  v.disk.put(file, pdfBytes({ pages: ["replacement"] }));
  assert.equal((await read()).excerpts[0]?.text, "replacement");
  assert.equal(keys.size, 1);
  await flush();
  assert.equal(keys.size, 0);
  v.end();
});

test("a rename from an uncached source evicts the cached destination even for identical bytes", { tags: ["search.files"] }, async () => {
  const v = searching();
  const file = "Files/report.pdf", signal = new AbortController().signal;
  try {
    v.disk.seed(file, pdfBytes({ pages: ["harbour"] }));
    await v.files.listExcerpts({ file }, signal);
    assert.equal(v.calls.count, 1);
    await v.keep.changed({ files: [], moved: [{ from: "Files/unseen.pdf", to: file, folder: false, origin: { is: "other" } }] });
    await v.files.listExcerpts({ file }, signal);
    assert.equal(v.calls.count, 2);
  } finally { v.end(); }
});

test("attachment cache isolates Canvas and text readers", { tags: ["search.files"] }, async () => {
  const raw = JSON.stringify({ nodes: [{ text: "harbour" }] });
  const v = plain();
  v.disk.seed("map.canvas", raw);
  v.disk.seed("map.txt", raw);
  const read = async (file: string) => (await v.files.listExcerpts({ file }, v.life.signal)).excerpts[0]?.text;
  assert.equal(await read("map.canvas"), "harbour");
  assert.equal(await read("map.txt"), raw);
  v.life.abort();
});

test("attachment cache failures do not poison future opens or prevent live extraction", { tags: ["search.files"] }, async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  let attempts = 0;
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
    open() { attempts++; throw new DOMException("blocked", "SecurityError"); },
  } });
  try {
    const cache = indexedKeep("synthetic");
    await assert.rejects(cache.get("a"), DOMException);
    await assert.rejects(cache.get("b"), DOMException);
    assert.equal(attempts, 2);
  } finally {
    if (original) Object.defineProperty(globalThis, "indexedDB", original);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  }
  const quota = async () => { throw new DOMException("full", "QuotaExceededError"); };
  for (const store of [{ ...memoryKeep(), get: quota }, { ...memoryKeep(), put: quota }]) {
    const limited = plain(undefined, { store });
    limited.disk.seed("test.txt", "fresh");
    assert.equal((await limited.files.listExcerpts({ file: "test.txt" }, limited.life.signal)).excerpts[0]?.text, "fresh");
    limited.life.abort();
  }
});

test("attachment excerpts fit the search.find output including both ellipses and surrogate boundaries", { tags: ["search.files"] }, async () => {
  const v = searching();
  for (const [n, start] of [0, 301, 602].entries()) v.disk.seed(n + ".txt", "🚢".repeat(start) + "quay" + "🚢".repeat(602 - start));
  const answer = await v.world.finish(v.find("quay"));
  find.output.check(answer, "out");
  assert.equal(answer.found.length, 3);
  for (const row of answer.found) {
    const { excerpt, marks } = row.places[0]!;
    assert.ok(excerpt.length <= limits.excerpt && excerpt.isWellFormed());
    assert.equal(excerpt.slice(marks[0]!.from, marks[0]!.to), "quay");
  }
  v.end();
});

test("attachment extraction may outlast the worker silence deadline", { tags: ["search.files"] }, async () => {
  const v = searching({ source: { what: "pdf", endings: ["pdf"], read: async () => ({
    async *read() { await v.world.pause(2_500); yield { at: "page=1", page: 1, text: "harbour" }; },
  }) } });
  v.disk.seed("slow.pdf", "sample");
  const result = await v.world.finish(v.find("harbour"));
  assert.equal(result.found[0]?.file, "slow.pdf");
  v.end();
});

test("attachment cancellation reaches the reader and releases the queue before a slow host returns", { tags: ["search.files"] }, async () => {
  const cancel = new AbortController();
  const signals: AbortSignal[] = [];
  const v = searching({ source: { what: "pdf", endings: ["pdf"], read: async () => ({
    async *read(_, signal) {
      signals.push(signal);
      await v.world.pause(5_000);
      yield { at: "page=1", page: 1, text: "late" };
    },
  }) } });
  v.disk.seed("slow.pdf", "sample");
  v.disk.seed("fresh.txt", "fresh");
  const result = assert.rejects(v.find("late", {}, cancel.signal), (e: unknown) => e instanceof Refusal && e.code === "stopped");
  await v.world.run(v.world.now + 100);
  assert.equal(signals.length, 1);
  cancel.abort();
  await v.world.run(v.world.now + 10);
  await result;
  assert.ok(signals[0]!.aborted);
  let value = "";
  const next = v.files.listExcerpts({ file: "fresh.txt" }, new AbortController().signal).then(row => { value = row.excerpts[0]!.text; });
  await v.world.run(v.world.now + 100);
  assert.equal(value, "fresh");
  await next;
  v.end();
});

test("attachment Word parsing rejects unclosed runs", { tags: ["search.files"] }, async () => {
  const v = plain();
  const raw = encoder.encode("<w:t>".repeat(5_000));
  v.disk.seed("bad.docx", zip([{ name: "word/document.xml", data: raw }]));
  await assert.rejects(v.files.listExcerpts({ file: "bad.docx" }, v.life.signal), (e: unknown) => e instanceof Refusal && e.code === "damaged");
  v.life.abort();
});

test("attachment Word parsing decodes only own XML entities", { tags: ["search.files"] }, async () => {
  const v = plain();
  v.disk.seed("safe.docx", await docx("a &amp; &toString; &constructor; b"));
  const row = await v.files.listExcerpts({ file: "safe.docx" }, v.life.signal);
  assert.equal(row.excerpts[0]?.text, "a & &toString; &constructor; b\n");
  v.life.abort();
});

test("a locked, a damaged, a scanned and a 300-page PDF say what they are through search.list-excerpts, with Word, canvas and text", { tags: ["search.files"] }, async () => {
  const v = plain();
  v.disk.seed("Files/locked.pdf", pdfBytes({ locked: true }));
  v.disk.seed("Files/damaged.pdf", pdfBytes({ damaged: true }));
  v.disk.seed("Files/scanned.pdf", pdfBytes({ pages: [null, null] }));
  v.disk.seed("Files/long.pdf", pdfBytes({ pages: Array.from({ length: 300 }, (_, i) => `tide ${i + 1}`) }));
  v.disk.seed("Files/notes.txt", "quay line\nsecond line");
  v.disk.seed("Files/report.docx", await docx("harbour &amp; word"));
  v.disk.seed("Files/map.canvas", JSON.stringify({ nodes: [{ id: "a", type: "text", text: "quarry", x: 0, y: 0 }, { id: "b", type: "group", label: "quay path", x: 0, y: 10 }], edges: [{ id: "e", fromNode: "a", toNode: "b", label: "to quay" }] }));
  v.disk.seed("Files/photo.png", new Uint8Array([1, 2, 3]));
  v.disk.seed("Private/secret.txt", "quay");
  v.closed.add("Private/secret.txt");
  const run = (input: Parameters<SearchFiles["listExcerpts"]>[0], resolve?: (key: string) => string | undefined) => v.files.listExcerpts(input, v.life.signal, resolve);
  const refuses = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code && error.message === (listExcerpts.refuses as Record<string, { readonly en: string }>)[code]!.en;
  await assert.rejects(run({ file: "Files/locked.pdf" }), refuses("locked"));
  await assert.rejects(run({ file: "Files/damaged.pdf" }), refuses("damaged"));
  await assert.rejects(run({ file: "Files/scanned.pdf" }), refuses("no-text"));
  await assert.rejects(run({ file: "Files/photo.png" }), refuses("no-reader"));
  await assert.rejects(run({ file: "Private/secret.txt" }), refuses("closed"));
  await assert.rejects(run({ file: "Files/none.txt" }), refuses("no-file"));
  const long = await run({ file: "Files/long.pdf", budget: 40 });
  assert.equal(long.pages, 300);
  assert.equal(long.version.length, 10);
  assert.equal(long.excerpts[0]?.page, 1);
  assert.equal(long.excerpts[0]?.at, "page=1");
  assert.ok(long.next);
  const later = await run({ file: "Files/long.pdf", page: 150, budget: 12 });
  assert.equal(later.excerpts[0]?.page, 150);
  const more = await run({ file: "Files/long.pdf", after: long.next! });
  assert.equal(more.pages, 300);
  assert.ok((more.excerpts[0]?.page ?? 0) > 1);
  const text = await run({ file: "Files/notes.txt" });
  assert.deepEqual(text.excerpts, [{ at: "part=1", page: null, text: "quay line\nsecond line" }]);
  assert.equal(text.pages, null);
  assert.match((await run({ file: "Files/report.docx" })).excerpts[0]!.text, /harbour & word/);
  const canvas = await run({ file: "Files/map.canvas" });
  assert.match(canvas.excerpts[0]!.text, /quarry/);
  assert.match(canvas.excerpts[0]!.text, /to quay/);
  assert.match((await run({ file: "file:note", }, key => key === "file:note" ? "Files/notes.txt" : undefined)).excerpts[0]!.text, /quay/);
  assert.equal((await run({ file: "Files/notes.txt", budget: 5 })).next !== null, true);
  v.life.abort();
});

test("a folder closed during a cache lookup blocks both the answer and indexing", { tags: ["search.files", "search.closed-folders"] }, async () => {
  const path = "Files/plan.pdf", closed = new Set<string>();
  const store: WordKeep = {
    ...memoryKeep(),
    async get() {
      closed.add(path);
      return { text: "private", parts: [{ at: "page=1", page: 1, text: "private" }] };
    },
    async put() { assert.fail("a closed file must not be cached"); },
  };
  const v = plain({ count: 0 }, { closed, store });
  v.disk.seed(path, pdfBytes({ pages: ["private"] }));
  await assert.rejects(v.files.listExcerpts({ file: path }, v.life.signal), (error: unknown) => error instanceof Refusal && error.code === "closed");
  closed.clear();
  const info = v.disk.service.get(path)!;
  assert.deepEqual(await v.files.words({ path, changed: info.changed, bytes: info.bytes, created: info.created ?? null }, v.life.signal), { text: null, why: "closed" });
  assert.equal(v.calls.count, 0);
  v.life.abort();
});

test("a picture is found by name until somebody gives a reader", { tags: ["search.files"] }, async () => {
  const part: FilePart = { at: "part=1", page: null, text: "sunset over the quay" };
  const reader: Source = { what: "picture", endings: ["png"], read: async () => ({ async *read() { yield part; } }) };
  const v = plain({ count: 0 }, { given: [reader] });
  v.disk.seed("Files/sunset.png", new Uint8Array([1]));
  assert.deepEqual((await v.files.listExcerpts({ file: "Files/sunset.png" }, v.life.signal)).excerpts, [part]);
  v.life.abort();
  const closed = plain();
  closed.disk.seed("Files/sunset.png", new Uint8Array([1]));
  await assert.rejects(closed.files.listExcerpts({ file: "Files/sunset.png" }, closed.life.signal), (error: unknown) => error instanceof Refusal && error.code === "no-reader");
  closed.life.abort();
});

test("attachment words are indexed incrementally, kept by digest of the bytes, matched at their page and say what was left out", { tags: ["search.files", "search.left-out"] }, async () => {
  const v = searching();
  const survey = pdfBytes({ pages: ["introduction", "the quay is deep", "appendix"] });
  v.disk.seed("Notes/Diary.md", "quay in a note");
  v.disk.seed("Attachments/Survey.pdf", survey);
  v.disk.seed("Attachments/Notes.txt", "quay in text");
  v.disk.seed("Attachments/Photo.png", new Uint8Array([1, 2, 3]));
  v.disk.seed("Attachments/Scan.pdf", pdfBytes({ pages: [null, null] }));
  v.disk.seed("Closed/Harbour.pdf", pdfBytes({ pages: ["quay hidden"] }));
  v.keep.folders(["Closed"]);
  const answer = await v.world.finish(v.find("quay"));
  const found = answer.found.map(row => [row.file, row.kind, row.places[0]?.at]);
  assert.deepEqual(found.sort(), [["Attachments/Notes.txt", "file", "part=1"], ["Attachments/Survey.pdf", "file", "page=2"], ["Notes/Diary.md", "note", "/p"]]);
  const surveyHit = answer.found.find(row => row.file === "Attachments/Survey.pdf")!;
  assert.match(surveyHit.places[0]!.excerpt, /quay/);
  assert.equal(surveyHit.version?.length, 10);
  const left = new Map(answer.left.map(entry => [`${entry.why}/${entry.what}`, entry.count]));
  assert.equal(left.get("names-only/picture"), 1);
  assert.equal(left.get("no-text/pdf"), 1);
  assert.ok(!answer.found.some(row => row.file?.startsWith("Closed/")));
  await assert.rejects(v.files.listExcerpts({ file: "Closed/Harbour.pdf" }, new AbortController().signal), (error: unknown) => error instanceof Refusal && error.code === "closed");
  const before = v.calls.count;
  v.disk.rename("Attachments/Survey.pdf", "Attachments/Renamed.pdf");
  const renamed = await v.world.finish(v.find("quay"));
  assert.ok(renamed.found.some(row => row.file === "Attachments/Renamed.pdf" && row.places[0]?.at === "page=2"));
  assert.equal(v.calls.count, before);
  v.disk.put("Attachments/Notes.txt", "nothing left");
  const changed = await v.world.finish(v.find("quay"));
  assert.ok(!changed.found.some(row => row.file === "Attachments/Notes.txt"));
  const fresh = await v.world.finish(v.find("nothing"));
  assert.deepEqual(fresh.found.map(row => row.file), ["Attachments/Notes.txt"]);
  v.disk.remove("Attachments/Notes.txt");
  const removed = await v.world.finish(v.find("nothing"));
  assert.equal(removed.found.length, 0);
  v.end();
});

test("a phone searches attachments by name, reads one file when asked, and says what was not searched there", { tags: ["search.files", "search.left-out"] }, async () => {
  const calls = { count: 0 };
  const v = searching({ mobile: true, pdfCalls: calls });
  v.disk.seed("Attachments/Survey.pdf", pdfBytes({ pages: ["the quay is deep"] }));
  v.disk.seed("Attachments/Timetable", "morning crossing");
  const named = await v.world.finish(v.find("Survey"));
  assert.deepEqual(named.found.map(row => [row.file, row.places[0]?.in]), [["Attachments/Survey.pdf", "name"]]);
  assert.equal(calls.count, 0);
  assert.deepEqual(named.left.find(entry => entry.what === "pdf"), { why: "inside-on-computer", what: "pdf", count: 1 });
  assert.deepEqual(named.left.find(entry => entry.what === null), { why: "inside-on-computer", what: null, count: 1 });
  const one = await v.files.listExcerpts({ file: "Attachments/Survey.pdf" }, new AbortController().signal);
  assert.equal(one.pages, 1);
  assert.match(one.excerpts[0]!.text, /quay/);
  assert.equal(calls.count, 1);
  v.end();
});

test("the module gives its readers and list-excerpts the vault and the closed-folder rule, resolving a file key", { tags: ["search.files"] }, async () => {
  const v = plain();
  v.disk.seed("Files/notes.txt", "quay line");
  const context = Object.assign({} as Context, {
    device: "device-1", me: "me", workspace: { kind: "solo", name: "vault" }, signal: v.life.signal,
    has: (service: Service) => service === files || service === pdf || service === settingsTab,
    use: <T,>(service: Service<T>): T => service === files ? v.disk.service as T : service === settingsTab ? { device: { form: "computer" } } as T : fakePdf() as T,
    defer: () => {},
    items: <D, C>(_point: Point<D, C>, show: (items: readonly Item<D, C>[]) => void) => { show([]); return () => {}; },
  });
  const found = searchFiles(context, { closed: path => v.closed.has(path) });
  const run = listExcerptsOf(found);
  const eye = Object.assign({} as Eye, { signal: v.life.signal, get: (of: unknown, key: string) => of === registeredFiles && key === "file:k" ? { path: "Files/notes.txt", gone: false } : undefined });
  const out = await run({ file: "file:k" }, eye);
  listExcerpts.output.check(out, "search.list-excerpts");
  assert.deepEqual(out.excerpts, [{ at: "part=1", page: null, text: "quay line" }]);
  v.closed.add("Files/notes.txt");
  await assert.rejects(run({ file: "Files/notes.txt" }, eye), (error: unknown) => error instanceof Refusal && error.code === "closed");
  assert.ok(fileReaders && settingsTab);
  v.life.abort();
});
