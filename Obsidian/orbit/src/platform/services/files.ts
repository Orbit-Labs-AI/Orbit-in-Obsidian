import { normalizeVaultPath } from "../../shared/path.ts";
import type { Protection } from "../host/protection.ts";
import type { App, EventRef, TAbstractFile, TFile } from "obsidian";
import { syncedNoteHash } from "../obsidian-sync/borrowed.ts";
import { digest, Refusal, sha256, type By, type Clock, type Provider, filesChanged, type FileChange, type FileInfo, type Files, type Origin } from "../../kernel/index.ts";
import { assertVaultPath, isProtectedVaultPath, nameKey, physicalVaultCheck } from "../host/names.ts";

export { normalizeVaultPath };

export type RawFileEvent =
  | { readonly kind: "created"; readonly path: string; readonly folder: boolean; readonly bytes: number; readonly changed: number; readonly origin: Origin }
  | { readonly kind: "changed"; readonly path: string; readonly bytes: number; readonly changed: number; readonly origin: Origin }
  | { readonly kind: "deleted"; readonly path: string; readonly folder: boolean; readonly bytes: number; readonly origin: Origin }
  | { readonly kind: "moved"; readonly from: string; readonly to: string; readonly folder: boolean; readonly origin: Origin };

export async function readVaultBytes(vault: App["vault"], source: string | TFile) {
  const path = typeof source === "string" ? source : source.path;
  if (assertVaultPath(path) !== path) throw new Refusal("invalid", { en: "Use a path within the vault.", zh: "请使用仓库内的路径。" });
  const bytes = typeof source === "string" ? await vault.adapter.readBinary(path) : await vault.readBinary(source);
  return new Uint8Array(bytes);
}

function writableFile(path: string, configDir?: string): string {
  const clean = assertVaultPath(path, configDir !== undefined ? { configDir } : {});
  const leaf = clean.slice(clean.lastIndexOf("/") + 1);
  if (/\.(?:md|markdown)$/i.test(nameKey(leaf))) {
    throw new Refusal("forbidden", { en: "Edit notes through the page editor.", zh: "请通过页面编辑器修改笔记。" });
  }
  return clean;
}

export function coalesceFileEvents(events: readonly RawFileEvent[]): FileChange | null {
  type Entry = { from: string | null; folder: boolean; moved?: Origin; edited?: Origin };
  const live = new Map<string, Entry>();
  const removed = new Map<string, Origin>();
  for (const event of events) {
    if (event.kind === "created") {
      live.set(event.path, { from: null, folder: event.folder, edited: event.origin });
    } else if (event.kind === "changed") {
      const entry = live.get(event.path) ?? { from: event.path, folder: false };
      entry.edited = event.origin.is === "typed" && entry.edited && entry.edited.is !== "typed"
        ? { is: "other" } : event.origin;
      live.set(event.path, entry);
    } else if (event.kind === "deleted") {
      const entry = live.get(event.path);
      live.delete(event.path);
      if (entry?.from !== null) removed.set(entry?.from ?? event.path, event.origin);
    } else if (event.from !== event.to) {
      const entry = live.get(event.from) ?? { from: event.from, folder: event.folder };
      live.delete(event.from);
      entry.moved = event.origin;
      if (entry.edited) entry.edited = event.origin;
      live.set(event.to, entry);
    }
  }

  const files: FileChange["files"][number][] = [];
  const moves: FileChange["moved"][number][] = [];
  for (const [path, entry] of live) {
    if (entry.from !== null && entry.from !== path && entry.moved) {
      moves.push({ from: entry.from, to: path, folder: entry.folder, origin: entry.moved });
    }
    if (entry.edited) {
      const created = entry.from === null && !removed.delete(path);
      files.push({ path, is: created ? "created" : "changed", origin: entry.edited });
    }
  }
  for (const [path, origin] of removed) {
    if (!live.has(path)) files.push({ path, is: "deleted", origin });
  }
  const folders = moves.filter(item => item.folder);
  const moved = moves.filter(item => !folders.some(parent =>
    item.from.startsWith(parent.from + "/") && item.to === parent.to + item.from.slice(parent.from.length)));
  return files.length || moved.length ? { files, moved } : null;
}

export class FileEventBatcher {
  readonly #clock: Clock;
  readonly #emit: (change: FileChange) => void;
  readonly #signal: AbortSignal;
  readonly #coalesceMs: number;
  readonly #maxBatchMs: number;
  #pending: RawFileEvent[] = [];
  #firstAt = 0;
  #waitStop: AbortController | undefined;

  constructor(options: {
    readonly clock: Clock;
    readonly emit: (change: FileChange) => void;
    readonly signal: AbortSignal;
    readonly coalesceMs?: number;
    readonly maxBatchMs?: number;
  }) {
    this.#clock = options.clock;
    this.#emit = options.emit;
    this.#signal = options.signal;
    this.#coalesceMs = options.coalesceMs ?? 50;
    this.#maxBatchMs = options.maxBatchMs ?? 250;
    options.signal.addEventListener("abort", () => this.clear(), { once: true });
  }

  push(event: RawFileEvent): void {
    if (this.#signal.aborted) return;
    if (!this.#pending.length) this.#firstAt = this.#clock.now();
    this.#pending.push(event);
    this.#schedule();
  }

  #schedule(): void {
    const elapsed = Math.max(0, this.#clock.now() - this.#firstAt);
    const remaining = Math.max(0, this.#maxBatchMs - elapsed);
    const delay = Math.min(this.#coalesceMs, remaining);
    this.#waitStop?.abort();
    const stop = this.#waitStop = new AbortController();
    const scope = AbortSignal.any([this.#signal, stop.signal]);
    void this.#clock.wait(delay, scope).then(() => {
      if (scope.aborted || this.#waitStop !== stop) return;
      this.flush();
    });
  }

  flush(): void {
    this.#waitStop?.abort();
    this.#waitStop = undefined;
    if (this.#signal.aborted || !this.#pending.length) {
      this.#pending = [];
      return;
    }
    const batch = this.#pending;
    this.#pending = [];
    const coalesced = coalesceFileEvents(batch);
    if (coalesced) this.#emit({ ...coalesced, at: this.#clock.now() });
  }

  clear(): void {
    this.#waitStop?.abort();
    this.#waitStop = undefined;
    this.#pending = [];
  }
}

interface PendingIntent {
  readonly origin: Origin;
  readonly kind: RawFileEvent["kind"];
}

export class OriginTracker {
  readonly #clock: Clock;
  readonly #intents = new Map<string, PendingIntent[]>();
  readonly #carrier = new Map<string, number>();
  #carrierActive = 0;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  markOrbit(path: string, by: By, module: string, kind: RawFileEvent["kind"] = "changed"): () => void {
    const clean = normalizeVaultPath(path);
    const list = this.#intents.get(clean) ?? [];
    const intent: PendingIntent = { kind, origin: { is: "orbit", by, module } };
    list.push(intent);
    this.#intents.set(clean, list);
    return () => {
      const index = list.indexOf(intent);
      if (index >= 0) list.splice(index, 1);
      if (!list.length && this.#intents.get(clean) === list) this.#intents.delete(clean);
    };
  }

  markCarrier(path: string, ttlMs = 5000): void {
    const clean = normalizeVaultPath(path);
    if (clean) this.#carrier.set(clean, this.#clock.now() + ttlMs);
  }

  beginCarrier(): () => void {
    this.#carrierActive++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.#carrierActive = Math.max(0, this.#carrierActive - 1);
    };
  }

  carries(path: string): boolean {
    return this.#carrierActive > 0 || (this.#carrier.get(normalizeVaultPath(path)) ?? -1) >= this.#clock.now();
  }

  consume(path: string, kind: RawFileEvent["kind"]): Origin {
    const clean = normalizeVaultPath(path);
    const now = this.#clock.now();
    const list = this.#intents.get(clean);
    if (list) {
      const i = list.findIndex(intent => intent.kind === kind);
      const hit = i < 0 ? undefined : list.splice(i, 1)[0];
      if (!list.length) this.#intents.delete(clean);
      if (hit) return hit.origin;
    }
    const carrierUntil = this.#carrier.get(clean);
    if (carrierUntil !== undefined) {
      queueMicrotask(() => { if (this.#carrier.get(clean) === carrierUntil) this.#carrier.delete(clean); });
      if (carrierUntil >= now) return { is: "carrier" };
    }
    if (this.#carrierActive > 0) return { is: "carrier" };
    return { is: "other" };
  }

  clear(): void {
    this.#intents.clear();
    this.#carrier.clear();
    this.#carrierActive = 0;
  }
}

class PathLocks {
  readonly #chains = new Map<string, Promise<void>>();

  async settle(): Promise<void> {
    await Promise.all(this.#chains.values());
  }

  async run<T>(paths: readonly string[], work: () => Promise<T>): Promise<T> {
    const keys = [...new Set(paths)].sort();
    const releases: (() => void)[] = [];
    for (const key of keys) {
      const prev = this.#chains.get(key) ?? Promise.resolve();
      const next = Promise.withResolvers<void>();
      const tail = prev.then(() => next.promise);
      this.#chains.set(key, tail);
      await prev;
      releases.push(() => {
        next.resolve();
        if (this.#chains.get(key) === tail) this.#chains.delete(key);
      });
    }
    try {
      return await work();
    } finally {
      for (const release of releases.reverse()) release();
    }
  }
}

type FileProvider = Exclude<Provider<Files>, Files>;
type FileActor = Extract<Origin, { is: "orbit" }>;
interface Writer {
  readonly origin: FileActor;
  check(): void;
}

export class FileIndex<T extends { readonly folder: boolean }> extends Map<string, T> {
  #notes = 0;
  get notes() { return this.#notes; }

  override set(path: string, entry: T): this {
    if (/\.md$/i.test(path)) this.#notes += Number(!entry.folder) - Number(this.get(path)?.folder === false);
    return super.set(path, entry);
  }

  override delete(path: string) {
    if (/\.md$/i.test(path) && this.get(path)?.folder === false) this.#notes--;
    return super.delete(path);
  }

  override clear() {
    this.#notes = 0;
    super.clear();
  }
}

interface FileBackend extends Pick<Files, "all" | "get" | "read" | "bytes" | "trashDestination"> {
  readonly notes: number;
  write(path: string, seen: string | null, text: string, writer: Writer): Promise<boolean>;
  move(from: string, to: string, writer: Writer, links?: "stay", evidence?: string): Promise<boolean>;
  trash(path: string, writer: Writer, review?: Parameters<Files["trash"]>[1]): Promise<void>;
}

export function fileAccess(
  options: { readonly signal: AbortSignal; readonly person?: string; readonly configDir?: string },
  backend: FileBackend,
) {
  const locks = new PathLocks();
  const pathOptions = options.configDir !== undefined ? { configDir: options.configDir } : {};
  function* visible(): Iterable<FileInfo> {
    for (const item of backend.all()) {
      if (!isProtectedVaultPath(item.path, options.configDir)) yield item;
    }
  }
  const provider: FileProvider = {
    for({ by, module, signal, via, localOperation }) {
      const writer: Writer = {
        origin: { is: "orbit", by, module, ...(via && { via }) },
        check() {
          if (signal.aborted || options.signal.aborted) {
            throw new Refusal("stopped", { en: "This file operation was stopped.", zh: "文件操作已停止。" });
          }
        },
      };
      const effect = (kind: "move" | "trash"): Writer => {
        if (module !== "lifecycle") return writer;
        const requested = kind === "move"
          ? localOperation === "lifecycle.archive" || localOperation === "lifecycle.restore"
          : !by.agent && localOperation === "lifecycle.delete";
        if (!requested && (by.agent || localOperation !== "lifecycle.retry")) return writer;
        return { ...writer, origin: { ...writer.origin, via: by.agent ? "agent" : "window" } };
      };
      const change = <T>(paths: string[], work: () => Promise<T>) => locks.run(paths, () => {
        writer.check();
        return work();
      });
      return {
        get notes() { return backend.notes; },
        all: () => visible(),
        get(path) {
          let clean: string;
          try { clean = assertVaultPath(path, pathOptions); }
          catch { return undefined; }
          return backend.get(clean);
        },
        async read(path) {
          const clean = assertVaultPath(path, pathOptions);
          return backend.read(clean);
        },
        async bytes(path) {
          const clean = assertVaultPath(path, pathOptions);
          return backend.bytes(clean);
        },
        async write(path, seen, text) {
          const clean = module === "docmodel" && seen === null
            ? assertVaultPath(path, pathOptions) : writableFile(path, options.configDir);
          return change([clean], () => backend.write(clean, seen, text, writer));
        },
        async move(from, to, options) {
          const source = assertVaultPath(from, pathOptions);
          const target = assertVaultPath(to, pathOptions);
          if (source === target) return false;
          const links = options?.links;
          return change([source, target], () => backend.move(source, target, effect("move"), links, options?.evidence));
        },
        trashDestination: () => backend.trashDestination?.(),
        async trash(path, review) {
          const clean = assertVaultPath(path, pathOptions);
          await change([clean], () => backend.trash(clean, effect("trash"), module === "lifecycle" ? review : undefined));
        },
      };
    },
  };
  const service = provider.for({ module: "host", by: { person: options.person ?? "me" }, signal: options.signal });
  return { provider, service, settle: () => locks.settle() };
}

function isVaultFolder(file: TAbstractFile | null | undefined): file is import("obsidian").TFolder {
  return Boolean(file && Array.isArray((file as { children?: unknown }).children));
}

function isVaultFile(file: TAbstractFile | null | undefined): file is TFile {
  if (!file || isVaultFolder(file)) return false;
  const stat = (file as { stat?: { size?: unknown; mtime?: unknown } }).stat;
  return typeof stat?.size === "number" && typeof stat?.mtime === "number";
}

function toFileInfo(file: TAbstractFile): FileInfo | undefined {
  const path = normalizeVaultPath(file.path);
  if (!path) return undefined;
  if (isVaultFolder(file)) {
    return { path, bytes: 0, changed: 0, folder: true };
  }
  if (isVaultFile(file)) {
    const { ctime, mtime, size } = file.stat;
    return { path, bytes: size, changed: mtime, folder: false, ...(Number.isFinite(ctime) ? { created: ctime } : {}) };
  }
  const stat = (file as { stat?: { size: number; mtime: number } }).stat;
  return { path, bytes: stat?.size ?? 0, changed: stat?.mtime ?? 0, folder: false };
}

export interface ObsidianFilesController {
  readonly service: Files;
  readonly provider: FileProvider;
  readonly origins: OriginTracker;
  settle(): Promise<void>;
  edited(file: TFile, doc: { toString(): string } | null): void;
  flush(): void;
  dispose(): void;
}

export function createObsidianFiles(options: {
  readonly protection: Pick<Protection, "check" | "keep">;
  readonly trashOption?: () => unknown;
  readonly readDeletion?: (id: string, path: string) => Promise<Uint8Array>;
  readonly app: App;
  readonly clock: Clock;
  readonly emit: (signal: typeof filesChanged, change: FileChange) => void;
  readonly person?: string;
  readonly signal: AbortSignal;
  readonly coalesceMs?: number;
  readonly maxBatchMs?: number;
  readonly desktop?: boolean;
}): ObsidianFilesController {
  const { app, clock, emit, signal } = options;
  const index = new FileIndex<FileInfo>();
  const origins = new OriginTracker(clock);
  const batcher = new FileEventBatcher({
    clock,
    signal,
    emit: change => emit(filesChanged, change),
    ...(options.coalesceMs !== undefined ? { coalesceMs: options.coalesceMs } : {}),
    ...(options.maxBatchMs !== undefined ? { maxBatchMs: options.maxBatchMs } : {}),
  });

  const updateRenameIndex = (from: string, to: string, folder: boolean, info: FileInfo) => {
    index.delete(from);
    index.set(to, info);
    if (!folder) return;
    const prefix = from + "/";
    const updates: [string, FileInfo][] = [];
    for (const [key, item] of index) {
      if (!key.startsWith(prefix)) continue;
      const nextPath = to + key.slice(from.length);
      updates.push([key, { ...item, path: nextPath }]);
    }
    for (const [oldKey, nextItem] of updates) {
      index.delete(oldKey);
      index.set(nextItem.path, nextItem);
    }
  };

  const removeFromIndex = (path: string, folder: boolean) => {
    index.delete(path);
    if (!folder) return;
    const prefix = path + "/";
    for (const key of [...index.keys()]) {
      if (key.startsWith(prefix)) index.delete(key);
    }
  };

  const edits = new WeakMap<TAbstractFile, { toString(): string } | null>();
  const refs: EventRef[] = [];
  let disposed = false;
  const identify = (file: TAbstractFile, info: FileInfo, change: { origin: Origin }) => {
    const edit = edits.get(file);
    edits.delete(file);
    if (change.origin.is !== "other" || info.folder || !isVaultFile(file)) return;
    const expected = edit ? undefined : syncedNoteHash(app, info.path, info.bytes);
    if (!edit && !expected) return;
    void app.vault.read(file).then(saved => {
      if (disposed || index.get(info.path) !== info) return;
      if (edit && saved === edit.toString()) {
        change.origin = { is: "typed" };
        return;
      }
      const hash = syncedNoteHash(app, info.path, info.bytes);
      if (hash && (edit || hash === expected) && sha256(saved) === hash) change.origin = { is: "carrier" };
    }, () => { change.origin = { is: "other" }; });
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const ref of refs) app.vault.offref(ref);
    batcher.clear();
    origins.clear();
  };
  signal.addEventListener("abort", dispose, { once: true });

  app.workspace.onLayoutReady(() => {
    if (disposed) return;
    for (const file of app.vault.getAllLoadedFiles()) {
      const info = toFileInfo(file);
      if (info) index.set(info.path, info);
    }
    refs.push(app.vault.on("create", file => {
      const info = toFileInfo(file);
      if (!info) return;
      index.set(info.path, info);
      const origin = origins.consume(info.path, "created");
      const change = { kind: "created" as const, path: info.path, folder: info.folder, bytes: info.bytes, changed: info.changed, origin };
      identify(file, info, change);
      batcher.push(change);
    }));
    refs.push(app.vault.on("modify", file => {
      const info = toFileInfo(file);
      if (!info || info.folder) return;
      index.set(info.path, info);
      const origin = origins.consume(info.path, "changed");
      const change = { kind: "changed" as const, path: info.path, bytes: info.bytes, changed: info.changed, origin };
      identify(file, info, change);
      batcher.push(change);
    }));
    refs.push(app.vault.on("delete", file => {
      edits.delete(file);
      const info = toFileInfo(file);
      if (!info) return;
      const previous = index.get(info.path) ?? info;
      removeFromIndex(info.path, previous.folder);
      const origin = origins.consume(info.path, "deleted");
      batcher.push({ kind: "deleted", path: info.path, folder: previous.folder, bytes: previous.bytes, origin });
    }));
    refs.push(app.vault.on("rename", (file, oldPath) => {
      edits.delete(file);
      const info = toFileInfo(file);
      const from = normalizeVaultPath(oldPath);
      if (!info || !from) return;
      updateRenameIndex(from, info.path, info.folder, info);
      const origin = origins.consume(info.path, "moved");
      batcher.push({ kind: "moved", from, to: info.path, folder: info.folder, origin });
    }));
  });

  const mark = (writer: Writer, path: string, kind: RawFileEvent["kind"] = "changed") => {
    writer.check();
    return origins.markOrbit(path, writer.origin.by, writer.origin.module, kind);
  };

  const configDir = app.vault?.configDir || ".obsidian";
  const checkPhysical = physicalVaultCheck(app.vault?.adapter, configDir, options.desktop);

  const occupied = (path: string) => app.vault.getAbstractFileByPath(path) || app.vault.adapter.exists(path);

  const ensureParent = async (path: string, writer: Writer) => {
    const parts = path.split("/");
    parts.pop();
    let current = "";
    for (const part of parts) {
      current = current ? current + "/" + part : part;
      await checkPhysical(path);
      if (index.has(current)) continue;
      if (await app.vault.adapter.exists(current)) continue;
      const retire = mark(writer, current, "created");
      try {
        await app.vault.createFolder(current);
      } catch {
        if (!await app.vault.adapter.exists(current)) throw new Refusal("failed", { en: `Could not create folder ${current}`, zh: `无法创建文件夹 ${current}` });
      } finally {
        retire();
      }
    }
  };

  const { protection } = options;
  const save = async (file: TFile, path: string, writer: Writer) => {
    protection.check(path, writer.origin);
    const before = new Uint8Array(await app.vault.readBinary(file));
    await protection.keep(path, before, "module");
    protection.check(path, writer.origin);
    return before;
  };
  const changed = () => new Refusal("changed", { en: "The file or trash setting changed. Check it and try again.", zh: "文件或回收站设置已变化，请检查后重试。" });
  const trashDestination: NonNullable<Files["trashDestination"]> = () => {
    const value = options.trashOption?.();
    return value === "local" ? "vault" : value === "system" ? "system" : value === "none" ? "gone" : undefined;
  };
  const verify = (file: TFile, bytes: Uint8Array, expected: string) => {
    const value = /\.md$/i.test(file.path) ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) : bytes;
    if (`${digest(value)}:${bytes.length}:${file.stat.mtime}` !== expected) throw changed();
  };
  const access = fileAccess({ ...options, configDir }, {
    get notes() { return index.notes; },
    trashDestination,
    all: () => index.values(),
    get: path => index.get(normalizeVaultPath(path)),
    async read(clean) {
      await checkPhysical(clean);
      const found = app.vault.getAbstractFileByPath(clean);
      if (isVaultFile(found)) return await app.vault.read(found);
      return await app.vault.adapter.read(clean);
    },
    async bytes(clean) {
      await checkPhysical(clean);
      const found = app.vault.getAbstractFileByPath(clean);
      return readVaultBytes(app.vault, isVaultFile(found) ? found : clean);
    },
    async write(clean, seen, text, writer) {
      await checkPhysical(clean);
      protection.check(clean, writer.origin);
      const existing = app.vault.getAbstractFileByPath(clean);
      if (seen === null) {
        if (existing || await app.vault.adapter.exists(clean)) return false;
        await ensureParent(clean, writer);
        await checkPhysical(clean);
        if (await occupied(clean)) return false;
        protection.check(clean, writer.origin);
        const retire = mark(writer, clean, "created");
        try {
          const created = await app.vault.create(clean, text);
          const info = toFileInfo(created);
          if (info) index.set(info.path, info);
          return true;
        } catch (error) {
          if (await app.vault.adapter.exists(clean)) return false;
          throw error;
        } finally {
          retire();
        }
      }
      if (!isVaultFile(existing)) return false;
      if (typeof app.vault.process !== "function") {
        throw new Refusal("off", { en: "This device cannot safely replace files.", zh: "这台设备无法安全替换文件。" });
      }
      const previous = await save(existing, clean, writer);
      const saved = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true }).decode(previous);
      await checkPhysical(clean);
      const changed = new Error("File changed");
      let retire: (() => void) | undefined;
      try {
        await app.vault.process(existing, current => {
          if (current !== seen || current !== saved || existing.path !== clean) throw changed;
          retire = mark(writer, clean);
          return text;
        });
        const info = toFileInfo(existing);
        if (info) index.set(info.path, info);
        return true;
      } catch (error) {
        if (error === changed) return false;
        throw error;
      } finally {
        retire?.();
      }
    },
    async move(cleanFrom, cleanTo, writer, links, evidence) {
      await checkPhysical(cleanFrom);
      await checkPhysical(cleanTo);
      const source = app.vault.getAbstractFileByPath(cleanFrom);
      if (!source) return false;
      if (await occupied(cleanTo)) return false;
      protection.check(cleanFrom, writer.origin);
      protection.check(cleanTo, writer.origin);
      await ensureParent(cleanTo, writer);
      await checkPhysical(cleanFrom);
      await checkPhysical(cleanTo);
      if (await occupied(cleanTo)) return false;
      protection.check(cleanFrom, writer.origin);
      protection.check(cleanTo, writer.origin);
      if (evidence) {
        if (!isVaultFile(source)) return false;
        verify(source, await readVaultBytes(app.vault, source), evidence);
        writer.check();
        protection.check(cleanFrom, writer.origin);
        protection.check(cleanTo, writer.origin);
        if (app.vault.getAbstractFileByPath(cleanFrom) !== source || app.vault.getAbstractFileByPath(cleanTo)) return false;
      }
      if (source.path !== cleanFrom) return false;
      const retire = mark(writer, cleanTo, "moved");
      try {
        if (links === "stay") await app.vault.rename(source, cleanTo);
        else await app.fileManager.renameFile(source, cleanTo);
      } catch (error) {
        if ((error as { code?: string })?.code === "EEXIST") return false;
        throw error;
      } finally { retire(); }
      const info = toFileInfo(source);
      if (info) updateRenameIndex(cleanFrom, info.path, info.folder, info);
      return true;
    },
    async trash(clean, writer, review) {
      await checkPhysical(clean);
      protection.check(clean, writer.origin);
      const target = app.vault.getAbstractFileByPath(clean);
      if (review && !isVaultFile(target)) throw changed();
      if (!target) return;
      if (isVaultFile(target)) {
        const expected = review?.copy;
        const previous = expected && options.readDeletion
          ? await options.readDeletion(expected, clean)
          : review?.copy === null ? undefined : await save(target, clean, writer);
        const found = await readVaultBytes(app.vault, target);
        writer.check();
        protection.check(clean, writer.origin);
        if (target.path !== clean || app.vault.getAbstractFileByPath(clean) !== target) throw changed();
        if (previous && (found.length !== previous.length || !found.every((value, i) => value === previous[i]))) throw changed();
        if (review) {
          verify(target, found, review.evidence);
          if ((trashDestination() ?? "unknown") !== review.goes) throw changed();
        }
      } else if (!isVaultFolder(target) || target.children.length) {
        throw new Refusal("forbidden", { en: "Move files to the trash individually first.", zh: "请先将文件逐一移入回收站。" });
      }
      const retire = mark(writer, clean, "deleted");
      try { await app.fileManager.trashFile(target); }
      finally { retire(); }
      removeFromIndex(clean, isVaultFolder(target));
    },
  });

  return {
    ...access, origins, flush: () => batcher.flush(), dispose,
    edited(file, doc) {
      if (!disposed && edits.get(file) !== null) edits.set(file, doc);
    },
  };
}
