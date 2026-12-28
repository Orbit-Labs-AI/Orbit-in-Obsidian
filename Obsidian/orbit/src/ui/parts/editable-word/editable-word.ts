import { createElement, createRef } from "preact";
import { component, state, type Child, type State } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { openLayer, type Layer } from "../../layers.ts";
import { byKeys, pressing } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill } from "../../words.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";

/** What a press does: it lets one choose, it turns a word that has only two values, or it opens a slip with whatever the value needs. */
export type Change = { readonly options: readonly Option[]; readonly value: State<string> } | { readonly turn: () => unknown } | { readonly slip: (close: () => void) => Child };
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
  },
  words: {},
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
  },
}, ui => {
  const word = createRef<HTMLElement>(), open = state(false);
  /** What stands on the slip. It follows what holds now, so nothing can be chosen that was locked, blocked or taken away since it opened. */
  const choices = (close: () => void): Child => {
    const { change, name, locked } = ui.props.value;
    if (locked) return createElement("p", { ...ui.at("reason"), role: "alert", tabIndex: -1, ref: (reason: HTMLElement | null) => reason?.focus({ preventScroll: true }) }, ui.say(locked));
    if ("turn" in change) return null;
    return "slip" in change ? change.slip(close) : createElement(Segmented, { label: name, along: "column", ...change, onPick: close });
  };
  let slip: Layer | null = null, told = false;
  const { busy, press } = pressing(ui, () => ({ blocked: ui.props.peek().locked, onPress() {
    const { change } = ui.props.peek();
    if ("turn" in change) return change.turn();
    if (slip?.open) return slip.close("closed");
    open.value = true;
    slip = openLayer(ui.ground, ui.life, { kind: "popover", anchor: word.current!, draw: layer => choices(() => layer.close()), onClose: () => { open.value = false; } });
    slip?.element.setAttribute("aria-labelledby", ui.id("name"));
    return undefined;
  } }));
  ui.drawn(() => {
    if (told || !word.current) return;
    told = true;
    hint(ui.ground, ui.life, word.current, { text: () => { const { locked, wrong, changing, changed } = ui.props.peek(), more = locked ?? wrong ?? changing ?? changed; return more && !open.peek() ? ui.say(more) : null; } });
  });
  return ({ name, value: given, missing, change, sign, tone, locked, changing, changed, wrong }) => {
    const value = given ?? ("options" in change ? change.options.find(option => option.id === change.value.value)?.label : undefined), opens = !("turn" in change) && !locked;
    const more = locked ?? wrong ?? changing ?? changed, said = ui.say(value ?? missing), state = locked ? "locked" : wrong ? "wrong" : changing ? "changing" : changed ? "changed" : undefined;
    return createElement("span", {
      ...ui.at(undefined, { missing: !value, tone, state, short: said.length <= SHORT, tiny: said.length < 3 && said.length }),
      ref: word, role: "button", tabIndex: 0, onClick: press, onKeyDown: byKeys(press),
      "aria-labelledby": `${ui.id("name")} ${ui.id("value")}`, "aria-describedby": more ? ui.id("more") : undefined,
      "aria-haspopup": opens ? "dialog" : undefined, "aria-expanded": opens ? open.value : undefined,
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
