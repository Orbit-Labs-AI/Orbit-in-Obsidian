import { ButtonComponent, getLanguage, Notice, type App, type FileSystemAdapter } from "obsidian";
import type {
  CarrierStatus, HostNoticeAction, InstalledPlugin, PluginBusyState, PluginListChannel, TransferHost,
} from "../../contracts/transfer.ts";
import type { Name } from "../../kernel/index.ts";
import { workspace } from "../host/location.ts";

interface LegacyPluginInstance {
  _loaded?: boolean;
  hasUnsavedWork?(): boolean;
  saveLayouts?(): Promise<unknown>;
  pause?(ms: number): Promise<unknown>;
  resume?(): Promise<unknown>;
  api?: {
    status?(): {
      state?: string;
      running?: boolean;
      paused?: unknown;
      holds?: readonly { dead?: boolean; reason?: string }[];
    };
  };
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

interface ObsidianInternalSync {
  enabled?: boolean;
  instance?: {
    vaultId?: string;
    vaultName?: string;
    syncStatus?: string;
    syncActivePlugins?: boolean;
    syncInstalledPlugins?: boolean;
    allowActivePlugins?: boolean;
    allowInstalledPlugins?: boolean;
  };
}

type ExtendedApp = App & {
  appId?: string;
  plugins?: ObsidianPluginsManager;
  internalPlugins?: { plugins?: { sync?: ObsidianInternalSync } };
  hotkeyManager?: { load?(): Promise<void> };
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, value: unknown): void;
};

export interface TransferCarrierBridge {
  status(): CarrierStatus;
  setActive(active: boolean): Promise<void>;
}

const PAUSE_LEGACY_SYNC_MS = 60_000;
const DEVICE_ID_STORAGE_KEY = "orbit:transfer-device-id";

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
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

async function writeReplacingAdapter(app: App, filePath: string, text: string): Promise<void> {
  const adapter = app.vault.adapter;
  await ensureParentDir(app, filePath);
  const slash = filePath.lastIndexOf("/");
  const dir = slash >= 0 ? filePath.slice(0, slash) : "";
  const name = slash >= 0 ? filePath.slice(slash + 1) : filePath;
  const tag = `.orbit-${crypto.randomUUID()}`;
  const tmp = dir ? `${dir}/${tag}.part` : `${tag}.part`;
  const old = dir ? `${dir}/${tag}.old.${name}` : `${tag}.old.${name}`;
  const replace = (await adapter.stat(filePath))?.type === "file";
  try {
    await adapter.write(tmp, text);
    if (replace) await adapter.rename(filePath, old);
    try {
      await adapter.rename(tmp, filePath);
    } catch (error) {
      if (replace && !(await adapter.stat(filePath))) await adapter.rename(old, filePath);
      throw error;
    }
  } catch (error) {
    if (await adapter.stat(tmp)) await adapter.remove(tmp).catch(() => {});
    throw error;
  }
  if (replace) await adapter.remove(old).catch(() => {});
}

export function createObsidianTransferHost(
  app: App,
  options: { readonly carrier?: () => TransferCarrierBridge | null; readonly deviceId?: () => string } = {},
): TransferHost {
  const ext = app as ExtendedApp;
  const configDir = app.vault.configDir || ".obsidian";
  const communityPath = `${configDir}/community-plugins.json`;
  let cachedWorkspaceKind: "solo" | "team" = "solo";
  const workspaceReady = workspace(app.vault.adapter, configDir, app.vault.getName()).then(answer => {
    cachedWorkspaceKind = answer.kind;
  }).catch(() => {});

  const storage = (): Storage | null => {
    try { return window.localStorage; }
    catch { return null; }
  };

  let fallbackDeviceId = "";
  const resolveDeviceId = (): string => {
    const provided = options.deviceId?.();
    if (provided) return provided;
    if (fallbackDeviceId) return fallbackDeviceId;
    const store = storage();
    const saved = store?.getItem(DEVICE_ID_STORAGE_KEY);
    if (saved) return fallbackDeviceId = saved;
    fallbackDeviceId = crypto.randomUUID();
    try { store?.setItem(DEVICE_ID_STORAGE_KEY, fallbackDeviceId); } catch {}
    return fallbackDeviceId;
  };

  const vaultPrefix = (): string => (typeof ext.appId === "string" && ext.appId.length > 0 ? `${ext.appId}-` : "");

  const readCarrier = (): CarrierStatus => {
    const bridge = options.carrier?.();
    if (bridge) return bridge.status();
    const obsSync = ext.internalPlugins?.plugins?.sync;
    const obsConnected = Boolean(obsSync?.enabled && (obsSync.instance?.vaultId || obsSync.instance?.vaultName));
    if (obsConnected) return { available: true, active: true, kind: "obsidian-sync" };
    return { available: false, active: false, kind: "none" };
  };

  return {
    configDir,
    deviceId: resolveDeviceId,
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
        const parsed = JSON.parse(await app.vault.adapter.read(communityPath)) as unknown;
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
      await ext.plugins?.disablePlugin?.(id);
    },

    async enablePluginAndSave(id: string): Promise<boolean> {
      const manager = ext.plugins;
      if (!manager) return false;
      await manager.loadManifests?.();
      if (!manager.plugins?.[id] && manager.enabledPlugins?.has(id)) manager.enabledPlugins.delete(id);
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
        if (typeof instance.hasUnsavedWork === "function" && instance.hasUnsavedWork()) reasons.push("unsaved-work");
      } catch {}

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
        } catch {}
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
        try { await instance.pause(PAUSE_LEGACY_SYNC_MS); } catch {}
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          const state = await this.inspectBusy(id);
          if (!state.syncRunning && (!state.activeHolds || state.activeHolds.length === 0)) break;
          await new Promise(resolve => window.setTimeout(resolve, 50));
        }
      }
    },

    async resumePlugin(id: string): Promise<void> {
      const instance = ext.plugins?.plugins?.[id];
      if (id === "orbit-sync" && typeof instance?.resume === "function") {
        try { await instance.resume(); } catch {}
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

    async writeFileAtomic(filePath: string, text: string): Promise<void> {
      const adapter = app.vault.adapter as Partial<FileSystemAdapter>;
      if (typeof adapter.getBasePath === "function") {
        const { replaceVaultFile } = await import("../desktop/replace-file.ts");
        await replaceVaultFile(adapter.getBasePath(), filePath, text);
        return;
      }
      await writeReplacingAdapter(app, filePath, text);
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
      const prefix = vaultPrefix();
      try {
        if (prefix) {
          const scoped = store.getItem(prefix + key);
          if (scoped !== null) return scoped;
        }
        return store.getItem(key);
      } catch {
        return null;
      }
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
      const vp = vaultPrefix();
      const out = new Set<string>();
      for (let i = 0; i < store.length; i++) {
        const raw = store.key(i);
        if (!raw) continue;
        if (vp && raw.startsWith(vp)) {
          const stripped = raw.slice(vp.length);
          if (!prefix || stripped.startsWith(prefix)) out.add(stripped);
        }
        if (!prefix || raw.startsWith(prefix)) out.add(raw);
      }
      return [...out].sort();
    },

    sha256: sha256Hex,
    carrierState: readCarrier,

    async pluginListChannels(): Promise<readonly PluginListChannel[]> {
      const channels: PluginListChannel[] = [];
      if (await this.exists("Tools/obsidian/sync.json")) channels.push("orbit-sync");
      const obsSync = ext.internalPlugins?.plugins?.sync;
      if (obsSync?.enabled && (obsSync.instance?.vaultId || obsSync.instance?.vaultName)) {
        const inst = obsSync.instance;
        if (inst?.syncActivePlugins !== false && inst?.allowActivePlugins !== false) channels.push("obsidian-sync-list");
        if (inst?.syncInstalledPlugins || inst?.allowInstalledPlugins) channels.push("obsidian-sync-plugins");
      }
      if (await this.exists(".git")) channels.push("git");
      return channels;
    },

    isNewSyncActive: () => readCarrier().active,
    async setNewSyncActive(active: boolean): Promise<void> {
      const bridge = options.carrier?.();
      if (bridge) await bridge.setActive(active);
    },

    wait(ms: number): Promise<void> {
      return new Promise(resolve => window.setTimeout(resolve, ms));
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
