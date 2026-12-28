import { ButtonComponent, getLanguage, Notice, type App } from "obsidian";
import type { HostNoticeAction, InstalledPlugin, PluginBusyState, TransferHost } from "../../contracts/transfer.ts";
import type { Name } from "../../kernel/index.ts";
import { workspace } from "../host/location.ts";

interface LegacyPluginInstance {
  _loaded?: boolean;
  hasUnsavedWork?(): boolean;
  saveLayouts?(): Promise<unknown>;
  pause?(ms: number): Promise<unknown>;
  api?: {
    status?(): {
      state?: string;
      running?: boolean;
      paused?: unknown;
      holds?: readonly { dead?: boolean; reason?: string }[];
    };
  };
  unsavedLayouts?: { size?: number };
  unsavedVotes?(): readonly unknown[];
}

interface ObsidianPluginsManager {
  manifests?: Record<string, { id?: string; version?: string; dir?: string; name?: string }>;
  plugins?: Record<string, LegacyPluginInstance | undefined>;
  enabledPlugins?: Set<string>;
  loadManifests?(): Promise<void>;
  enablePlugin?(id: string): Promise<boolean | void>;
  disablePlugin?(id: string): Promise<void>;
  enablePluginAndSave?(id: string): Promise<boolean | void>;
  disablePluginAndSave?(id: string): Promise<void>;
}

interface ObsidianHotkeyManager {
  load?(): Promise<void>;
}

type ExtendedApp = App & {
  plugins?: ObsidianPluginsManager;
  hotkeyManager?: ObsidianHotkeyManager;
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, value: unknown): void;
};

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function ensureParentDir(app: App, filePath: string): Promise<void> {
  const parts = filePath.split("/").slice(0, -1).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const dir = parts.slice(0, i + 1).join("/");
    if (await app.vault.adapter.exists(dir)) continue;
    try {
      await app.vault.adapter.mkdir(dir);
    } catch {
      if (!(await app.vault.adapter.exists(dir))) throw new Error(`Could not create folder: ${dir}`);
    }
  }
}

export function createObsidianTransferHost(app: App): TransferHost {
  const ext = app as ExtendedApp;
  const configDir = app.vault.configDir || ".obsidian";
  let cachedWorkspaceKind: "solo" | "team" = "solo";
  let newSyncActive = false;
  const workspaceReady = workspace(app.vault.adapter, configDir, app.vault.getName()).then(answer => {
    cachedWorkspaceKind = answer.kind;
  }).catch(() => {});

  const storage = (): Storage | null => {
    try { return window.localStorage; }
    catch { return null; }
  };

  const communityPath = `${configDir}/community-plugins.json`;

  return {
    configDir,
    workspaceKind: () => cachedWorkspaceKind,
    now: () => Date.now(),

    async listInstalled(): Promise<readonly InstalledPlugin[]> {
      await workspaceReady;
      const manager = ext.plugins;
      if (!manager) return [];
      const manifests = manager.manifests ?? {};
      const enabled = manager.enabledPlugins ?? new Set<string>();
      const loaded = manager.plugins ?? {};
      const ids = new Set<string>([...Object.keys(manifests), ...enabled, ...Object.keys(loaded)]);
      const list: InstalledPlugin[] = [];
      for (const id of [...ids].sort()) {
        const manifest = manifests[id];
        if (!manifest && !loaded[id]) continue;
        list.push({
          id,
          version: String(manifest?.version ?? ""),
          dir: String(manifest?.dir ?? `${configDir}/plugins/${id}`),
          enabled: enabled.has(id),
          loaded: Boolean(loaded[id]?._loaded ?? loaded[id]),
          ...(manifest?.name !== undefined ? { name: manifest.name } : {}),
        });
      }
      return list;
    },

    async readCommunityPlugins(): Promise<readonly string[] | null> {
      try {
        if (!(await app.vault.adapter.exists(communityPath))) return null;
        const raw = await app.vault.adapter.read(communityPath);
        const parsed = JSON.parse(raw) as unknown;
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : null;
      } catch {
        return null;
      }
    },

    async writeCommunityPlugins(list: readonly string[]): Promise<void> {
      const next = [...new Set(list)];
      await this.writeFileAtomic(communityPath, `${JSON.stringify(next, null, 2)}\n`);
      const set = ext.plugins?.enabledPlugins;
      if (set instanceof Set) {
        set.clear();
        for (const id of next) set.add(id);
      }
    },

    async enablePlugin(id: string): Promise<boolean> {
      const manager = ext.plugins;
      if (!manager?.enablePlugin) return false;
      await manager.loadManifests?.();
      const result = await manager.enablePlugin(id);
      return result !== false && Boolean(manager.plugins?.[id]);
    },

    async disablePlugin(id: string): Promise<void> {
      const manager = ext.plugins;
      if (!manager?.disablePlugin) return;
      await manager.disablePlugin(id);
    },

    async enablePluginAndSave(id: string): Promise<boolean> {
      const manager = ext.plugins;
      if (!manager) return false;
      await manager.loadManifests?.();
      if (!manager.plugins?.[id] && manager.enabledPlugins?.has(id)) {
        manager.enabledPlugins.delete(id);
      }
      if (manager.enablePluginAndSave) {
        await manager.enablePluginAndSave(id);
        if (!manager.plugins?.[id] && manager.enablePlugin) await manager.enablePlugin(id);
        return Boolean(manager.plugins?.[id]);
      }
      return this.enablePlugin(id);
    },

    async disablePluginAndSave(id: string): Promise<void> {
      const manager = ext.plugins;
      if (!manager) return;
      if (manager.disablePluginAndSave) await manager.disablePluginAndSave(id);
      else await manager.disablePlugin?.(id);
    },

    async inspectBusy(id: string): Promise<PluginBusyState> {
      const instance = ext.plugins?.plugins?.[id];
      if (!instance) return { id, busy: false, reasons: [] };
      const reasons: string[] = [];
      let syncRunning = false;
      let activeHolds: string[] = [];
      let paused = false;

      try {
        if (typeof instance.hasUnsavedWork === "function" && instance.hasUnsavedWork()) {
          reasons.push("unsaved-work");
        }
      } catch {
      }

      if (id === "orbit-sync" && typeof instance.api?.status === "function") {
        try {
          const status = instance.api.status();
          if (status.state === "syncing" || status.running === true) {
            syncRunning = true;
            reasons.push("sync-in-flight");
          }
          const holds = (status.holds ?? []).filter(hold => !hold.dead);
          if (holds.length > 0) {
            activeHolds = holds.map(hold => hold.reason || "hold");
            reasons.push("active-hold");
          }
          paused = Boolean(status.paused);
        } catch {
        }
      }

      return { id, busy: reasons.length > 0, reasons, syncRunning, activeHolds, paused };
    },

    async flushPlugin(id: string): Promise<void> {
      const instance = ext.plugins?.plugins?.[id];
      if (!instance) return;
      if (typeof instance.saveLayouts === "function") {
        try { await instance.saveLayouts(); } catch {}
      }
      if (id === "orbit-sync" && typeof instance.pause === "function") {
        try { await instance.pause(0); } catch {}
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          const state = await this.inspectBusy(id);
          if (!state.syncRunning && (!state.activeHolds || state.activeHolds.length === 0)) break;
          await new Promise(resolve => window.setTimeout(resolve, 50));
        }
      }
    },

    async readFile(path: string): Promise<string | null> {
      try {
        if (!(await app.vault.adapter.exists(path))) return null;
        return await app.vault.adapter.read(path);
      } catch {
        return null;
      }
    },

    async writeFileAtomic(path: string, text: string): Promise<void> {
      await ensureParentDir(app, path);
      const tmp = `${path}.orbit-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        await app.vault.adapter.write(tmp, text);
        if (await app.vault.adapter.exists(path)) await app.vault.adapter.remove(path);
        await app.vault.adapter.rename(tmp, path);
      } catch {
        try { if (await app.vault.adapter.exists(tmp)) await app.vault.adapter.remove(tmp); } catch {}
        await app.vault.adapter.write(path, text);
      }
    },

    async exists(path: string): Promise<boolean> {
      try { return await app.vault.adapter.exists(path); }
      catch { return false; }
    },

    readLocalStorage(key: string): string | null {
      try {
        const direct = ext.loadLocalStorage?.(key);
        if (typeof direct === "string") return direct;
        if (direct !== undefined && direct !== null) return JSON.stringify(direct);
      } catch {}
      const store = storage();
      if (!store) return null;
      try { return store.getItem(key); }
      catch { return null; }
    },

    writeLocalStorage(key: string, value: string | null): void {
      const store = storage();
      if (!store) return;
      try {
        if (value === null) store.removeItem(key);
        else store.setItem(key, value);
      } catch {}
    },

    listLocalStorageKeys(prefix?: string): readonly string[] {
      const store = storage();
      if (!store) return [];
      const out: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key && (!prefix || key.startsWith(prefix))) out.push(key);
      }
      return out.sort();
    },

    sha256: sha256Hex,
    isNewSyncActive: () => newSyncActive,
    async setNewSyncActive(active: boolean): Promise<void> {
      newSyncActive = active;
    },

    async reloadHotkeys(): Promise<void> {
      try { await ext.hotkeyManager?.load?.(); } catch {}
    },

    notify(message: Name, actions?: readonly HostNoticeAction[]): void {
      const lang = getLanguage().startsWith("zh") ? "zh" : "en";
      if (!actions?.length || typeof document === "undefined") {
        new Notice(message[lang], 10_000);
        return;
      }
      const frag = document.createDocumentFragment();
      frag.createDiv({ text: message[lang] });
      const row = frag.createDiv({ cls: "setting-item-control" });
      const notice = new Notice(frag, 15_000);
      for (const action of actions) {
        const btn = new ButtonComponent(row).setButtonText(action.label[lang]);
        if (action.primary) btn.setCta();
        btn.onClick(() => {
          notice.hide();
          void Promise.resolve(action.run()).catch(() => {});
        });
      }
    },

    deferSelfUnload(work: () => Promise<void>): void {
      const key = Symbol.for("orbit.transfer.handbackDone");
      const holder = globalThis as Record<PropertyKey, unknown>;
      const done = new Promise<void>(resolve => {
        window.setTimeout(() => {
          void work().finally(() => {
            if (holder[key] === done) delete holder[key];
            resolve();
          });
        }, 50);
      });
      holder[key] = done;
    },

    watchPluginList(onChange: () => void, signal: AbortSignal): void {
      if (signal.aborted) return;
      const ref = app.vault.on("modify", file => {
        if (file.path === communityPath) onChange();
      });
      signal.addEventListener("abort", () => app.vault.offref(ref), { once: true });
    },
  };
}
