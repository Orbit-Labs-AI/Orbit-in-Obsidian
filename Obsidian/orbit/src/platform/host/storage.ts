import { hash } from "./device.ts";
import type { Disk, Storage } from "./disk.ts";
import type { Host } from "./kernel.ts";
import type { Local } from "./local.ts";
import { lost, writeError, type Tell } from "./messages.ts";

class UnconfirmedSave extends Error {}

export function guarded(files: Storage, writable: () => boolean, tell: Tell): Storage {
  async function save(change: () => Promise<void>) {
    if (!writable()) { tell(lost); throw new UnconfirmedSave(lost.en); }
    try { await change(); }
    catch (cause) {
      const message = writeError(cause);
      tell(message);
      throw new UnconfirmedSave(message.en, { cause });
    }
  }
  return {
    ...files,
    async list(folder, cleanFor) {
      if (!cleanFor || !writable()) return files.list(folder);
      try { return await files.list(folder, cleanFor); }
      catch (error) {
        tell(writeError(error));
        return files.list(folder);
      }
    },
    write: (path, text) => save(() => files.write(path, text)),
    remove: path => save(() => files.remove(path)),
  };
}

export function projection(): Local {
  const data = new Map<string, unknown>();
  return {
    async read(keys) { return new Map(keys.filter(key => data.has(key)).map(key => [key, data.get(key)])); },
    async keys(prefix) { return [...data.keys()].filter(key => key.startsWith(prefix)); },
    async write(put, remove = []) {
      for (const key of put.keys()) {
        if (key.startsWith("kernel/device.")) throw new Error("Local changes require device storage");
      }
      for (const key of remove) data.delete(key);
      for (const [key, value] of put) data.set(key, value);
    },
  };
}

export async function recover(files: Storage, local: Local, changed: () => void): Promise<Storage> {
  if (files.keeps === "power") return files;
  const keys = await local.keys("recover/");
  if (keys.length) {
    for (const key of keys) {
      const path = key.slice("recover/".length);
      const text = (await local.read([key])).get(key);
      if (typeof text !== "string" || !path.startsWith("log/")) { changed(); continue; }
      const saved = await files.read(path).catch(async error => {
        if (!(error instanceof Error && error.message.startsWith("ENOENT "))) throw error;
        try { await files.write(path, text); }
        catch (failure) {
          if (failure instanceof UnconfirmedSave) return undefined;
          throw failure;
        }
        return files.read(path);
      });
      if (saved === undefined) continue;
      if (saved !== text) { changed(); continue; }
      await local.write(new Map(), [key]);
    }
  }
  return {
    ...files,
    async write(path, text) {
      await files.write(path, text);
      if (path.startsWith("log/")) await local.write(new Map([["recover/" + path, text]]));
    },
    async remove(path) {
      await local.write(new Map(), ["recover/" + path]);
      await files.remove(path);
    },
  };
}

export function offline(files: Disk): Pick<Host, "disk" | "carrier"> {
  const checked = new Map<string, { bytes: number; sum: string }>();
  return {
    disk: {
      ...files,
      async read(path) {
        const text = await files.read(path);
        checked.set(path, { bytes: new TextEncoder().encode(text).length, sum: (await hash(text)).slice(0, 20) });
        return text;
      },
      async write(path, text) { checked.delete(path); await files.write(path, text); },
      async remove(path) { checked.delete(path); await files.remove(path); },
      watch(look, signal) {
        files.watch(path => {
          if (path === undefined) checked.clear();
          else checked.delete(path);
          look(path);
        }, signal);
      },
    },
    carrier: {
      kind: "none",
      most: Number.MAX_SAFE_INTEGER,
      carries: () => ({ yes: true }),
      arrived({ path, bytes, sum }) {
        const match = checked.get(path);
        return match?.bytes === bytes && match.sum === sum ? "yes" : "not-yet";
      },
      nudge() {},
    },
  };
}
