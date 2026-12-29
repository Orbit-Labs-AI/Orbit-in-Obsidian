import { deviceSettings, fences, personSettings, settings, settingsParts, statusItems, updateSettings, views, ways, type AnyOperation, type Contract, type Gesture, type Given, type Look, type Name, type Stay } from "../../kernel/index.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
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

const layered = (of: Setting) => {
  const module = of.id.split(".")[0]!;
  return { module, value: (look: Look, from: typeof settings | typeof deviceSettings, id: string) => look.get(from as typeof settings, id)?.values[of.id] as Json | undefined };
};

/** Which layer decides about a value: this device before me, me before the team. */
export function explained<T>(stay: Look & Pick<Stay, "me" | "workspace"> & { setting(of: any): any; say?(name: Name): string }, of: Setting<T>, team: boolean, identity?: IdentityReads): SettingExplain<T> {
  const { module, value } = layered(of), mine = personSettings(module, stay.workspace.kind === "solo", stay.me);
  const teamOnly = team && of.for === "team" && of.when?.role === "maintainer";
  const layers = [["device", deviceSettings, module], ["person", settings, mine], ["team", settings, module]] as const;
  const found = layers.find(([scope, from, id]) => (!teamOnly || scope === "team") && id !== undefined && (value(stay, from, id) ?? null) !== null), suggested = value(stay, settings, module) ?? null;
  const wrote = found && stay.wrote(found[1] as typeof settings, found[2]!, "values", of.id);
  const by = authorOf(wrote), at = writtenAt(wrote);
  const label = wrote && by ? authorLabel(nameAuthor(wrote, {
    me: stay.me,
    workspace: stay.workspace.kind,
    identity,
    nameOf: id => stay.nameOf(id),
  })) : null;
  const displayName = label ? (stay.say ? stay.say({ zh: label[0], en: label[1] }) : label[1]) : undefined;
  const stamp: Stamp | null = wrote && by && at !== null && wrote.device !== null ? {
    act: wrote.act, at: Date.parse(at), device: wrote.device,
    by: by.agent
      ? { kind: "agent", id: by.agent.id, owner: by.person, ...(displayName ? { name: displayName } : {}) }
      : { kind: "person", id: by.person, ...(displayName ? { name: displayName } : {}) },
  } : null;
  return { value: teamOnly ? suggested ?? of.normal : stay.setting(of), from: found?.[0] ?? "normal", locked: false, wrote: stamp, ...team && suggested !== null && found?.[0] !== "team" ? { team: suggested as T } : {} };
}

const shown = (state: ModuleState["state"]) => state === "off" || state === "failed" ? state : "on";
const REACHABLE = new Set<unknown>([views, settingsParts, statusItems, fences]);
const isReachable = (of: Contract, env: SettingEnv): boolean =>
  (Array.isArray(of.settings) && (of.settings as readonly Setting[]).some(s => matchesWhen(s.when, env)))
  || (of.gives ?? []).some(g => "kind" in g && matchesWhen(g.when, env) && (
    REACHABLE.has(g.to)
    || (g.to === ways && (g.kind === "command" || g.kind === "ribbon" || g.kind === "menu"))
  ));

/** The kernel as the pages of the settings see it. */
export function settingsStay(stay: Stay, { device, pressed, open, note }: Ways): SettingsStay {
  const { workspace } = stay, team = workspace.kind === "team";
  const carrier = state(device.carrier);
  let identityNow: IdentityReads | undefined;
  if (typeof stay.items === "function") {
    stay.items(identityReads, items => {
      const item = items[0];
      if (!item) { identityNow = undefined; return; }
      if (item.code) { identityNow = item.code; return; }
      void item.load().then(code => { if (!stay.signal.aborted) identityNow = code; }, () => {});
    });
  }
  stay.on(surroundingsChanged, next => { carrier.value = next.carrier; });
  let operations: ReadonlyMap<string, AnyOperation> = new Map();
  const own: SettingsStay = {
    me: stay.me, signal: stay.signal, form: device.form,
    get carrier() { return carrier.value; },
    get workspace() {
      return team ? { kind: "team" as const, name: workspace.name, role: stay.may(updateSettings, { set: {}, for: "team" }).yes ? "maintainer" as const : "member" as const } : { kind: "solo" as const };
    },
    setting: of => stay.setting(of as never),
    explain: of => explained(stay, of, team, identityNow),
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
          id: of.id, name: of.name ?? of.words ?? { zh: of.id, en: of.id }, what: of.what ?? { zh: "", en: "" }, state, takes, needs: [...of.needs ?? [], ...of.when?.module ? [of.when.module] : []].map(({ id }) => id),
          ...of.fixed || !of.name ? { fixed: true as const } : {}, ...isReachable(of, env) ? {} : { reachable: false }, ...says ? { says } : {}, ...Array.isArray(of.settings) ? { settings: of.settings as readonly Setting[] } : {},
        }));
        const now = JSON.stringify(next.map(one => [one.id, shown(one.state), one.says, one.reachable !== false]));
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
    async check(id) {
      const of = operations.get(id);
      return of && (await stay.call(of, note() === null ? {} : { note: note() })).out.findings as readonly Finding[];
    },
    async update(id, value, scope) { await stay.call(updateSettings, { set: { [id]: value }, for: scope }); },
    async invoke(act, from) {
      if ("opens" in act) return open(act.opens as Given, act.input);
      await stay.call(act.by as AnyOperation, act.input, { press: pressed(from?.event) });
    },
  };
  return own;
}
