import { createElement, createRef } from "preact";
import { state, type Child, type Ground, type State } from "../../component.ts";
import { claimKeys, composing, inFront } from "../../layers.ts";
import type { Life } from "../../life.ts";
import type { From } from "../../press.ts";
import type { Words } from "../../words.ts";
import { PlainField } from "../plain-field/plain-field.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export const FIND_CLOSE: Words = ["关闭搜索", "Close the search"];

export type FindTarget = { readonly label: Words; readonly value: State<string>; readonly stays?: boolean };

/** Escape empties the search first and closes it second; a search kept open stays. */
export function findKeys(find: FindTarget | undefined, close: () => void, event: KeyboardEvent): void {
  if (!find || event.key !== "Escape" || event.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  if (find.value.peek()) find.value.value = "";
  else if (!find.stays) close();
}

/** The field and the way to close it, shared by the page head and the dialogs. */
export const findParts = (find: FindTarget, close: () => unknown, placeholder?: Words): readonly Child[] => [
  createElement("div", { class: "orbit orbit-page-field" }, createElement(PlainField, {
    label: find.label, placeholder: placeholder ?? find.label, value: find.value, place: "cell", icon: "search", kind: "words", clearable: true,
  })),
  createElement(UnfoldingAction, { label: FIND_CLOSE, icon: "x", words: "icon", onPress: close }),
];

/** The magnifier that opens the search in a head. */
export const findSeek = (label: Words, onPress: (from: From) => unknown): Child =>
  createElement(UnfoldingAction, { label, icon: "search", toward: "start", onPress });

export type FindBar = {
  readonly node: () => Child;
  readonly open: State<boolean>;
  readonly seek: () => void;
  readonly close: () => void;
};

/** The search of a dialog: only the magnifier at rest; a press opens the field over its line, and closing empties it. */
export function findBar(options: { readonly label: Words; readonly value: State<string>; readonly life: Life; readonly ground: Ground; readonly placeholder?: Words }): FindBar {
  const open = state(false), box = createRef<HTMLDivElement>();
  const focus = (selector: string) => {
    options.life.frame(() => {
      const target = box.current?.querySelector<HTMLElement>(selector);
      if (target) target.focus();
    });
  };
  const seek = () => { open.value = true; focus("input"); };
  const close = () => { options.value.value = ""; open.value = false; };
  claimKeys(options.ground, options.life, event => {
    if (event.key !== "Escape" || composing(event) || !open.peek()) return false;
    const at = box.current, active = options.ground.win.peek().document.activeElement;
    if (!at) return false;
    const inside = Boolean(active && at.contains(active)), front = inFront(options.ground).at(-1);
    if (!inside && !front?.contains(at)) return false;
    if (options.value.peek()) { options.value.value = ""; return true; }
    close();
    focus(".orbit-page-seek button");
    return true;
  });
  const node = () => createElement("div", {
    class: "orbit orbit-page-findbar", ref: box,
    ...open.value ? { "data-finding": "" } : {},
  },
    open.value && createElement("div", { class: "orbit orbit-page-find" }, ...findParts(options, close, options.placeholder)),
    !open.value && createElement("div", { class: "orbit orbit-page-seek" }, findSeek(options.label, seek)));
  return { node, open, seek, close };
}
