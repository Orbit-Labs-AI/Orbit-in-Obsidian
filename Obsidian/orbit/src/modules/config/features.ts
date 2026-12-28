import { switchModule, type Contract, type Lines, type ModuleState, type Screen, type Stay } from "../../kernel/index.ts";
import { switchOff } from "../../contracts/config.ts";
import { Button, component, h, mount, s, SettingIntro, state } from "../../ui/index.ts";
import { joined } from "./stay.ts";

const word = {
  off: { zh: "已停用，笔记和记录都还在", en: "Off; its notes and records are still there" },
  failed: { zh: "没有启动", en: "It did not start" },
  on: { zh: "启用", en: "Switch on" },
  stop: { zh: "停用", en: "Switch off" },
};
const names = (all: readonly ModuleState[], ids: readonly string[]) => all.filter(({ of, state }) => ids.includes(of.id) && of.name && state !== "off").map(({ of }) => of.name!);

/** The feature that has to come first: this one, or the one it needs that is off. */
const first = (all: readonly ModuleState[], of: Contract): Contract => {
  const need = of.needs?.find(({ id }) => all.some(one => one.of.id === id && one.state === "off"));
  return need ? first(all, need) : of;
};

/** What somebody would miss: the modules that have a name and can be switched off. */
export const featureLines: Lines = (stay, show) => stay.modules(all => show(all.filter(({ of }) => of.name && !of.fixed).map(({ of, state, says, takes }) => {
  const on = state === "off", start = on ? first(all, of) : of, input = { module: start.id }, { zh, en } = start.name ?? { zh: start.id, en: start.id };
  return {
    kind: "item" as const, id: of.id, name: of.name!, 
    ...start !== of ? { beside: { zh: `需要“${zh}”，它已停用`, en: `Needs ${en}, which is off` } } : on ? { beside: word.off } : state === "failed" ? { waits: true as const, beside: says ?? word.failed } : of.what ? { beside: of.what } : {},
    acts: [!on && names(all, takes).length > 0
      ? { opens: switchOff, input, name: word.stop, icon: "power" }
      : { by: switchModule, input: { ...input, on, for: "device" }, name: on ? word.on : word.stop, icon: "power" }],
  };
})));

const SwitchOff = component({
  id: "config-switch-off",
  name: ["停用功能", "Switch off a feature"],
  purpose: ["停用一项功能之前，说清会一起停用什么。", "Names what stops along with a feature before it is switched off."],
  props: { screen: s.own<Screen>(), stay: s.own<Stay>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { screen, stay } = ui.props.peek(), { module } = screen.input as { module: string }, all = state<readonly ModuleState[]>([]);
  ui.life.own(stay.modules(next => { all.value = next; }));
  return () => {
    const one = all.value.find(({ of }) => of.id === module);
    if (!one) return null;
    const { zh, en } = one.of.name ?? { zh: module, en: module }, more = joined(names(all.value, one.takes));
    return [
      h(SettingIntro, { text: [`“${zh}”停用后，${more.zh} 也会一起停用。笔记和记录都会留着。`, `Without ${en}, these stop too: ${more.en}. Notes and records stay.`] }),
      h(Button, { label: [word.stop.zh, word.stop.en], tone: "main", onPress: async from => {
        await stay.call(switchModule, { module, on: false, for: "device" }, { press: screen.pressed(from.event) });
        screen.close();
      } }),
    ];
  };
});

export const drawSwitchOff = (screen: Screen, stay: Stay) => { mount(screen, stay, () => h(SwitchOff, { screen, stay })); };
