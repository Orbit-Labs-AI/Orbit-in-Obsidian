import { settingsTab } from "../../contracts/config.ts";
import { registeredFiles, type FileKey } from "../../contracts/document.ts";
import { fileReaders, listExcerpts, limits, type FilePart, type FileReader, type LeftOut } from "../../contracts/search.ts";
import { ocr, pdf, type Ocr, type Pdf, type PdfPageImage } from "../../contracts/services.ts";
import { digest, files, Refusal, type Context, type Eye, type Item, type Of } from "../../kernel/index.ts";
import { hash } from "../../shared/markdown/units.ts";
import type { FileChange, Files } from "../../kernel/index.ts";
import type { NamedFile, WordPart } from "../../shared/search/types.ts";
import type { WordsRead } from "./keep.ts";
import { onStop } from "./line.ts";

export const COMPUTER_BYTES = 50_000_000;
export const MOBILE_BYTES = 20_000_000;
export const UNPACKED_BYTES = 200_000_000;

const STOP = { en: "Reading stopped.", zh: "读取已停止。" };
const TEXT_ENDINGS = ["txt", "csv", "tsv", "json", "yaml", "yml", "log", "xml", "html", "htm"] as const;
const PICTURE_ENDINGS: readonly string[] = ["png", "jpg", "jpeg", "webp", "heic"];
const OCR_BATCH = 8;

export class OcrGate {
  readonly #causes = new Set<string>();
  readonly #waiters = new Set<() => void>();
  #run = new AbortController();

  get paused(): boolean { return this.#causes.size > 0; }

  pause(cause: string, on: boolean) {
    const was = this.#causes.size > 0;
    if (on) this.#causes.add(cause);
    else this.#causes.delete(cause);
    const now = this.#causes.size > 0;
    if (!was && now) this.#run.abort();
    else if (was && !now) {
      this.#run = new AbortController();
      for (const wake of [...this.#waiters]) wake();
    }
  }

  async run<T>(signal: AbortSignal, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    for (;;) {
      if (signal.aborted) throw new Refusal("stopped", STOP);
      if (this.paused) {
        await this.#open(signal);
        continue;
      }
      const run = this.#run.signal;
      try { return await fn(AbortSignal.any([signal, run])); }
      catch (error) {
        if (signal.aborted) throw new Refusal("stopped", STOP);
        if (!run.aborted) throw error;
      }
    }
  }

  #open(signal: AbortSignal): Promise<void> {
    if (!this.paused) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => { this.#waiters.delete(done); unwatch(); };
      const done = () => { cleanup(); resolve(); };
      const stop = () => { cleanup(); reject(new Refusal("stopped", STOP)); };
      this.#waiters.add(done);
      const unwatch = onStop(signal, stop);
      if (!this.paused) done();
    });
  }
}

interface GateBattery extends EventTarget { readonly charging: boolean }
interface GateDocument extends EventTarget { readonly hidden: boolean }

export function browserOcrGate(life: AbortSignal, env?: {
  readonly doc?: GateDocument | undefined;
  readonly battery?: (() => Promise<GateBattery | undefined>) | undefined;
}): OcrGate {
  const gate = new OcrGate();
  const doc = env && "doc" in env ? env.doc : typeof document === "undefined" ? undefined : document;
  const getBattery = env?.battery ?? (() => {
    if (typeof navigator === "undefined") return Promise.resolve(undefined);
    const nav = navigator as { getBattery?: () => Promise<GateBattery> };
    return nav.getBattery ? nav.getBattery() : Promise.resolve(undefined);
  });
  let onBattery = false, hidden = Boolean(doc?.hidden), frozen = false;
  const sync = () => {
    gate.pause("battery", onBattery);
    gate.pause("window", hidden || frozen);
  };
  sync();
  doc?.addEventListener("visibilitychange", () => { hidden = doc.hidden; sync(); }, { signal: life });
  doc?.addEventListener("freeze", () => { frozen = true; sync(); }, { signal: life });
  doc?.addEventListener("resume", () => { frozen = false; sync(); }, { signal: life });
  void Promise.resolve().then(getBattery).then(battery => {
    if (!battery || life.aborted) return;
    const update = () => { onBattery = !battery.charging; sync(); };
    update();
    battery.addEventListener("chargingchange", update, { signal: life });
  }, () => undefined);
  return gate;
}

async function* picturePartsWithOcr(service: Ocr, bytes: Uint8Array, signal: AbortSignal, gate?: OcrGate): AsyncGenerator<FilePart> {
  if (signal.aborted) throw new Refusal("stopped", STOP);
  const text = gate ? await gate.run(signal, local => service.recognize(bytes, local)) : await service.recognize(bytes, signal);
  yield { at: "page=1", page: 1, text: text.trim() };
}

async function* pdfPartsWithOcr(pdfService: Pdf, service: Ocr, bytes: Uint8Array, signal: AbortSignal, gate?: OcrGate): AsyncGenerator<FilePart> {
  const pages: { readonly page: number; readonly text: string }[] = [];
  for await (const page of pdfService.read(bytes, signal)) {
    if (signal.aborted) throw new Refusal("stopped", STOP);
    pages.push({ page: page.page, text: page.text });
  }
  const render = pdfService.render;
  const blank = pages.filter(page => !page.text.trim()).map(page => page.page);
  const recognized = new Map<number, string>();
  if (render && blank.length) {
    const bind = render.bind(pdfService);
    for (let at = 0; at < blank.length; at += OCR_BATCH) {
      if (signal.aborted) throw new Refusal("stopped", STOP);
      let images: readonly PdfPageImage[] = [];
      try { images = await bind(bytes, blank.slice(at, at + OCR_BATCH), signal); }
      catch (error) {
        if (signal.aborted || error instanceof Refusal && error.code === "stopped") throw new Refusal("stopped", STOP);
      }
      for (const item of images) {
        try {
          const text = gate ? await gate.run(signal, local => service.recognize(item.image, local)) : await service.recognize(item.image, signal);
          recognized.set(item.page, text.trim());
        } catch (error) {
          if (signal.aborted || error instanceof Refusal && error.code === "stopped") throw new Refusal("stopped", STOP);
        }
      }
    }
  }
  for (const page of pages) {
    yield { at: `page=${page.page}`, page: page.page, text: page.text.trim() ? page.text : recognized.get(page.page) ?? "" };
  }
}

type ReaderKind = "pdf" | "word" | "canvas" | "text" | "picture";
export type ListInput = Of<typeof listExcerpts.input>;
export type ListOutput = Of<typeof listExcerpts.output>;
export interface KeptWords { readonly text: string; readonly parts: readonly FilePart[] }
export interface WordKeep {
  get(digest: string): Promise<KeptWords | undefined>;
  put(digest: string, words: KeptWords): Promise<void>;
  evict(keys: ReadonlySet<string>): Promise<void>;
  clear(): Promise<void>;
}

export interface Source {
  readonly id?: string;
  readonly what: ReaderKind;
  readonly endings: readonly string[];
  readonly read: () => Promise<FileReader | undefined>;
}

interface Builtin {
  readonly what: ReaderKind;
  readonly endings: readonly string[];
  readonly read: FileReader["read"];
}

export interface FilesHome {
  readonly vaultFiles: Pick<Files, "get" | "bytes">;
  readonly closed: (path: string) => boolean;
  readonly mobile: boolean;
  readonly signal: AbortSignal;
  readonly pdf?: Pdf | undefined;
  readonly ocr?: Ocr | undefined;
  readonly gate?: OcrGate | undefined;
  readonly given?: () => readonly Source[];
  readonly store?: WordKeep | undefined;
}

export function memoryKeep(): WordKeep {
  const rows = new Map<string, KeptWords>();
  let size = 0;
  function remove(key: string) {
    size -= rows.get(key)?.text.length ?? 0;
    rows.delete(key);
  }
  return {
    async get(key) { return rows.get(key); },
    async put(key, words) {
      remove(key);
      rows.set(key, words);
      size += words.text.length;
      while (rows.size > 64 || size > 2_000_000) remove(rows.keys().next().value!);
    },
    async evict(keys) { for (const key of keys) remove(key); },
    async clear() { rows.clear(); size = 0; },
  };
}

export function indexedKeep(name: string): WordKeep {
  if (typeof indexedDB === "undefined") return memoryKeep();
  let opening: Promise<IDBDatabase> | undefined;
  const db = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore("words"); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      db.onclose = () => { opening = undefined; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { opening = undefined; throw error; });
  const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function write(apply: (store: IDBObjectStore) => void) {
    const tx = (await db()).transaction("words", "readwrite");
    apply(tx.objectStore("words"));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  return {
    async get(key) {
      const row = await done((await db()).transaction("words", "readonly").objectStore("words").get(key));
      if (!row || typeof row !== "object") return undefined;
      const kept = row as { readonly text?: unknown; readonly parts?: unknown };
      return typeof kept.text === "string" && Array.isArray(kept.parts) ? { text: kept.text, parts: kept.parts as readonly FilePart[] } : undefined;
    },
    put: (key, words) => write(store => { store.put(words, key); }),
    evict: keys => write(store => { for (const key of keys) store.delete(key); }),
    clear: () => write(store => { store.clear(); }),
  };
}

const decoder = new TextDecoder("utf-8");

function endingOf(path: string) {
  const slash = path.lastIndexOf("/"), dot = path.lastIndexOf(".");
  if (dot <= slash + 1) return null;
  return path.slice(dot + 1).toLowerCase();
}

function cleanEnding(ending: string) {
  return ending.toLowerCase().replace(/^\./, "");
}

function damaged() {
  return new Refusal("damaged", listExcerpts.refuses.damaged);
}

function xmlText(text: string) {
  const named: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, code: string) => {
    if (code[0] === "#") {
      const point = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    return Object.hasOwn(named, code) ? named[code]! : whole;
  });
}

function docxWords(xml: string) {
  const pieces: string[] = [];
  let cursor = 0, text = false;
  while (cursor < xml.length) {
    const start = xml.indexOf("<", cursor);
    if (start < 0) break;
    const end = xml.indexOf(">", start + 1);
    if (end < 0) throw damaged();
    const tag = xml.slice(start + 1, end);
    if (text) {
      if (tag !== "/w:t") throw damaged();
      pieces.push(xmlText(xml.slice(cursor, start)));
      text = false;
    } else if (/^w:t(?:\s|$)/.test(tag) && !tag.endsWith("/")) text = true;
    else if (tag === "/w:p" || /^w:(?:br|cr)\b/.test(tag)) pieces.push("\n");
    else if (/^w:tab\b/.test(tag)) pieces.push("\t");
    cursor = end + 1;
  }
  if (text) throw damaged();
  return pieces.join("");
}

async function inflate(data: Uint8Array, signal: AbortSignal) {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    if (signal.aborted) { await reader.cancel(); throw new Refusal("stopped", STOP); }
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    size += value.byteLength;
    if (size > UNPACKED_BYTES) { await reader.cancel(); throw new Refusal("too-large", listExcerpts.refuses["too-large"]); }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.byteLength; }
  return decoder.decode(all);
}

async function docxXml(bytes: Uint8Array, signal: AbortSignal) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let at = bytes.length - 22, least = Math.max(0, bytes.length - 65_557); at >= least; at--) {
    if (view.getUint32(at, true) === 0x06054b50) { eocd = at; break; }
  }
  if (eocd < 0) throw damaged();
  const count = view.getUint16(eocd + 10, true);
  const start = view.getUint32(eocd + 16, true);
  if (start === 0xffffffff || count === 0xffff) throw damaged();
  let cursor = start, total = 0, found: { readonly method: number; readonly compressed: number; readonly at: number } | null = null;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) throw damaged();
    if (view.getUint16(cursor + 8, true) & 1) throw new Refusal("locked", listExcerpts.refuses.locked);
    const method = view.getUint16(cursor + 10, true);
    const compressed = view.getUint32(cursor + 20, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extra = view.getUint16(cursor + 30, true);
    const comment = view.getUint16(cursor + 32, true);
    const local = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    total += size;
    if (total > UNPACKED_BYTES) throw new Refusal("too-large", listExcerpts.refuses["too-large"]);
    if (name === "word/document.xml") found = { method, compressed, at: local };
    cursor += 46 + nameLength + extra + comment;
  }
  if (!found) throw damaged();
  if (found.method !== 0 && found.method !== 8) throw damaged();
  if (found.at + 30 > bytes.length || view.getUint32(found.at, true) !== 0x04034b50) throw damaged();
  const from = found.at + 30 + view.getUint16(found.at + 26, true) + view.getUint16(found.at + 28, true);
  const data = bytes.subarray(from, from + found.compressed);
  if (data.length < found.compressed) throw damaged();
  return found.method === 0 ? decoder.decode(data) : await inflate(data, signal);
}

function canvasWords(raw: string) {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw damaged(); }
  if (!parsed || typeof parsed !== "object") throw damaged();
  const record = parsed as { readonly nodes?: unknown; readonly edges?: unknown };
  const words = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
  const objects = (value: unknown) => Array.isArray(value) ? value.filter((one): one is Record<string, unknown> => !!one && typeof one === "object") : [];
  const nodes = objects(record.nodes).sort((a, b) => number(a.y) - number(b.y) || number(a.x) - number(b.x));
  const lines: string[] = [];
  for (const node of nodes) {
    for (const field of [node.text, node.label, node.file, node.subpath, node.url]) {
      const written = words(field);
      if (written) lines.push(written);
    }
  }
  for (const edge of objects(record.edges)) {
    const written = words(edge.label);
    if (written) lines.push(written);
  }
  return lines.join("\n");
}

export function digestOf(bytes: Uint8Array) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let at = 0; at < bytes.byteLength; at++) {
    const byte = bytes[at]!;
    a = Math.imul(a ^ byte, 0x01000193);
    b = Math.imul(b ^ (byte + at), 0x85ebca6b) ^ (b >>> 13);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

export function joinWords(pieces: readonly FilePart[]): { readonly text: string; readonly marks: readonly WordPart[] } {
  let text = "";
  const marks: WordPart[] = [];
  for (const piece of pieces) {
    if (!piece.text.trim()) continue;
    if (text) text += "\n";
    marks.push({ from: text.length, at: piece.at, page: piece.page });
    text += piece.text;
  }
  return { text, marks };
}

function leftWhy(error: unknown): LeftOut {
  if (!(error instanceof Refusal)) return "unread";
  switch (error.code) {
    case "too-large": return "too-large";
    case "no-text": return "no-text";
    case "closed": return "closed";
    case "no-reader": return "names-only";
    default: return "unread";
  }
}

function asRefusal(error: unknown): Refusal {
  if (!(error instanceof Refusal)) return damaged();
  switch (error.code) {
    case "stopped": return error;
    case "locked": return new Refusal("locked", listExcerpts.refuses.locked);
    case "no-text": return new Refusal("no-text", listExcerpts.refuses["no-text"]);
    case "too-large": return new Refusal("too-large", listExcerpts.refuses["too-large"]);
    case "no-reader": return new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
    case "closed": return new Refusal("closed", listExcerpts.refuses.closed);
    case "no-file": return new Refusal("no-file", listExcerpts.refuses["no-file"]);
    default: return damaged();
  }
}

const isFileKey = (value: string): value is FileKey => value.startsWith("file:");

export class SearchFiles {
  readonly #home: FilesHome;
  readonly #builtin: readonly Builtin[];
  #given: readonly Source[] = [];
  #ocrChecked: Promise<Ocr | undefined> | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #memory = memoryKeep();
  readonly #keys = new Map<string, string>();
  readonly #pending = new Map<AbortController, string>();
  #storage: Promise<unknown> = Promise.resolve();
  #dirty = false;

  constructor(home: FilesHome) {
    this.#home = home;
    this.#builtin = this.#readers();
    this.#given = home.given?.() ?? [];
  }

  #readers(): readonly Builtin[] {
    const pdfService = this.#home.pdf;
    return [
      {
        what: "pdf", endings: ["pdf"],
        async *read(file, signal) {
          if (!pdfService) throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
          for await (const page of pdfService.read(file.bytes, signal)) {
            yield { at: `page=${page.page}`, page: page.page, text: page.text };
          }
        },
      },
      {
        what: "word", endings: ["docx"],
        async *read(file, signal) {
          yield { at: "part=1", page: null, text: docxWords(await docxXml(file.bytes, signal)) };
        },
      },
      {
        what: "canvas", endings: ["canvas"],
        async *read(file) {
          yield { at: "part=1", page: null, text: canvasWords(decoder.decode(file.bytes)) };
        },
      },
      {
        what: "text", endings: [...TEXT_ENDINGS],
        async *read(file) {
          yield { at: "part=1", page: null, text: decoder.decode(file.bytes) };
        },
      },
    ];
  }

  given(items: readonly Item<{ readonly what: ReaderKind; readonly endings: readonly string[] }, FileReader>[]) {
    this.#given = items.map(item => ({
      id: JSON.stringify([item.module, item.id]),
      what: item.data.what,
      endings: item.data.endings,
      read: async () => item.code ?? await item.load(),
    }));
  }

  get #limit() { return this.#home.mobile ? MOBILE_BYTES : COMPUTER_BYTES; }

  #ocrService(): Promise<Ocr | undefined> {
    if (this.#home.mobile || !this.#home.ocr) return Promise.resolve(undefined);
    const service = this.#home.ocr;
    return this.#ocrChecked ??= service.supported().then(ok => ok ? service : undefined, () => undefined);
  }

  async #readerFor(path: string) {
    const ending = endingOf(path);
    if (!ending) return null;
    for (const source of this.#given) {
      if (!source.endings.some(one => cleanEnding(one) === ending)) continue;
      const reader = await source.read();
      if (reader) return { read: reader.read, key: [source.id ?? "contributed", source.what, ending] };
    }
    if (PICTURE_ENDINGS.includes(ending)) {
      const service = await this.#ocrService();
      if (!service) return null;
      const gate = this.#home.gate;
      return {
        read: (file: { readonly path: string; readonly bytes: Uint8Array }, signal: AbortSignal) => picturePartsWithOcr(service, file.bytes, signal, gate),
        key: ["ocr-picture", service.kind, ending],
      };
    }
    for (const built of this.#builtin) {
      if (!built.endings.includes(ending)) continue;
      if (built.what === "pdf") {
        const service = await this.#ocrService();
        const pdfService = this.#home.pdf;
        if (service && pdfService?.render) {
          const gate = this.#home.gate;
          return {
            read: (file: { readonly path: string; readonly bytes: Uint8Array }, signal: AbortSignal) => pdfPartsWithOcr(pdfService, service, file.bytes, signal, gate),
            key: ["ocr-pdf", service.kind, ending],
          };
        }
      }
      return { read: built.read, key: ["builtin", built.what, ending] };
    }
    return null;
  }

  #cache<T>(run: (store: WordKeep) => Promise<T>): Promise<T | undefined> {
    const store = this.#home.store;
    if (!store) return Promise.resolve(undefined);
    const result = this.#storage.then(async () => {
      try {
        if (this.#dirty) { await store.clear(); this.#dirty = false; }
        return await run(store);
      } catch {
        this.#dirty = true;
        return undefined;
      }
    });
    this.#storage = result.then(() => undefined);
    return result;
  }

  async #evict(keys: ReadonlySet<string>) {
    if (keys.size) await Promise.all([this.#memory.evict(keys), this.#cache(store => store.evict(keys))]);
  }

  async forget(change?: FileChange) {
    if (!change || change.moved.some(move => move.folder)) {
      for (const controller of this.#pending.keys()) controller.abort();
      this.#keys.clear();
      await Promise.all([this.#memory.clear(), this.#cache(store => store.clear())]);
      return;
    }
    const paths = new Set(change.files.map(file => file.path));
    const keys = new Set<string>();
    for (const { from, to } of change.moved) {
      const key = this.#keys.get(from);
      if (key && !this.#home.closed(to) && endingOf(from) === endingOf(to)) {
        const replaced = this.#keys.get(to);
        if (replaced && replaced !== key) keys.add(replaced);
        this.#keys.delete(from);
        this.#keys.set(to, key);
      } else paths.add(to);
      paths.add(from);
    }
    for (const [controller, path] of this.#pending) if (paths.has(path)) controller.abort();
    for (const path of paths) {
      const key = this.#keys.get(path);
      if (key) { keys.add(key); this.#keys.delete(path); }
    }
    await this.#evict(keys);
  }

  async #serial(path: string, signal: AbortSignal, expected?: NamedFile) {
    const controller = new AbortController();
    this.#pending.set(controller, path);
    const stop = AbortSignal.any([signal, controller.signal, this.#home.signal]);
    const cancelled = Promise.withResolvers<never>();
    const unwatch = onStop(stop, () => cancelled.reject(new Refusal("stopped", STOP)));
    const task = this.#queue.then(() => this.#read(path, stop, expected));
    const result = Promise.race([task, cancelled.promise]);
    this.#queue = Promise.allSettled([this.#queue, result]).then(() => undefined);
    try { return await result; }
    finally { unwatch(); this.#pending.delete(controller); }
  }

  #check(path: string, signal: AbortSignal) {
    if (this.#home.signal.aborted || signal.aborted) throw new Refusal("stopped", STOP);
    if (this.#home.closed(path)) throw new Refusal("closed", listExcerpts.refuses.closed);
  }

  async #read(path: string, signal: AbortSignal, expected?: NamedFile): Promise<KeptWords> {
    this.#check(path, signal);
    const info = this.#home.vaultFiles.get(path);
    if (!info || info.path !== path || info.folder || (expected && (info.changed !== expected.changed || info.bytes !== expected.bytes))) {
      throw new Refusal("no-file", listExcerpts.refuses["no-file"]);
    }
    if (info.bytes > this.#limit) throw new Refusal("too-large", listExcerpts.refuses["too-large"]);
    const reader = await this.#readerFor(path);
    if (!reader) throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
    this.#check(path, signal);
    let bytes: Uint8Array;
    try { bytes = await this.#home.vaultFiles.bytes(path); }
    catch { throw new Refusal("no-file", listExcerpts.refuses["no-file"]); }
    this.#check(path, signal);
    if (bytes.byteLength > this.#limit) throw new Refusal("too-large", listExcerpts.refuses["too-large"]);
    const key = JSON.stringify([...reader.key, digestOf(bytes)]);
    const previous = this.#keys.get(path);
    if (previous && previous !== key) {
      this.#keys.delete(path);
      await this.#evict(new Set([previous]));
      this.#check(path, signal);
    }
    const cached = await this.#memory.get(key) ?? await this.#cache(store => store.get(key));
    this.#check(path, signal);
    if (cached) {
      this.#keys.set(path, key);
      await this.#memory.put(key, cached);
      return cached;
    }
    const pieces: FilePart[] = [];
    try {
      for await (const piece of reader.read({ path, bytes }, signal)) {
        this.#check(path, signal);
        pieces.push({ at: piece.at, page: piece.page, text: piece.text });
      }
    } catch (error) { throw asRefusal(error); }
    this.#check(path, signal);
    const joined = joinWords(pieces);
    if (!joined.text.trim()) throw new Refusal("no-text", listExcerpts.refuses["no-text"]);
    const kept = { text: joined.text, parts: pieces };
    this.#keys.set(path, key);
    await Promise.all([this.#memory.put(key, kept), this.#cache(store => store.put(key, kept))]);
    return kept;
  }

  async words(file: NamedFile, signal: AbortSignal): Promise<WordsRead> {
    try {
      const kept = await this.#serial(file.path, signal, file);
      this.#check(file.path, signal);
      const joined = joinWords(kept.parts);
      return { text: joined.text, parts: joined.marks };
    } catch (error) {
      if (error instanceof Refusal && error.code === "stopped") throw error;
      return { text: null, why: leftWhy(error) };
    }
  }

  async listExcerpts(input: ListInput, signal: AbortSignal, resolve?: (key: string) => string | undefined): Promise<ListOutput> {
    let path = input.file;
    if (isFileKey(path)) {
      const found = resolve?.(path);
      if (!found) throw new Refusal("no-file", listExcerpts.refuses["no-file"]);
      path = found;
    }
    const kept = await this.#serial(path, signal);
    this.#check(path, signal);
    return this.#pagesOf(path, kept, input);
  }

  #pagesOf(path: string, kept: KeptWords, input: ListInput): ListOutput {
    const pieces = kept.parts;
    const version = hash(kept.text, 10);
    let pages = 0;
    for (const piece of pieces) if (piece.page !== null && piece.page > pages) pages = piece.page;
    const unread = pieces.flatMap(piece => piece.page !== null && !piece.text.trim() ? [{ page: piece.page, why: "no-text" as const }] : []);
    const budget = input.budget ?? limits.usualBudget;
    let index = 0, offset = 0;
    const after = input.after ? decodeAfter(input.after, version, pieces.length) : null;
    if (after) { index = after.index; offset = after.offset; }
    else if (input.page && pages) {
      const found = pieces.findIndex(piece => piece.page !== null && piece.page >= input.page!);
      index = found < 0 ? pieces.length : found;
    }
    const excerpts: ListOutput["excerpts"][number][] = [];
    let remaining = budget, next: string | null = null;
    while (index < pieces.length && excerpts.length < limits.excerpts) {
      const piece = pieces[index]!;
      if (!piece.text.trim()) { index++; offset = 0; continue; }
      if (remaining <= 0) { next = encodeAfter(version, index, offset); break; }
      const take = Math.min(piece.text.length - offset, remaining);
      const text = piece.text.slice(offset, offset + take);
      if (text.trim()) excerpts.push({ at: piece.at, page: piece.page, text });
      remaining -= take;
      offset += take;
      if (offset >= piece.text.length) { index++; offset = 0; }
      if (remaining <= 0 && index < pieces.length) { next = encodeAfter(version, index, offset); break; }
    }
    return { path, version, pages: pages || null, excerpts, unread: unread.slice(0, limits.excerpts), next };
  }
}

function encodeAfter(version: string, index: number, offset: number) {
  return JSON.stringify([version, index, offset]);
}

function decodeAfter(after: string, version: string, count: number): { readonly index: number; readonly offset: number } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(after); }
  catch { return null; }
  if (!Array.isArray(parsed) || parsed.length !== 3) return null;
  const [mark, index, offset] = parsed as readonly unknown[];
  if (mark !== version || typeof index !== "number" || typeof offset !== "number") return null;
  if (!Number.isInteger(index) || !Number.isInteger(offset) || index < 0 || index > count || offset < 0) return null;
  return { index, offset };
}

export function searchFiles(context: Context, options: { readonly closed: (path: string) => boolean }): SearchFiles {
  const vault = context.use(files);
  const pdfService = context.has(pdf) ? context.use(pdf) : undefined;
  const ocrService = context.has(ocr) ? context.use(ocr) : undefined;
  const mobile = !context.has(settingsTab) || context.use(settingsTab).device.form !== "computer";
  const gate = !mobile && ocrService ? browserOcrGate(context.signal) : undefined;
  const home = digest(JSON.stringify([context.device, context.me, context.workspace.name]));
  const found = new SearchFiles({
    vaultFiles: vault, closed: options.closed, mobile, signal: context.signal, pdf: pdfService,
    ...(ocrService ? { ocr: ocrService } : {}), ...(gate ? { gate } : {}),
    store: indexedKeep(`orbit:file-words:${home}`),
  });
  context.defer(context.items(fileReaders, items => { found.given(items); }));
  return found;
}

export function listExcerptsOf(found: SearchFiles) {
  return (input: ListInput, eye: Eye): Promise<ListOutput> => found.listExcerpts(input, eye.signal, key => {
    if (!isFileKey(key)) return undefined;
    const row = eye.get(registeredFiles, key);
    return row && !row.gone ? row.path : undefined;
  });
}
