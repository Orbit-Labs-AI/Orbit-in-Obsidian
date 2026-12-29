import { createElement, createRef } from "preact";
import { component, type Child } from "../component.ts";
import { Icon } from "../icon.ts";
import { PlainField } from "../parts/plain-field/plain-field.ts";
import { UnfoldingAction } from "../parts/unfolding-action/unfolding-action.ts";
import type { Keep } from "../draft.ts";
import { Writer } from "../writer.ts";
import { composing } from "../layers.ts";
import type { From } from "../press.ts";
import { s } from "../schema.ts";
import { fill, type Words } from "../words.ts";

export const SettingIntro = component({
  id: "setting-intro",
  name: ["设置页说明", "Settings intro"],
  purpose: ["设置页顶部的单行说明文字。", "One-line introduction at the top of a settings page."],
  props: {
    text: s.words(),
    /** The sentence for which the page or dialog is there: it stands out in weight. */
    lead: s.preset(s.flag(), false),
  },
  words: {},
  role: "paragraph",
  keys: [],
  states: { rest: ["平时", "At rest"], lead: ["一页的主句，字重更强", "The sentence of a page, emphasized"] },
}, ui => ({ text, lead }) => createElement("p", ui.at(undefined, { lead }), ui.say(text)));

type RowNote = { readonly icon: string; readonly text: Words; readonly tone?: "warn" | undefined; readonly act?: { readonly label: Words; readonly icon?: string; readonly onPress: (from: From) => unknown } | undefined };
/** How every setting stands, whoever draws it: its name and the full explanation at the left, its control at the right in one column with all others. */
export const SettingRow = component({
  id: "setting-row",
  name: ["设置行", "Settings row"],
  purpose: ["一项设置：左边是名称和完整说明，右边是控件，所有控件对齐在同一列；放不下的控件排在说明下面。", "One setting: its name and full explanation at the left, its control at the right in one column with all others; what needs the whole width stands below the text."],
  props: {
    name: s.words(),
    what: s.optional(s.words()),
    /** Whether the control needs the whole width, such as a list. */
    wide: s.preset(s.flag(), false),
    /** A switch keeps its place at the right where everything else goes below the text. */
    small: s.preset(s.flag(), false),
    /** Takes a changed value back; quietly beside the name. */
    back: s.optional(s.own<{ readonly label: Words; readonly onPress: (from: From) => unknown }>()),
    lock: s.optional(s.own<{ readonly label: Words; readonly onPress: (from: From) => unknown }>()),
    /** What else has to be said about it now: who set it, that it needs a restart, what somebody else has just changed. */
    notes: s.preset(s.own<readonly RowNote[]>(), []),
    children: s.optional(s.slot()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"], changed: ["改过，可以恢复默认", "Changed, with the way back"], noted: ["由别人定下，或重启后生效", "Set by somebody else, or waiting for a restart"], wide: ["控件占满一行", "The control has a line of its own"] },
}, ui => ({ name, what, wide, small, back, lock, notes, children }) => createElement("div", { ...ui.at(undefined, { wide, small }), role: "group", "aria-labelledby": ui.id("name"), "aria-describedby": what ? ui.id("what") : undefined },
  createElement("div", ui.at("text"),
    createElement("div", ui.at("head"),
      createElement("span", { ...ui.at("name"), id: ui.id("name") }, ui.say(name)),
      back && createElement(UnfoldingAction, { icon: "undo-2", label: back.label, toward: "end", onPress: back.onPress }),
      lock && createElement(UnfoldingAction, { icon: "lock-open", label: lock.label, toward: "end", onPress: lock.onPress })),
    what && createElement("p", { ...ui.at("what"), id: ui.id("what") }, ui.say(what)),
    notes.map(({ icon, text, tone, act }, index) => createElement("div", { ...ui.at("note", { tone }), key: index },
      createElement(Icon, { name: icon }), createElement("span", ui.at("said"), ui.say(text)),
      act && createElement(UnfoldingAction, { icon: act.icon ?? "chevron-right", label: act.label, words: "shown", onPress: act.onPress })))),
  children && createElement("div", ui.at("control"), children)));

export const SettingTodoRow = component({
  id: "setting-todo",
  name: ["设置待办提示", "Settings to-do"],
  purpose: ["设置页顶部需要处理的一件事。", "One thing to do at the top of a settings page."],
  props: {
    says: s.words(),
    /** The ways out, the best one first. */
    actions: s.preset(s.own<readonly { readonly label: Words; readonly onPress: (from: From) => unknown }[]>(), []),
  },
  words: {},
  role: "status",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ says, actions }) =>
  createElement("div", ui.at(),
    createElement("span", ui.at("icon"), createElement(Icon, { name: "circle-alert" })),
    createElement("div", ui.at("body"),
      createElement("p", ui.at("text"), ui.say(says)),
      actions.length > 0 && createElement("div", ui.at("act"),
        actions.map((action, key) => createElement(UnfoldingAction, { key, icon: "chevron-right", words: "shown", ...action }))))));

export const SettingItemRow = component({
  id: "setting-item",
  name: ["设置条目行", "Settings item"],
  purpose: ["设置页里的设备、账号、规则等条目；操作放不下时移到文字下面。", "One item on a settings page, such as a device, account, or folder rule. What can be done goes below the words where it does not fit beside them."],
  props: {
    /** What it is about, as `data-id`: the view finds the row by it and can put the focus on it. */
    id: s.optional(s.text()),
    icon: s.optional(s.icon()),
    name: s.words(),
    beside: s.optional(s.words()),
    waits: s.preset(s.flag(), false),
    /** What somebody compares with another screen, large enough to be read from there. */
    code: s.optional(s.text()),
    /** Sentences below it, such as what is still to be done. */
    notes: s.preset(s.own<readonly Words[]>(), []),
    children: s.optional(s.slot()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ id, icon, name, beside, waits, code, notes, children }) =>
  createElement("div", { ...ui.at(undefined, { waits, id }), role: "group", "aria-labelledby": ui.id("name"), tabIndex: id === undefined ? undefined : -1 },
    icon && createElement("span", ui.at("icon"), createElement(Icon, { name: icon })),
    createElement("div", ui.at("body"),
      createElement("div", ui.at("main"),
        createElement("span", { ...ui.at("name"), id: ui.id("name") }, ui.say(name)),
        beside && createElement("span", ui.at("beside", { waits }), ui.say(beside))),
      children && createElement("div", ui.at("acts"), children),
      code && createElement("p", ui.at("code"), code),
      notes.map((note, index) => createElement("p", { ...ui.at("note"), key: index }, ui.say(note))))));

export const SettingGroup = component({
  id: "setting-group",
  name: ["设置分组", "Settings group"],
  purpose: ["同一类的几行放在一个名字下面，不加框，也不折叠。", "Rows of one kind below their name, without a frame and never folded."],
  props: { name: s.words(), children: s.optional(s.slot()) },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ name, children }) => createElement("section", { ...ui.at(), "aria-labelledby": ui.id("name") }, createElement("h3", { ...ui.at("name"), id: ui.id("name") }, ui.say(name)), children));

export const SettingListEditor = component({
  id: "setting-list-editor",
  name: ["设置列表编辑", "Settings list editor"],
  purpose: ["在可改词浮卡里增删文字条目。", "Adds and removes text entries inside an Editable word slip."],
  props: {
    label: s.words(),
    items: s.own<readonly string[]>(),
    max: s.preset(s.number({ min: 1 }), 100),
    /** The most characters that one entry may have. */
    length: s.preset(s.number({ min: 1 }), 200),
    /** The new entry. It belongs to the list and not to its slip, so that an entry which was refused is there when the slip opens again. */
    entry: s.bound(s.text()),
    keep: s.optional(s.own<Keep>()),
    locked: s.optional(s.words()),
    /** Answers whether it was taken. */
    onAdd: s.own<(entry: string) => Promise<boolean>>(),
    onRemove: s.act<[at: number]>(),
  },
  words: {
    remove: ["移除 {entry}", "Remove {entry}"],
    add: ["添加", "Add"],
    empty: ["目前没有条目。", "No entries yet."],
    entry: ["新条目", "New entry"],
    known: ["列表里已经有这一条。", "The list has this entry already."],
    long: ["最多 {length} 个字符，现在有 {now} 个。", "At most {length} characters. This has {now}."],
    full: ["最多 {max} 条，请先移除一条。", "At most {max} entries. Remove one first."],
  },
  role: "group",
  keys: [{ press: "Enter", does: ["添加这一条，可以接着写下一条", "Adds the entry; the next can follow"] }],
  states: { rest: ["平时，焦点在新条目上", "At rest, with the focus on a new entry"], full: ["已满，不能再添加", "Full, nothing more can be added"] },
}, ui => {
  const box = createRef<HTMLDivElement>();
  const field = () => box.current?.querySelector<HTMLElement>("[data-first]");
  const check = (raw: string): Words | undefined => {
    const { items, length } = ui.props.peek(), entry = raw.trim();
    if (items.includes(entry)) return ui.words("known");
    return entry.length > length ? fill(ui.words("long"), { length, now: entry.length }) : undefined;
  };
  const add = async (raw: string) => {
    const entry = raw.trim();
    if (entry && !await ui.props.peek().onAdd(entry)) throw new Error("The entry was not taken");
  };
  const remove = (at: number) => {
    ui.props.peek().onRemove(at);
    (ui.host.hands.peek().keyboard === "screen" ? box.current : field())?.focus({ preventScroll: true });
  };
  return ({ label, items, max, entry, keep, locked }) => {
    const full = items.length >= max;
    return createElement("div", { ...ui.at(), ref: box, tabIndex: -1 },
      !locked && createElement("div", ui.at("add"),
        createElement(PlainField, {
          label,
          value: entry,
          ...keep && { keep },
          kind: "words",
          place: "settings",
          placeholder: ui.words("entry"),
          first: true,
          clears: true,
          validate: check,
          ...full ? { locked: fill(ui.words("full"), { max }) } : {},
          onCommit: add,
        }),
        !full && createElement(UnfoldingAction, {
          icon: "plus",
          label: ui.words("add"),
          words: "shown",
          onPress: ({ event }) => { Writer.submit(entry, event); field()?.focus(); },
        })),
      items.length === 0
        ? createElement("p", ui.at("empty"), ui.say("empty"))
        : createElement("ul", ui.at("items"),
            items.map((entry, index) => createElement("li", { ...ui.at("entry"), key: `${index}:${entry}` },
              createElement("span", ui.at("text"), entry),
              !locked && createElement(UnfoldingAction, {
                icon: "x",
                label: fill(ui.words("remove"), { entry }),
                words: "icon",
                onPress: () => remove(index),
              })))));
  };
});

export const SettingSheet = component({
  id: "setting-sheet",
  name: ["设置句子页", "Settings sheet"],
  purpose: ["在弹窗里排几句设置，末尾一个按钮，左边可以有安静的退路。", "A few sentences of settings in a dialog, with one button at the end and room for a quiet way beside it."],
  props: { act: s.own<Child>(), beside: s.optional(s.slot()), children: s.optional(s.slot()) },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ act, beside, children }) => createElement("div", ui.at(), children,
  createElement("div", ui.at("act"), beside, createElement("div", ui.at("main"), act))));

const RESULTS = ".orbit-setting-find-results :is(button, [role=button], a, input):not([disabled])";
export const SettingFind = component({
  id: "setting-find",
  name: ["查找设置", "Settings search"],
  purpose: ["设置首页上方的查找框，结果就在下面，可以直接改。", "The search above the list of settings pages; its results stand below it and can be changed there."],
  props: { value: s.bound(s.text()), label: s.words(), placeholder: s.words(), children: s.optional(s.slot()) },
  words: { clear: ["清除", "Clear"] },
  role: "search",
  keys: [{ press: "ArrowDown", does: ["到第一个结果", "Goes to the first result"] }],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const place = createRef<HTMLElement>(), field = createRef<HTMLInputElement>();
  const down = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" || composing(event)) return;
    const found = place.current?.querySelector<HTMLElement>(RESULTS);
    if (!found) return;
    event.preventDefault();
    found.focus();
  };
  return ({ value, label, placeholder, children }) => createElement("div", { ...ui.at(), ref: place, role: "search" },
    createElement("div", { ...ui.at("line"), onKeyDown: down },
      createElement("label", ui.at("field"),
        createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
        createElement(Icon, { name: "search" }),
        createElement("input", { ...ui.at("input"), ref: field, type: "search", spellcheck: false, autocomplete: "off", value: value.value, placeholder: ui.say(placeholder), "aria-labelledby": ui.id("label"), onInput: (event: Event) => { value.value = (event.currentTarget as HTMLInputElement).value; } })),
      value.value !== "" && createElement(UnfoldingAction, { icon: "x", label: ui.words("clear"), words: "icon", onPress: () => { value.value = ""; field.current?.focus(); } })),
    createElement("div", { ...ui.at("results"), "aria-live": "polite" }, children));
});

export const SettingFound = component({
  id: "setting-found",
  name: ["查找结果", "Search result"],
  purpose: ["一组查找结果，上面是它所在的页面。", "Results that belong together, below the page they are on."],
  props: { where: s.optional(s.words()), onOpen: s.optional(s.act()), note: s.optional(s.words()), children: s.optional(s.slot()) },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ where, onOpen, note, children }) => createElement("section", ui.at(),
  where && (onOpen ? createElement(UnfoldingAction, { icon: "chevron-right", label: where, words: "shown", onPress: onOpen }) : createElement("p", ui.at("where"), ui.say(where))),
  children,
  note && createElement("p", ui.at("note"), ui.say(note))));

export const SettingCause = component({
  id: "setting-cause",
  name: ["问题的原因", "Cause of a complaint"],
  purpose: ["一句话说出问题的原因，给一个解决的按钮，下面列出看过而没有问题的地方。", "Says in one sentence what causes a complaint, with one button that helps; below stands what was looked at and is fine."],
  props: { title: s.words(), says: s.words(), act: s.optional(s.own<Child>()), fine: s.own<readonly Words[]>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ title, says, act, fine }) => createElement("section", ui.at(),
  createElement("h3", ui.at("title"), ui.say(title)),
  createElement("p", ui.at("says"), ui.say(says)),
  act && createElement("div", ui.at("act"), act),
  fine.length > 0 && createElement("ul", ui.at("fine"), fine.map((one, index) => createElement("li", { ...ui.at("looked"), key: index }, createElement(Icon, { name: "check" }), createElement("span", null, ui.say(one)))))));
