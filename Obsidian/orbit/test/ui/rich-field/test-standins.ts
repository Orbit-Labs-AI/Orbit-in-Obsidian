import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, unlink } from "node:fs/promises";
import path from "node:path";
import type { DraftStore, FieldClock, MergeThree } from "../../../src/ui/rich-field/ports.ts";
import type { Draft, DraftKey } from "../../../src/ui/rich-field/types.ts";

export interface Deferred<T = void> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export class FakeClock implements FieldClock {
  #now: number;
  #nextId = 1;
  readonly #timers = new Map<number, { at: number; fn: () => void }>();

  constructor(startMs = Date.parse("2026-12-29T00:00:00.000Z")) {
    this.#now = startMs;
  }

  now(): number {
    return this.#now;
  }

  get pendingCount(): number {
    return this.#timers.size;
  }

  after(ms: number, fn: () => void): () => void {
    const id = this.#nextId++;
    this.#timers.set(id, { at: this.#now + Math.max(0, ms), fn });
    return () => {
      this.#timers.delete(id);
    };
  }

  async flushMicrotasks(turns = 24): Promise<void> {
    for (let i = 0; i < turns; i++) await Promise.resolve();
  }

  async advance(ms: number): Promise<void> {
    const target = this.#now + Math.max(0, ms);
    for (;;) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, entry] of this.#timers) {
        if (entry.at <= target && entry.at < nextAt) {
          nextAt = entry.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const entry = this.#timers.get(nextId)!;
      this.#timers.delete(nextId);
      this.#now = entry.at;
      entry.fn();
      await this.flushMicrotasks();
    }
    this.#now = target;
    await this.flushMicrotasks();
  }
}

export const systemClock: FieldClock = {
  now: () => Date.now(),
  after(ms, run) {
    const handle = setTimeout(run, ms);
    return () => clearTimeout(handle);
  },
};

export class MemoryDraftStore implements DraftStore {
  readonly data = new Map<string, Draft>();
  readonly events: string[] = [];
  #getGates: Array<() => Promise<void>> = [];
  #putGates: Array<() => Promise<void>> = [];
  #deleteGates: Array<() => Promise<void>> = [];
  #failGetError: Error | null = null;
  #failAllGetsError: Error | null = null;
  #failPutError: Error | null = null;
  #failDeleteError: Error | null = null;

  seed(draft: Draft): void {
    this.data.set(JSON.stringify(draft.key), structuredClone(draft));
  }

  holdNextGet(): Deferred<void> {
    const gate = deferred<void>();
    this.#getGates.push(() => gate.promise);
    return gate;
  }

  holdNextPut(): Deferred<void> {
    const gate = deferred<void>();
    this.#putGates.push(() => gate.promise);
    return gate;
  }

  holdNextDelete(): Deferred<void> {
    const gate = deferred<void>();
    this.#deleteGates.push(() => gate.promise);
    return gate;
  }

  failNextGet(message = "disk busy"): void {
    this.#failGetError = new Error(message);
  }

  failGets(message: string | null): void {
    this.#failAllGetsError = message === null ? null : new Error(message);
  }

  failPuts(message: string | null): void {
    this.#failPutError = message === null ? null : new Error(message);
  }

  failDeletes(message: string | null): void {
    this.#failDeleteError = message === null ? null : new Error(message);
  }

  async get(key: DraftKey): Promise<Draft | null> {
    const id = JSON.stringify(key);
    this.events.push(`get:start:${id}`);
    const gate = this.#getGates.shift();
    if (gate) await gate();
    if (this.#failAllGetsError) {
      this.events.push(`get:error:${id}`);
      throw this.#failAllGetsError;
    }
    if (this.#failGetError) {
      const err = this.#failGetError;
      this.#failGetError = null;
      this.events.push(`get:error:${id}`);
      throw err;
    }
    const found = this.data.get(id);
    this.events.push(`get:end:${id}`);
    return found ? structuredClone(found) : null;
  }

  async put(draft: Draft): Promise<void> {
    const id = JSON.stringify(draft.key);
    this.events.push(`put:start:${id}`);
    const gate = this.#putGates.shift();
    if (gate) await gate();
    if (this.#failPutError) {
      this.events.push(`put:error:${id}`);
      throw this.#failPutError;
    }
    this.data.set(id, structuredClone(draft));
    this.events.push(`put:end:${id}`);
  }

  async delete(key: DraftKey): Promise<void> {
    const id = JSON.stringify(key);
    this.events.push(`delete:start:${id}`);
    const gate = this.#deleteGates.shift();
    if (gate) await gate();
    if (this.#failDeleteError) {
      this.events.push(`delete:error:${id}`);
      throw this.#failDeleteError;
    }
    this.data.delete(id);
    this.events.push(`delete:end:${id}`);
  }

  async list(): Promise<readonly Draft[]> {
    return [...this.data.values()].map(draft => structuredClone(draft));
  }
}

export class FileDraftStore implements DraftStore {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  #fileFor(key: DraftKey): string {
    const hash = createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 32);
    return path.join(this.dir, `${hash}.json`);
  }

  async get(key: DraftKey): Promise<Draft | null> {
    try {
      const raw = await readFile(this.#fileFor(key), "utf8");
      return JSON.parse(raw) as Draft;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
      throw error;
    }
  }

  async put(draft: Draft): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const target = this.#fileFor(draft.key);
    const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    const handle = await open(tmp, "w");
    try {
      await handle.writeFile(JSON.stringify(draft), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, target);
  }

  async delete(key: DraftKey): Promise<void> {
    try {
      await unlink(this.#fileFor(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    }
  }

  async list(): Promise<readonly Draft[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
      throw error;
    }
    const drafts: Draft[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        const raw = await readFile(path.join(this.dir, name), "utf8");
        drafts.push(JSON.parse(raw) as Draft);
      } catch {
        continue;
      }
    }
    return drafts;
  }

  async dispose(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }
}

export const standInMergeThree: MergeThree = (base, mine, theirs) => {
  if (mine === theirs) return mine;
  if (mine === base) return theirs;
  if (theirs === base) return mine;
  const span = (text: string) => {
    let from = 0;
    let to = 0;
    while (from < base.length && from < text.length && base[from] === text[from]) from++;
    while (
      to < base.length - from
      && to < text.length - from
      && base[base.length - 1 - to] === text[text.length - 1 - to]
    ) {
      to++;
    }
    return { from, to: base.length - to, insert: text.slice(from, text.length - to) };
  };
  const a = span(mine);
  const b = span(theirs);
  if (a.to <= b.from && (a.to < b.from || a.from < a.to || b.from < b.to)) {
    return base.slice(0, a.from) + a.insert + base.slice(a.to, b.from) + b.insert + base.slice(b.to);
  }
  if (b.to <= a.from && (b.to < a.from || b.from < b.to || a.from < a.to)) {
    return base.slice(0, b.from) + b.insert + base.slice(b.to, a.from) + a.insert + base.slice(a.to);
  }
  return null;
};
