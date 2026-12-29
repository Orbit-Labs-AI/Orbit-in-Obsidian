import type { App } from "obsidian";
import type { Copies } from "../../contracts/lifecycle.ts";
import { Refusal } from "../../kernel/index.ts";
import type { Local } from "../host/local.ts";
import { assertVaultPath } from "../host/names.ts";
import type { Protection } from "../host/protection.ts";
import { keepVersion, readVersion, versionCapacity } from "../host/versions.ts";
import { readVaultBytes } from "./files.ts";

const MOBILE_LIMIT = 20 * 1024 * 1024;
const DESKTOP_LIMIT = 512 * 1024 * 1024;

export interface ObsidianCopiesOptions {
  readonly app: App;
  readonly storage: () => Local | undefined;
  readonly now: () => number;
  readonly protection: Pick<Protection, "check">;
  readonly desktop: boolean;
}

export function createObsidianCopies(options: ObsidianCopiesOptions): Copies & { readDeletion(id: string, path: string): Promise<Uint8Array> } {
  const { app, storage, now, protection, desktop } = options;
  const { vault } = app;
  const configDir = vault.configDir || ".obsidian";
  const maxBytes = desktop ? DESKTOP_LIMIT : MOBILE_LIMIT;

  return {
    async capacity() {
      const store = storage();
      return store ? versionCapacity(store, now(), maxBytes) : { bytes: 0, slots: 0 };
    },
    async readDeletion(id, path) {
      const store = storage();
      if (!store) throw new Refusal("off", { en: "The saved copy is unavailable.", zh: "无法读取已保存的副本。" });
      const saved = await readVersion(store, id, now());
      if (saved.info.path !== path || saved.info.reason !== "deletion") {
        throw new Refusal("changed", { en: "This copy belongs to another file.", zh: "这份副本属于其他文件。" });
      }
      return saved.bytes;
    },
    async keep(path: string): Promise<string | null> {
      const store = storage();
      if (!store) return null;
      const clean = assertVaultPath(path, { configDir });
      const file = vault.getAbstractFileByPath(clean);
      const existing = file && !Array.isArray((file as { children?: unknown }).children)
        ? file as import("obsidian").TFile
        : undefined;
      if (existing?.stat && existing.stat.size > maxBytes) return null;
      const bytes = await readVaultBytes(vault, existing ?? clean);
      if (bytes.byteLength > maxBytes) return null;
      try {
        return await keepVersion(store, clean, bytes, "deletion", now(), maxBytes);
      } catch (error) {
        if (error instanceof Refusal && error.code === "full") return null;
        throw error;
      }
    },

    async restore(id: string, signal: AbortSignal, expectedPath: string): Promise<"back" | "taken" | "missing"> {
      const store = storage();
      if (!store) return "missing";
      return navigator.locks.request("orbit:restore", { signal }, async () => {
        signal.throwIfAborted();
        let loaded: Awaited<ReturnType<typeof readVersion>>;
        try {
          loaded = await readVersion(store, id, now());
        } catch (error) {
          if (error instanceof Refusal && error.code === "missing") return "missing";
          throw error;
        }
        if (loaded.info.path !== expectedPath || loaded.info.reason !== "deletion") return "missing";
        const path = assertVaultPath(loaded.info.path, { configDir });
        protection.check(path);
        const { adapter } = vault;
        if (vault.getAbstractFileByPath(path) || await adapter.exists(path)) return "taken";
        const parts = path.split("/");
        parts.pop();
        let folder = "";
        for (const part of parts) {
          folder = folder ? folder + "/" + part : part;
          signal.throwIfAborted();
          if (vault.getAbstractFileByPath(folder) || await adapter.exists(folder)) continue;
          try {
            await vault.createFolder(folder);
          } catch {
            if (!await adapter.exists(folder)) throw new Refusal("failed", { en: `Could not create folder ${folder}`, zh: `无法创建文件夹 ${folder}` });
          }
        }
        signal.throwIfAborted();
        if (vault.getAbstractFileByPath(path) || await adapter.exists(path)) return "taken";
        try {
          await vault.createBinary(path, new Uint8Array(loaded.bytes).buffer);
          return "back";
        } catch (error) {
          if (vault.getAbstractFileByPath(path) || await adapter.exists(path)) return "taken";
          throw error;
        }
      });
    },
  };
}
