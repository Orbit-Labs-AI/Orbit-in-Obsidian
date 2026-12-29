import { switchModule } from "../../kernel/index.ts";
import type { ModuleState, Name, SettingsStay, TabRow } from "../../contracts/config.ts";
import { component, h, mount, s, SettingRow, state, Switch, toast, type Host, type Language, type Words } from "../../ui/index.ts";
import { aliasesOf, sayName, toWords } from "./sentence.ts";

const off: Name = { zh: "已停用，笔记和记录都还在。", en: "Switched off; its notes and records are still there." }, failed: Name = { zh: "没有启动。", en: "It did not start." };
const UNDO: Words = ["撤销", "Undo"];
/** What stops along with it. */
const along = (all: readonly ModuleState[], { takes }: ModuleState) => all.filter(({ id, fixed, reachable, state }) => takes.includes(id) && !fixed && reachable !== false && state !== "off");
/** The feature that has to come first: this one, or the one it needs that is off. */
function first(all: readonly ModuleState[], one: ModuleState): ModuleState {
  const need = all.find(({ id, state }) => state === "off" && one.needs?.includes(id));
  return need ? first(all, need) : one;
}

export function switchOn(all: readonly ModuleState[], one: ModuleState) {
  const start = first(all, one);
  const name = start === one ? { zh: "启用", en: "Switch it on" } : { zh: `先启用“${start.name.zh}”`, en: `Switch on ${start.name.en} first` };
  return { module: start.id, name };
}

/** What a person can name and do without, in the order of the page. Whatever else can be switched belongs to one of these: the search finds it, and it stands here once it was switched off by itself or has failed. */
export const NAMED = ["task", "calendar", "project", "decision", "review", "comment", "message", "inbox", "metrics", "activity", "alphaino", "diagram", "card", "genui", "split", "history", "forge", "flow"] as const;
const rankOf = ({ id }: ModuleState) => { const at = (NAMED as readonly string[]).indexOf(id); return at < 0 ? NAMED.length : at; };
export const listed = (all: readonly ModuleState[]) => switchable(all)
  .filter(one => rankOf(one) < NAMED.length || one.state === "failed" || one.state === "off" && first(all, one) === one)
  .sort((a, b) => rankOf(a) - rankOf(b));

export function switchOffNotice(one: ModuleState, stopped: readonly ModuleState[]): Words {
  if (!stopped.length) {
    return [`已停用“${one.name.zh}”。笔记和记录都会留着。`, `Switched off ${one.name.en}. Notes and records stay.`];
  }
  const zhMore = stopped.map(({ name }) => name.zh).join("、");
  const enMore = stopped.map(({ name }) => name.en).join(", ");
  return [
    `已停用“${one.name.zh}”（${zhMore} 也已停用）。笔记和记录都会留着。`,
    `Switched off ${one.name.en} (and ${enMore}). Notes and records stay.`,
  ];
}

export const switchable = (all: readonly ModuleState[]) => all.filter(({ fixed, reachable }) => !fixed && reachable !== false);

const FeatureRow = component({
  id: "config-feature",
  name: ["一项功能", "A feature"],
  purpose: ["功能的名称、用途和开关，在右边启用或停用。", "The name of a feature, what it is for, and its switch at the right edge."],
  props: { id: s.text(), stay: s.own<SettingsStay>(), press: s.own<() => Event | null>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { id, stay, press } = ui.props.peek(), all = state<readonly ModuleState[]>([]), on = state(true);
  ui.life.own(stay.modules(next => { all.value = next; on.value = next.find(one => one.id === id)?.state !== "off"; }));
  const turn = async (next: boolean) => {
    const one = all.peek().find(one => one.id === id)!, from = { event: press() };
    const stopped = next ? [] : along(all.peek(), one);
    try {
      await stay.invoke?.({ by: switchModule, input: { module: next ? first(all.peek(), one).id : id, on: next, for: "device" } }, from);
      if (!next) {
        toast(ui.ground, {
          text: switchOffNotice(one, stopped),
          action: {
            label: UNDO,
            onPress: () => stay.invoke?.({ by: switchModule, input: { module: id, on: true, for: "device" } }, { event: press() }),
          },
        });
      }
    } catch (error) {
      on.value = all.peek().find(item => item.id === id)?.state !== "off";
      ui.host.report(error, ui.ground);
    }
  };
  return () => {
    const one = all.value.find(one => one.id === id);
    if (!one) return null;
    const start = first(all.value, one);
    const notes = one.state === "failed"
      ? [{ icon: "circle-alert", text: toWords(one.says ?? failed), tone: "warn" as const }]
      : one.state === "off"
        ? [{ icon: "info", text: toWords(start === one ? off : { zh: `需要“${start.name.zh}”，它已停用。`, en: `Needs ${start.name.en}, which is off.` }) }]
        : [];
    return h(SettingRow, { name: toWords(one.name), what: toWords(one.what), small: true, notes },
      h(Switch, { label: toWords(one.name), on, onChange: next => { void turn(next); } }));
  };
});

function drawFeature(host: Host, stay: SettingsStay, id: string): TabRow["draw"] {
  return into => {
    const place = into as HTMLElement;
    let last: Event | null = null;
    const mounted = mount(host, place, () => h(FeatureRow, { id, stay, press: () => last }));
    mounted.life.on(place, "click", event => { last = event; }, { capture: true });
    return () => { mounted.end(); };
  };
}

/** A row for each feature, so that Obsidian's own search finds it too. */
export const featureRows = (all: readonly ModuleState[], host: Host, stay: SettingsStay, language: Language, kept: (id: string, make: () => TabRow["draw"]) => TabRow["draw"]): readonly TabRow[] => listed(all).map(({ id, name, what }) => ({
  id: `feature:${id}`, name: sayName(name, language), desc: sayName(what, language), aliases: aliasesOf({ name, what }), searchable: true, shown: () => true,
  draw: kept(`feature:${id}`, () => drawFeature(host, stay, id)),
}));
