import { switchModule, type Screen, type Stay } from "../../kernel/index.ts";
import { switchOff, type ModuleState, type Name, type SettingsStay, type TabRow } from "../../contracts/config.ts";
import { Button, component, h, mount, s, SettingIntro, SettingRow, SettingSheet, state, Switch, type Host, type Language } from "../../ui/index.ts";
import { aliasesOf, sayName, toWords } from "./sentence.ts";

const off: Name = { zh: "已停用，笔记和记录都还在。", en: "Switched off; its notes and records are still there." }, failed: Name = { zh: "没有启动。", en: "It did not start." };
const nameOf = (all: readonly ModuleState[], id: string) => all.find(one => one.id === id)?.name ?? { zh: id, en: id };
/** What stops along with it. */
const along = (all: readonly ModuleState[], { takes }: ModuleState) => all.filter(({ id, fixed, state }) => takes.includes(id) && !fixed && state !== "off");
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

export const switchable = (all: readonly ModuleState[]) => all.filter(({ fixed }) => !fixed);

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
    try {
      if (!next && along(all.peek(), one).length) {
        await stay.invoke?.({ opens: switchOff, input: { module: id } }, from);
        on.value = true;
      } else await stay.invoke?.({ by: switchModule, input: { module: next ? first(all.peek(), one).id : id, on: next, for: "device" } }, from);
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

const SwitchOff = component({
  id: "config-switch-off",
  name: ["停用功能", "Switch off a feature"],
  purpose: ["停用一项功能之前，说清会一起停用什么。", "Names what stops along with a feature before it is switched off."],
  props: { screen: s.own<Screen>(), stay: s.own<Stay>(), settings: s.own<SettingsStay>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, stay, settings } = ui.props.peek(), { module } = screen.input as { module: string }, all = state<readonly ModuleState[]>([]);
  ui.life.own(settings.modules(next => { all.value = next; }));
  return () => {
    const one = all.value.find(({ id }) => id === module);
    if (!one) return null;
    const { zh, en } = nameOf(all.value, module), names = along(all.value, one).map(({ name }) => name), more = { zh: names.map(one => one.zh).join("、"), en: names.map(one => one.en).join(", ") };
    return h(SettingSheet, {
      act: h(Button, { label: ["停用", "Switch off"], tone: "main", onPress: async from => {
        await stay.call(switchModule, { module, on: false, for: "device" }, { press: screen.pressed(from.event) });
        screen.close();
      } }),
    }, h(SettingIntro, { text: [`“${zh}”停用后，${more.zh} 也会一起停用。笔记和记录都会留着。`, `Without ${en}, these stop too: ${more.en}. Notes and records stay.`] }));
  };
});

export const drawSwitchOff = (settings: SettingsStay) => (screen: Screen, stay: Stay) => { mount(screen, stay, () => h(SwitchOff, { screen, stay, settings })); };
