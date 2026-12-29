import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { StateEffect, StateField, Transaction } from "@codemirror/state";
import type { ChangeSet, EditorState, Extension, StateEffectType, Text, TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import type { Pane } from "../../kernel/index.ts";
import { outlast } from "../../shared/markdown/edits.ts";
import { rememberUndo } from "../../shared/markdown/text.ts";
import type { Change } from "../../shared/markdown/tree.ts";
import type { InternalApp } from "../rich-field/internals.ts";
import { caretLayer } from "./caret.ts";
export { createStandInsExtension, standInMarks, standInsIn, type StandInEditorHost, type StandInEntry, type StandInMark } from "./stand-ins.ts";
export {
  createPastingExtension,
  isAloneOnLine,
  isPasteBlocked,
  isPlainClipboardHtml,
  PastingRegistry,
  runPasteIntoState,
  type PasteStripAnchor,
  type PasteStripSession,
  type PastingEditorHost,
} from "./pasting.ts";

const formatting = ["toggle-checklist-status", "toggle-bullet-list", "toggle-numbered-list", "toggle-blockquote", "toggle-comments"];
let formattingIn: EditorView | undefined;

export function trackNoteCommands(app: InternalApp) {
  const restore: (() => void)[] = [];
  for (const name of formatting) {
    const id = "editor:" + name;
    const commands = new Set([app.commands?.commands?.[id], app.commands?.editorCommands?.[id]]);
    for (const command of commands) {
      if (!command) continue;
      const callbacks = command as unknown as Record<string, unknown>;
      for (const key of ["editorCallback", "editorCheckCallback", "callback", "checkCallback"]) {
        const run = callbacks[key];
        if (typeof run !== "function") continue;
        const wrapped = function (this: unknown, ...args: unknown[]) {
          const check = key === "editorCheckCallback" || key === "checkCallback";
          const editor = (key.startsWith("editor") ? args[check ? 1 : 0] : app.workspace.activeEditor?.editor) as { cm?: EditorView } | undefined;
          const before = formattingIn;
          formattingIn = check && args[0] ? undefined : editor?.cm;
          try { return Reflect.apply(run, this, args); } finally { formattingIn = before; }
        };
        callbacks[key] = wrapped;
        restore.push(() => { if (callbacks[key] === wrapped) callbacks[key] = run; });
      }
    }
  }
  return () => { for (const undo of restore) undo(); };
}

const KEPT = 10_000;
const EXACT = ["input", "delete", "move", "undo", "redo", "orbit.write", "orbit.mirror", "orbit.withdraw"];

/**
 * One change of an editor and the one before it. `isExact`: these are the very keys that somebody pressed, not a comparison of two texts.
 * `answers`: whose block this change took away or, as the undo of just that, brought back.
 */
export interface Edited { readonly doc: Text; readonly changes: ChangeSet | null; readonly isExact: boolean; readonly answers: readonly Growing["mount"][]; readonly count: number; before: Edited | null }
const start = (doc: Text): Edited => ({ doc, changes: null, isExact: false, answers: [], count: 0, before: null });

const original = StateEffect.define<readonly Change[]>({ map: () => undefined });
const lineEnds = invertedEffects.of(tr => tr.effects.filter(effect => effect.is(original)));

const edited = StateField.define<Edited>({
  create: ({ doc }) => start(doc),
  update(last, tr) {
    const isExact = EXACT.some(event => tr.isUserEvent(event)) || (
      formattingIn?.state === tr.startState && !tr.annotation(Transaction.userEvent)
      && !tr.annotation(Transaction.remote) && tr.annotation(Transaction.addToHistory) !== false
    );
    if (!tr.docChanged || (!isExact && tr.newDoc.eq(tr.startState.doc))) return last;
    if (tr.isUserEvent("undo")) for (const effect of tr.effects) if (effect.is(original)) rememberUndo(tr.newDoc, effect.value);
    const from = last.count < KEPT ? last : start(tr.startState.doc);
    return { doc: tr.newDoc, changes: tr.changes, isExact, answers: [...taken(tr), ...tr.effects.flatMap(effect => (effect.is(returned) ? [effect.value] : []))], count: from.count + 1, before: from };
  },
});

const stateOf = (pane: Pane) => pane.state as unknown as EditorState;
export const lastEdit = (pane: Pane): Edited | null => stateOf(pane).field(edited, false) ?? null;

/** The keys that were pressed in this editor from the one text to the other. */
function pressed(pane: Pane, from: Text, to: Text): Edited[] | null {
  for (let last = lastEdit(pane); last; last = last.before) {
    if (!last.doc.eq(to)) continue;
    const keys: Edited[] = [];
    for (let at: Edited | null = last; at; at = at.before) {
      if (keys.length && at.doc.eq(from)) return keys.reverse();
      if (!at.isExact) break;
      keys.push(at);
    }
  }
  return null;
}

/** What was changed in the first editor since then, first to last. What another editor of the note has handed on counts as it was typed there. null: that can't be told. */
export function editsSince([pane, ...others]: readonly Pane[], mark: Edited): readonly (Pick<Edited, "doc" | "isExact" | "answers"> & { readonly changes: ChangeSet })[] | null {
  const steps: Edited[][] = [];
  for (let at = pane ? lastEdit(pane) : null; at; at = at.before) {
    if (at === mark) return steps.reverse().flat().map(({ doc, changes, isExact, answers }) => ({ doc, changes: changes!, isExact, answers }));
    const { before, doc, isExact } = at;
    let keys: Edited[] | null = null;
    if (!isExact && before) for (const other of others) if ((keys = pressed(other, before.doc, doc))) break;
    if (at.changes) steps.push(keys ?? [at]);
  }
  return null;
}

/** Beside which block an answer is shown, and what draws it there. It is no part of the text. */
export interface Growing {
  readonly key: string;
  readonly from: number;
  readonly to: number;
  readonly where: "before" | "after";
  /** Its block is gone. */
  readonly isLost: boolean;
  /** What is said then. */
  readonly lost: string;
  /** Draws into the box; `grown` tells the editor that its height has changed. Gives back what ends it. */
  mount(box: HTMLElement, grown: () => void): () => void;
}
const show: StateEffectType<Growing> = StateEffect.define<Growing>();
const hide: StateEffectType<string> = StateEffect.define<string>();
const taken = ({ docChanged, startState, changes }: Transaction): Growing["mount"][] => (docChanged ? startState.field(answers, false)?.growing ?? [] : [])
  .filter(({ from, to, isLost }) => !isLost && to > from && !outlast(changes, { from, to, text: startState.sliceDoc(from, to) })).map(({ mount }) => mount);
/** The history of the editor keeps this with such a change, so that its undo can be told from the same words written anew. A change from elsewhere in between takes it away. */
const returned: StateEffectType<Growing["mount"]> = StateEffect.define<Growing["mount"]>({ map: () => undefined });
const deletions = invertedEffects.of(tr => taken(tr).map(mount => returned.of(mount)));

class Answer extends WidgetType {
  readonly of: Growing;
  constructor(of: Growing) { super(); this.of = of; }
  override eq(other: Answer) { return other.of.key === this.of.key && other.of.mount === this.of.mount && other.of.isLost === this.of.isLost; }
  override toDOM(view: EditorView) {
    const make = () => view.dom.ownerDocument.createElement("div"), box = make(), ground = box.appendChild(make());
    box.className = "orbit orbit-root orbit-growing";
    box.toggleAttribute("data-lost", this.of.isLost);
    box.setAttribute("aria-busy", "true");
    ground.className = "orbit-growing-ground";
    if (this.of.isLost) {
      const words = ground.appendChild(make());
      words.className = "orbit-growing-lost";
      words.textContent = this.of.lost;
    }
    ends.set(box, this.of.mount(ground, () => view.requestMeasure()));
    return box;
  }
  override destroy(box: HTMLElement) { ends.get(box)?.(); ends.delete(box); }
}
const ends = new WeakMap<HTMLElement, () => void>();

interface Drawn { readonly growing: readonly Growing[]; readonly marks: DecorationSet }
/**
 * Always the beginning of a line. In Obsidian 1.16.2 the editor reads a line together with a box that hangs at its end,
 * and the first letters typed there then take the line breaks behind it away. Only the last line of a note has no other place.
 */
export const seatOf = ({ doc }: EditorState, { from, to, where }: Pick<Growing, "from" | "to" | "where">) => {
  if (where === "before") return { at: doc.lineAt(from).from, side: -1 };
  const line = doc.lineAt(to);
  return line.number < doc.lines ? { at: line.to + 1, side: -1 } : { at: line.to, side: 1 };
};
const answers = StateField.define<Drawn>({
  create: () => ({ growing: [], marks: Decoration.none }),
  update(value, tr) {
    let { growing } = value;
    if (tr.docChanged && growing.length) {
      const lost = taken(tr);
      growing = growing.map(one => { const to = tr.changes.mapPos(one.to, -1); return { ...one, from: Math.min(tr.changes.mapPos(one.from, 1), to), to, isLost: one.isLost || lost.includes(one.mount) }; });
    }
    for (const effect of tr.effects) {
      if (effect.is(show)) growing = growing.some(({ key }) => key === effect.value.key) ? growing.map(one => (one.key === effect.value.key ? effect.value : one)) : [...growing, effect.value];
      else if (effect.is(hide)) growing = growing.filter(({ key }) => key !== effect.value);
    }
    if (growing === value.growing) return value;
    const marks = growing.map((one, i) => { const { at, side } = seatOf(tr.state, one); return Decoration.widget({ widget: new Answer(one), block: true, side: side < 0 ? i - growing.length : i + 1 }).range(at); });
    return { growing, marks: Decoration.set(marks, true) };
  },
  provide: field => EditorView.decorations.from(field, ({ marks }) => marks),
});
export const growingIn = (pane: Pane): readonly Growing[] => stateOf(pane).field(answers, false)?.growing ?? [];
export const showGrowing = (pane: Pane, one: Growing) => pane.dispatch({ effects: show.of(one) });
export const hideGrowing = (pane: Pane, key: string) => { if (growingIn(pane).some(one => one.key === key)) pane.dispatch({ effects: hide.of(key) }); };

const listeners = new Set<{ open(pane: Pane): void; close?: (() => void) | undefined }>();
/** Tells of every editor that begins to show a note, also when it goes from one note to the next; the editor is only being built then. */
export function onNoteEditor(open: (pane: Pane) => void, close?: () => void): () => void {
  const listener = { open, close };
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function noteEditorLife(pane: Pane) {
  for (const listener of [...listeners]) listener.open(pane);
  return { destroy() { for (const listener of [...listeners]) listener.close?.(); } };
}
const arrivals = ViewPlugin.define(noteEditorLife);

/** One step of undo of its own: neither the typing before nor the typing after joins it. `ends`: the answer that these changes put into the text. */
export const asOneStep = (changes: TransactionSpec["changes"], ends?: string, undo?: readonly Change[]): TransactionSpec =>
  ({ ...(changes && { changes }), effects: [...(ends === undefined ? [] : [hide.of(ends)]), ...(undo ? [original.of(undo)] : [])], userEvent: "orbit.write", annotations: isolateHistory.of("full") });
/** Without a step of undo: in further editors of the note, and for what Orbit writes by itself. */
export const asMirror = (changes: TransactionSpec["changes"], ends?: string): TransactionSpec =>
  ({ ...(changes && { changes }), ...(ends !== undefined && { effects: hide.of(ends) }), userEvent: "orbit.mirror", annotations: Transaction.addToHistory.of(false) });

/** For every editor of a note. */
export const noteLayer: Extension = [edited, answers, deletions, lineEnds, arrivals, caretLayer];
