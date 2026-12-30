import { createHash } from "node:crypto";

export function random(seed: number) {
  let n = seed >>> 0;
  return (limit: number) => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return Math.floor((n / 2 ** 32) * limit);
  };
}

export const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export type File = readonly [string, string];
export type IO = "write" | "flush" | "rename" | "remove" | "read" | "list";
export type Hook = (kind: IO, file: string) => void | Promise<void>;
const empty = () => ({ read: 0, write: 0, flush: 0, rename: 0, remove: 0, list: 0, bytesRead: 0, bytesWritten: 0, listed: 0 });

export class Disk {
  data = new Map<string, string>();
  binaries = new Map<string, { bytes: Uint8Array; changed: number }>();
  counts = empty();
  events = new Set<(path?: string) => void>();
  hook?: Hook;
  #part = 0;

  async read(path: string) {
    this.counts.read++;
    if (this.hook) await this.hook("read", path);
    const text = this.data.get(path);
    if (text === undefined) return undefined;
    this.counts.bytesRead += Buffer.byteLength(text);
    return text;
  }
  async readMany(paths: readonly string[]) {
    this.counts.read++;
    const values = new Map<string, string>();
    for (const path of paths) {
      if (this.hook) await this.hook("read", path);
      const value = this.data.get(path);
      if (value !== undefined) {
        values.set(path, value);
        this.counts.bytesRead += Buffer.byteLength(value);
      }
    }
    return values;
  }
  async writeMany(put: ReadonlyMap<string, string>, remove: readonly string[]) {
    for (const [path, text] of put) {
      this.counts.write++;
      this.counts.bytesWritten += Buffer.byteLength(text);
      if (this.hook) await this.hook("rename", path);
    }
    for (const path of remove) {
      this.counts.remove++;
      if (this.hook) await this.hook("remove", path);
    }
    for (const path of remove) this.data.delete(path);
    for (const [path, text] of put) this.data.set(path, text);
  }
  async write(path: string, text: string) {
    this.counts.write++;
    if (this.hook) await this.hook("write", path);
    this.data.set(path, text);
    this.counts.bytesWritten += Buffer.byteLength(text);
  }
  async readBytes(path: string) {
    this.counts.read++;
    if (this.hook) await this.hook("read", path);
    const entry = this.binaries.get(path);
    if (!entry) return undefined;
    this.counts.bytesRead += entry.bytes.byteLength;
    return new Uint8Array(entry.bytes);
  }
  async writeBytes(path: string, bytes: Uint8Array, at?: number) {
    const cut = path.lastIndexOf("/") + 1;
    const part = `${path.slice(0, cut)}.${path.slice(cut)}.${++this.#part}.part`;
    this.counts.write++;
    try {
      if (this.hook) await this.hook("write", part);
      this.binaries.set(part, { bytes: new Uint8Array(bytes), changed: at ?? Date.now() });
      this.counts.bytesWritten += bytes.byteLength;
      this.counts.flush++;
      if (this.hook) await this.hook("flush", part);
      this.counts.rename++;
      if (this.hook) await this.hook("rename", path);
      const staged = this.binaries.get(part)!;
      this.binaries.delete(part);
      this.binaries.set(path, staged);
    } catch (error) {
      this.binaries.delete(part);
      throw error;
    }
  }
  async stat(path: string) {
    const entry = this.binaries.get(path);
    if (entry) return { bytes: entry.bytes.byteLength, changed: entry.changed };
    const text = this.data.get(path);
    if (text !== undefined) return { bytes: Buffer.byteLength(text), changed: 0 };
    return undefined;
  }
  async flush(path: string) {
    this.counts.flush++;
    if (this.hook) await this.hook("flush", path);
  }
  async rename(from: string, to: string) {
    this.counts.rename++;
    if (this.hook) await this.hook("rename", to);
    const text = this.data.get(from);
    if (text === undefined) throw new Error("ENOENT " + from);
    this.data.delete(from);
    this.data.set(to, text);
  }
  async remove(path: string) {
    this.counts.remove++;
    if (this.hook) await this.hook("remove", path);
    this.data.delete(path);
    this.binaries.delete(path);
  }
  async list(folder: string) {
    this.counts.list++;
    if (this.hook) await this.hook("list", folder);
    const names = [...new Set([...this.data.keys(), ...this.binaries.keys()])].filter(p => p.startsWith(folder + "/"));
    this.counts.listed += names.length;
    return names;
  }
  watch(run: (path?: string) => void, signal: AbortSignal) {
    this.events.add(run);
    signal.addEventListener("abort", () => this.events.delete(run), { once: true });
  }
  notify(path?: string) { for (const run of this.events) run(path); }
  reset() { this.counts = empty(); }
  fork() {
    const disk = new Disk();
    disk.data = new Map(this.data);
    disk.binaries = new Map([...this.binaries].map(([k, v]) => [k, { bytes: new Uint8Array(v.bytes), changed: v.changed }]));
    return disk;
  }
  get bytes() { return [...this.data.values()].reduce((sum, s) => sum + Buffer.byteLength(s), 0); }
}

export class Time {
  date = Date.UTC(2026, 0, 1);
  due = new Set<{ at: number; run(): void }>();
  wakes = new Set<() => void>();
  now() { return this.date; }
  async frame() {}
  async idle() {}
  wait(ms: number, signal: AbortSignal) {
    return new Promise<void>(resolve => {
      const item = { at: this.date + ms, run: () => { this.due.delete(item); resolve(); } };
      this.due.add(item);
      signal.addEventListener("abort", item.run, { once: true });
    });
  }
  woke(run: () => void, signal: AbortSignal) {
    this.wakes.add(run);
    signal.addEventListener("abort", () => this.wakes.delete(run), { once: true });
  }
  advance(ms: number) {
    this.date += ms;
    for (const run of [...this.wakes]) run();
    for (const item of this.due) if (item.at <= this.date) item.run();
  }
}

export const turn = () => new Promise<void>(resolve => setImmediate(resolve));
