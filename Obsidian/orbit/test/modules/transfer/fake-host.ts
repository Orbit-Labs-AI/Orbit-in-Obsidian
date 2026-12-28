import { createHash } from "node:crypto";
import type { Name } from "../../../src/kernel/index.ts";
import type {
  CarrierStatus, HostNoticeAction, InstalledPlugin, PluginBusyState, PluginListChannel, RecordMigrator,
  TargetSchemaCapabilities, TransferHost,
} from "../../../src/contracts/transfer.ts";
import { OBSIDIAN_GIT_TIMER_KEYS } from "../../../src/modules/transfer/surface.ts";

export interface FakePluginState {
  id: string;
  version: string;
  enabled: boolean;
  loaded: boolean;
  busy?: boolean;
  busyReasons?: string[];
  clearBusyOnFlush?: boolean;
  syncRunning?: boolean;
  activeHolds?: string[];
  paused?: boolean;
}

let nextFakeDevice = 0;

export interface FakeHostOptions {
  readonly configDir?: string;
  readonly deviceId?: string;
  readonly workspaceKind?: "solo" | "team";
  readonly plugins?: readonly FakePluginState[];
  readonly communityPlugins?: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
  readonly localStorage?: Readonly<Record<string, string>>;
  readonly schemaFields?: TargetSchemaCapabilities;
  readonly migrateRecords?: RecordMigrator;
  readonly carrierAvailable?: boolean;
  readonly carrierKind?: "git" | "obsidian-sync" | "none";
  readonly listChannels?: readonly PluginListChannel[];
  readonly simulateIdentityBootstrapSync?: boolean;
  readonly simulateSyncUnloadRestoresObsidianGit?: boolean;
}

export class FakeTransferHost implements TransferHost {
  readonly configDir: string;
  readonly #deviceId: string;
  #workspaceKind: "solo" | "team";
  #now = 1_789_400_000_000;
  readonly plugins = new Map<string, FakePluginState>();
  readonly files = new Map<string, string>();
  readonly storage = new Map<string, string>();
  readonly trace: string[] = [];
  readonly notices: Array<{ readonly message: Name; readonly actions?: readonly HostNoticeAction[] }> = [];
  readonly syncOverlaps: string[] = [];
  #carrierAvailable: boolean;
  #carrierKind: "git" | "obsidian-sync" | "none";
  #listChannels: readonly PluginListChannel[];
  #newSyncActive = false;
  #watchers = new Set<() => void>();
  readonly #simulateIdentityBootstrap: boolean;
  readonly #simulateSyncUnloadGitRestore: boolean;
  schemaFields?: TargetSchemaCapabilities;
  migrateRecords?: RecordMigrator;
  deferSelfUnload?: (work: () => Promise<void>) => void;

  constructor(options: FakeHostOptions = {}) {
    this.configDir = options.configDir ?? ".obsidian";
    this.#deviceId = options.deviceId ?? `fake-device-${++nextFakeDevice}`;
    this.#workspaceKind = options.workspaceKind ?? "team";
    this.#carrierAvailable = options.carrierAvailable ?? true;
    this.#carrierKind = options.carrierKind ?? (this.#carrierAvailable ? "git" : "none");
    this.#listChannels = options.listChannels ?? [];
    this.#simulateIdentityBootstrap = options.simulateIdentityBootstrapSync ?? true;
    this.#simulateSyncUnloadGitRestore = options.simulateSyncUnloadRestoresObsidianGit ?? true;
    if (options.schemaFields) this.schemaFields = options.schemaFields;
    if (options.migrateRecords) this.migrateRecords = options.migrateRecords;

    for (const plugin of options.plugins ?? []) {
      this.plugins.set(plugin.id, { ...plugin });
    }
    for (const [path, text] of Object.entries(options.files ?? {})) {
      this.files.set(path, text);
    }
    for (const [key, value] of Object.entries(options.localStorage ?? {})) {
      this.storage.set(key, value);
    }

    const commPath = `${this.configDir}/community-plugins.json`;
    if (!this.files.has(commPath)) {
      const initial = options.communityPlugins ?? [...this.plugins.values()].filter(p => p.enabled).map(p => p.id);
      this.files.set(commPath, `${JSON.stringify(initial, null, 2)}\n`);
    }
  }

  deviceId(): string {
    return this.#deviceId;
  }

  setCarrierAvailable(available: boolean, kind: "git" | "obsidian-sync" | "none" = available ? "git" : "none"): void {
    this.#carrierAvailable = available;
    this.#carrierKind = kind;
    if (!available) this.#newSyncActive = false;
  }

  carrierState(): CarrierStatus {
    return { available: this.#carrierAvailable, active: this.#carrierAvailable && this.#newSyncActive, kind: this.#carrierKind };
  }

  async pluginListChannels(): Promise<readonly PluginListChannel[]> {
    return this.#listChannels;
  }

  workspaceKind(): "solo" | "team" {
    return this.#workspaceKind;
  }

  setWorkspaceKind(kind: "solo" | "team"): void {
    this.#workspaceKind = kind;
  }

  now(): number {
    this.#now += 10;
    return this.#now;
  }

  #checkSyncOverlap(context: string): void {
    const oldSync = this.plugins.get("orbit-sync");
    const oldRunning = Boolean(oldSync && (oldSync.loaded || oldSync.enabled));
    if (oldRunning && this.#newSyncActive) {
      this.syncOverlaps.push(context);
    }
  }

  #readCommArray(): string[] {
    const raw = this.files.get(`${this.configDir}/community-plugins.json`);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  #writeCommArray(list: readonly string[]): void {
    this.files.set(`${this.configDir}/community-plugins.json`, `${JSON.stringify([...new Set(list)], null, 2)}\n`);
  }

  triggerPluginListWatch(): void {
    for (const fn of this.#watchers) fn();
  }

  async listInstalled(): Promise<readonly InstalledPlugin[]> {
    return [...this.plugins.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(p => ({
        id: p.id,
        version: p.version,
        dir: `${this.configDir}/plugins/${p.id}`,
        enabled: p.enabled,
        loaded: p.loaded,
      }));
  }

  async readCommunityPlugins(): Promise<readonly string[] | null> {
    const raw = this.files.get(`${this.configDir}/community-plugins.json`);
    if (raw === undefined) return null;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  async writeCommunityPlugins(list: readonly string[]): Promise<void> {
    this.trace.push(`writeCommunity:${list.join(",")}`);
    this.#writeCommArray(list);
    const set = new Set(list);
    for (const plugin of this.plugins.values()) {
      plugin.enabled = set.has(plugin.id);
    }
    this.#checkSyncOverlap("writeCommunityPlugins");
  }

  async enablePlugin(id: string): Promise<boolean> {
    const plugin = this.plugins.get(id);
    if (!plugin) return false;
    this.trace.push(`enable:${id}`);
    plugin.enabled = true;
    plugin.loaded = true;
    this.#checkSyncOverlap(`enable:${id}`);
    return true;
  }

  async disablePlugin(id: string): Promise<void> {
    const plugin = this.plugins.get(id);
    if (!plugin) return;
    this.trace.push(`disable:${id}`);
    plugin.loaded = false;
    plugin.enabled = false;
    this.#afterDisableSideEffects(id);
  }

  async enablePluginAndSave(id: string): Promise<boolean> {
    const ok = await this.enablePlugin(id);
    if (!ok) return false;
    const comm = this.#readCommArray();
    if (!comm.includes(id)) this.#writeCommArray([...comm, id]);
    return true;
  }

  async disablePluginAndSave(id: string): Promise<void> {
    await this.disablePlugin(id);
    const comm = this.#readCommArray().filter(item => item !== id);
    this.#writeCommArray(comm);
  }

  #afterDisableSideEffects(id: string): void {
    if (id !== "orbit-sync") return;
    if (this.#simulateIdentityBootstrap) {
      const identity = this.plugins.get("orbit-identity");
      const syncManifest = this.files.has(`${this.configDir}/plugins/orbit-sync/manifest.json`);
      const teamSync = this.files.has("Tools/obsidian/sync.json");
      if (identity && identity.loaded && syncManifest && teamSync) {
        const sync = this.plugins.get("orbit-sync");
        if (sync) {
          this.trace.push("side-effect:identity-bootstrapSync-reenabled-orbit-sync");
          sync.enabled = true;
          sync.loaded = true;
          const comm = this.#readCommArray();
          if (!comm.includes("orbit-sync")) this.#writeCommArray([...comm, "orbit-sync"]);
        }
      }
    }
    if (this.#simulateSyncUnloadGitRestore) {
      const deviceRaw = this.files.get(`${this.configDir}/plugins/orbit-sync/device.json`);
      const gitPath = `${this.configDir}/plugins/obsidian-git/data.json`;
      const gitRaw = this.files.get(gitPath);
      if (deviceRaw && gitRaw) {
        try {
          const device = JSON.parse(deviceRaw) as { obsidianGit?: Record<string, unknown> };
          const gitData = JSON.parse(gitRaw) as Record<string, unknown>;
          if (device.obsidianGit && typeof device.obsidianGit === "object") {
            const restored = { ...gitData };
            for (const key of OBSIDIAN_GIT_TIMER_KEYS) {
              if (Object.hasOwn(device.obsidianGit, key)) restored[key] = device.obsidianGit[key];
            }
            this.files.set(gitPath, `${JSON.stringify(restored, null, 2)}\n`);
            this.trace.push("side-effect:orbit-sync-onunload-restored-obsidian-git");
          }
        } catch {
        }
      }
    }
  }

  async inspectBusy(id: string): Promise<PluginBusyState> {
    const plugin = this.plugins.get(id);
    if (!plugin || !plugin.loaded) return { id, busy: false, reasons: [] };
    const reasons = [...(plugin.busyReasons ?? [])];
    if (plugin.syncRunning && !reasons.includes("sync-in-flight")) reasons.push("sync-in-flight");
    if (plugin.activeHolds?.length && !reasons.includes("active-hold")) reasons.push("active-hold");
    if (plugin.busy && reasons.length === 0) reasons.push("unsaved-work");
    return {
      id,
      busy: reasons.length > 0,
      reasons,
      ...(plugin.syncRunning !== undefined ? { syncRunning: plugin.syncRunning } : {}),
      ...(plugin.activeHolds !== undefined ? { activeHolds: plugin.activeHolds } : {}),
      ...(plugin.paused !== undefined ? { paused: plugin.paused } : {}),
    };
  }

  async flushPlugin(id: string): Promise<void> {
    const plugin = this.plugins.get(id);
    if (!plugin || !plugin.loaded) return;
    this.trace.push(`flush:${id}`);
    if (id === "orbit-sync") plugin.paused = true;
    if (plugin.clearBusyOnFlush) {
      plugin.busy = false;
      plugin.busyReasons = [];
      plugin.syncRunning = false;
      plugin.activeHolds = [];
    }
  }

  async resumePlugin(id: string): Promise<void> {
    const plugin = this.plugins.get(id);
    if (!plugin || !plugin.loaded) return;
    this.trace.push(`resume:${id}`);
    if (id === "orbit-sync") plugin.paused = false;
  }

  async wait(ms: number): Promise<void> {
    this.trace.push(`wait:${ms}`);
  }

  async readFile(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }

  async writeFileAtomic(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }

  readLocalStorage(key: string): string | null {
    return this.storage.get(key) ?? null;
  }

  writeLocalStorage(key: string, value: string | null): void {
    if (value === null) this.storage.delete(key);
    else this.storage.set(key, value);
  }

  listLocalStorageKeys(prefix?: string): readonly string[] {
    return [...this.storage.keys()].filter(k => !prefix || k.startsWith(prefix)).sort();
  }

  async sha256(text: string): Promise<string> {
    return createHash("sha256").update(text).digest("hex");
  }

  isNewSyncActive(): boolean {
    return this.#carrierAvailable && this.#newSyncActive;
  }

  async setNewSyncActive(active: boolean): Promise<void> {
    if (active && !this.#carrierAvailable) return;
    this.trace.push(`newSync:${active ? "on" : "off"}`);
    this.#newSyncActive = active;
    this.#checkSyncOverlap(`setNewSyncActive:${active}`);
  }

  notify(message: Name, actions?: readonly HostNoticeAction[]): void {
    this.notices.push({ message, ...(actions ? { actions } : {}) });
  }

  watchPluginList(onChange: () => void, signal: AbortSignal): void {
    if (signal.aborted) return;
    this.#watchers.add(onChange);
    signal.addEventListener("abort", () => this.#watchers.delete(onChange), { once: true });
  }
}

export function createFullTeamHost(overrides: Partial<FakeHostOptions> = {}): FakeTransferHost {
  const teamIds = [
    "orbit-identity", "orbit-board", "orbit-decisions", "orbit-comments", "orbit-notify",
    "orbit-sync", "orbit-projects", "orbit-tweet-card", "orbit-split-explorer", "orbit-diagrams",
  ];
  const plugins: FakePluginState[] = [
    ...teamIds.map(id => ({ id, version: "0.0.9", enabled: true, loaded: true })),
    { id: "obsidian-git", version: "2.30.0", enabled: true, loaded: true },
    { id: "templater-obsidian", version: "2.5.0", enabled: true, loaded: true },
    { id: "orbit", version: "0.1.0-dev.24", enabled: true, loaded: true },
  ];
  const files: Record<string, string> = {
    "Tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["linwei"], plugins: {} }, null, 2),
    "Tools/obsidian/registries.json": JSON.stringify({ schema: 1, registries: ["tasks"] }, null, 2),
    ".obsidian/plugins/orbit-sync/manifest.json": JSON.stringify({ id: "orbit-sync", version: "0.0.9" }),
    ".obsidian/plugins/orbit-sync/device.json": JSON.stringify({
      enabled: true,
      branch: "main",
      gitBinary: "/opt/homebrew/bin/git",
      obsidianGit: { autoSaveInterval: 5, autoPullInterval: 5, autoPushInterval: 5, autoPullOnBoot: true, autoBackupAfterFileChange: false },
    }, null, 2),
    ".obsidian/plugins/orbit-sync/local.json": JSON.stringify({ fetchSeconds: 30 }, null, 2),
    ".obsidian/plugins/orbit-sync/config-state.json": JSON.stringify({ base: {} }, null, 2),
    ".obsidian/plugins/obsidian-git/data.json": JSON.stringify({
      gitPath: "/opt/homebrew/bin/git",
      autoSaveInterval: 0,
      autoPullInterval: 0,
      autoPushInterval: 0,
      autoPullOnBoot: false,
      autoBackupAfterFileChange: false,
    }, null, 2),
    ".obsidian/plugins/orbit-identity/data.json": JSON.stringify({ language: "zh", excludedFolders: ["Templates"] }, null, 2),
    ".obsidian/plugins/orbit-board/data.json": JSON.stringify({ layout: "columns" }, null, 2),
    ".obsidian/hotkeys.json": JSON.stringify({
      "orbit-board:open-board": [{ modifiers: ["Mod", "Shift"], key: "b" }],
      "orbit-comments:comment-selection": [],
      "orbit-decisions:insert-decision": [{ modifiers: ["Mod", "Alt"], key: "d" }],
      "orbit-decisions:start-vote": [{ modifiers: ["Mod", "Alt"], key: "v" }],
      "orbit-board:refresh-board": [{ modifiers: ["Mod"], key: "r" }],
      "templater-obsidian:insert-templater": [{ modifiers: ["Alt"], key: "e" }],
    }, null, 2),
    ...overrides.files,
  };

  return new FakeTransferHost({
    workspaceKind: "team",
    plugins,
    communityPlugins: [...teamIds, "obsidian-git", "templater-obsidian", "orbit"],
    files,
    localStorage: {
      "orbit-identity-device": "11111111-1111-4111-8111-000000000001",
      "orbit-identity-team": JSON.stringify({ tieBreaker: "linwei" }),
      "orbit-lifecycle-retries": JSON.stringify({ "op-1": "linwei" }),
      "orbit-sync-team-layout": JSON.stringify({ v: 1, layout: {} }),
      "orbit-sync-workspace-applied": "1789383960000",
      "obsidian-git:gitPath": "/opt/homebrew/bin/git",
      "orbit-projects-last-login": "linwei",
      "orbit-decisions-drafts:linwei": JSON.stringify({ replies: { d1: { text: "draft" } } }),
      "split-explorer-sections:linwei": JSON.stringify({ folded: [false, false, true] }),
      ...overrides.localStorage,
    },
    ...overrides,
  });
}
