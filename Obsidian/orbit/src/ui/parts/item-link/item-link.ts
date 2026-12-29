import { createElement, createRef } from "preact";
import { component } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import { pressing } from "../../press.ts";
import { fill } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { s } from "../../schema.ts";

const SIGNS = { note: "file-text", task: "circle", project: "folder", decision: "check-check", message: "message-square", web: "globe", canvas: "workflow" } as const;

export const ItemLink = component({
  id: "item-link",
  name: ["条目链接", "Item link"],
  purpose: ["通向一篇笔记、一项任务、一项决策或一个网页；前面的小图说明通向什么，名字从不截断。", "Leads to a note, a task, a decision or a page on the web. The sign before it says to what, and its name is never cut off."],
  props: {
    title: s.text(),
    to: s.choice("note", "task", "project", "decision", "message", "web", "canvas"),
    /** The number that tells two alike names apart, such as T-102. */
    number: s.optional(s.text()),
    /** A status in place of the sign. */
    sign: s.optional(s.slot()),
    /** In the middle of a sentence that says already what it is: the name alone, in the color of a link. */
    bare: s.preset(s.flag(), false),
    /** In a list: the lines of a long name hang under its first word, not under the sign. */
    hang: s.preset(s.flag(), false),
    /** With the command key or the middle button it opens beside what is there. */
    onOpen: s.act<[beside: boolean, event: Event]>(),
    onRemove: s.optional(s.act<[event: Event]>()),
    /** Why it leads nowhere any more. */
    missing: s.optional(s.words()),
  },
  words: { remove: ["解除与“{title}”的关联", "Unlink “{title}”"], note: ["笔记", "Note"], task: ["任务", "Task"], project: ["项目", "Project"], decision: ["决策", "Decision"], message: ["消息", "Message"], web: ["网页", "Web page"], canvas: ["白板", "Canvas"] },
  role: "link",
  keys: [{ press: "Enter", does: ["打开", "Opens it"] }, { press: "Delete", does: ["解除关联", "Unlinks it"] }],
  states: {
    rest: ["句子里的笔记", "A note in a sentence"],
    removable: ["可解除关联", "With a way to unlink it"],
    status: ["任务，带着它的状态和编号", "A task with its status and number"],
    missing: ["已经不在了", "No longer there"],
    long: ["很长的名字换行，在列表里对齐文字", "A long name wraps, in a list under its own words"],
  },
}, ui => {
  const link = createRef<HTMLElement>();
  const remove = pressing(ui, () => ({ blocked: undefined, onPress: ({ event }) => ui.props.peek().onRemove?.(event) }));
  const open = (beside: boolean, event: Event) => { const { onOpen, missing } = ui.props.peek(); if (!missing) onOpen(beside, event); };
  let told = false;
  ui.drawn(() => {
    if (told || !link.current) return;
    told = true;
    hint(ui.ground, ui.life, link.current, { text: () => { const { missing } = ui.props.peek(); return missing ? ui.say(missing) : null; } });
  });
  return ({ title, to, number, sign, bare, hang, missing, onRemove }) => {
    const target = createElement("span", {
      ...ui.at(undefined, { to, bare, hang, missing: Boolean(missing) }), ref: link, role: "link", tabIndex: 0, "aria-labelledby": `${ui.id("kind")} ${ui.id("text")} ${ui.id("sign")}`, "aria-disabled": missing ? true : undefined, "aria-describedby": missing ? ui.id("why") : undefined,
      onClick: (event: MouseEvent) => open(event.metaKey || event.ctrlKey, event), onAuxClick: (event: MouseEvent) => { if (event.button === 1) open(true, event); },
      onKeyDown: (event: KeyboardEvent) => {
        if (composing(event)) return;
        if (event.key === "Enter") { event.preventDefault(); open(event.metaKey || event.ctrlKey, event); }
        if (event.key === "Delete" && onRemove) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) remove.press(event);
        }
      },
    },
    createElement("span", { class: "orbit", id: ui.id("kind"), hidden: true }, `${ui.say(to)}${ui.say(["：", ":"])}`),
    !bare && createElement("span", { ...ui.at("sign"), id: ui.id("sign") }, sign ?? createElement(Icon, { name: SIGNS[to] })),
    createElement("span", { ...ui.at("text"), id: ui.id("text") },
      createElement("span", ui.at("title"), to === "note" ? ui.say([`《${title}》`, title]) : title),
      number && createElement("span", ui.at("number"), " ", number)),
    missing && createElement("span", { class: "orbit", id: ui.id("why"), hidden: true }, ui.say(missing)));
    return onRemove ? createElement("span", ui.at("pair"), target, createElement(UnfoldingAction, {
      icon: "x", label: fill(ui.words("remove"), { title }), words: "icon", toward: "start",
      onPress: ({ event }) => { event.stopPropagation(); remove.press(event); },
    })) : target;
  };
});
