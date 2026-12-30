import type {
  Json,
  Line,
  ModuleState,
  Name,
  Setting,
  SettingExplain,
  SettingsPartItem,
  SettingsStay,
  Stamp,
  Stop,
  TabPage,
  TabRow,
  When,
  Workspace,
} from "../../../src/contracts/config.ts";
import { folderTemplates } from "../../../src/contracts/template.ts";
import { flag, list, one, setting, text, whole } from "../../../src/contracts/config.ts";
import { buildTabGroups, connectSettingsTab } from "../../../src/modules/config/tab.ts";

export interface RawRegisterRow {
  readonly id: string;
  readonly feature: string;
  readonly for: "team" | "person" | "device";
  readonly agent: "may" | "asks";
  readonly level: "main" | "advanced";
  readonly type: {
    readonly kind: "flag" | "whole" | "text" | "one" | "list" | "folder-templates";
    readonly min?: number;
    readonly max?: number;
    readonly step?: number;
    readonly unit?: Name;
    readonly placeholder?: Name;
    readonly multiline?: boolean;
    readonly options?: Readonly<Record<string, Name>>;
    readonly of?: { readonly max?: number };
  };
  readonly normal: Json;
  readonly locks?: readonly Json[];
  readonly name: Name;
  readonly what: Name;
  readonly short?: Name;
  readonly says: Readonly<Record<string, Name>>;
  readonly words?: readonly Name[];
  readonly when?: When;
  readonly optionName?: Readonly<Record<string, Name>>;
  readonly optionWhen?: Readonly<Record<string, When>>;
  readonly optionWhat?: Readonly<Record<string, Name>>;
  readonly restarts?: boolean;
  readonly first?: number;
  readonly page: string;
  readonly group: string;
}

export interface BrowserStandinOptions {
  readonly workspace?: Workspace;
  readonly form?: "computer" | "phone";
  readonly carrier?: "git" | "obsidian-sync" | null;
  readonly modules?: readonly ModuleState[];
  readonly parts?: readonly SettingsPartItem[];
  readonly initial?: Readonly<Record<string, { readonly value: Json; readonly from?: "team" | "person" | "device" } | Json>>;
  readonly teamSuggested?: Readonly<Record<string, Json>>;
  readonly locked?: Readonly<Record<string, Stamp>>;
  readonly onSave?: (entries: Record<string, { value: Json; from: "team" | "person" | "device" }>) => void;
  readonly onInvoke?: (act: unknown) => void;
}

export interface BrowserStandinStats {
  settingReads: number;
  explainReads: number;
  explainById: Record<string, number>;
  updateCalls: { id: string; value: Json; scope: string; lock?: boolean }[];
  restartCalls: string[];
  invokeCalls: unknown[];
  activeSettingListeners: number;
  activeModuleListeners: number;
  activePartListeners: number;
}

export function buildSettingsFromRows(rawRows: readonly RawRegisterRow[], ids?: readonly string[]): {
  readonly settings: readonly Setting[];
  readonly modules: readonly ModuleState[];
} {
  const wanted = ids ? new Set(ids) : null;
  const settings: Setting[] = [];
  for (const row of rawRows) {
    if (wanted && !wanted.has(row.id)) continue;
    const t = row.type;
    if (t.kind === "folder-templates") {
      settings.push(folderTemplates);
      continue;
    }
    const type = t.kind === "flag" ? flag()
      : t.kind === "whole" ? whole(t.min ?? 0, t.max ?? 100, { ...(t.step ? { step: t.step } : {}), ...(t.unit ? { unit: t.unit } : {}) })
      : t.kind === "text" ? text(t.max ?? 200, { ...(t.placeholder ? { placeholder: t.placeholder } : {}), ...(t.multiline ? { multiline: t.multiline } : {}) })
      : t.kind === "one" ? one(t.options ?? {})
      : list(text(t.of?.max ?? 200), t.max ?? 100);
    settings.push(setting({
      id: row.id,
      feature: row.feature as `${string}.${string}`,
      name: row.name,
      what: row.what,
      type: type as any,
      normal: row.normal as any,
      ...(row.locks !== undefined ? { locks: row.locks as any } : {}),
      for: row.for,
      agent: row.agent,
      level: row.level,
      at: `${row.page}/${row.group}` as any,
      order: settings.length * 10,
      says: row.says as any,
      ...(row.short ? { short: row.short } : {}),
      ...(row.first !== undefined ? { first: row.first } : {}),
      ...(row.words ? { words: row.words } : {}),
      ...(row.when ? { when: row.when } : {}),
      ...(row.optionName ? { optionName: row.optionName } : {}),
      ...(row.optionWhen ? { optionWhen: row.optionWhen } : {}),
      ...(row.optionWhat ? { optionWhat: row.optionWhat } : {}),
      ...(row.restarts ? { restarts: true } : {}),
    }));
  }
  const byMod = new Map<string, Setting[]>();
  for (const s of settings) {
    const mod = s.id.split(".")[0]!;
    const group = byMod.get(mod);
    if (group) group.push(s);
    else byMod.set(mod, [s]);
  }
  const modules: ModuleState[] = [...byMod.entries()].map(([id, listItems]) => ({
    id,
    name: id === "sync" ? { zh: "同步", en: "Sync" } : { zh: id, en: id },
    what: { zh: id, en: id },
    state: "running",
    takes: [],
    settings: listItems,
  }));
  return { settings, modules };
}

export function createBrowserStandin(options: BrowserStandinOptions = {}) {
  const workspace: Workspace = options.workspace ?? { kind: "solo" };
  const form = options.form ?? "computer";
  const controller = new AbortController();
  const stored = new Map<string, { value: Json; from: "team" | "person" | "device"; wrote: Stamp | null }>();
  for (const [k, raw] of Object.entries(options.initial ?? {})) {
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw) && "value" in raw && "from" in raw) {
      const rec = raw as { value: Json; from: "team" | "person" | "device" };
      stored.set(k, { value: rec.value, from: rec.from, wrote: null });
    } else {
      stored.set(k, { value: raw as Json, from: "person", wrote: null });
    }
  }
  const locked = new Map<string, Stamp>(Object.entries(options.locked ?? {}));
  const teamSuggested = new Map<string, Json>(Object.entries(options.teamSuggested ?? {}));
  let modules: readonly ModuleState[] = options.modules ?? [];
  const parts: readonly SettingsPartItem[] = options.parts ?? [];
  let refuseFn: ((id: string, value: Json, scope: string) => Error | null) | null = null;

  let actsRefused: Name | null = null;

  const settingListeners = new Map<string, Set<() => void>>();
  const moduleListeners = new Set<(all: readonly ModuleState[]) => void>();
  const partListeners = new Set<(all: readonly SettingsPartItem[]) => void>();

  const stats: BrowserStandinStats = {
    settingReads: 0,
    explainReads: 0,
    explainById: {},
    updateCalls: [],
    restartCalls: [],
    invokeCalls: [],
    activeSettingListeners: 0,
    activeModuleListeners: 0,
    activePartListeners: 0,
  };

  const persist = () => {
    if (!options.onSave) return;
    const obj: Record<string, { value: Json; from: "team" | "person" | "device" }> = {};
    for (const [k, v] of stored) obj[k] = { value: v.value, from: v.from };
    options.onSave(obj);
  };

  const notifySetting = (id: string) => {
    const set = settingListeners.get(id);
    if (!set) return;
    for (const fn of [...set]) fn();
  };

  const explainSetting = <T>(of: Setting<T>): SettingExplain<T> => {
    stats.explainReads += 1;
    stats.explainById[of.id] = (stats.explainById[of.id] ?? 0) + 1;
    const lockStamp = locked.get(of.id);
    const teamVal = teamSuggested.get(of.id);
    if (lockStamp && workspace.kind === "team") {
      const value = (teamVal ?? stored.get(of.id)?.value ?? of.normal) as T;
      return { value, from: "team", locked: true, wrote: lockStamp };
    }
    const entry = stored.get(of.id);
    if (entry) {
      return {
        value: entry.value as T,
        from: entry.from,
        locked: false,
        wrote: entry.wrote,
        ...(teamVal !== undefined && workspace.kind === "team" ? { team: teamVal as T } : {}),
      };
    }
    if (teamVal !== undefined && workspace.kind === "team") {
      return { value: teamVal as T, from: "team", locked: false, wrote: null };
    }
    return { value: of.normal, from: "normal", locked: false, wrote: null };
  };

  const stay: SettingsStay = {
    me: "linche",
    workspace,
    form,
    ...(options.carrier !== undefined ? { carrier: options.carrier } : {}),
    signal: controller.signal,
    leaving(last) {
      controller.signal.addEventListener("abort", () => { void last(); }, { once: true });
    },
    setting<T>(of: Setting<T>): T {
      stats.settingReads += 1;
      const entry = stored.get(of.id);
      if (entry) return entry.value as T;
      const teamVal = teamSuggested.get(of.id);
      if (teamVal !== undefined && workspace.kind === "team") return teamVal as T;
      return of.normal;
    },
    explain: explainSetting,
    settings(of, show): Stop {
      let active = true;
      for (const s of of) {
        let set = settingListeners.get(s.id);
        if (!set) settingListeners.set(s.id, set = new Set());
        set.add(show);
        stats.activeSettingListeners += 1;
      }
      return () => {
        if (!active) return;
        active = false;
        for (const s of of) {
          const set = settingListeners.get(s.id);
          if (set?.delete(show)) stats.activeSettingListeners -= 1;
        }
      };
    },
    modules(show): Stop {
      moduleListeners.add(show);
      stats.activeModuleListeners += 1;
      show(modules);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        if (moduleListeners.delete(show)) stats.activeModuleListeners -= 1;
      };
    },
    parts(show): Stop {
      partListeners.add(show);
      stats.activePartListeners += 1;
      show(parts);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        if (partListeners.delete(show)) stats.activePartListeners -= 1;
      };
    },
    async update(id, value, scope, lock) {
      stats.updateCalls.push({ id, value, scope, ...(lock !== undefined ? { lock } : {}) });
      const refused = refuseFn?.(id, value, scope);
      if (refused) throw refused;
      const stamp: Stamp = { act: "act:1", at: Date.now(), by: { kind: "person", id: "linche", name: "林澈" }, device: "dev:1" };
      if (scope === "team") {
        if (value === null) {
          teamSuggested.delete(id);
          locked.delete(id);
        } else {
          teamSuggested.set(id, value);
          if (lock === true) locked.set(id, stamp); else locked.delete(id);
        }
      } else if (value === null) {
        stored.delete(id);
      } else {
        stored.set(id, { value, from: scope, wrote: stamp });
      }
      persist();
      notifySetting(id);
    },
    async restart(moduleId) {
      stats.restartCalls.push(moduleId);
    },
    async invoke(act) {
      stats.invokeCalls.push(act);
      if (actsRefused) throw Object.assign(new Error("refused"), { says: actsRefused });
      options.onInvoke?.(act);
    },
  };

  return {
    stay,
    stats,
    refuseActs(says: Name | null) { actsRefused = says; },
    reset(ids: readonly string[]) {
      for (const id of ids) stored.delete(id);
      stats.updateCalls.length = 0;
    },
    setRefuse(fn: ((id: string, value: Json, scope: string) => Error | null) | null) {
      refuseFn = fn;
    },
    setRemote(id: string, value: Json, scope: "team" | "person" | "device" = "team", lockStamp?: Stamp, wrote?: Stamp) {
      if (lockStamp) {
        locked.set(id, lockStamp);
        teamSuggested.set(id, value);
      }
      stored.set(id, { value, from: scope, wrote: lockStamp ?? wrote ?? null });
      persist();
      notifySetting(id);
    },
    lockOnly(id: string, value: Json, lockStamp: Stamp) {
      locked.set(id, lockStamp);
      teamSuggested.set(id, value);
      stored.set(id, { value, from: "team", wrote: lockStamp });
      persist();
      notifySetting(id);
    },
    setModules(next: readonly ModuleState[]) {
      modules = next;
      for (const fn of [...moduleListeners]) fn(modules);
    },
    values() {
      const out: Record<string, Json> = {};
      for (const [k, v] of stored) out[k] = v.value;
      return out;
    },
  };
}

export function createSampleParts(options: { readonly slow?: Promise<void>; readonly broken?: boolean } = {}): readonly SettingsPartItem[] {
  const parts: SettingsPartItem[] = [
    {
      id: "sync.state",
      module: "sync",
      data: {
        id: "sync.state",
        at: "sync/method",
        order: 20,
        warns: () => true,
        tells: () => ({ zh: "2 分钟前已同步", en: "Synced 2 min ago" }),
      },
      code: undefined,
      async load() {
        return (_stay, show) => {
          const lines: readonly Line[] = [
            {
              kind: "todo",
              id: "sync.todo",
              says: { zh: "Obsidian Sync 里还没有开启“同步所有其他文件类型”。", en: "“Sync all other types” is still off in Obsidian Sync." },
              act: { by: { id: "sync.fix-other-types" }, name: { zh: "打开同步设置", en: "Open Sync settings" } },
            },
            {
              kind: "row",
              id: "sync.summary",
              name: { zh: "远程仓库", en: "Remote repository" },
              what: { zh: "上次在 2 分钟前完成同步。", en: "Last synced 2 minutes ago." },
              control: {
                now: "origin",
                name: { zh: "远程仓库", en: "Remote repository" },
                choose: [
                  { id: "origin", words: { zh: "origin/main", en: "origin/main" }, caption: { zh: "origin/main", en: "origin/main" }, act: { by: { id: "sync.use-origin" } } },
                  { id: "backup", words: { zh: "backup/main", en: "backup/main" }, caption: { zh: "backup/main", en: "backup/main" }, act: { by: { id: "sync.use-backup" } } },
                ],
              },
            },
            {
              kind: "item",
              id: "sync.device",
              name: { zh: "MacBook Pro", en: "MacBook Pro" },
              beside: { zh: "等待确认", en: "Waiting for confirmation" },
              waits: true,
              acts: [{ by: { id: "sync.inspect-device" }, name: { zh: "查看详情", en: "Inspect" }, icon: "chevron-right" }],
            },
            {
              kind: "row",
              id: "sync.history",
              name: { zh: "较早的版本", en: "Earlier versions" },
              what: { zh: "列出保存过的版本。", en: "Lists the versions that were kept." },
              control: { words: { zh: "查看", en: "Browse" }, act: { by: { id: "sync.open-history" }, name: { zh: "查看较早的版本", en: "Browse earlier versions" } } },
            },
          ];
          show(lines);
          return () => {};
        };
      },
    },
  ];
  if (options.slow) {
    const ready = options.slow;
    parts.push({
      id: "sync.slow",
      module: "sync",
      data: { id: "sync.slow", at: "sync/method", order: 30 },
      code: undefined,
      load: () => ready.then(() => (_stay, show) => {
        show([{ kind: "state", id: "slow.done", tone: "good", name: { zh: "远程状态已就绪。", en: "Remote status ready." } }]);
      }),
    });
  }
  if (options.broken) {
    parts.push({
      id: "sync.broken",
      module: "sync",
      data: { id: "sync.broken", at: "sync/method", order: 40 },
      code: undefined,
      load: () => Promise.reject(new Error("simulated part failure")),
    });
  }
  return parts;
}

const isPage = (row: TabRow | TabPage): row is TabPage => "groups" in row;

export function renderTabPageInto(
  container: HTMLElement,
  page: TabPage,
  onOpenSubpage?: (sub: TabPage) => void,
): () => void {
  const cleanups: (() => void)[] = [];
  const doc = container.ownerDocument;
  container.replaceChildren();

  if (!page.groups[0]?.id?.endsWith(".head")) {
    const header = doc.createElement("h2");
    header.className = "orbit-test-page-title";
    header.style.cssText = "margin:0 0 12px;font-size:18px;font-weight:600;";
    header.textContent = page.name;
    container.append(header);
  }

  for (const group of page.groups) {
    const groupEl = doc.createElement("div");
    groupEl.className = "setting-group orbit-settings" + (group.look ? " orbit-settings-" + group.look : "");
    if (group.heading) {
      const heading = doc.createElement("div");
      heading.className = "setting-item setting-item-heading";
      const nameEl = doc.createElement("div");
      nameEl.className = "setting-item-name";
      if (group.says || group.scope) {
        for (const [cls, words] of [["title", group.heading], ["scope", group.scope], ["says", group.says]] as const) {
          if (!words) continue;
          const span = doc.createElement("span");
          span.className = "orbit-settings-heading-" + cls;
          span.textContent = words;
          nameEl.append(span);
        }
      } else {
        nameEl.textContent = group.heading;
      }
      heading.append(nameEl);
      groupEl.append(heading);
    }
    const itemsEl = doc.createElement("div");
    itemsEl.className = "setting-items";
    groupEl.append(itemsEl);
    container.append(groupEl);

    for (const row of group.rows) {
      if (!row.shown()) continue;
      if (isPage(row)) {
        const item = doc.createElement("div");
        item.className = "setting-item orbit-test-subpage";
        item.dataset.pageId = row.id;
        item.tabIndex = 0;
        item.setAttribute("role", "button");
        const info = doc.createElement("div");
        info.className = "setting-item-info";
        const nameEl = doc.createElement("div");
        nameEl.className = "setting-item-name";
        nameEl.textContent = row.name;
        const descEl = doc.createElement("div");
        descEl.className = "setting-item-description";
        descEl.textContent = row.desc;
        info.append(nameEl, descEl);
        const ctrl = doc.createElement("div");
        ctrl.className = "setting-item-control";
        const val = doc.createElement("span");
        val.className = "orbit-test-page-val";
        val.textContent = row.value();
        ctrl.append(val);
        item.append(info, ctrl);
        item.addEventListener("click", () => onOpenSubpage?.(row));
        itemsEl.append(item);
      } else {
        const item = doc.createElement("div");
        item.className = "setting-item orbit-settings-row orbit";
        item.dataset.rowId = row.id;
        const ctrl = doc.createElement("div");
        ctrl.className = "setting-item-control orbit";
        item.append(ctrl);
        itemsEl.append(item);
        cleanups.push(row.draw(ctrl));
      }
    }
  }
  return () => {
    for (const stop of cleanups.splice(0)) stop();
    container.replaceChildren();
  };
}

export { buildTabGroups, connectSettingsTab };
export { drawSearch, search } from "../../../src/modules/config/search.ts";
