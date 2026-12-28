import { createElement, createRef } from "preact";
import { component } from "./component.ts";
import type { Life } from "./life.ts";
import { s } from "./schema.ts";

/** A place for what draws itself: an editor, a picture, a part of the old interface. What it starts belongs to `life`. */
export const Native = component({
  id: "native",
  name: ["自绘区域", "Native place"],
  purpose: ["留给自己绘制的内容，例如编辑器。", "A place for what draws itself, such as an editor."],
  props: { mount: s.own<(element: HTMLElement, life: Life) => void>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const holder = createRef<HTMLElement>();
  let mounted = false;
  ui.drawn(() => {
    if (mounted || !holder.current) return;
    mounted = true;
    ui.props.peek().mount(holder.current, ui.life);
  });
  return () => createElement("div", { ...ui.at(), ref: holder });
});
