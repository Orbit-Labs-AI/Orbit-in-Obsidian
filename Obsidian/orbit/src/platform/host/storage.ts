import { markUnpublished, Refusal, wasUnpublished } from "../../kernel/index.ts";
import { hash } from "./device.ts";
import { byTarget, type Disk, type Storage, type WriteCheck } from "./disk.ts";
import type { Host } from "./kernel.ts";
import type { Local } from "./local.ts";
import { lost, writeError, type Tell } from "./messages.ts";

class UnconfirmedSave extends Error {}

export function guarded(files: Storage, writable: () => boolean, tell: Tell, workspace?: { paused(): boolean; pending?(): Promise<void> | undefined }): Storage {
  function confirm() {
    if (workspace?.paused()) throw markUnpublished(new Refusal("read-only", {
      en: "Orbit paused writes to check for team data. Your draft stays on this device.",
      zh: "Orbit 已暂停写入，正在检查团队数据。草稿保留在这台设备上。",
    }));
    if (!writable()) { tell(lost); throw markUnpublished(new UnconfirmedSave(lost.en)); }
    files.confirm?.();
  }
  const write = workspace?.pending ? Object.assign(() => confirm(), { pending: workspace.pending }) : confirm;
  async function save(check: WriteCheck, change: (check: WriteCheck) => Promise<void>) {
    const pending = check.pending?.();
    if (pending) await pending;
    check();
    try { await change(check); }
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
    confirm: write,
    async list(folder, cleanBefore, also, scan) {
      if (cleanBefore === undefined || !writable() || workspace?.paused()) return files.list(folder, undefined, also, scan);
      const retries: (string | undefined)[] = [];
      try {
        const seen = await files.list(folder, cleanBefore, also, {
          ...scan,
          retry: path => retries.push(path),
          confirm,
        });
        for (const path of retries) scan?.retry?.(path);
        return seen;
      } catch (error) {
        tell(writeError(error));
        return files.list(folder, undefined, also, scan);
      }
    },
    write: (path, text) => save(write, check => files.write(path, text, check)),
    ...(files.writeBytes && { writeBytes: (path, bytes) => save(write, check => files.writeBytes!(path, bytes, check)) }),
    remove: path => save(confirm, check => files.remove(path, check)),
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

const record = (path: string) => path.startsWith("log/") || path.startsWith("private/log/");

export async function recover(files: Storage, local: Local, changed: () => void, workspace: "team" | "solo" = "team", tell: Tell = changed): Promise<Storage> {
  const pending = new Map<string, string>(), serial = byTarget();
  const copies = new Set(await local.keys("recover/"));
  async function forget(key: string) {
    await local.write(new Map(), [key]);
    copies.delete(key);
  }
  for (const key of copies) {
    const path = key.slice("recover/".length), mine = path.startsWith("private/log/");
    try {
      const text = (await local.read([key])).get(key);
      if (typeof text !== "string" || !record(path)) { changed(); continue; }
      const sum = /\.([a-f0-9]{20})\.jsonl$/.exec(path)?.[1];
      if (sum && (await hash(text)).slice(0, 20) !== sum) { changed(); continue; }
      const saved = await files.read(path);
      if (saved !== text) {
        if (mine && workspace === "team") { pending.set(path, text); continue; }
        if (saved !== undefined && (!sum || !text.startsWith(saved))) { changed(); continue; }
        await files.write(path, text);
        if (await files.read(path) !== text) { changed(); continue; }
      }
      await forget(key);
    } catch (error) {
      if (!(error instanceof UnconfirmedSave || error instanceof Refusal && error.code === "read-only")) changed();
    }
  }
  if (pending.size) tell({
    en: "Private changes are waiting on this device. Orbit did not restore them to the team vault. Check the vault and its sharing settings.",
    zh: "私密修改仍保留在这台设备上，未恢复到团队仓库。请检查仓库及共享设置。",
  });
  return {
    ...files,
    get keeps() { return files.keeps; },
    async read(path) { return pending.get(path) ?? files.read(path); },
    async list(folder, before, also, scan) {
      const saved = await files.list(folder, before, also, scan);
      if (!pending.size || (folder !== "private/log" && also !== "private/log")) return saved;
      return [...saved.filter(file => !pending.has(file.path)), ...Array.from(pending, ([path, text]) => ({
        path, bytes: new TextEncoder().encode(text).length, changed: 0,
      }))];
    },
    async write(path, text) {
      if (!record(path)) return files.write(path, text);
      return serial(path, async () => {
        const checking = files.confirm?.pending?.();
        if (checking) await checking;
        files.confirm?.();
        const key = "recover/" + path;
        const previous = copies.has(key) ? (await local.read([key])).get(key) : undefined;
        if (previous !== undefined && previous !== text) throw new Refusal("stale", {
          en: "An earlier copy of this record still needs verification. Check it before saving again.",
          zh: "这条记录的旧副本尚未核实。请先核对，再重新保存。",
        });
        if (previous === undefined) {
          try { await local.write(new Map([[key, text]])); }
          catch (error) { tell(writeError(error)); throw error; }
          copies.add(key);
        }
        try { await files.write(path, text); }
        catch (error) {
          if (wasUnpublished(error)) {
            if (previous === undefined) try { await forget(key); } catch { tell(lost); }
            throw error;
          }
          let saved;
          try { saved = await files.read(path); }
          catch (cause) {
            if (!/\bENOENT\b/.test(String(cause))) throw error;
          }
          if (saved === text) return;
          if (previous === undefined) try { await forget(key); } catch { tell(lost); }
          throw error;
        }
        if (files.keeps === "power") {
          try { await forget(key); }
          catch { tell(lost); }
        }
      });
    },
    async remove(path) {
      return serial(path, async () => {
        files.confirm?.();
        const key = "recover/" + path;
        if (copies.has(key)) await forget(key);
        await files.remove(path);
      });
    },
  };
}

export function offline(disk: Disk, kind: () => "git" | "obsidian-sync" | "folder" = () => "folder"): Pick<Host, "disk" | "carrier"> {
  return { disk, carrier: {
    get kind() { return kind(); },
    get configured() { return kind() !== "folder"; },
    most: Number.MAX_SAFE_INTEGER,
    carries: () => ({ yes: true }), arrived: () => "not-yet", nudge() {},
  } };
}
