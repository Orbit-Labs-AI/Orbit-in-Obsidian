import { Refusal, type By, type Clock } from "../../../src/kernel/index.ts";
import {
  FileEventBatcher,
  PathLocks,
  filesChanged,
  normalizeVaultPath,
  writableFile,
  type FileChange,
  type FileInfo,
  type Files,
  type Origin,
} from "../../../src/platform/services/index.ts";

interface Entry {
  readonly folder: boolean;
  bytes: Uint8Array;
  changed: number;
}

const utf8Encode = new TextEncoder();
const utf8Decode = new TextDecoder();

export class MemoryFiles {
  readonly #entries = new Map<string, Entry>();
  readonly #clock: Clock;
  readonly #locks = new PathLocks();
  readonly #batcher: FileEventBatcher;
  readonly #person: string;
  readonly service: Files;

  constructor(options: {
    readonly clock: Clock;
    readonly emit: (signal: typeof filesChanged, change: FileChange) => void;
    readonly signal: AbortSignal;
    readonly person?: string;
    readonly coalesceMs?: number;
    readonly maxBatchMs?: number;
  }) {
    this.#clock = options.clock;
    this.#person = options.person ?? "me";
    this.#batcher = new FileEventBatcher({
      clock: options.clock,
      emit: change => options.emit(filesChanged, change),
      signal: options.signal,
      coalesceMs: options.coalesceMs ?? 10,
      maxBatchMs: options.maxBatchMs ?? 50,
    });
    this.service = {
      all: () => this.#all(),
      get: path => this.#info(normalizeVaultPath(path)),
      read: async path => utf8Decode.decode(await this.service.bytes(path)),
      bytes: async path => {
        const clean = normalizeVaultPath(path);
        const entry = this.#entries.get(clean);
        if (!entry || entry.folder) throw new Refusal("missing", { en: `File not found: ${clean}`, zh: `找不到文件：${clean}` });
        return new Uint8Array(entry.bytes);
      },
      write: (path, seen, text) => this.#write(path, seen, text, { is: "orbit", by: { person: this.#person }, module: "host" }),
      move: (from, to) => this.#move(from, to, { is: "orbit", by: { person: this.#person }, module: "host" }),
      trash: path => this.#trash(path, { is: "orbit", by: { person: this.#person }, module: "host" }),
    };
  }

  *#all(): Iterable<FileInfo> {
    for (const [path, entry] of this.#entries) {
      yield { path, bytes: entry.folder ? 0 : entry.bytes.byteLength, changed: entry.changed, folder: entry.folder };
    }
  }

  #info(path: string): FileInfo | undefined {
    const entry = this.#entries.get(path);
    if (!entry) return undefined;
    return { path, bytes: entry.folder ? 0 : entry.bytes.byteLength, changed: entry.changed, folder: entry.folder };
  }

  #ensureParents(path: string, origin: Origin, emit: boolean): void {
    const parts = path.split("/");
    parts.pop();
    let current = "";
    for (const part of parts) {
      current = current ? current + "/" + part : part;
      if (this.#entries.has(current)) continue;
      this.#entries.set(current, { folder: true, bytes: new Uint8Array(0), changed: 0 });
      if (emit) this.#batcher.push({ kind: "created", path: current, folder: true, bytes: 0, changed: 0, origin });
    }
  }

  seed(path: string, content: string | Uint8Array | null = null): void {
    const clean = normalizeVaultPath(path);
    if (!clean) return;
    if (content === null) {
      this.#ensureParents(clean, { is: "other" }, false);
      this.#entries.set(clean, { folder: true, bytes: new Uint8Array(0), changed: 0 });
      return;
    }
    this.#ensureParents(clean, { is: "other" }, false);
    const bytes = typeof content === "string" ? utf8Encode.encode(content) : new Uint8Array(content);
    this.#entries.set(clean, { folder: false, bytes, changed: this.#clock.now() });
  }

  put(path: string, content: string | Uint8Array, origin: Origin = { is: "other" }): void {
    const clean = normalizeVaultPath(path);
    const existed = this.#entries.has(clean);
    this.#ensureParents(clean, origin, true);
    const bytes = typeof content === "string" ? utf8Encode.encode(content) : new Uint8Array(content);
    const changed = this.#clock.now();
    this.#entries.set(clean, { folder: false, bytes, changed });
    this.#batcher.push({
      kind: existed ? "changed" : "created",
      path: clean,
      folder: false,
      bytes: bytes.byteLength,
      changed,
      origin,
    });
  }

  putFolder(path: string, origin: Origin = { is: "other" }): void {
    const clean = normalizeVaultPath(path);
    if (this.#entries.has(clean)) return;
    this.#ensureParents(clean, origin, true);
    this.#entries.set(clean, { folder: true, bytes: new Uint8Array(0), changed: 0 });
    this.#batcher.push({ kind: "created", path: clean, folder: true, bytes: 0, changed: 0, origin });
  }

  remove(path: string, origin: Origin = { is: "other" }): void {
    const clean = normalizeVaultPath(path);
    const entry = this.#entries.get(clean);
    if (!entry) return;
    this.#entries.delete(clean);
    this.#batcher.push({ kind: "deleted", path: clean, folder: entry.folder, bytes: entry.bytes.byteLength, origin });
    if (entry.folder) {
      const prefix = clean + "/";
      for (const [key, kid] of [...this.#entries.entries()]) {
        if (!key.startsWith(prefix)) continue;
        this.#entries.delete(key);
        this.#batcher.push({ kind: "deleted", path: key, folder: kid.folder, bytes: kid.bytes.byteLength, origin });
      }
    }
  }

  rename(from: string, to: string, origin: Origin = { is: "other" }, mode: "rename" | "delete-create" = "rename"): boolean {
    const cleanFrom = normalizeVaultPath(from);
    const cleanTo = normalizeVaultPath(to);
    const entry = this.#entries.get(cleanFrom);
    if (!entry || this.#entries.has(cleanTo)) return false;
    this.#entries.delete(cleanFrom);
    this.#ensureParents(cleanTo, origin, true);
    this.#entries.set(cleanTo, entry);
    if (mode === "rename") {
      this.#batcher.push({ kind: "moved", from: cleanFrom, to: cleanTo, folder: entry.folder, origin });
    } else {
      this.#batcher.push({ kind: "deleted", path: cleanFrom, folder: entry.folder, bytes: entry.bytes.byteLength, origin });
      this.#batcher.push({ kind: "created", path: cleanTo, folder: entry.folder, bytes: entry.bytes.byteLength, changed: entry.changed, origin });
    }
    if (entry.folder) {
      const prefix = cleanFrom + "/";
      const kids = [...this.#entries.entries()].filter(([key]) => key.startsWith(prefix));
      for (const [key, kid] of kids) {
        const nextKey = cleanTo + key.slice(cleanFrom.length);
        this.#entries.delete(key);
        this.#entries.set(nextKey, kid);
        if (mode === "rename") {
          this.#batcher.push({ kind: "moved", from: key, to: nextKey, folder: kid.folder, origin });
        } else {
          this.#batcher.push({ kind: "deleted", path: key, folder: kid.folder, bytes: kid.bytes.byteLength, origin });
          this.#batcher.push({ kind: "created", path: nextKey, folder: kid.folder, bytes: kid.bytes.byteLength, changed: kid.changed, origin });
        }
      }
    }
    return true;
  }

  settle(): Promise<void> {
    return this.#locks.settle();
  }

  flush(): void {
    this.#batcher.flush();
  }

  async #write(path: string, seen: string | null, text: string, origin: Origin): Promise<boolean> {
    const clean = writableFile(path);
    return await this.#locks.run([clean], async () => {
      const existing = this.#entries.get(clean);
      if (seen === null) {
        if (existing) return false;
        this.put(clean, text, origin);
        return true;
      }
      if (!existing || existing.folder) return false;
      if (utf8Decode.decode(existing.bytes) !== seen) return false;
      this.put(clean, text, origin);
      return true;
    });
  }

  async #move(from: string, to: string, origin: Origin): Promise<boolean> {
    const cleanFrom = normalizeVaultPath(from);
    const cleanTo = normalizeVaultPath(to);
    if (cleanFrom === cleanTo) return false;
    return await this.#locks.run([cleanFrom, cleanTo], async () => this.rename(cleanFrom, cleanTo, origin, "rename"));
  }

  async #trash(path: string, origin: Origin): Promise<void> {
    const clean = normalizeVaultPath(path);
    await this.#locks.run([clean], async () => {
      this.remove(clean, origin);
    });
  }

  writeAs(path: string, seen: string | null, text: string, by: By, module: string): Promise<boolean> {
    return this.#write(path, seen, text, { is: "orbit", by, module });
  }
}
