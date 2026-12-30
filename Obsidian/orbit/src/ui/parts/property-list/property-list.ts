import { createElement, createRef } from "preact";
import { component } from "../../component.ts";
import { drawCell, isWords, type Cell } from "../../entries.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { EditableWord, type Change } from "../editable-word/editable-word.ts";
import type { ToolbarAction } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

type Named = {
  readonly id: string;
  readonly name: Words;
  readonly icon?: string | undefined;
  /** One thing to do with the value, such as copying an ID. */
  readonly action?: ToolbarAction | undefined;
};
/** A value one can change: the same as an Editable word, whose name is the name of the line. */
type Editable = { readonly draw?: undefined; readonly change: Change } & Pick<ConstructorParameters<typeof EditableWord>[0], "value" | "missing" | "sign" | "tone" | "locked" | "wrong" | "changing" | "changed">;
/** A value to read, several of them, or a field of its own. Nothing there stays empty. */
type Shown = { readonly draw: Cell; readonly quiet?: boolean | undefined; readonly change?: undefined };
export type Property = Named & (Editable | Shown);

export const PropertyList = component({
  id: "property-list",
  name: ["属性表", "Property list"],
  purpose: ["一项内容的多个信息，名称在左、值在右，各有固定的位置，适合反复填写；四个以内写成句子更好。", "Many facts of one thing, the name at the left and the value beside it, each in its own place: for what is filled in again and again. Up to four read better as a sentence."],
  props: {
    /** Whose properties these are; read aloud. */
    label: s.words(),
    properties: s.own<readonly Property[]>(),
    /** Column puts name at the left and value beside it; row puts controls side by side with signs and shows each name on pointing. */
    along: s.preset(s.choice("column", "row"), "column"),
    /** What adds one more, after the last control of a row. */
    end: s.optional(s.slot()),
  },
  words: {},
  role: "list",
  keys: [{ press: "Tab", does: ["到下一个能改的值", "Goes to the next value that can be changed"] }, { press: "Enter", does: ["修改这个值", "Changes the value"] }],
  states: {
    rest: ["一项任务的属性", "The properties of a task"], missing: ["还没有值", "No value yet"], locked: ["不能在这里改，写明原因", "Cannot be changed here, with the reason"], wrong: ["有误，写明怎样写", "Wrong, with what would be right"],
    read: ["只能看的信息，可以复制", "Facts to read, which can be copied"], narrow: ["窄处名称写在值的上面", "In a narrow place the name stands above the value"], long: ["很长的值换行", "A long value wraps"],
    row: ["并排的一行控制，悬停时显示名称", "Controls side by side in one row, naming each field on pointing"],
  },
}, ui => {
  const root = createRef<HTMLElement>();
  let wired = false;
  ui.drawn(() => {
    if (wired || !root.current) return;
    wired = true;
    hint(ui.ground, ui.life, root.current, {
      at: target => ui.props.peek().along === "row" ? target.closest<HTMLElement>("[data-orbit-property]") : null,
      text: part => {
        const { along, properties } = ui.props.peek();
        if (along !== "row") return null;
        const prop = properties.find(one => one.id === part.dataset["orbitProperty"]);
        if (!prop) return null;
        const word = part.querySelector<HTMLElement>(".orbit-editable-word");
        if (word && (word.getAttribute("aria-expanded") === "true" || (prop.change !== undefined && (prop.locked || prop.wrong || prop.changing || prop.changed)))) return null;
        const link = part.querySelector<HTMLElement>(".orbit-item-link");
        if (link && isCut(link)) return link.querySelector<HTMLElement>(".orbit-item-link-title")?.textContent ?? link.textContent ?? ui.say(prop.name);
        return ui.say(prop.name);
      },
    });
  });

  return ({ label, properties, along, end }) => {
    if (along === "row") {
      return createElement("div", { ...ui.at(undefined, { along }), ref: root, role: "group", "aria-labelledby": ui.id("label") },
        createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
        createElement("div", ui.at("row"), properties.map((property, index) => {
          const { id, name, icon, action } = property, own = property.change === undefined ? undefined : property, shown = property.change === undefined ? property.draw : null, quiet = property.change === undefined ? property.quiet : undefined;
          const sign = own ? (own.sign ?? (icon ? createElement(Icon, { name: icon }) : undefined)) : undefined;
          const line = createElement("span", { ...ui.at("line"), key: id, "data-orbit-property": id },
            own ? createElement(EditableWord, { name, change: own.change, value: own.value, missing: own.missing, sign, tone: own.tone, locked: own.locked, wrong: own.wrong, changing: own.changing, changed: own.changed })
              : createElement("span", ui.at("part", { quiet: quiet ?? !icon }),
                icon && createElement(Icon, { name: icon }),
                Array.isArray(shown) && !isWords(shown) ? shown : drawCell(ui.say, shown)),
            action && createElement(UnfoldingAction, { icon: action.icon, label: action.label, words: "icon", onPress: action.onPress, tone: action.tone, pressed: action.pressed, blocked: action.blocked }));
          return end && index === properties.length - 1 ? createElement("span", { ...ui.at("tail"), key: id }, line, end) : line;
        }), !properties.length && end));
    }
    return createElement("div", { ...ui.at(), ref: root, role: "group", "aria-labelledby": ui.id("label") },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      createElement("dl", ui.at("lines"), properties.map(property => {
        const { id, name, icon, action } = property, own = property.change === undefined ? undefined : property, why = own?.wrong ?? own?.locked, shown = property.change === undefined ? property.draw : null;
        return createElement("div", { ...ui.at("line"), key: id },
          createElement("dt", ui.at("name"), icon && createElement(Icon, { name: icon }), ui.say(name)),
          createElement("dd", ui.at("value"),
            own ? createElement(EditableWord, { name, change: own.change, value: own.value, missing: own.missing, sign: own.sign, tone: own.tone, locked: own.locked, wrong: own.wrong, changing: own.changing, changed: own.changed })
              : Array.isArray(shown) && !isWords(shown) ? shown.map((one, at) => createElement("span", { ...ui.at("part"), key: at }, one)) : createElement("span", ui.at("part"), drawCell(ui.say, shown)),
            action && createElement(UnfoldingAction, { icon: action.icon, label: action.label, onPress: action.onPress, tone: action.tone, pressed: action.pressed, blocked: action.blocked }),
            why && createElement("p", { ...ui.at("why", { wrong: own?.wrong !== undefined }), "aria-hidden": "true" }, ui.say(why))));
      })));
  };
});
