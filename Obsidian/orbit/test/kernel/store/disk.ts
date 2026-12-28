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
  counts = empty();
  events = new Set<(path?: string) => void>();
  hook?: Hook;

  async read(path: string) {
    this.counts.read++;
    if (this.hook) await this.hook("read", path);
    const text = this.data.get(path);
    if (text === undefined) throw new Error("ENOENT " + path);
    this.counts.bytesRead += Buffer.byteLength(text);
    return text;
  }
  async write(path: string, text: string) {
    this.counts.write++;
    if (this.hook) await this.hook("write", path);
    this.data.set(path, text);
    this.counts.bytesWritten += Buffer.byteLength(text);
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
  }
  async list(folder: string) {
    this.counts.list++;
    if (this.hook) await this.hook("list", folder);
    const names = [...this.data.keys()].filter(p => p.startsWith(folder + "/"));
    this.counts.listed += names.length;
    return names;
  }
  watch(run: (path?: string) => void, signal: AbortSignal) {
    this.events.add(run);
    signal.addEventListener("abort", () => this.events.delete(run), { once: true });
  }
  notify(path?: string) { for (const run of this.events) run(path); }
  reset() { this.counts = empty(); }
  fork() { const disk = new Disk(); disk.data = new Map(this.data); return disk; }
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
