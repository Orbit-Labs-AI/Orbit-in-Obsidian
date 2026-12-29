import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { byTarget, partial } from "../host/disk.ts";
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
  confirm?(): void;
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

async function unchanged(files: FileSystem, name: string, before: Stats | undefined) {
  const current = await present(files.lstat(name));
  if (!before && !current) return;
  if (!before || !current || !current.isFile() || !same(before, current) || before.ctimeMs !== current.ctimeMs || before.mode !== current.mode) {
    throw new Error("The file changed during the save");
  }
}

async function unlink(files: FileSystem, name: string, options: Checks) {
  await options.check?.(name);
  const before = await files.lstat(name);
  await retryBusy(async () => {
    await options.check?.(name);
    await unchanged(files, name, before);
    options.signal?.throwIfAborted();
    options.confirm?.();
    try { await files.unlink(name); }
    catch (error) { if (await present(files.lstat(name))) throw error; }
  }, options.signal, options.wait);
}

export function removeFile(name: string, options: Checks) {
  return serial(key(name), async () => {
    await unlink(fs, name, options);
    await options.flush?.(dirname(name));
  });
}

export async function replaceFile(target: string, bytes: Uint8Array, files: FileSystem = fs, options: Checks = {}): Promise<void> {
  const resolve = async () => await present(files.realpath(target)) ?? target;
  const place = options.check ? target : await resolve();
  return serial(key(place), async () => {
    const dir = dirname(place), temporary = join(dir, partial());
    options.signal?.throwIfAborted();
    options.confirm?.();
    await options.check?.(place, true);
    const before = await present(files.lstat(place));
    if (before) {
      if (!before.isFile()) throw new Error("Not a regular file");
      await files.access(place, fs.constants.W_OK);
    }
    const handle = await files.open(temporary, "wx", before ? before.mode & 0o777 : 0o666);
    try {
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      const staged = await files.lstat(temporary);
      await retryBusy(async () => {
        if (options.check) {
          await options.check(temporary);
          await options.check(place);
        } else if (await resolve() !== place) throw new Error("The export destination changed");
        await unchanged(files, temporary, staged);
        await unchanged(files, place, before);
        if (before) await files.access(place, fs.constants.W_OK);
        options.signal?.throwIfAborted();
        options.confirm?.();
        try { await files.rename(temporary, place); }
        catch (error) {
          if (await present(files.lstat(temporary))) throw error;
          const published = await present(files.lstat(place));
          if (!published || !same(staged, published)) throw new Error("Could not confirm the replacement", { cause: error });
        }
      }, options.signal, options.wait);
    } catch (error) {
      if (await present(files.lstat(temporary))) {
        await unlink(files, temporary, { ...(options.check && { check: options.check }), ...(options.wait && { wait: options.wait }) });
      }
      throw error;
    }
    await options.flush?.(dir);
  });
}
