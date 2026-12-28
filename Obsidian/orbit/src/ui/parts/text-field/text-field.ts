import { createElement } from "preact";
import { component } from "../../component.ts";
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
    /** The first thing the member will want to write into. */
    first: s.preset(s.flag(), false),
  },
  words: {},
  role: "textbox",
  keys: [],
  states: { rest: ["平时", "At rest"], wrong: ["内容有误，写明原因", "Wrong, with the reason"] },
}, ui => ({ label, value, problem, placeholder, first }) =>
  createElement("div", ui.at(undefined, { wrong: Boolean(problem) }),
    createElement("label", { ...ui.at("label"), for: ui.id("input") }, ui.say(label)),
    createElement("input", {
      ...ui.at("input"), id: ui.id("input"), type: "text", autocomplete: "off", value: value.value,
      placeholder: placeholder && ui.say(placeholder), "data-first": first ? "" : undefined,
      "aria-invalid": problem ? true : undefined, "aria-describedby": ui.id("problem"),
      onInput: event => { value.value = event.currentTarget.value; },
    }),
    createElement("p", { ...ui.at("problem"), id: ui.id("problem"), role: "status" }, problem && ui.say(problem))));
