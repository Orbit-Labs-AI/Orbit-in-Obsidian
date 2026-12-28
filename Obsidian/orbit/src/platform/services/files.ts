import type { App, EventRef, TAbstractFile, TFile } from "obsidian";
import { Refusal, type By, type Clock } from "../../kernel/index.ts";
import { filesChanged, type FileChange, type FileInfo, type Files, type Origin } from "./contract.ts";

export type RawFileEvent =
  | { readonly kind: "created"; readonly path: string; readonly folder: boolean; readonly bytes: number; readonly changed: number; readonly origin: Origin }
  | { readonly kind: "changed"; readonly path: string; readonly bytes: number; readonly changed: number; readonly origin: Origin }
  | { readonly kind: "deleted"; readonly path: string; readonly folder: boolean; readonly bytes: number; readonly origin: Origin }
  | { readonly kind: "moved"; readonly from: string; readonly to: string; readonly folder: boolean; readonly origin: Origin };

export function normalizeVaultPath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

function validPath(path: string): string {
  const clean = normalizeVaultPath(path);
  if (!clean) throw new Refusal("invalid", { en: "File path cannot be empty.", zh: "文件路径不能为空。" });
  for (const part of clean.split("/")) {
    if (!part || part === "." || part === ".." || /\0/.test(part)) {
      throw new Refusal("invalid", { en: `Invalid file path: ${path}`, zh: `无效的文件路径：${path}` });
    }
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
      entry.edited = event.origin;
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
    if (coalesced) this.#emit(coalesced);
  }

  clear(): void {
    this.#waitStop?.abort();
    this.#waitStop = undefined;
    this.#pending = [];
  }
}

interface PendingIntent {
  readonly origin: Origin;
  readonly expires: number;
}

export class OriginTracker {
  readonly #clock: Clock;
  readonly #intents = new Map<string, PendingIntent[]>();
  readonly #typed = new Map<string, number>();
  readonly #carrier = new Map<string, number>();
  #carrierActive = 0;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  markOrbit(path: string, by: By, module: string, ttlMs = 2000): void {
    const clean = normalizeVaultPath(path);
    const list = this.#intents.get(clean) ?? [];
    list.push({ origin: { is: "orbit", by, module }, expires: this.#clock.now() + ttlMs });
    this.#intents.set(clean, list);
  }

  markTyped(path: string, ttlMs = 3000): void {
    const clean = normalizeVaultPath(path);
    if (clean) this.#typed.set(clean, this.#clock.now() + ttlMs);
  }

  clearTyped(path: string): void {
    this.#typed.delete(normalizeVaultPath(path));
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

  consume(path: string, kind: RawFileEvent["kind"]): Origin {
    const clean = normalizeVaultPath(path);
    const now = this.#clock.now();
    const list = this.#intents.get(clean);
    if (list) {
      while (list.length && list[0]!.expires < now) list.shift();
      const hit = list.shift();
      if (!list.length) this.#intents.delete(clean);
      if (hit) return hit.origin;
    }
    const carrierUntil = this.#carrier.get(clean);
    if (carrierUntil !== undefined) {
      this.#carrier.delete(clean);
      if (carrierUntil >= now) return { is: "carrier" };
    }
    if (this.#carrierActive > 0) return { is: "carrier" };
    if (kind === "changed") {
      const typedUntil = this.#typed.get(clean);
      if (typedUntil !== undefined) {
        this.#typed.delete(clean);
        if (typedUntil >= now) return { is: "typed" };
      }
    }
    return { is: "other" };
  }

  clear(): void {
    this.#intents.clear();
    this.#typed.clear();
    this.#carrier.clear();
    this.#carrierActive = 0;
  }
}

export class PathLocks {
  readonly #chains = new Map<string, Promise<void>>();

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

function isVaultFolder(file: TAbstractFile | null | undefined): boolean {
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
    return { path, bytes: file.stat.size, changed: file.stat.mtime, folder: false };
  }
  const stat = (file as { stat?: { size: number; mtime: number } }).stat;
  return { path, bytes: stat?.size ?? 0, changed: stat?.mtime ?? 0, folder: false };
}

export interface ObsidianFilesController {
  readonly service: Files;
  readonly origins: OriginTracker;
  flush(): void;
  dispose(): void;
}

export function createObsidianFiles(options: {
  readonly app: App;
  readonly clock: Clock;
  readonly emit: (signal: typeof filesChanged, change: FileChange) => void;
  readonly person?: string;
  readonly signal: AbortSignal;
  readonly coalesceMs?: number;
  readonly maxBatchMs?: number;
}): ObsidianFilesController {
  const { app, clock, emit, signal } = options;
  const person = options.person ?? "me";
  const index = new Map<string, FileInfo>();
  const origins = new OriginTracker(clock);
  const locks = new PathLocks();
  const batcher = new FileEventBatcher({
    clock,
    signal,
    emit: change => emit(filesChanged, change),
    ...(options.coalesceMs !== undefined ? { coalesceMs: options.coalesceMs } : {}),
    ...(options.maxBatchMs !== undefined ? { maxBatchMs: options.maxBatchMs } : {}),
  });

  const populate = () => {
    index.clear();
    for (const file of app.vault.getAllLoadedFiles()) {
      const info = toFileInfo(file);
      if (info) index.set(info.path, info);
    }
  };
  populate();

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

  const refs: EventRef[] = [
    app.vault.on("create", file => {
      const info = toFileInfo(file);
      if (!info) return;
      index.set(info.path, info);
      const origin = origins.consume(info.path, "created");
      batcher.push({ kind: "created", path: info.path, folder: info.folder, bytes: info.bytes, changed: info.changed, origin });
    }),
    app.vault.on("modify", file => {
      const info = toFileInfo(file);
      if (!info || info.folder) return;
      index.set(info.path, info);
      const origin = origins.consume(info.path, "changed");
      batcher.push({ kind: "changed", path: info.path, bytes: info.bytes, changed: info.changed, origin });
    }),
    app.vault.on("delete", file => {
      const info = toFileInfo(file);
      if (!info) return;
      const previous = index.get(info.path) ?? info;
      removeFromIndex(info.path, previous.folder);
      const origin = origins.consume(info.path, "deleted");
      batcher.push({ kind: "deleted", path: info.path, folder: previous.folder, bytes: previous.bytes, origin });
    }),
    app.vault.on("rename", (file, oldPath) => {
      const info = toFileInfo(file);
      const from = normalizeVaultPath(oldPath);
      if (!info || !from) return;
      updateRenameIndex(from, info.path, info.folder, info);
      const origin = origins.consume(info.path, "moved");
      batcher.push({ kind: "moved", from, to: info.path, folder: info.folder, origin });
    }),
  ];

  const windowStops = new Map<Window, AbortController>();
  const watchTypingInWindow = (win: Window) => {
    if (signal.aborted || windowStops.has(win)) return;
    const stop = new AbortController();
    const scope = AbortSignal.any([signal, stop.signal]);
    windowStops.set(win, stop);
    const activePath = (): string | undefined => {
      const file = app.workspace.getActiveFile();
      return file ? normalizeVaultPath(file.path) : undefined;
    };
    win.document.addEventListener("beforeinput", event => {
      if (!event.isTrusted) return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest?.(".cm-content")) return;
      const path = activePath();
      if (!path) return;
      const inputType = (event as InputEvent).inputType ?? "";
      if (inputType.includes("Paste") || inputType.includes("Drop") || inputType === "insertFromYank") {
        origins.clearTyped(path);
        return;
      }
      if (inputType.startsWith("insert") || inputType.startsWith("delete") || inputType.startsWith("format")) {
        origins.markTyped(path);
      }
    }, { capture: true, signal: scope });
  };

  if (typeof window !== "undefined") watchTypingInWindow(window);
  refs.push(
    app.workspace.on("window-open", (_wsWin, win) => watchTypingInWindow(win)),
    app.workspace.on("window-close", (_wsWin, win) => {
      windowStops.get(win)?.abort();
      windowStops.delete(win);
    }),
  );

  const ensureParent = async (path: string) => {
    const parts = path.split("/");
    parts.pop();
    let current = "";
    for (const part of parts) {
      current = current ? current + "/" + part : part;
      if (index.has(current)) continue;
      if (await app.vault.adapter.exists(current)) continue;
      origins.markOrbit(current, { person }, "host");
      try {
        await app.vault.createFolder(current);
      } catch {
        if (!await app.vault.adapter.exists(current)) throw new Refusal("failed", { en: `Could not create folder ${current}`, zh: `无法创建文件夹 ${current}` });
      }
    }
  };

  const service: Files = {
    all: () => index.values(),
    get: path => index.get(normalizeVaultPath(path)),
    async read(path) {
      const clean = validPath(path);
      const found = app.vault.getAbstractFileByPath(clean);
      if (isVaultFile(found)) return await app.vault.read(found);
      return await app.vault.adapter.read(clean);
    },
    async bytes(path) {
      const clean = validPath(path);
      const found = app.vault.getAbstractFileByPath(clean);
      const buffer = isVaultFile(found)
        ? await app.vault.readBinary(found)
        : await app.vault.adapter.readBinary(clean);
      return new Uint8Array(buffer);
    },
    async write(path, seen, text) {
      const clean = validPath(path);
      return await locks.run([clean], async () => {
        const existing = app.vault.getAbstractFileByPath(clean);
        const existsOnDisk = existing !== null || await app.vault.adapter.exists(clean);
        if (seen === null) {
          if (existsOnDisk) return false;
          await ensureParent(clean);
          origins.markOrbit(clean, { person }, "host");
          const created = await app.vault.create(clean, text);
          const info = toFileInfo(created);
          if (info) index.set(info.path, info);
          return true;
        }
        if (!existsOnDisk) return false;
        if (isVaultFolder(existing)) return false;
        const current = isVaultFile(existing)
          ? await app.vault.read(existing)
          : await app.vault.adapter.read(clean);
        if (current !== seen) return false;
        origins.markOrbit(clean, { person }, "host");
        if (isVaultFile(existing)) {
          await app.vault.modify(existing, text);
          const info = toFileInfo(existing);
          if (info) index.set(info.path, info);
        } else {
          await app.vault.adapter.write(clean, text);
          const stat = await app.vault.adapter.stat(clean);
          index.set(clean, { path: clean, bytes: stat?.size ?? new TextEncoder().encode(text).byteLength, changed: stat?.mtime ?? clock.now(), folder: false });
        }
        return true;
      });
    },
    async move(from, to) {
      const cleanFrom = validPath(from);
      const cleanTo = validPath(to);
      if (cleanFrom === cleanTo) return false;
      return await locks.run([cleanFrom, cleanTo], async () => {
        const source = app.vault.getAbstractFileByPath(cleanFrom);
        if (!source) return false;
        if (app.vault.getAbstractFileByPath(cleanTo) || await app.vault.adapter.exists(cleanTo)) return false;
        await ensureParent(cleanTo);
        origins.markOrbit(cleanTo, { person }, "host");
        await app.fileManager.renameFile(source, cleanTo);
        const info = toFileInfo(source);
        if (info) updateRenameIndex(cleanFrom, info.path, info.folder, info);
        return true;
      });
    },
    async trash(path) {
      const clean = validPath(path);
      await locks.run([clean], async () => {
        const target = app.vault.getAbstractFileByPath(clean);
        if (!target) return;
        origins.markOrbit(clean, { person }, "host");
        await app.fileManager.trashFile(target);
        removeFromIndex(clean, isVaultFolder(target));
      });
    },
  };

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const ref of refs) {
      app.vault.offref(ref);
      app.workspace.offref(ref);
    }
    for (const stop of windowStops.values()) stop.abort();
    windowStops.clear();
    batcher.clear();
    origins.clear();
  };
  signal.addEventListener("abort", dispose, { once: true });

  return { service, origins, flush: () => batcher.flush(), dispose };
}
