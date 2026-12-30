import { createElement } from "preact";
import { component } from "../../component.ts";
import { problemGate } from "../../field/field.ts";
import { s } from "../../schema.ts";

export const TextField = component({
  id: "text-field",
  name: ["单行文字", "Text field"],
  purpose: ["一行文字，上面写着它的名称，下面写着哪里不对。", "One line of text with its name above and what is wrong below."],
  props: {
    label: s.words(),
    value: s.bound(s.text()),
    problem: s.optional(s.words()),
    placeholder: s.optional(s.words()),
    /** As large as the title it becomes: the name of a new thing. Its label stands in the line until something is typed. */
    size: s.preset(s.choice("text", "title"), "text"),
    /** The first thing the member will want to write into. */
    first: s.preset(s.flag(), false),
  },
  words: {},
  role: "textbox",
  keys: [],
  states: { rest: ["平时", "At rest"], title: ["给新的一项起名，和标题一样大", "Names a new thing, as large as a title"], wrong: ["内容有误，写明原因", "Wrong, with the reason"] },
}, ui => {
  const gate = problemGate();
  return ({ label, value, problem, placeholder, size, first }) => {
    const shown = gate.shown(problem);
    return createElement("div", ui.at(undefined, { size, wrong: Boolean(shown) }),
      createElement("label", { ...ui.at("label"), for: ui.id("input"), "data-unseen": size === "title" ? "" : undefined }, ui.say(label)),
      createElement("input", {
        ...ui.at("input"), id: ui.id("input"), type: "text", autocomplete: "off", value: value.value,
        placeholder: ui.say(placeholder ?? (size === "title" ? label : ["", ""])) || undefined, "data-first": first ? "" : undefined,
        "aria-invalid": shown ? true : undefined, "aria-describedby": ui.id("problem"),
        onFocus: () => { gate.focus(); },
        onBlur: () => { gate.leave(); },
        onInput: event => { gate.typed(); value.value = event.currentTarget.value; },
        onKeyDown: event => { if (event.key === "Enter") gate.press(); },
      }),
      createElement("p", { ...ui.at("problem"), id: ui.id("problem"), role: "status" }, shown && ui.say(shown)));
  };
});
