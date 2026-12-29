import { createElement } from "preact";
import { component } from "../../component.ts";
import type { Keep } from "../../draft.ts";
import type { ForeignEdit } from "../../field/field.ts";
import type { Life } from "../../life.ts";
import { Native } from "../../native.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { PlainField, type Typing } from "../plain-field/plain-field.ts";

/** What a person does to the words, for an operation that asks who pressed. */
const ACTS = ["keydown", "beforeinput", "paste", "drop", "pointerdown"] as const;

export const WritingField = component({
  id: "writing-field",
  name: ["写作框", "Writing field"],
  purpose: ["写句子的地方，带笔记的全部格式、链接、图片和提及；名称、数字和路径用纯文本输入。", "Where people write sentences, with all the formatting, links, pictures and mentions of a note; names, numbers and paths take a plain field."],
  props: {
    label: s.words(),
    value: s.bound(s.text()),
    place: s.preset(s.choice("dialog", "settings", "cell", "slip"), "dialog"),
    /** One: Enter stores it. Some: Enter begins a new line. */
    lines: s.preset(s.choice("one", "some"), "some"),
    note: s.optional(s.words()),
    placeholder: s.optional(s.words()),
    problem: s.optional(s.words()),
    locked: s.optional(s.words()),
    validate: s.optional(s.own<(value: string) => Words | undefined>()),
    onCommit: s.optional(s.act<[value: string, event: Event | undefined]>()),
    onDone: s.optional(s.act<[value: string]>()),
    changed: s.optional(s.own<ForeignEdit>()),
    changedBy: s.optional(s.words()),
    keep: s.optional(s.own<Keep>()),
    clears: s.preset(s.flag(), false),
    first: s.preset(s.flag(), false),
    /** The note that links and pictures are written from. */
    path: s.optional(s.text()),
  },
  words: {},
  role: "textbox",
  keys: [{ press: "Mod+Enter", does: ["保存", "Stores it"] }],
  states: {
    some: ["几句话，随内容长高", "A few sentences; it grows with them"],
    one: ["一行带格式的文字", "One line with formatting"],
    wrong: ["内容有误，写明原因", "Wrong, with the reason"],
    locked: ["只读，写明原因", "Read-only, with the reason"],
  },
}, ui => {
  const mount = (typing: Typing) => (element: HTMLElement, life: Life) => {
    const { lines, label, placeholder, first, path } = ui.props.peek(), service = ui.host.writing?.peek(), doc = element.ownerDocument;
    let act: Event = new doc.defaultView!.Event("input");
    for (const type of ACTS) life.on(element, type, event => { act = event; }, { capture: true });
    const store = () => typing.store(act);
    if (!service) {
      const area = element.appendChild(doc.createElement("textarea"));
      area.className = "orbit orbit-writing-field-area";
      area.id = typing.control;
      area.rows = lines === "one" ? 1 : 3;
      if (first) area.dataset["first"] = "";
      life.on(area, "input", event => { typing.type(area.value, event, (event as InputEvent).isComposing); });
      life.on(area, "keydown", event => { if (event.key === "Enter" && !event.isComposing && (lines === "one" || event.metaKey || event.ctrlKey) && (store() || lines === "one")) event.preventDefault(); });
      life.effect(() => {
        const { text, locked, described, wrong } = typing.shown.value, words = ui.props.value.placeholder;
        if (area.value !== text) area.value = text;
        area.readOnly = locked;
        area.placeholder = words ? ui.say(words) : "";
        describe(area, described, wrong);
      });
      return;
    }
    const about = {
      text: typing.shown.peek().text, label: ui.say(label), ...placeholder && { hint: ui.say(placeholder) }, ...path && { note: path },
      onInput: () => { typing.type(field.text, act, field.composing); },
    };
    const field = service(life).field(element, lines === "one" ? { ...about, shape: "line", onSubmit: store } : { ...about, shape: "short", enter: "line", ...ui.props.peek().onCommit && { onSubmit: store } });
    const box = field.el.querySelector<HTMLElement>("[contenteditable], textarea") ?? field.el;
    if (first) box.dataset["first"] = "";
    life.effect(() => {
      const { text, locked, described, wrong } = typing.shown.value;
      if (!field.composing && field.text !== text) field.text = text;
      field.locked = locked;
      describe(box, described, wrong);
    });
  };
  let editor: ReturnType<typeof mount> | undefined;
  const draw = (typing: Typing) => createElement(Native, { mount: editor ??= mount(typing) });
  return ({ lines, path: _, ...props }) => createElement("div", ui.at(undefined, { lines }), createElement(PlainField, { ...props, kind: "words", editor: draw }));
});

function describe(box: HTMLElement, by: string | undefined, wrong: boolean) {
  if (by) box.setAttribute("aria-describedby", by); else box.removeAttribute("aria-describedby");
  if (wrong) box.setAttribute("aria-invalid", "true"); else box.removeAttribute("aria-invalid");
}
