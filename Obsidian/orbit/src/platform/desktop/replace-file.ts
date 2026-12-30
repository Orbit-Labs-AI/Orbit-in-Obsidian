import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { markUnpublished, Refusal } from "../../kernel/index.ts";
import { byTarget, partial } from "../host/disk.ts";
import { confirmed, type Confirm } from "../host/location.ts";
import { retryBusy, type Retry } from "./busy.ts";

interface OpenFile {
  writeFile(bytes: Uint8Array): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

export interface FileSystem {
  access(target: string, mode: number): Promise<void>;
  open(target: string, flags: string, mode: number): Promise<OpenFile>;
  realpath(target: string): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  unlink(target: string): Promise<void>;
  lstat(target: string): Promise<Stats>;
}

interface Checks extends Retry {
  check?(name: string, create?: boolean): Promise<void>;
  confirm?: Confirm;
  beforeCommit?(): Promise<void>;
  flush?(dir: string): Promise<void>;
}

const serial = byTarget();
const key = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;

async function present<T>(answer: Promise<T>): Promise<T | undefined> {
  try { return await answer; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

function same(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

function sameRevision(a: Stats, b: Stats) {
  return b.isFile() && same(a, b) && a.ctimeMs === b.ctimeMs && a.mode === b.mode;
}

export const destinationChanged = () => new Refusal("destination-changed", {
  zh: "保存时文件有变化。", en: "The file changed during the save.",
});

async function unchanged(files: FileSystem, name: string, before: Stats | undefined, changed = () => new Error("The file changed during the save")) {
  const current = await present(files.lstat(name));
  if (!before && !current) return;
  if (!before || !current || !sameRevision(before, current)) {
    throw changed();
  }
}

async function unlink(files: FileSystem, name: string, options: Checks, staged?: Stats) {
  await options.check?.(name);
  const before = staged ?? await files.lstat(name);
  await retryBusy(() => confirmed(options.confirm, async () => {
    try { await files.unlink(name); }
    catch (error) { if (await present(files.lstat(name))) throw error; }
  }, async () => {
    await options.check?.(name);
    await unchanged(files, name, before);
    options.signal?.throwIfAborted();
  }), options.signal, options.wait);
}

export function removeFile(name: string, options: Checks) {
  return serial(key(name), async () => {
    await unlink(fs, name, options);
    await options.flush?.(dirname(name));
  });
}

export async function replaceFile(target: string, bytes: Uint8Array, files: FileSystem = fs, options: Checks = {}): Promise<void> {
  const resolve = async () => await present(files.realpath(target)) ?? target;
  let place: string;
  try { place = options.check ? target : await resolve(); }
  catch (error) { throw markUnpublished(error); }
  return serial(key(place), async () => {
    const dir = dirname(place), temporary = join(dir, partial());
    let opened: Stats | undefined, prepared: Stats | undefined, uncertain = false;
    try {
      options.signal?.throwIfAborted();
      await confirmed(options.confirm);
      await options.check?.(place, true);
      const before = await present(files.lstat(place));
      if (before && !before.isFile()) throw new Error("Not a regular file");
      const handle = await confirmed(options.confirm, () => files.open(temporary, "wx", before ? before.mode & 0o777 : 0o666));
      let failed = false;
      try {
        opened = await files.lstat(temporary);
        await confirmed(options.confirm, () => handle.writeFile(bytes));
        await handle.sync();
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        try { await handle.close(); }
        catch (error) { if (!failed) throw error; }
      }
      const staged = prepared = await files.lstat(temporary);
      if (opened.ino !== staged.ino || opened.dev !== staged.dev || staged.size !== bytes.byteLength) throw new Error("Staged file changed");
      const verify = async () => {
        if (options.check) {
          await options.check(temporary);
          await options.check(place);
        } else if (await resolve() !== place) throw destinationChanged();
        await unchanged(files, temporary, staged);
        await unchanged(files, place, before, destinationChanged);
        if (before) await files.access(place, fs.constants.W_OK);
        options.signal?.throwIfAborted();
        await options.beforeCommit?.();
      };
      await retryBusy(() => confirmed(options.confirm, async () => {
        try { await files.rename(temporary, place); }
        catch (error) {
          let stillStaged: Stats | undefined;
          try { stillStaged = await present(files.lstat(temporary)); }
          catch (statError) { uncertain = true; throw statError; }
          if (stillStaged && same(staged, stillStaged)) throw error;
          const published = await present(files.lstat(place)).catch(() => undefined);
          if (!published || !same(staged, published)) {
            uncertain = true;
            throw new Error("Could not confirm the replacement", { cause: error });
          }
        }
      }, verify), options.signal, options.wait);
    } catch (error) {
      try {
        if (opened) {
          const current = await present(files.lstat(temporary));
          if (current && current.ino === opened.ino && current.dev === opened.dev && (!prepared || sameRevision(prepared, current))) {
            if (options.signal?.aborted) {
              await options.check?.(temporary);
              await files.unlink(temporary);
            } else {
              await unlink(files, temporary, { ...(options.check && { check: options.check }), ...(options.signal && { signal: options.signal }), ...(options.wait && { wait: options.wait }) }, current);
            }
          }
        }
      } catch {}
      if (!uncertain) markUnpublished(error);
      throw error;
    }
    await options.flush?.(dir);
  });
}

export async function replaceVaultFile(basePath: string, relativePath: string, before: string, text: string, check: () => void) {
  const target = join(basePath, relativePath);
  await replaceFile(target, new TextEncoder().encode(text), fs, {
    beforeCommit: async () => {
      if (await fs.readFile(target, "utf8") !== before) throw destinationChanged();
      check();
    },
  });
}
