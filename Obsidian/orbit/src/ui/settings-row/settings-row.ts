import { createElement } from "preact";
import { component, state, type Child } from "../component.ts";
import { Icon } from "../icon.ts";
import { PlainField } from "../parts/plain-field/plain-field.ts";
import { UnfoldingAction } from "../parts/unfolding-action/unfolding-action.ts";
import type { From } from "../press.ts";
import { s } from "../schema.ts";
import { asWritten, type Words } from "../words.ts";

export const SettingIntro = component({
  id: "setting-intro",
  name: ["设置页说明", "Settings intro"],
  purpose: ["设置页顶部的单行说明文字。", "One-line introduction at the top of a settings page."],
  props: {
    text: s.words(),
  },
  words: {},
  role: "paragraph",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ text }) => createElement("p", ui.at(), ui.say(text)));

export const SettingRow = component({
  id: "setting-line",
  name: ["设置键值行", "Settings line"],
  purpose: ["设置页“行”分组里的短名称与可改值。", "Short label and editable value in a lines group of a settings page."],
  props: {
    label: s.words(),
    children: s.optional(s.slot()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ label, children }) =>
  createElement("div", ui.at(),
    createElement("span", ui.at("label"), ui.say(label)),
    createElement("div", ui.at("value"), children)));

export const SettingTodoRow = component({
  id: "setting-todo",
  name: ["设置待办提示", "Settings to-do"],
  purpose: ["设置页顶部需要处理的一件事。", "One thing to do at the top of a settings page."],
  props: {
    says: s.words(),
    actionLabel: s.optional(s.words()),
    onAction: s.optional(s.act<[from: From]>()),
  },
  words: {},
  role: "status",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ says, actionLabel, onAction }) =>
  createElement("div", ui.at(),
    createElement("span", ui.at("icon"), createElement(Icon, { name: "circle-alert" })),
    createElement("div", ui.at("body"),
      createElement("p", ui.at("text"), ui.say(says)),
      actionLabel && onAction && createElement("div", ui.at("act"),
        createElement(UnfoldingAction, { icon: "chevron-right", label: actionLabel, words: "shown", onPress: onAction })))));

export const SettingItemRow = component({
  id: "setting-item",
  name: ["设置条目行", "Settings item"],
  purpose: ["设置页里的设备、账号、规则等条目。", "One item on a settings page, such as a device, account, or folder rule."],
  props: {
    icon: s.optional(s.icon()),
    name: s.words(),
    beside: s.optional(s.words()),
    waits: s.preset(s.flag(), false),
    children: s.optional(s.slot()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ icon, name, beside, waits, children }) =>
  createElement("div", ui.at(undefined, { waits }),
    icon && createElement("span", ui.at("icon"), createElement(Icon, { name: icon })),
    createElement("div", ui.at("main"),
      createElement("span", ui.at("name"), ui.say(name)),
      beside && createElement("span", ui.at("beside", { waits }), ui.say(beside))),
    children && createElement("div", ui.at("acts"), children)));

export const SettingListEditor = component({
  id: "setting-list-editor",
  name: ["设置列表编辑", "Settings list editor"],
  purpose: ["在可改词浮卡里增删文字条目。", "Adds and removes text entries inside an Editable word slip."],
  props: {
    label: s.words(),
    items: s.own<readonly string[]>(),
    max: s.preset(s.number({ min: 1 }), 100),
    placeholder: s.optional(s.words()),
    onChange: s.act<[next: readonly string[]]>(),
  },
  words: {
    remove: ["移除", "Remove"],
    add: ["添加", "Add"],
    empty: ["目前没有条目。", "No entries yet."],
    entry: ["新条目", "New entry"],
  },
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const draft = state("");
  const addEntry = () => {
    const { items, max, onChange } = ui.props.peek();
    const trimmed = draft.peek().trim();
    if (!trimmed || items.length >= max || items.includes(trimmed)) return;
    draft.value = "";
    onChange([...items, trimmed]);
  };
  return ({ label, items, max, placeholder, onChange }) =>
    createElement("div", ui.at(),
      items.length === 0
        ? createElement("p", ui.at("empty"), ui.say("empty"))
        : createElement("ul", ui.at("items"),
            items.map((entry, index) => createElement("li", { ...ui.at("entry"), key: `${index}:${entry}` },
              createElement("span", ui.at("text"), entry),
              createElement(UnfoldingAction, {
                icon: "x",
                label: [`${ui.say("remove")} ${entry}`, `${ui.say("remove")} ${entry}`] as Words,
                words: "icon",
                onPress: () => onChange(items.filter((_, i) => i !== index)),
              })))),
      items.length < max && createElement("div", ui.at("add"),
        createElement(PlainField, {
          label,
          value: draft,
          kind: "literal",
          place: "cell",
          placeholder: placeholder ?? asWritten(ui.say("entry")),
          onCommit: () => addEntry(),
        }),
        createElement(UnfoldingAction, {
          icon: "plus",
          label: ui.words("add"),
          words: "shown",
          onPress: addEntry,
        })));
});

export const SettingSheet = component({
  id: "setting-sheet",
  name: ["设置句子页", "Settings sheet"],
  purpose: ["在弹窗里排几句设置，末尾一个按钮。", "A few sentences of settings in a dialog, with one button at the end."],
  props: { act: s.own<Child>(), children: s.optional(s.slot()) },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ act, children }) => createElement("div", ui.at(), children, createElement("div", ui.at("act"), act)));
