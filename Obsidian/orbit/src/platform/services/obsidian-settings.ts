import type { DataAdapter } from "obsidian";
import type { ObsidianFilesPort } from "../../contracts/config.ts";
import { Refusal } from "../../kernel/index.ts";
import { classifyObsidianPath, safeSegment } from "../../shared/obsidian-settings.ts";
import { partial } from "../host/disk.ts";

type Adapter = Pick<DataAdapter, "stat" | "list" | "read" | "process" | "write" | "mkdir" | "rename" | "remove">;

export function createObsidianSettings({ adapter, configDir }: { adapter: Adapter; configDir: string }, signal: AbortSignal): ObsidianFilesPort {
  const allowed = (path: string) => path.startsWith(configDir + "/") && !path.includes("\\") && !!classifyObsidianPath(path, configDir);
  const check = (path: string) => {
    signal.throwIfAborted();
    if (!allowed(path)) throw new Refusal("invalid", "not a shared Obsidian settings path");
  };
  const changed = () => new Refusal("changed", { en: "The local settings changed during synchronization.", zh: "同步期间这台设备的设置已修改。" });
  return {
    configDir,
    async read(path) {
      check(path);
      return await adapter.stat(path) ? adapter.read(path) : undefined;
    },
    async write(path, content, expected) {
      check(path);
      if (expected !== undefined) {
        await adapter.process(path, current => {
          check(path);
          if (current !== expected) throw changed();
          return content;
        });
        return;
      }
      const names = path.slice(configDir.length + 1).split("/");
      let dir = configDir;
      for (const part of names.slice(0, -1)) {
        dir += "/" + part;
        if (!await adapter.stat(dir)) await adapter.mkdir(dir);
      }
      const temp = dir + "/" + partial();
      await adapter.write(temp, content);
      try {
        if (await adapter.stat(path)) throw changed();
        check(path);
        await adapter.rename(temp, path);
      } catch (error) {
        await adapter.remove(temp);
        throw error;
      }
    },
    async list(folder) {
      signal.throwIfAborted();
      if (folder !== configDir) throw new Refusal("invalid", "not the Obsidian settings folder");
      const root = await adapter.list(folder), paths = [...root.files];
      for (const sub of root.folders) {
        if (sub === configDir + "/snippets") paths.push(...(await adapter.list(sub)).files);
        if (sub === configDir + "/themes") for (const theme of (await adapter.list(sub)).folders) {
          if (theme.startsWith(sub + "/") && safeSegment(theme.slice(sub.length + 1))) paths.push(...(await adapter.list(theme)).files);
        }
      }
      return paths.filter(allowed);
    },
  };
}
