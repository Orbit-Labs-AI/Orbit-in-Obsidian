import { createElement, createRef } from "preact";
import { component, state } from "../component.ts";
import { hint, isCut } from "../hint.ts";
import { Icon } from "../icon.ts";
import { menu } from "../parts/menu/menu.ts";
import type { Option } from "../parts/segmented/segmented.ts";
import { Switch } from "../parts/switch/switch.ts";
import { pressing } from "../press.ts";
import { s } from "../schema.ts";
import type { Words } from "../words.ts";

/** More than fits side by side: the control shows what is chosen, and a menu has the rest. */
export const SettingSelect = component({
  id: "setting-select",
  name: ["设置的下拉选择", "Settings menu"],
  purpose: ["选项多于三个或名称较长时使用：控件显示当前选项，按下后在菜单里选。", "For more than three options, or long names: the control shows what is chosen, and a press opens the menu."],
  props: {
    label: s.words(),
    value: s.bound(s.text()),
    options: s.own<readonly Option[]>(),
    locked: s.optional(s.words()),
    onPick: s.act<[id: string]>(),
  },
  words: {},
  role: "button",
  keys: [{ press: "ArrowDown", does: ["打开菜单", "Opens the menu"] }],
  states: { rest: ["平时", "At rest"], locked: ["由别人定下，不能改", "Set by somebody else"] },
}, ui => {
  const lines = () => {
    const { options, value, onPick } = ui.props.peek();
    return options.map(({ id, label, note, blocked }, order) => ({
      id, label, order, ...note && { note }, ...blocked && { blocked }, checked: id === value.value,
      onPress: () => { onPick(id); },
    }));
  };
  const press = pressing(ui, () => { const { label, locked } = ui.props.peek(); return { onPress: menu(lines(), { label }), blocked: locked }; });
  return ({ label, value, options, locked }) => {
    const now = options.find(({ id }) => id === value.value)?.label ?? [value.value, value.value] as Words;
    return createElement("button", {
      ...ui.at(undefined, { locked: Boolean(locked) }), type: "button", ...press.popup(),
      "aria-disabled": locked ? true : undefined, "aria-labelledby": `${ui.id("label")} ${ui.id("now")}`, onClick: press.press,
    },
    createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
    createElement("span", { ...ui.at("now"), id: ui.id("now") }, ui.say(now)),
    createElement(Icon, { name: "chevron-down" }));
  };
});

/** Whether two or three options stand side by side in the column of the controls, so that nobody has to open a menu for them. */
export const fitBeside = (options: readonly Option[]): boolean => options.length < 4 && [0, 1].every(tongue =>
  options.every(({ label }) => [...label[tongue]!].reduce((wide, sign) => wide + (sign > "\u2e7f" ? 14 : 7.8), 0) <= 200 / options.length - 18));

/** What a page of the settings governs. */
export const SettingHead = component({
  id: "setting-head",
  name: ["设置页的标题", "Head of a settings page"],
  purpose: ["一页设置的标题，和说明这一页管什么的两句话。", "The title of a settings page, and two sentences on what it governs."],
  props: { title: s.words(), lead: s.optional(s.words()) },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ title, lead }) => createElement("div", ui.at(),
  createElement("h2", ui.at("title"), ui.say(title)),
  lead && createElement("p", ui.at("lead"), ui.say(lead))));

/** The heading of one of several parts inside a box. */
export const SettingPart = component({
  id: "setting-part",
  name: ["框内的小标题", "Heading inside a box"],
  purpose: ["一个框里有几部分时，每部分上方的标题，右边写明对谁生效。", "Where a box has several parts, the heading of each, with whom it counts for at the right."],
  props: { title: s.words(), says: s.optional(s.words()), scope: s.optional(s.words()) },
  words: {},
  role: "heading",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ title, says, scope }) => createElement("div", ui.at(),
  createElement("h3", ui.at("title"), ui.say(title)),
  scope && createElement("span", ui.at("scope"), ui.say(scope)),
  says && createElement("p", ui.at("says"), ui.say(says))));

/** One line of such a list. What is stored decides about its switch, also when it changes elsewhere. */
const SettingSwitch = component({
  id: "setting-switch",
  name: ["一项开关", "Switch for one thing"],
  purpose: ["列表里的一项：左边名称，右边开关。", "One thing of a list: its name at the left, its switch at the right."],
  props: { name: s.words(), on: s.flag(), locked: s.optional(s.words()), onTurn: s.own<(on: boolean) => unknown>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const side = state(ui.props.peek().on);
  return ({ name, on, locked, onTurn }) => {
    if (side.peek() !== on) side.value = on;
    return createElement(Switch, { label: name, on: side, ...locked && { locked }, onChange: onTurn });
  };
});

/** A list of what exists, each with its switch: nobody has to know a name to write it down. */
export const SettingSwitches = component({
  id: "setting-switches",
  name: ["逐项开关", "Switches for what exists"],
  purpose: ["列出已有的每一项，各带一个开关，不用自己填写名称。", "Lists each thing that exists with a switch of its own, so that nobody has to type a name."],
  props: {
    items: s.own<readonly { readonly id: string; readonly name: Words; readonly on: boolean }[]>(),
    locked: s.optional(s.words()),
    onTurn: s.own<(id: string, on: boolean) => unknown>(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"], locked: ["由别人定下，不能改", "Set by somebody else"] },
}, ui => ({ items, locked, onTurn }) => createElement("div", ui.at(),
  items.map(({ id, name, on }) => createElement(SettingSwitch, { key: id, name, on, ...locked && { locked }, onTurn: next => onTurn(id, next) }))));

/** What is rarely needed stands at the end of the page behind one line. The groups after it are shown by its state alone, so that Obsidian's own search still finds what stands there. */
export const SettingFold = component({
  id: "setting-fold",
  name: ["高级设置的折叠", "Fold for advanced settings"],
  purpose: ["页尾的一行，展开很少用到的设置，并说明其中改过几项。", "One line at the end of a page that opens what is rarely needed, and says how much of it was changed."],
  props: { open: s.bound(s.flag()), label: s.words(), says: s.optional(s.words()), beside: s.optional(s.words()) },
  words: {},
  role: "button",
  keys: [],
  states: { rest: ["收起", "Closed"], open: ["展开", "Open"] },
}, ui => ({ open, label, says, beside }) => createElement("button", { ...ui.at(), type: "button", "aria-expanded": open.value, onClick: () => { open.value = !open.peek(); } },
  createElement(Icon, { name: "chevron-right" }),
  createElement("span", ui.at("words"), createElement("span", ui.at("label"), ui.say(label)), says && createElement("span", ui.at("says"), ui.say(says))),
  beside && createElement("span", ui.at("beside"), ui.say(beside))));

const SIGNS = { good: "circle-check", warn: "circle-alert", busy: "refresh-cw", off: "circle-dashed" } as const;
/** How many of its last signs a long place keeps whole. */
const PLACE_END = 24;
/** How it stands with what the page is about, with the act that runs or mends it. */
export const SettingState = component({
  id: "setting-state",
  name: ["设置页的状态", "State on a settings page"],
  purpose: ["一页设置所管的事现在怎样：是否连接、上次同步、正在使用的账号，右边是处理它的按钮。", "How it stands with what a page governs: connected or not, the last sync, the account in use, with the button that deals with it."],
  props: {
    tone: s.choice("good", "warn", "busy", "off"), name: s.words(), says: s.optional(s.words()),
    /** Where it lies, such as an address or a folder: one line that gives way in its middle; pointing at it shows all of it. */
    place: s.optional(s.text()),
    children: s.optional(s.slot()),
  },
  words: {},
  role: "status",
  keys: [],
  states: { good: ["正常", "Fine"], warn: ["需要处理", "Needs somebody"], busy: ["正在进行", "Under way"], off: ["没有启用", "Not in use"] },
}, ui => {
  const line = createRef<HTMLElement>();
  let told: HTMLElement | null = null;
  ui.drawn(() => {
    if (!line.current || told === line.current) return;
    told = line.current;
    hint(ui.ground, ui.life, told, { text: ({ firstElementChild }) => isCut(firstElementChild as HTMLElement) ? ui.props.peek().place ?? null : null });
  });
  return ({ tone, name, says, place, children }) => {
    const end = place ? Math.max(Math.ceil(place.length / 2), place.length - PLACE_END) : 0;
    return createElement("div", { ...ui.at(undefined, { tone }), role: "status" },
      createElement("div", ui.at("words"),
        createElement("p", ui.at("name"), createElement("span", null, ui.say(name)), createElement("span", ui.at("sign"), createElement(Icon, { name: SIGNS[tone] }))),
        place && createElement("p", { ...ui.at("says", { place: true }), ref: line }, createElement("span", ui.at("start"), place.slice(0, end)), createElement("span", null, place.slice(end))),
        says && createElement("p", ui.at("says"), ui.say(says))),
      children && createElement("div", ui.at("acts"), children));
  };
});
