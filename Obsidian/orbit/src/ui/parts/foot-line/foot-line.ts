import { createElement, createRef } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";
import { footShelf, Toast } from "../toast/toast.ts";

export const FootLine = component({
  id: "foot-line",
  name: ["底行", "Foot line"],
  purpose: ["视图的最后一行：平时用一句话总结这一页，刚发生的事也在这里说，并带上“撤销”，不遮住任何一行内容。视图里有它，短提示就不去角落。", "The last line of a view: it sums the page up in a sentence, and says there what has just happened, with its Undo, so that no row of work is covered. Where it stands, a Toast does not go to the corner."],
  props: { children: s.optional(s.slot()) },
  words: {},
  role: "group",
  keys: [],
  states: {
    rest: ["一句话总结这一页", "A sentence that sums up the page"],
    said: ["刚发生的事，可以撤销", "What has just happened, with a way to undo it"],
  },
}, ui => {
  const line = createRef<HTMLElement>(), shelf = footShelf(ui.ground, ui.life, () => Boolean(line.current?.getClientRects().length));
  let watched = false;
  ui.drawn(() => {
    if (watched || !line.current) return;
    watched = true;
    ui.life.seen(line.current, seen => shelf.hold("hidden", !seen));
  });
  return ({ children }) => createElement("footer", { ...ui.at(), ref: line }, shelf.notes.value.length ? createElement(Toast, { shelf, ground: ui.ground, place: "foot" }) : children);
});
