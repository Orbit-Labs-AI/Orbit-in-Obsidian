import { createHash, randomInt } from "node:crypto";
import { watch } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { notes, type Notes } from "../../contracts/platform.ts";
import { offer, writeWhole, type Clock, type Disk, type Host, type Setup } from "../../../../../src/kernel/index.ts";

export function folder(root: string): Disk {
  const made = new Set<string>();
  const at = (path: string): string => join(root, path);
  const flush = async (path: string): Promise<void> => {
    const file = await open(path, "r");
    try { await file.sync(); } finally { await file.close(); }
  };
  return {
    async list(start) {
      const found = await readdir(at(start), { recursive: true, withFileTypes: true }).catch(() => []);
      return found.filter(one => one.isFile()).map(one => join(one.parentPath, one.name).slice(root.length + 1).replaceAll("\\", "/"));
    },
    read: path => readFile(at(path), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    }),
    async write(path, text) {
      const place = dirname(at(path));
      if (!made.has(place)) { await mkdir(place, { recursive: true }); made.add(place); }
      await writeFile(at(path), text);
    },
    flush: async path => { await flush(at(path)).catch(error => { if (process.platform !== "win32") throw error; }); },
    rename: (from, to) => rename(at(from), at(to)),
    remove: path => rm(at(path), { force: true }),
    watch(look, signal) {
      try { watch(root, { recursive: true, signal, persistent: false }, look).on("error", () => undefined); } catch { return; }
    },
  };
}

export function notesIn(root: string): Notes {
  const disk = folder(root), read = (path: string): Promise<string | undefined> => disk.read(path);
  return {
    read,
    review: async () => false,
    async replace(path, seen, text) {
      if (await read(path) !== seen) return false;
      await writeWhole(disk, path, text);
      return true;
    },
    watch: () => undefined,
  };
}

export const clock: Clock = {
  now: () => Date.now(),
  wait: (ms, signal) => new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  }),
  woke: () => undefined,
  frame: () => new Promise(resolve => setImmediate(resolve)),
  idle: () => new Promise(resolve => setImmediate(resolve)),
};

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
export const setup = (vault: string): Setup => ({ workspace: { kind: "solo", name: "" }, services: [offer(notes, notesIn(vault))] });
export const host = (vault: string, local: string): Host => ({
  disk: folder(vault), local: folder(local), clock,
  random: length => Array.from({ length }, () => LETTERS[randomInt(36)]).join(""),
  hash: async text => createHash("sha256").update(text).digest("hex"),
});
