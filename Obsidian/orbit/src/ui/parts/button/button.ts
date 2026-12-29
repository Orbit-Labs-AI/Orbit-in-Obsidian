import { createElement, createRef } from "preact";
import { component } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { pressing, type From } from "../../press.ts";
import { s } from "../../schema.ts";

export const Button = component({
  id: "button",
  name: ["按钮", "Button"],
  purpose: ["文字一直可见的操作：一处最多一个主要按钮，旁边是安静的退路；删除一类的操作在确认时才用红色。", "An action whose words always stand there: at most one main button in a place, quiet ways out beside it, red only where something is confirmed that destroys."],
  props: {
    label: s.words(),
    /** What it does. While a promise is under way it is busy, keeps its width and takes no second press. */
    onPress: s.act<[from: From]>(),
    tone: s.preset(s.choice("quiet", "main", "danger"), "quiet"),
    icon: s.optional(s.icon()),
    /** Why it cannot be used now: what is still missing. */
    blocked: s.optional(s.words()),
  },
  words: {},
  role: "button",
  keys: [{ press: "Enter", does: ["执行操作", "Does it"] }, { press: " ", does: ["执行操作", "Does it"] }],
  states: {
    rest: ["平时", "At rest"],
    main: ["主要按钮，一处一个", "The main one, one in a place"],
    danger: ["确认删除", "Confirms what destroys"],
    busy: ["正在执行，宽度不变", "Busy, as wide as before"],
    blocked: ["暂时不能用，并说明缺什么", "Not usable now, with what is missing"],
    long: ["文字很长，换行", "Long words wrap"],
  },
}, ui => {
  const button = createRef<HTMLButtonElement>(), words = createRef<HTMLElement>(), { busy, slow, press, popup } = pressing(ui, () => ui.props.peek());
  let told = false;
  ui.drawn(() => {
    if (told || !button.current) return;
    told = true;
    hint(ui.ground, ui.life, button.current, { text: () => { const { blocked } = ui.props.peek(); return blocked ? ui.say(blocked) : words.current && words.current.scrollWidth > words.current.clientWidth + 1 && ui.ground.win.peek().getComputedStyle(words.current).overflowX !== "visible" ? ui.say(ui.props.peek().label) : null; } });
  });
  return ({ label, tone, icon, blocked }) =>
    createElement("button", {
      ...ui.at(undefined, { tone, slow: slow.value, blocked: Boolean(blocked) }), type: "button", ref: button, onClick: press, ...popup(),
      "aria-busy": busy.value || undefined, "aria-disabled": blocked ? true : undefined, "aria-describedby": blocked ? ui.id("why") : undefined,
    },
    icon && createElement(Icon, { name: icon }),
    createElement("span", { ...ui.at("words"), ref: words }, ui.say(label)),
    blocked && createElement("span", { ...ui.at("why"), id: ui.id("why"), hidden: true }, ui.say(blocked)));
});
