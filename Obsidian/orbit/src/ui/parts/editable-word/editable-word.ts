import { createElement, createRef } from "preact";
import { component, type Child, type State } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { byKeys, pressing } from "../../press.ts";
import { s } from "../../schema.ts";
import { asWritten, fill, type Words } from "../../words.ts";
import { popover } from "../popover/popover.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

/** What a press does: it lets one choose, it turns a word that has only two values, or it opens a slip with whatever the value needs. */
export type Change = { readonly options: readonly Option[]; readonly value: State<string> } | { readonly turn: () => unknown } | { readonly slip: (close: () => void) => Child };
export type SlipAction = { readonly label: Words; readonly icon?: string; readonly onPress: () => unknown };
/** A value up to this length stays on one line. */
const SHORT = 14;

export const EditableWord = component({
  id: "editable-word",
  name: ["可改词", "Editable word"],
  purpose: ["句子里的一个值，按一下就地修改。平时靠下面那条线认出来；链接没有这条线。", "A value in a sentence that is changed where it stands. The line below it tells it from the words around it; a link has none."],
  props: {
    /** What the value is, such as "Assignee": read aloud before the value, and the name of its slip. */
    name: s.words(),
    /** With options it is the label of the chosen one. Without a value the word says what is missing, on a broken line. */
    value: s.optional(s.words()),
    missing: s.preset(s.words(), ["还没有", "not set"]),
    change: s.own<Change>(),
    /** A sign before the value: a status, a person. */
    sign: s.optional(s.slot()),
    tone: s.preset(s.choice("ink", "crit", "warn", "ai"), "ink"),
    /** Who decided that it cannot be changed here, and where it can be. */
    locked: s.optional(s.words()),
    /** Who is changing it at this moment. */
    changing: s.optional(s.words()),
    /** Who has changed it since it was last read, and what it was. */
    changed: s.optional(s.words()),
    /** What is wrong with it, and what would be right. */
    wrong: s.optional(s.words()),
    /** What this value means, shown at the head of its slip. */
    about: s.optional(s.words()),
    /** Where a change counts, shown at the foot of its slip. */
    counts: s.optional(s.words()),
    /** Contextual note in the slip, such as a team suggestion or restart notice. */
    note: s.optional(s.words()),
    /** Puts the value back to its default, shown as "Use default" in the slip foot. */
    onDefault: s.optional(s.act()),
    /** Optional custom label for the reset action in the slip foot (defaults to "Use default"). */
    defaultLabel: s.optional(s.words()),
    /** Optional contextual action beside the slip note, such as restarting a module. */
    action: s.optional(s.own<SlipAction>()),
  },
  words: { useDefault: ["恢复默认", "Use default"] },
  role: "button",
  keys: [{ press: "Enter", does: ["修改这个值", "Changes the value"] }, { press: " ", does: ["修改这个值", "Changes the value"] }, { press: "Escape", does: ["收起，不修改", "Closes without a change"] }],
  states: {
    rest: ["平时", "At rest"],
    missing: ["还没有值", "No value yet"],
    toned: ["值本身要紧，例如逾期", "The value itself matters, such as an overdue day"],
    locked: ["不能在这里改，并说明原因", "Cannot be changed here, with the reason"],
    changing: ["别人正在改", "Somebody else is changing it"],
    changed: ["刚被别人改过", "Somebody else has just changed it"],
    wrong: ["有误，并说明怎样写", "Wrong, with what would be right"],
    long: ["很长的值随句子换行", "A long value wraps with its sentence"],
    slip: ["浮卡带说明、生效范围与恢复默认", "Popover with explanation, where it applies, and Use default"],
  },
}, ui => {
  const word = createRef<HTMLElement>();
  let told = false;
  const runAndClose = (run: () => unknown, close: () => void) => {
    const work = run();
    if (typeof (work as PromiseLike<unknown> | null)?.then === "function") return Promise.resolve(work).then(result => { if (result !== false) close(); });
    if (work !== false) close();
    return undefined;
  };
  /** What stands on the slip. It follows what holds now, so nothing can be chosen that was locked, blocked or taken away since it opened. */
  const choices = (close: () => void): Child => {
    const { change, name, locked, about, counts, note, onDefault, defaultLabel, action } = ui.props.value;
    if (locked) return createElement("p", { ...ui.at("reason"), role: "alert", tabIndex: -1, ref: (reason: HTMLElement | null) => reason?.focus({ preventScroll: true }) }, ui.say(locked));
    if ("turn" in change) return null;
    const body = "slip" in change ? change.slip(close) : createElement(Segmented, { label: name, along: "column", ...change, onPick: close });
    if (!about && !counts && !note && !onDefault && !action) return body;
    return createElement("div", ui.at("slip"),
      about && createElement("p", ui.at("about"), ui.say(about)),
      body,
      (note || action) && createElement("div", ui.at("notice"),
        note && createElement("p", ui.at("note"), ui.say(note)),
        action && createElement(UnfoldingAction, { icon: action.icon ?? "refresh-cw", label: action.label, words: "shown", onPress: () => runAndClose(action.onPress, close) })),
      (counts || onDefault) && createElement("div", { ...ui.at("foot"), "data-decides": "" },
        createElement("span", ui.at("counts"), counts ? ui.say(counts) : null),
        onDefault && createElement(UnfoldingAction, { icon: "undo-2", label: defaultLabel ?? ui.words("useDefault"), words: "shown", onPress: () => runAndClose(onDefault, close) })));
  };
  const { busy, open, press, popup } = pressing(ui, () => {
    const { change, name, locked } = ui.props.peek();
    return { blocked: locked, onPress: "turn" in change ? change.turn : popover({ title: name, head: "heard", draw: choices }) };
  });
  ui.drawn(() => {
    if (told || !word.current) return;
    told = true;
    hint(ui.ground, ui.life, word.current, { text: () => { const { locked, wrong, changing, changed } = ui.props.peek(), more = locked ?? wrong ?? changing ?? changed; return more && !open.peek() ? ui.say(more) : null; } });
  });
  return ({ name, value: given, missing, change, sign, tone, locked, changing, changed, wrong }) => {
    const rawOpt = "options" in change ? change.value.value : "";
    const value = given ?? ("options" in change ? (change.options.find(option => option.id === rawOpt)?.label ?? (rawOpt ? asWritten(rawOpt) : undefined)) : undefined);
    const more = locked ?? wrong ?? changing ?? changed, said = ui.say(value ?? missing), state = locked ? "locked" : wrong ? "wrong" : changing ? "changing" : changed ? "changed" : undefined;
    return createElement("span", {
      ...ui.at(undefined, { missing: !value, tone, state, short: said.length <= SHORT, tiny: said.length < 3 && said.length }),
      ...locked ? {} : popup(), ref: word, role: "button", tabIndex: 0, onClick: press, onKeyDown: byKeys(press),
      "aria-labelledby": `${ui.id("name")} ${ui.id("value")}`, "aria-describedby": more ? ui.id("more") : undefined,
      "aria-disabled": locked ? true : undefined, "aria-busy": busy.value || undefined, "aria-invalid": wrong ? true : undefined,
    },
    createElement("span", { class: "orbit", id: ui.id("name"), hidden: true }, ui.say(fill(["{name}：", "{name}:"], { name }))),
    locked && createElement("span", ui.at("sign"), createElement(Icon, { name: "lock" })),
    sign && createElement("span", ui.at("sign"), sign),
    createElement("span", { class: "orbit", id: ui.id("value") }, said),
    changing && createElement("span", ui.at("sign", { after: true }), createElement(Icon, { name: "pencil" })),
    more && createElement("span", { class: "orbit", id: ui.id("more"), hidden: true }, ui.say(more)));
  };
});
