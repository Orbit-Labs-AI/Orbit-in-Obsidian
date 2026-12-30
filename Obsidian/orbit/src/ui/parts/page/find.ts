import { createElement, createRef } from "preact";
import { state, type Child, type State } from "../../component.ts";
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
export function findBar(options: { readonly label: Words; readonly value: State<string>; readonly life: Life; readonly placeholder?: Words }): FindBar {
  const open = state(false), box = createRef<HTMLDivElement>();
  const focus = () => options.life.frame(() => {
    const input = box.current?.querySelector<HTMLInputElement>("input");
    if (input) input.focus();
  });
  const seek = () => { open.value = true; return focus(); };
  const close = () => { options.value.value = ""; open.value = false; };
  const byKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing) return;
    if (!open.value && !options.value.peek()) return;
    event.preventDefault();
    event.stopPropagation();
    if (options.value.peek()) options.value.value = "";
    else close();
  };
  const node = () => createElement("div", {
    class: "orbit orbit-page-findbar", ref: box, onKeyDown: byKey,
    ...open.value ? { "data-finding": "" } : {},
  },
    open.value && createElement("div", { class: "orbit orbit-page-find" }, ...findParts(options, close, options.placeholder)),
    !open.value && createElement("div", { class: "orbit orbit-page-seek" }, findSeek(options.label, seek)));
  return { node, open, seek, close };
}
