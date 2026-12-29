import type { App } from "obsidian";
import { keptVersions, type KeptVersions } from "../../contracts/guard.ts";
import { Refusal } from "../../kernel/index.ts";
import type { Local } from "./local.ts";
import { keepVersion, listVersions, readVersion } from "./versions.ts";

export interface Protection extends KeptVersions {
  excluded(path: string): boolean;
  check(path: string): void;
}

const note = /\.(?:md|markdown)[. ]*$/i;
const changed = () => new Refusal("changed", { en: "The file changed. Check it and try again.", zh: "文件已变化，请检查后重试。" });

export function protection(app: App, storage: () => Local | undefined, now: () => number, outside: (path: string) => boolean): Protection {
  const { vault } = app;
  const local = () => {
    const open = storage();
    if (!open) throw new Refusal("off", keptVersions.missing);
    return open;
  };
  const excluded = (path: string) => {
    const cache = app.metadataCache as { isUserIgnored?(path: string): boolean };
    return note.test(path) && (outside(path) || cache?.isUserIgnored?.(path) !== false);
  };
  const check = (path: string) => {
    if (excluded(path)) throw new Refusal("forbidden", {
      en: "Orbit cannot write notes in this folder. You can still read and comment.",
      zh: "Orbit 无法写入此文件夹中的笔记。你仍可阅读和评论。",
    });
  };
  return {
    excluded, check,
    keep: (path, bytes, reason) => keepVersion(local(), path, bytes, reason, now()),
    list: offset => listVersions(local(), now(), offset),
    async show(id, offset) {
      const { info, bytes: part } = await readVersion(local(), id, now(), offset);
      let raw = "";
      for (let i = 0; i < part.length; i += 8192) raw += String.fromCharCode(...part.subarray(i, i + 8192));
      const preview = new TextDecoder().decode(part);
      return { info, offset, base64: btoa(raw), text: /[\0\ufffd]/.test(preview) ? null : preview };
    },
    restore: (id, signal) => navigator.locks.request("orbit:restore", { signal }, async () => {
      const store = local(), { info, bytes } = await readVersion(store, id, now());
      const path: string = info.path;
      const config = ["community-plugins.json", "hotkeys.json"].some(name => path === vault.configDir + "/" + name);
      if (/[\\:\0]/.test(path) || path.split("/").some(part => !part || part === "." || part === ".." || !config && part.startsWith(".")))
        throw new Refusal("invalid", { en: "This path cannot be restored safely.", zh: "无法安全地恢复到这个路径。" });
      const ready = () => {
        signal.throwIfAborted();
        check(path);
        if (note.test(path) && app.workspace.getLeavesOfType("markdown").some(leaf => leaf.view.getState().file === path))
          throw new Refusal("conflict", { en: "Save and close this note before restoring it.", zh: "请先保存并关闭这篇笔记，再恢复。" });
      };
      ready();
      const { adapter } = vault;
      if (!await adapter.exists(path)) {
        const parent = path.slice(0, path.lastIndexOf("/"));
        if (path.includes("/") && !await adapter.exists(parent)) { ready(); await vault.createFolder(parent); }
        ready();
        await vault.createBinary(path, new Uint8Array(bytes).buffer);
        return info;
      }
      const existing = vault.getFileByPath(path);
      if (!existing && !config) throw changed();
      const previous = new Uint8Array(await adapter.readBinary(path));
      await keepVersion(store, path, previous, "restore", now());
      ready();
      if (note.test(path) || config) {
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        const expected = decoder.decode(previous), next = decoder.decode(bytes);
        const replace = (found: string) => {
          ready();
          if (found !== expected || existing && existing.path !== path) throw changed();
          return next;
        };
        if (existing) await vault.process(existing, replace);
        else await adapter.process(path, replace);
      } else {
        const found = new Uint8Array(await adapter.readBinary(path));
        ready();
        if (!existing || existing.path !== path || found.length !== previous.length || !found.every((value, i) => value === previous[i])) throw changed();
        await vault.modifyBinary(existing, new Uint8Array(bytes).buffer);
      }
      return info;
    }),
  };
}
