import type { App } from "obsidian";
import type { SyncDevice } from "../../contracts/sync.ts";
import { digest, Refusal } from "../../kernel/index.ts";
import { plain } from "../../shared/old.ts";
import type { Local } from "./local.ts";
import { keepVersion } from "./versions.ts";

function recognized(value: unknown) {
  return plain(value) && ("enabled" in value || value.letObsidianGit === true || plain(value.obsidianGit)) &&
    ["enabled", "letObsidianGit"].every(k => !(k in value) || typeof value[k] === "boolean") &&
    ["branch", "upstream", "gitBinary"].every(k => !(k in value) || typeof value[k] === "string") &&
    (!("fetchSeconds" in value) || Number.isFinite(value.fetchSeconds)) && (value.obsidianGit == null || plain(value.obsidianGit));
}

export function deviceSync(vault: App["vault"], local: Local, now: () => number): SyncDevice {
  const path = vault.configDir + "/plugins/orbit-sync/device.json", adapter = vault.adapter;
  const unavailable = () => new Refusal("uncertain", {
    zh: "无法保留原同步设置。请检查文件权限及可用空间，修复后重试。",
    en: "Cannot keep a copy of the original sync settings. Check file permissions and free space, then try again.",
  });
  const read = async () => {
    const stat = await adapter.stat(path);
    if (!stat) return null;
    if (stat.type !== "file" || stat.size > 1_048_576) throw unavailable();
    return new Uint8Array(await adapter.readBinary(path));
  };
  return {
    async inspect() {
      let raw: Uint8Array | null;
      try { raw = await read(); }
      catch { return "unavailable"; }
      if (!raw) return null;
      const signature = digest(Array.from(raw).join(","));
      try { return recognized(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw))) ? null : signature; }
      catch { return signature; }
    },
    async preserve(version) {
      const raw = await read();
      if (!raw || version !== digest(Array.from(raw).join(","))) throw unavailable();
      await keepVersion(local, path, raw, "takeover", now());
    },
  };
}
