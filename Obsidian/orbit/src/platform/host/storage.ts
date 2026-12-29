import { Refusal } from "../../kernel/index.ts";
import { hash } from "./device.ts";
import type { Disk, Storage } from "./disk.ts";
import type { Host } from "./kernel.ts";
import type { Local } from "./local.ts";
import { lost, writeError, type Tell } from "./messages.ts";

class UnconfirmedSave extends Error {}

export function guarded(files: Storage, writable: () => boolean, tell: Tell, paused?: () => boolean): Storage {
  function confirm() {
    if (paused?.()) throw new Refusal("read-only", {
      en: "Orbit paused writes to check for team data. Your draft stays on this device.",
      zh: "Orbit 已暂停写入，正在检查团队数据。草稿保留在本机。",
    });
    if (!writable()) { tell(lost); throw new UnconfirmedSave(lost.en); }
  }
  async function save(change: () => Promise<void>) {
    confirm();
    try { await change(); }
    catch (cause) {
      if (cause instanceof Refusal || cause instanceof UnconfirmedSave) throw cause;
      const message = writeError(cause);
      tell(message);
      throw new UnconfirmedSave(message.en, { cause });
    }
  }
  return {
    ...files,
    get keeps() { return files.keeps; },
    async list(folder, cleanBefore, scan) {
      if (cleanBefore === undefined || !writable() || paused?.()) return files.list(folder, undefined, scan);
      try { return await files.list(folder, cleanBefore, { ...scan, confirm }); }
      catch (error) {
        tell(writeError(error));
        return files.list(folder, undefined, scan);
      }
    },
    write: (path, text) => save(() => files.write(path, text, confirm)),
    remove: path => save(() => files.remove(path, confirm)),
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
  for (const key of await local.keys("recover/")) {
    const path = key.slice("recover/".length);
    try {
      const text = (await local.read([key])).get(key);
      if (typeof text !== "string" || !path.startsWith("log/")) { changed(); continue; }
      const saved = await files.read(path);
      if (saved !== text) {
        if (saved !== undefined) {
          const sum = /\.([a-f0-9]{20})\.jsonl$/.exec(path)?.[1];
          if (!sum || (await hash(text)).slice(0, 20) !== sum || (await hash(saved)).slice(0, 20) === sum) {
            changed();
            continue;
          }
        }
        await files.write(path, text);
        if (await files.read(path) !== text) { changed(); continue; }
      }
      await local.write(new Map(), [key]);
    } catch (error) {
      if (!(error instanceof UnconfirmedSave)) changed();
    }
  }
  return {
    ...files,
    get keeps() { return files.keeps; },
    async write(path, text) {
      await files.write(path, text);
      if (files.keeps === "app" && path.startsWith("log/")) await local.write(new Map([["recover/" + path, text]])).catch(changed);
    },
    async remove(path) {
      if (files.keeps === "app") await local.write(new Map(), ["recover/" + path]);
      await files.remove(path);
    },
  };
}

export function offline(disk: Disk): Pick<Host, "disk" | "carrier"> {
  return { disk, carrier: {
    kind: "folder", most: Number.MAX_SAFE_INTEGER,
    carries: () => ({ yes: true }), arrived: () => "not-yet", nudge() {},
  } };
}
