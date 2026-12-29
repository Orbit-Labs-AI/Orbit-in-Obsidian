import { Annotation, Compartment, EditorState, type Extension, type Text } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { FieldClock } from "./ports.ts";
import type { Shape } from "./types.ts";

export const inDialog = (el: HTMLElement): boolean => Boolean(el.closest('[role="dialog"], .modal'));

export interface CoreOptions {
  readonly parent: HTMLElement;
  readonly shape: Shape;
  readonly text: string;
  readonly hint: Extension;
  readonly language?: import("./words.ts").FieldLocale;
  readonly enterSends: boolean;
  readonly sends: boolean;
  readonly asksAgents?: boolean;
  readonly clock?: FieldClock;
  note(): string;
  onChange(typed: boolean, update: ViewUpdate): void;
  onSubmit(): boolean;
  onEscape(): boolean;
}

export interface Core {
  readonly kind: "native" | "plain";
  readonly view: EditorView;
  text: string;
  focus(): void;
  search(replace: boolean): void;
  replay(event: { readonly key: string; readonly code: string }): void;
  close(): void;
}

export const byOrbit = Annotation.define<"box" | "draft" | "empty">();

/** The bar of shortcuts above a real keyboard is lower than this, every keyboard on a screen higher. */
const KEYBOARD_PX = 120, PHONE_PX = 600;
const tallest = new WeakMap<Window, { readonly width: number; readonly height: number }>();
/** Whether one writes on the keyboard of the screen, where Enter always makes a line. A window remembers how tall it was at this width: the keyboard takes its part away. */
export function onScreenKeyboard(win: Window): boolean {
  if (!win.matchMedia?.("(hover: none)").matches) return false;
  const { innerWidth: width, innerHeight, screen } = win, had = tallest.get(win), height = had?.width === width ? Math.max(had.height, innerHeight) : innerHeight;
  tallest.set(win, { width, height });
  return Math.min(screen.width, screen.height) < PHONE_PX || height - (win.visualViewport?.height ?? innerHeight) > KEYBOARD_PX;
}

export const isComposingKey = (event: KeyboardEvent, view?: EditorView): boolean =>
  event.isComposing || event.keyCode === 229 || Boolean(view?.composing);

const lock = new Compartment();
export const unlocked: Extension = lock.of([]);
const LOCKED: Extension = [
  EditorState.readOnly.of(true),
  EditorState.changeFilter.of(tr => Boolean(tr.annotation(byOrbit))),
];

export const setLocked = (view: EditorView, locked: boolean): void => {
  view.dispatch({ effects: lock.reconfigure(locked ? LOCKED : []) });
};

export const flattenOneLine = (text: string): string => text.replace(/\r?\n[ \t]*/g, " ");

const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})/;

export function isInsideCodeFence(doc: Text, lineNumber: number): boolean {
  let fence = "";
  for (let n = 1; n <= lineNumber; n++) {
    const text = doc.line(n).text;
    const match = FENCE_OPEN.exec(text)?.[1];
    if (!fence) {
      if (match) {
        fence = match;
        if (n === lineNumber) return true;
      }
    } else if (match && match[0] === fence[0] && match.length >= fence.length && text.trim() === match) {
      fence = "";
    }
  }
  return Boolean(fence);
}

const MAY_JOIN = ["input.paste", "input.drop", "input.type", "input.merge", "input.complete", "set"] as const;

export const oneLine: Extension = EditorState.transactionFilter.of(tr => {
  if (!tr.docChanged || tr.newDoc.lines === 1) return tr;
  if (!tr.annotation(byOrbit) && !MAY_JOIN.some(event => tr.isUserEvent(event))) return [];
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let n = 1; n < tr.newDoc.lines; n++) {
    const line = tr.newDoc.line(n);
    const next = tr.newDoc.line(n + 1);
    const indent = /^\s*/.exec(next.text)?.[0].length ?? 0;
    changes.push({ from: line.to, to: next.from + indent, insert: " " });
  }
  return [tr, { changes, sequential: true }];
});
