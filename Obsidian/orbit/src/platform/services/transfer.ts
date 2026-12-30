import type { App, Events, FileSystemAdapter } from "obsidian";
import { oldDevice, oldVersion, type DeviceFiles, type Kept, type OldVersion, type TransferSupport } from "../../contracts/transfer.ts";
import type { OldDevice } from "../../contracts/old-records.ts";
import { GITHUB_LOGIN } from "../../contracts/identity.ts";
import { offer, Refusal } from "../../kernel/index.ts";
import { hiddenEvent, isOldMarker, oldTeamConfig, plain, UUID } from "../../shared/old.ts";
import { borrow } from "../obsidian-sync/borrowed.ts";
import { logFolder, taskPage } from "../../shared/orbit-root.ts";
import { assertVaultPath, isProtectedVaultPath, physicalVaultCheck } from "../host/names.ts";
import { database, local, type Local } from "../host/local.ts";
import { keepVersion } from "../host/versions.ts";
import { workspace } from "../host/location.ts";

export function legacyVault(app: App, who: () => { readonly me: string; readonly team: boolean } | undefined, desktop?: boolean) {
  const { vault } = app, { adapter } = vault;
  const instance = app as App & { appId: string };
  const check = physicalVaultCheck(adapter, vault.configDir, desktop), base = desktop === false ? undefined : (adapter as Partial<FileSystemAdapter>).getBasePath?.();
  const ordinaryNote = (path: string) => (/\.md$/i.test(path) || who()?.team && isOldMarker(path)) && path !== taskPage &&
    !path.split("/").some(part => part.startsWith(".")) && !isProtectedVaultPath(path, vault.configDir);
  const read = async (path: string) => {
    const hidden = hiddenEvent.test(path) && who()?.team === true;
    if (!hidden && !oldTeamConfig.test(path) && !ordinaryNote(path) && !/^(?:Collaboration\/|Agent\/collaboration\/|Orbit\/(?:data\/|store\.json$|projects\.json$|任务\.md$))/i.test(path)) throw new Refusal("forbidden", oldVersion.missing);
    const personal = /^Orbit\/(?:data\/|store\.json$|projects\.json$|任务\.md$)/.test(path);
    assertVaultPath(path, { configDir: vault.configDir, allowProtected: personal || hidden });
    const stat = await adapter.stat(path);
    if (!stat) return null;
    if (stat.type !== "file" || stat.size > 32 * 1024 * 1024) throw new Refusal("too-large", oldVersion.missing);
    if (personal || hidden) {
      if (base) {
        const { verifyPhysicalPath } = await import("../desktop/paths.ts");
        await verifyPhysicalPath(base, path, { configDir: vault.configDir, allowProtected: true, singleLink: true });
      }
    } else await check(path);
    return adapter.read(path);
  };
  const entries = (prefix: string) => {
    if (!instance.appId || !/^(?:orbit-|split-explorer-)/.test(prefix)) return {};
    const start = instance.appId + "-", found: Record<string, unknown> = Object.create(null);
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(start + prefix)) continue;
      const key = name.slice(start.length);
      if (!/^(?:orbit-(?:personal|identity|notify|comments|projects|personal-history|board|lifecycle|ui)|split-explorer)-/.test(key) && !/^orbit-decisions-drafts(?::|$)/.test(key)) continue;
      if (/^orbit-(?:comments|decisions)-drafts(?::|$)/.test(key) && key !== prefix) continue;
      const raw = localStorage.getItem(name);
      if (raw === null) continue;
      try { found[key] = JSON.parse(raw); }
      catch (error) {
        if (!(error instanceof SyntaxError) || !key.startsWith("orbit-ui-draft:")) throw error;
        found[key] = undefined;
      }
    }
    return found;
  };
  const forDevice = (edition?: OldDevice["edition"]): OldDevice => ({
    get edition() { return edition ?? (who()?.team ? "team" : "personal"); },
    get login() {
      const account = who();
      if (!account?.team || !account.me.startsWith("gh-")) return null;
      const login = account.me.slice(3);
      return GITHUB_LOGIN.test(login) ? login : null;
    },
    get activityDevice() {
      if (this.edition === "team") return null;
      const id = app.loadLocalStorage("orbit-personal-device");
      return typeof id === "string" && UUID.test(id) ? id : null;
    },
    get ids() {
      const keys = [
        ...this.edition === "personal" ? [] : ["orbit-identity-device"],
        ...this.edition === "team" ? [] : ["orbit-personal-device", "orbit-notify-device-id"],
      ];
      return [...new Set(keys.map(key => app.loadLocalStorage(key)).filter((id): id is string => typeof id === "string" && UUID.test(id)))];
    },
    async inventory() {
      const found: { where: "storage" | "plugins"; name: string }[] = [];
      if (instance.appId) for (const key of Object.keys(globalThis.localStorage ?? {})) {
        const start = instance.appId + "-";
        if (!key.startsWith(start)) continue;
        const name = key.slice(start.length);
        const scoped = /^(orbit-comments-unsent|orbit-projects-outbox)(?::([^:]+)(?::.+)?)?$/.exec(name);
        if (scoped) {
          if (scoped[2] === this.login || !this.login && (!scoped[2] || scoped[2] === "me")) found.push({ where: "storage", name: scoped[1]! + ":" });
        } else if (name.startsWith("orbit-projects:" + (this.login ?? "") + ":")) {
          found.push({ where: "storage", name: "orbit-projects:" });
        } else if (/^(?:orbit-(?:tweet-card|cards)-offline|orbit-projects:apiBase|orbit-identity-team|obsidian-git:gitPath)$/.test(name)) {
          found.push({ where: "storage", name });
        }
      }
      const root = vault.configDir + "/plugins";
      if (await adapter.exists(root)) for (const folder of (await adapter.list(root)).folders) {
        const id = folder.slice(root.length + 1);
        if (!folder.startsWith(root + "/") || !/^(?:orbit-[a-z-]+|obsidian-git)$/.test(id)) continue;
        for (const base of id === "orbit-sync" ? ["data", "device", "local", "config-state"] : ["data"]) {
          if (await adapter.exists(folder + "/" + base + ".json")) found.push({ where: "plugins", name: id + "/" + base + ".json" });
        }
      }
      return found;
    },
    entries,
    async file(plugin, path) {
      const delivery = /^delivery\/([0-9a-f-]{36})(?:\/state)?\.json$/.exec(path);
      const activity = /^activity\/([0-9a-f-]{36})\/(?:log\.jsonl|stats\/days\.json)$/.exec(path);
      const personal = this.edition !== "team" && (path === "data.json" || !!activity && activity[1] === this.activityDevice);
      if (plugin !== "orbit-notify" || !personal && (!delivery || !this.ids.includes(delivery[1]!))) throw new Refusal("forbidden", oldDevice.missing);
      const name = vault.configDir + "/plugins/" + plugin + "/" + path;
      const stat = await adapter.stat(name);
      if (!stat) return null;
      if (stat.type !== "file" || stat.size > 32 * 1024 * 1024) throw new Refusal("too-large", oldDevice.missing);
      if (base) {
        const { verifyPhysicalPath } = await import("../desktop/paths.ts");
        await verifyPhysicalPath(base, name, { configDir: vault.configDir, allowProtected: true, singleLink: true });
      }
      return adapter.read(name);
    },
    async list(plugin, folder) {
      if (plugin !== "orbit-notify" || folder !== "delivery") throw new Refusal("forbidden", oldDevice.missing);
      const path = vault.configDir + "/plugins/" + plugin + "/" + folder;
      return await adapter.exists(path) ? (await adapter.list(path)).files : [];
    },
  });
  const local = forDevice();
  const marker = async (path: string) => {
    const raw = await read(path);
    return raw === null ? null : JSON.parse(raw) as unknown;
  };
  const stores = async () => {
    const account = who();
    if (!account) return null;
    const personalMarker = await marker("Orbit/store.json");
    const personal = plain(personalMarker) && personalMarker.schema === 1 && personalMarker.layout === 1 && personalMarker.store === "orbit-personal";
    const teamMarker = account.team ? await marker("Collaboration/store.json") : null;
    const team = account.team && (plain(teamMarker) && teamMarker.schema === 1 && teamMarker.layout === 2 ||
      await adapter.exists("Agent/collaboration/events") || await adapter.exists("Collaboration/log/events") || await adapter.exists(".orbit-collab/events"));
    return team || personal ? { team, personal } : null;
  };
  const old: OldVersion = {
    read,
    async devices() {
      const found = await stores(), login = local.login;
      const reports = (edition: "team" | "personal", login: string | null) =>
        forDevice(edition).ids.map(device => ({ device, login, build: "", seen: null }));
      return [
        ...found?.team && login ? reports("team", login) : [],
        ...found?.personal ? reports("personal", null) : [],
      ];
    },
    async records(signal) {
      const found = await stores();
      if (!found) return null;
      const { team, personal } = found;
      const roster = team ? await marker("Collaboration/team/members.json") : null;
      const people = plain(roster) && Array.isArray(roster.members) ? roster.members.flatMap((member: unknown) =>
        plain(member) && typeof member.id === "string" && GITHUB_LOGIN.test(member.id) ?
          [{ login: member.id, ...(typeof member.label === "string" && { label: member.label }) }] : []) : [];
      const paths = async function* () {
        for (const file of vault.getFiles()) {
          signal.throwIfAborted();
          const p = file.path;
          if (/^(?:Collaboration|Agent\/collaboration|Tools\/obsidian)\//i.test(p)) {
            if (team) yield p;
          } else if (p.startsWith("Orbit/")) {
            if (personal && /^Orbit\/(?:data\/|projects\.json$|任务\.md$)/.test(p)) yield p;
          } else if (ordinaryNote(p)) yield p;
        }
        const root = ".orbit-collab/events";
        if (team && await adapter.exists(root)) {
          const top = await adapter.list(root);
          for (const path of top.files) if (hiddenEvent.test(path)) yield path;
          for (const folder of top.folders) {
            signal.throwIfAborted();
            if (!/^\.orbit-collab\/events\/[a-z0-9_-]+$/i.test(folder)) continue;
            for (const path of (await adapter.list(folder)).files) if (hiddenEvent.test(path)) yield path;
          }
        }
      };
      const store = team ? personal ? "mixed" : "team" : "personal";
      return { store, host: { paths, roster: people, device: forDevice(store), read: async path => (await read(path)) ?? undefined } };
    },
  };
  return [offer(oldVersion, old), offer(oldDevice, local)] as const;
}

interface Legacy {
  hasUnsavedWork?(): boolean;
  verifiedIdentity?: { login: string; stamp: string };
  api?: {
    getActor?(): string | null;
    status?(): {
      state: string; running?: boolean; paused?: unknown; unpushed?: number; ahead?: number; conflicts?: number;
      holds?: { dead?: boolean }[]; heldTotal?: number; skipped?: unknown[];
      config?: { state: string; pending?: unknown[] };
      teamLayoutPending?: boolean;
      accountTabsPending?: boolean;
    };
  };
}

type Manager = {
  manifests: Record<string, { name: string; version: string }>;
  plugins: Record<string, Legacy>;
  enabledPlugins: Set<string>;
  loadPlugin(id: string, ...args: unknown[]): Promise<unknown>;
};

async function gitHandoff(root: string, path: string, signal: AbortSignal) {
  const { openGit, GitError } = await import("../desktop/git/index.ts");
  const blocked = (en: string, zh: string) => ({ ready: false, sent: false, local: false, follows: false, problem: { en, zh } });
  const repo = await openGit(root, signal).catch(error => {
    if (error instanceof GitError && error.kind === "shallow") return null;
    throw error;
  });
  if (!repo) return blocked("Fetch the full history of this shallow Git clone before switching.", "请先获取这个 Git 浅克隆的完整历史记录，再切换插件。");
  try {
    const settings = await repo.settings(signal);
    const { remote, branch, noUpstream, excludes, ignoreCase } = settings;
    const sample = logFolder + "sample.jsonl";
    const ignored = await repo.ignored([path, sample], { signal, excludes, ignoreCase });
    if (!branch) return blocked("Check out a Git branch before switching.", "请先检出一个 Git 分支，再切换插件。");
    if (ignored.includes(sample)) return blocked("Remove the Git exclusion for the Orbit-Ob records folder before switching.", "请先取消 Git 对 Orbit-Ob 记录文件夹的忽略规则，再切换插件。");
    if (noUpstream) return blocked("Choose an upstream for the current Git branch before switching.", "请先为当前 Git 分支选择上游，再切换插件。");
    if (!remote) return { ready: true, sent: true, local: true, follows: false };
    const tracked = "refs/remotes/" + remote.name + "/" + remote.branch;
    const head = await repo.head(signal);
    let upstream: string | undefined;
    for await (const ref of repo.refs(signal)) if (ref.name === tracked) { upstream = ref.oid; break; }
    if (!upstream) return blocked("Fetch the upstream of the current Git branch before switching.", "请先获取当前 Git 分支的上游版本，再切换插件。");
    const sent = upstream === head && !await repo.pendingFiles(settings, signal);
    return { ready: true, sent, local: ignored.includes(path), follows: true };
  } finally { await repo.dispose(); }
}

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
  const wait = (ms: number) => new Promise<void>((done, fail) => {
    if (signal.aborted) return fail(signal.reason);
    const stop = () => { clearTimeout(id); fail(signal.reason); };
    const id = setTimeout(() => { signal.removeEventListener("abort", stop); done(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
  const device = async <T>(work: (store: Local) => Promise<T>) => {
    if (!appId) throw new Error("Missing Obsidian vault ID");
    const failed = () => console.error("Cannot open Orbit’s local plugin backup");
    const db = await database(failed, signal, failed);
    try { return await work(local(db, "transfer/" + appId, failed)); }
    finally { db.close(); }
  };
  const native = borrow(app, () => globalThis.navigator?.onLine !== false);
  const legacy = () => {
    if (!live().includes("orbit-sync")) return null;
    try { return plugins.plugins["orbit-sync"]?.api?.status?.(); }
    catch { return undefined; }
  };
  const pending = (s: ReturnType<typeof legacy>) => s !== null && (!s || !!(s.running || s.paused || s.unpushed || s.ahead || s.heldTotal || s.conflicts ||
    s.skipped?.length || s.holds?.some(hold => !hold.dead) || s.config?.pending?.length || s.teamLayoutPending || s.accountTabsPending || !["synced", "off"].includes(s.state)));
  const list = config + "/community-plugins.json";
  const details = async () => ({
    team: (await workspace(adapter, config, vault.getName())).kind === "team",
    git: await adapter.exists(".git"),
    sync: !!(internalPlugins?.plugins.sync?.enabled && internalPlugins.plugins.sync.instance?.vaultId),
    policy: await adapter.exists("Tools/obsidian/sync.json"),
  });
  const key = config + "/previous-plugins";
  return {
    config, installed, live, read, wait, support, desktop: !!fs.getBasePath,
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
    details,
    confirmedLogin() {
      const identity = plugins.plugins["orbit-identity"], verified = identity?.verifiedIdentity;
      return verified?.stamp && verified.login === identity?.api?.getActor?.() ? verified.login : null;
    },
    async readiness() {
      const channels = await details();
      const repository = channels.git && fs.getBasePath ? await gitHandoff(fs.getBasePath(), list, signal).catch(() => null) : null;
      return { ...channels, repository, live() {
        const s = legacy(), active = internalPlugins?.plugins.sync?.enabled;
        const phase = active ? native.check().reason : "not-set-up";
        return {
          native: phase === "not-set-up" ? "off" : phase,
          legacy: s === null || s?.state === "off" ? "off" : s?.state === "synced" ? "settled" : s?.state === "syncing" ? "working" : "unknown",
          pending: pending(s),
          sharesList: !!(active && phase !== "not-set-up" && native.check(list, 1).reason !== "excluded"),
        };
      } };
    },
    oldSyncActive() {
      const s = legacy();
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
      if (pending(legacy())) return "Orbit Sync";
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
      const expected = path === list ? new Set(plugins.enabledPlugins) : null;
      if (expected && JSON.parse(before).includes("orbit-sync")) {
        const { importGitTimers } = await import("../desktop/git-carrier/obsidian.ts");
        await importGitTimers(fs.getBasePath(), config, signal);
      }
      const { replaceVaultFile, destinationChanged } = await import("../desktop/replace-file.ts");
      await device(store => keepVersion(store, path, new TextEncoder().encode(before), "takeover", Date.now()));
      await replaceVaultFile(fs.getBasePath(), path, before, after, () => {
        check();
        const enabled = plugins.enabledPlugins;
        if (expected && (enabled.size !== expected.size || [...enabled].some(id => !expected.has(id)))) throw destinationChanged();
      });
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
