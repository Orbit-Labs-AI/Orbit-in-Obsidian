import { createElement } from "preact";
import { component } from "../../component.ts";
import { drawCell, isWords, type Cell } from "../../entries.ts";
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
type Shown = { readonly draw: Cell; readonly change?: undefined };
export type Property = Named & (Editable | Shown);

export const PropertyList = component({
  id: "property-list",
  name: ["属性表", "Property list"],
  purpose: ["一项内容的多个信息，名称在左、值在右，各有固定的位置，适合反复填写；四个以内写成句子更好。", "Many facts of one thing, the name at the left and the value beside it, each in its own place: for what is filled in again and again. Up to four read better as a sentence."],
  props: {
    /** Whose properties these are; read aloud. */
    label: s.words(),
    properties: s.own<readonly Property[]>(),
  },
  words: {},
  role: "list",
  keys: [{ press: "Tab", does: ["到下一个能改的值", "Goes to the next value that can be changed"] }, { press: "Enter", does: ["修改这个值", "Changes the value"] }],
  states: {
    rest: ["一项任务的属性", "The properties of a task"], missing: ["还没有值", "No value yet"], locked: ["不能在这里改，写明原因", "Cannot be changed here, with the reason"], wrong: ["有误，写明怎样写", "Wrong, with what would be right"],
    read: ["只能看的信息，可以复制", "Facts to read, which can be copied"], narrow: ["窄处名称写在值的上面", "In a narrow place the name stands above the value"], long: ["很长的值换行", "A long value wraps"],
  },
}, ui => ({ label, properties }) => createElement("div", { ...ui.at(), role: "group", "aria-labelledby": ui.id("label") },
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
  }))));
