import fs from "node:fs";
import path from "node:path";
import type {
  Json,
  ModuleState,
  Setting,
  SettingExplain,
  SettingsPartItem,
  SettingsStay,
  Stamp,
  Stop,
  Workspace,
} from "../../../src/contracts/config.ts";
import { flag, list, one, setting, text, whole } from "../../../src/contracts/config.ts";
import { equalValue } from "../../../src/modules/config/sentence.ts";

export interface StandinOptions {
  readonly workspace?: Workspace;
  readonly form?: "computer" | "phone";
  readonly carrier?: "git" | "obsidian-sync" | null;
  readonly modules?: readonly ModuleState[];
  readonly parts?: readonly SettingsPartItem[];
  readonly initial?: Readonly<Record<string, Json>>;
  readonly teamSuggested?: Readonly<Record<string, Json>>;
  readonly locked?: Readonly<Record<string, Stamp>>;
  readonly persistFile?: string;
  readonly refuse?: (id: string, value: Json) => Error | null;
}

export interface StandinStats {
  settingReads: number;
  explainReads: number;
  explainById: Map<string, number>;
  updateCalls: { id: string; value: Json; scope: string; lock?: boolean }[];
  restartCalls: string[];
  activeSettingListeners: number;
  activeModuleListeners: number;
  activePartListeners: number;
}

export function loadRegisterSettings(ids?: readonly string[]): readonly Setting[] {
  const file = path.resolve(import.meta.dirname, "../../../scripts/settings/register.jsonl");
  const rows = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line));
  const wanted = ids ? new Set(ids) : null;
  const out: Setting[] = [];
  for (const row of rows) {
    if (wanted && !wanted.has(row.id)) continue;
    const t = row.type;
    const type = t.kind === "flag" ? flag()
      : t.kind === "whole" ? whole(t.min, t.max, { ...(t.step ? { step: t.step } : {}), ...(t.unit ? { unit: t.unit } : {}) })
      : t.kind === "text" ? text(t.max, { ...(t.placeholder ? { placeholder: t.placeholder } : {}), ...(t.multiline ? { multiline: t.multiline } : {}) })
      : t.kind === "one" ? one(t.options)
      : list(text(t.of?.max ?? 200), t.max);
    out.push(setting({
      id: row.id,
      feature: row.feature,
      name: row.name,
      what: row.what,
      type: type as any,
      normal: row.normal,
      ...(row.locks !== undefined ? { locks: row.locks } : {}),
      for: row.for,
      level: row.level,
      at: `${row.page}/${row.group}` as any,
      order: out.length * 10,
      says: row.says,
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
  return out;
}

export function createStandinStay(options: StandinOptions = {}): {
  readonly stay: SettingsStay;
  readonly stats: StandinStats;
  setRemote(id: string, value: Json, scope?: "team" | "person" | "device", locked?: Stamp): void;
  setModules(next: readonly ModuleState[]): void;
  values(): Record<string, Json>;
} {
  const workspace: Workspace = options.workspace ?? { kind: "solo" };
  const form = options.form ?? "computer";
  const controller = new AbortController();
  const stored = new Map<string, { value: Json; from: "team" | "person" | "device"; wrote: Stamp | null }>();

  if (options.persistFile && fs.existsSync(options.persistFile)) {
    const parsed = JSON.parse(fs.readFileSync(options.persistFile, "utf8")) as Record<string, { value: Json; from: "team" | "person" | "device" }>;
    for (const [k, v] of Object.entries(parsed)) stored.set(k, { value: v.value, from: v.from, wrote: null });
  }
  for (const [k, v] of Object.entries(options.initial ?? {})) {
    if (!stored.has(k)) stored.set(k, { value: v, from: "person", wrote: null });
  }

  const locked = new Map<string, Stamp>(Object.entries(options.locked ?? {}));
  const teamSuggested = new Map<string, Json>(Object.entries(options.teamSuggested ?? {}));
  let modules: readonly ModuleState[] = options.modules ?? [];
  const parts: readonly SettingsPartItem[] = options.parts ?? [];

  const settingListeners = new Map<string, Set<() => void>>();
  const moduleListeners = new Set<(all: readonly ModuleState[]) => void>();
  const partListeners = new Set<(all: readonly SettingsPartItem[]) => void>();

  const stats: StandinStats = {
    settingReads: 0,
    explainReads: 0,
    explainById: new Map(),
    updateCalls: [],
    restartCalls: [],
    activeSettingListeners: 0,
    activeModuleListeners: 0,
    activePartListeners: 0,
  };

  const persist = () => {
    if (!options.persistFile) return;
    const obj: Record<string, { value: Json; from: string }> = {};
    for (const [k, v] of stored) obj[k] = { value: v.value, from: v.from };
    fs.mkdirSync(path.dirname(options.persistFile), { recursive: true });
    fs.writeFileSync(options.persistFile, JSON.stringify(obj, null, 2));
  };

  const notifySetting = (id: string) => {
    const set = settingListeners.get(id);
    if (!set) return;
    for (const fn of [...set]) fn();
  };

  const explainSetting = <T>(of: Setting<T>): SettingExplain<T> => {
    stats.explainReads += 1;
    stats.explainById.set(of.id, (stats.explainById.get(of.id) ?? 0) + 1);
    const lockStamp = locked.get(of.id);
    const teamVal = teamSuggested.get(of.id);
    if (lockStamp && workspace.kind === "team") {
      const value = (stored.get(of.id)?.value ?? teamVal ?? of.normal) as T;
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
      const refused = options.refuse?.(id, value);
      if (refused) throw refused;
      const stamp: Stamp = { act: "act:1", at: Date.now(), by: { kind: "person", id: "linche", name: "林澈" }, device: "dev:1" };
      if (scope === "team" && lock === true) {
        locked.set(id, stamp);
        stored.set(id, { value, from: "team", wrote: stamp });
      } else if (scope === "team" && lock === false) {
        locked.delete(id);
        stored.set(id, { value, from: "team", wrote: stamp });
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
  };

  return {
    stay,
    stats,
    setRemote(id, value, scope = "team", lockStamp) {
      if (lockStamp) locked.set(id, lockStamp);
      stored.set(id, { value, from: scope, wrote: lockStamp ?? null });
      persist();
      notifySetting(id);
    },
    setModules(next) {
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
