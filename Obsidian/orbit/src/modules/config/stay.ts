import { watchPoint } from "../../shared/points.ts";
import { deviceSettings, fences, personSettings, settings, settingsParts, statusItems, updateSettings, views, ways, type AnyOperation, type Contract, type Gesture, type Given, type Look, type Name, type Point, type Stamp as KernelStamp, type Stay } from "../../kernel/index.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { maintainersChanged } from "../../contracts/guard-team.ts";
import { surroundingsChanged } from "../../contracts/services.ts";
import { belongs, state } from "../../ui/index.ts";
import type { Finding, Json, ModuleState, Setting, SettingExplain, SettingsPartItem, SettingsStay, SettingsTab, Stamp } from "../../contracts/config.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt } from "../../shared/author.ts";
import { matchesWhen, type SettingEnv } from "./sentence.ts";

export interface Ways {
  readonly device: SettingsTab["device"];
  pressed(event: unknown): Gesture | undefined;
  open(what: Given, input?: Json): Promise<void>;
  /** The path of the open note, for a check that looks at it. */
  note(): string | null;
}

type ExplainStay = Pick<Stay, "explain" | "me" | "workspace" | "nameOf"> & { say?(name: Name): string };

function toStamp(stay: ExplainStay, wrote?: KernelStamp | null, identity?: IdentityReads): Stamp | null {
  const by = authorOf(wrote), at = writtenAt(wrote);
  if (!wrote || !by || at === null || wrote.device === null) return null;
  const label = authorLabel(nameAuthor(wrote, {
    me: stay.me,
    workspace: stay.workspace.kind,
    identity,
    nameOf: id => stay.nameOf(id),
  }));
  const displayName = stay.say ? stay.say({ zh: label[0], en: label[1] }) : label[1];
  return {
    act: wrote.act, at: Date.parse(at), device: wrote.device,
    by: by.agent
      ? { kind: "agent", id: by.agent.id, owner: by.person, ...(displayName ? { name: displayName } : {}) }
      : { kind: "person", id: by.person, ...(displayName ? { name: displayName } : {}) },
  };
}

export function explained<T>(stay: ExplainStay, of: Setting<T>, teamOrIdentity?: boolean | IdentityReads, identity?: IdentityReads): SettingExplain<T> {
  const resolvedIdentity = typeof teamOrIdentity === "boolean" ? identity : teamOrIdentity ?? identity;
  const resolved = stay.explain(of as never);
  const stamp = toStamp(stay, resolved.wrote ?? undefined, resolvedIdentity);
  const conflicts = resolved.conflicts?.flatMap(item => {
    const wrote = toStamp(stay, item.wrote, resolvedIdentity);
    return wrote ? [{ value: item.value as T, locked: item.locked, wrote }] : [];
  });
  return {
    value: resolved.value as T,
    from: resolved.from,
    locked: resolved.locked,
    wrote: stamp,
    ...(resolved.team !== undefined ? { team: resolved.team as T } : {}),
    ...(resolved.reset ? { reset: { for: resolved.reset.for, to: resolved.reset.to as T, from: resolved.reset.from } } : {}),
    ...(conflicts?.length ? { conflicts } : {}),
    ...(resolved.held ? { held: true as const } : {}),
  };
}

const shown = (state: ModuleState["state"]) => state === "off" || state === "failed" ? state : "on";
const REACHABLE = new Set<unknown>([views, settingsParts, statusItems, fences]);
const isReachable = (of: Contract, env: SettingEnv): boolean =>
  (Array.isArray(of.settings) && (of.settings as readonly Setting[]).some(s => matchesWhen(s.when, env)))
  || (of.gives ?? []).some(g => "kind" in g && matchesWhen(g.when, env) && (
    REACHABLE.has(g.to)
    || (g.to === ways && (g.kind === "command" || g.kind === "ribbon" || g.kind === "menu"))
  ));

const documentUnread: Readonly<Record<string, { readonly zh: string; readonly en: string }>> = {
  hidden: { zh: "它在隐藏文件夹里。", en: "It lies in a hidden folder." },
  archive: { zh: "它在归档中。", en: "It lies in the archive." },
  excluded: { zh: "它在排除的文件夹里。", en: "It lies in an excluded folder." },
  outside: { zh: "它不在 Orbit 扫描的文件夹里。", en: "It lies outside the folders that Orbit scans." },
};

function adaptDocumentCheck(out: unknown): readonly Finding[] | undefined {
  if (!out || typeof out !== "object") return undefined;
  if ("findings" in out && Array.isArray((out as { findings?: unknown }).findings)) {
    return (out as { findings: readonly Finding[] }).findings;
  }
  if (!("reads" in out) || typeof (out as { reads?: unknown }).reads !== "boolean") return undefined;
  const { reads, why, setting } = out as { readonly reads: boolean; readonly why?: string | null; readonly setting?: string | null };
  if (reads) {
    return [{ id: "document.check", fine: true, says: { zh: "Orbit 会读取这篇笔记。", en: "Orbit reads this note." } }];
  }
  const says = (why && documentUnread[why]) || { zh: "Orbit 不会读取这篇笔记。", en: "Orbit does not read this note." };
  return [{
    id: why ? `document.check.${why}` : "document.check",
    fine: false,
    says,
    ...(setting ? { fix: { operation: "config.open", input: { setting }, name: { zh: "打开对应设置", en: "Open the setting" } } } : {}),
  }];
}

/** The kernel as the pages of the settings see it. */
export function settingsStay(stay: Stay, { device, pressed, open, note }: Ways): SettingsStay {
  const { workspace } = stay, team = workspace.kind === "team";
  const carrier = state(device.carrier), roleTick = state(0);
  if (team) stay.on(maintainersChanged, () => { roleTick.value += 1; });
  const identity = state<IdentityReads | undefined>(undefined), identityTick = state(0);
  if (typeof stay.items === "function") watchPoint(stay, identityReads, code => { identity.value = code; });
  stay.on(identityChanged, () => { identityTick.value += 1; });
  stay.on(surroundingsChanged, next => { carrier.value = next.carrier; });
  let operations: ReadonlyMap<string, AnyOperation> = new Map();
  const own: SettingsStay = {
    me: stay.me, signal: stay.signal, form: device.form,
    get carrier() { return carrier.value; },
    get workspace() {
      void roleTick.value;
      return team ? { kind: "team" as const, name: workspace.name, role: stay.role() === "maintainer" ? "maintainer" as const : "member" as const } : { kind: "solo" as const };
    },
    setting: of => stay.setting(of as never),
    explain: of => { void identityTick.value; return explained(stay, of, identity.value); },
    settings: (of, show) => stay.settings(of as never, () => show()),
    leaving: last => stay.leaving(last),
    modules(show) {
      let before = "";
      let latest: Parameters<Parameters<Stay["modules"]>[0]>[0] | null = null;
      const emit = (all: Parameters<Parameters<Stay["modules"]>[0]>[0]) => {
        latest = all;
        const env: SettingEnv = { workspace: own.workspace, form: device.form, carrier: carrier.value };
        const contracts = new Map(all.map(({ of }) => [of.id, of]));
        const here = all.filter(({ of }) => belongs(workspace.kind, id => contracts.get(id), of.id) === true);
        const next = here.map(({ of, state, says, takes }): ModuleState => ({
          id: of.id, name: of.name ?? { zh: of.id, en: of.id }, ...of.what && { what: of.what }, state, takes, needs: [...of.needs ?? [], ...of.when?.module ? [of.when.module] : []].map(({ id }) => id),
          ...of.fixed || !of.name ? { fixed: true as const } : {}, ...isReachable(of, env) ? {} : { reachable: false }, ...says ? { says } : {}, ...of.settings ? { settings: of.settings as readonly Setting[] } : {},
        }));
        const now = JSON.stringify([own.workspace.kind === "team" ? own.workspace.role : null, ...next.map(one => [one.id, shown(one.state), one.says, one.reachable !== false])]);
        if (now === before) return;
        before = now;
        operations = new Map(here.filter(one => one.state !== "off").flatMap(({ of }) => Object.values(of.operations ?? {}).map(one => [one.id, one] as const)));
        show(next);
      };
      const stopModules = stay.modules(emit);
      const stopCarrier = carrier.subscribe(() => { if (latest) emit(latest); });
      return () => { stopCarrier(); stopModules(); };
    },
    parts(show) {
      let before: string | null = null;
      return stay.items(settingsParts, items => {
        const now = items.map(({ id }) => id).join();
        if (now === before) return;
        before = now;
        show(items.map((item): SettingsPartItem => {
          const lines = (code: NonNullable<typeof item.code>) => ((_: SettingsStay, tell: Parameters<typeof code>[1]) => code(stay, tell)) as NonNullable<SettingsPartItem["code"]>;
      return {
        id: item.id, module: item.module, data: item.data as never, ...item.order === undefined ? {} : { order: item.order },
        code: item.code && lines(item.code), load: async () => lines(await item.load()),
      };
        }));
      });
    },
    among(of, show) {
      return of.among && stay.items(of.among.of as Point<{ readonly name: Name }>, items => { show(items.map(({ id, data }) => ({ id, name: data.name }))); });
    },
    async check(id) {
      const of = operations.get(id);
      if (!of) return undefined;
      const current = note();
      const props = (of.input.json as { readonly properties?: Readonly<Record<string, unknown>> }).properties;
      if (id === "document.check" || (props && "path" in props && !("note" in props))) {
        if (current === null) return [];
        return adaptDocumentCheck((await stay.call(of, { path: current })).out);
      }
      return adaptDocumentCheck((await stay.call(of, current === null ? {} : { note: current })).out);
    },
    async update(id, value, scope, lock) { await stay.call(updateSettings, { set: { [id]: value }, for: scope, ...(lock !== undefined ? { lock } : {}) }); },
    async invoke(act, from) {
      if ("opens" in act) return open(act.opens as Given, act.input);
      await stay.call(act.by as AnyOperation, act.input, {
        press: pressed(from?.event),
        ...("expect" in act && act.expect !== undefined ? { expect: act.expect } : {}),
      });
    },
  };
  return own;
}
