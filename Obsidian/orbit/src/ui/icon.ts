import { createElement, createRef } from "preact";
import { component, state } from "./component.ts";
import { s } from "./schema.ts";

/** A picture beside words. Alone it has no meaning for a screen reader, so the words are the caller's duty. */
export const Icon = component({
  id: "icon",
  name: ["图标", "Icon"],
  purpose: ["文字旁边的小图，本身不带含义。", "A small picture beside words; it says nothing on its own."],
  props: { name: s.icon() },
  words: {},
  role: "none",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const holder = createRef<HTMLElement>(), shown = state("");
  ui.drawn(() => {
    const { name } = ui.props.peek(), at = holder.current;
    if (!at || shown.peek() === name) return;
    shown.value = name;
    const picture = ui.host.icon(name);
    picture?.setAttribute("class", "orbit orbit-icon-picture");
    at.replaceChildren(...picture ? [at.ownerDocument.adoptNode(picture)] : []);
  });
  return () => createElement("span", { ...ui.at(), ref: holder, "aria-hidden": "true" });
});
