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
      zh: "Orbit 已暂停写入，正在检查团队数据。草稿保留在这台设备上。",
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
    async list(folder, cleanBefore, also) {
      if (!cleanBefore || !writable() || paused?.()) return files.list(folder, undefined, also);
      try { return await files.list(folder, cleanBefore, also); }
      catch (error) {
        tell(writeError(error));
        return files.list(folder, undefined, also);
      }
    },
    write: (path, text) => save(() => files.write(path, text, confirm)),
    ...(files.writeBytes && { writeBytes: (path, bytes) => save(() => files.writeBytes!(path, bytes, confirm)) }),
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
        if (key.startsWith("kernel/device.") || key.startsWith("private/")) throw new Error("Local changes require device storage");
      }
      for (const key of remove) data.delete(key);
      for (const [key, value] of put) data.set(key, value);
    },
  };
}

export async function recover(files: Storage, local: Local, changed: () => void, workspace: "team" | "solo" = "team", tell: Tell = changed): Promise<Storage> {
  const pending = new Map<string, string>();
  for (const key of await local.keys("recover/")) {
    const path = key.slice("recover/".length), mine = path.startsWith("private/log/");
    try {
      const text = (await local.read([key])).get(key);
      if (typeof text !== "string" || !(mine || path.startsWith("log/"))) { changed(); continue; }
      const saved = await files.read(path);
      if (saved !== text) {
        if (mine && workspace === "team") { pending.set(path, text); continue; }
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
      if (!(error instanceof UnconfirmedSave || error instanceof Refusal && error.code === "read-only")) changed();
    }
  }
  if (pending.size) tell({
    en: "Private changes are waiting on this device. Orbit did not restore them to the team vault. Check the vault and its sharing settings.",
    zh: "私密更改仍保留在这台设备上，未恢复到团队仓库。请检查仓库及共享设置。",
  });
  return {
    ...files,
    get keeps() { return files.keeps; },
    async read(path) { return pending.get(path) ?? files.read(path); },
    async list(folder, before, also) {
      const saved = await files.list(folder, before, also);
      if (!pending.size || (folder !== "private/log" && also !== "private/log")) return saved;
      return [...saved.filter(file => !pending.has(file.path)), ...Array.from(pending, ([path, text]) => ({
        path, bytes: new TextEncoder().encode(text).length, changed: 0,
      }))];
    },
    async write(path, text) {
      await files.write(path, text);
      if (files.keeps === "app" && (path.startsWith("log/") || path.startsWith("private/log/"))) await local.write(new Map([["recover/" + path, text]])).catch(changed);
    },
    async remove(path) {
      if (files.keeps === "app") await local.write(new Map(), ["recover/" + path]);
      await files.remove(path);
    },
  };
}

export function offline(disk: Disk, kind: () => "git" | "obsidian-sync" | "folder" = () => "folder"): Pick<Host, "disk" | "carrier"> {
  return { disk, carrier: {
    get kind() { return kind(); }, most: Number.MAX_SAFE_INTEGER,
    carries: () => ({ yes: true }), arrived: () => "not-yet", nudge() {},
  } };
}
