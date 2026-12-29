import { settingsParts, updateSettings, type AnyOperation, type Gesture, type Given, type Stamp as KernelStamp, type Stay } from "../../kernel/index.ts";
import { surroundingsChanged } from "../../contracts/services.ts";
import { belongs, state } from "../../ui/index.ts";
import type { Finding, Json, ModuleState, Setting, SettingExplain, SettingsPartItem, SettingsStay, SettingsTab, Stamp } from "../../contracts/config.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";

export interface Ways {
  readonly device: SettingsTab["device"];
  pressed(event: unknown): Gesture | undefined;
  open(what: Given, input?: Json): Promise<void>;
  /** The path of the open note, for a check that looks at it. */
  note(): string | null;
}

function toStamp(stay: Pick<Stay, "nameOf">, wrote?: KernelStamp | null): Stamp | null {
  const by = authorOf(wrote), at = writtenAt(wrote);
  return wrote && by && at !== null && wrote.device !== null ? {
    act: wrote.act, at: Date.parse(at), device: wrote.device,
    by: by.agent ? { kind: "agent", id: by.agent.id, owner: by.person, name: stay.nameOf(by.person) } : { kind: "person", id: by.person, name: stay.nameOf(by.person) },
  } : null;
}

export function explained<T>(stay: Pick<Stay, "explain" | "nameOf">, of: Setting<T>): SettingExplain<T> {
  const resolved = stay.explain(of as never);
  const stamp = toStamp(stay, resolved.wrote ?? undefined);
  const conflicts = resolved.conflicts?.flatMap(item => {
    const wrote = toStamp(stay, item.wrote);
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

/** The kernel as the pages of the settings see it. */
export function settingsStay(stay: Stay, { device, pressed, open, note }: Ways): SettingsStay {
  const { workspace } = stay, team = workspace.kind === "team";
  const carrier = state(device.carrier);
  stay.on(surroundingsChanged, next => { carrier.value = next.carrier; });
  let operations: ReadonlyMap<string, AnyOperation> = new Map();
  const own: SettingsStay = {
    me: stay.me, signal: stay.signal, form: device.form,
    get carrier() { return carrier.value; },
    get workspace() {
      return team ? { kind: "team" as const, name: workspace.name, role: stay.may(updateSettings, { set: {}, for: "team" }).yes ? "maintainer" as const : "member" as const } : { kind: "solo" as const };
    },
    setting: of => stay.setting(of as never),
    explain: of => explained(stay, of),
    settings: (of, show) => stay.settings(of as never, () => show()),
    leaving: last => stay.leaving(last),
    modules(show) {
      let before = "";
      return stay.modules(all => {
        const contracts = new Map(all.map(({ of }) => [of.id, of]));
        const here = all.filter(({ of }) => belongs(workspace.kind, id => contracts.get(id), of.id) === true);
        const next = here.map(({ of, state, says, takes }): ModuleState => ({
          id: of.id, name: of.name ?? of.words ?? { zh: of.id, en: of.id }, what: of.what ?? { zh: "", en: "" }, state, takes, needs: [...of.needs ?? [], ...of.when?.module ? [of.when.module] : []].map(({ id }) => id),
          ...of.fixed || !of.name ? { fixed: true as const } : {}, ...says ? { says } : {}, ...Array.isArray(of.settings) ? { settings: of.settings as readonly Setting[] } : {},
        }));
        const now = JSON.stringify(next.map(one => [one.id, shown(one.state), one.says]));
        if (now === before) return;
        before = now;
        operations = new Map(here.filter(one => one.state !== "off").flatMap(({ of }) => Object.values(of.operations ?? {}).map(one => [one.id, one] as const)));
        show(next);
      });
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
    async update(id, value, scope, lock) { await stay.call(updateSettings, { set: { [id]: value }, for: scope, ...(lock !== undefined ? { lock } : {}) }); },
    async invoke(act, from) {
      if ("opens" in act) return open(act.opens as Given, act.input);
      await stay.call(act.by as AnyOperation, act.input, { press: pressed(from?.event) });
    },
  };
  return own;
}
