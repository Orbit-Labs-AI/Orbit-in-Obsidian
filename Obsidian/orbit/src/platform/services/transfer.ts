import type { App, Events, FileSystemAdapter } from "obsidian";
import type { DeviceFiles, Kept, TransferSupport } from "../../contracts/transfer.ts";
import { database, local, type Local } from "../host/local.ts";
import { keepVersion } from "../host/versions.ts";
import { workspace } from "../host/location.ts";

interface Legacy {
  hasUnsavedWork?(): boolean;
  api?: {
    status?(): {
      state: string; running?: boolean; paused?: unknown; unpushed?: number; ahead?: number; conflicts?: number;
      holds?: { dead?: boolean }[]; heldTotal?: number; skipped?: unknown[];
    };
  };
}

type Manager = {
  manifests: Record<string, { name: string; version: string }>;
  plugins: Record<string, Legacy>;
  enabledPlugins: Set<string>;
  loadPlugin(id: string, ...args: unknown[]): Promise<unknown>;
};

export function transferDevice(app: App, signal: AbortSignal, support: TransferSupport, prepare?: () => Promise<void>) {
  const { plugins, appId, hotkeyManager, internalPlugins, commands } = app as App & {
    appId: string;
    plugins: Manager;
    commands?: { commands?: Record<string, unknown> };
    hotkeyManager: { load(): Promise<void> };
    internalPlugins?: { plugins: { sync?: { enabled: boolean; instance?: { vaultId?: string } } } };
  };
  const { vault } = app, { adapter, configDir: config } = vault;
  const fs = adapter as Partial<FileSystemAdapter>;
  const installed = () => Object.keys(plugins.manifests);
  const live = () => [...new Set([...plugins.enabledPlugins, ...Object.keys(plugins.plugins)])];
  const read = async (path: string) => await adapter.stat(path) ? adapter.read(path) : null;
  const device = async <T>(work: (store: Local) => Promise<T>) => {
    if (!appId) throw new Error("Missing Obsidian vault ID");
    const failed = () => console.error("Cannot open Orbit’s local plugin backup");
    const db = await database(failed, signal, failed);
    try { return await work(local(db, "transfer/" + appId, failed)); }
    finally { db.close(); }
  };
  const key = config + "/previous-plugins";
  return {
    config, installed, live, read, support, desktop: !!fs.getBasePath,
    ...(prepare ? { prepare } : {}),
    commands: () => Object.keys(commands?.commands ?? {}).filter(id => id.startsWith("orbit:")),
    versions: (build: string): DeviceFiles => ({
      build,
      local(name) {
        if (!appId) throw new Error("Missing Obsidian vault ID");
        return localStorage.getItem(appId + "-" + name);
      },
      async read(path) {
        const stat = await adapter.stat(path);
        if (!stat) return null;
        if (stat.type !== "file" || stat.size > 1_048_576) throw new Error("Unexpected device or team file");
        return adapter.read(path);
      },
      async list(path) { return await adapter.exists(path) ? (await adapter.list(path)).files : []; },
    }),
    current: () => !signal.aborted,
    exists: (path: string) => adapter.exists(path),
    unsupported: () => /^0\.0\.1(?:$|[+-])/.test(plugins.manifests["orbit-personal"]?.version ?? ""),
    async details() {
      const native = internalPlugins?.plugins.sync;
      return {
        team: (await workspace(adapter, config, vault.getName())).kind === "team",
        git: await adapter.exists(".git"), sync: !!(native?.enabled && native.instance?.vaultId),
        policy: await adapter.exists("Tools/obsidian/sync.json"),
      };
    },
    oldSyncActive() {
      if (!live().includes("orbit-sync")) return false;
      const s = plugins.plugins["orbit-sync"]?.api?.status?.();
      return !!s && s.state !== "off";
    },
    busy() {
      let dirty = false;
      app.workspace.iterateAllLeaves(({ view }) => {
        const file = view as { dirty?: boolean; isDirty?(): boolean; semaphores?: { dirty?: boolean } };
        if (file.dirty || file.isDirty?.() || file.semaphores?.dirty) dirty = true;
      });
      if (dirty) return "Obsidian";
      for (const [id, plugin] of Object.entries(plugins.plugins)) {
        if (id.startsWith("orbit-") && plugin.hasUnsavedWork?.()) return plugins.manifests[id]?.name ?? id;
      }
      if (live().includes("orbit-sync")) {
        const s = plugins.plugins["orbit-sync"]?.api?.status?.();
        if (!s || s.running || s.paused || s.unpushed || s.ahead || s.heldTotal || s.conflicts || s.skipped?.length
          || s.holds?.some(hold => !hold.dead) || !["synced", "off"].includes(s.state)) return "Orbit Sync";
      }
      return "";
    },
    local(matches: (key: string) => boolean) {
      if (!appId) throw new Error("Missing Obsidian vault ID");
      const prefix = appId + "-";
      return Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith(prefix) && matches(k.slice(prefix.length)))
        .map(k => [k.slice(prefix.length), localStorage.getItem(k)]));
    },
    saved: () => device(async store => (await store.read([key])).get(key) as Kept | undefined),
    async save(value: Kept) {
      await device(store => store.write(new Map([[key, value]])));
    },
    async replace(path: string, before: string, after: string, check: () => void) {
      if (!fs.getBasePath) throw new Error("Atomic replacement needs desktop Obsidian");
      if (path === config + "/community-plugins.json" && JSON.parse(before).includes("orbit-sync")) {
        const { importGitTimers } = await import("../desktop/git-carrier/obsidian.ts");
        await importGitTimers(fs.getBasePath(), config, signal);
      }
      const { replaceVaultFile } = await import("../desktop/replace-file.ts");
      await device(store => keepVersion(store, path, new TextEncoder().encode(before), "takeover", Date.now()));
      await replaceVaultFile(fs.getBasePath(), path, before, after, check);
    },
    refreshKeys: () => hotkeyManager.load(),
    reload: () => window.location.reload(),
    watch(owns: (id: string) => boolean, pause: () => Promise<void>, check: () => void) {
      const original = plugins.loadPlugin;
      const intercept: Manager["loadPlugin"] = async function(id, ...args) {
        if (!signal.aborted && owns(id)) await pause();
        return original.call(plugins, id, ...args);
      };
      plugins.loadPlugin = intercept;
      const ref = (vault as Events).on("raw", path => { if (path === config + "/community-plugins.json") check(); });
      signal.addEventListener("abort", () => {
        if (plugins.loadPlugin === intercept) plugins.loadPlugin = original;
        vault.offref(ref);
      }, { once: true });
    },
  };
}
