import { Facet, StateEffect, StateField, Transaction, type EditorState, type Extension } from "@codemirror/state";
import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";

export interface CaretInfo {
  readonly at: number | null;
  readonly stamp: number;
}

interface CaretState extends CaretInfo {
  readonly file: object | null;
}

type FileReader = (state: EditorState) => object | null;

const USER_EVENTS = ["select", "input", "delete", "move", "undo", "redo"];
const NAV_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

let stampSeq = 0;
export const nextCaretStamp = (): number => ++stampSeq;

const caretFile = Facet.define<FileReader, FileReader | null>({
  combine: values => values.at(-1) ?? null,
});

export const touchCaret = StateEffect.define<number>();
export const clearCaret = StateEffect.define<null>();

const clamp = (pos: number, length: number): number => Math.max(0, Math.min(pos, length));

const caretField = StateField.define<CaretState>({
  create(state) {
    const fileOf = state.facet(caretFile);
    return { at: null, stamp: 0, file: fileOf ? fileOf(state) : null };
  },
  update(value, tr) {
    const fileOf = tr.state.facet(caretFile);
    const nextFile = fileOf ? fileOf(tr.state) : value.file;
    const switched = Boolean(fileOf && nextFile !== value.file);
    let cur: CaretState = switched ? { at: null, stamp: 0, file: nextFile } : value;

    for (const effect of tr.effects) {
      if (effect.is(clearCaret)) return { at: null, stamp: 0, file: nextFile };
      if (effect.is(touchCaret)) return { at: clamp(effect.value, tr.newDoc.length), stamp: nextCaretStamp(), file: nextFile };
    }

    if (USER_EVENTS.some(event => tr.isUserEvent(event))) {
      return { at: tr.state.selection.main.head, stamp: nextCaretStamp(), file: nextFile };
    }
    if (
      !switched
      && !tr.docChanged
      && tr.selection !== null
      && tr.annotation(Transaction.addToHistory) !== false
      && (cur.at !== null || !tr.state.selection.main.empty || tr.state.selection.main.head > 0)
    ) {
      return { at: tr.state.selection.main.head, stamp: nextCaretStamp(), file: nextFile };
    }
    if (tr.docChanged && cur.at !== null) {
      return { at: tr.changes.mapPos(cur.at, 1), stamp: cur.stamp, file: nextFile };
    }
    return cur;
  },
});

const caretActivity = ViewPlugin.fromClass(
  class {
    readonly #view: EditorView;
    #clicked = false;
    #touchedDuringClick = false;

    constructor(view: EditorView) {
      this.#view = view;
    }

    update(update: ViewUpdate) {
      if (this.#clicked && update.transactions.some(tr => tr.selection !== null || tr.effects.some(e => e.is(touchCaret)))) {
        this.#touchedDuringClick = true;
      }
    }

    onDown(event: Event) {
      const target = event.target as { closest?(selector: string): unknown } | null;
      if (target?.closest?.('[contenteditable="false"]')) return;
      this.#clicked = true;
      this.#touchedDuringClick = false;
    }

    onUp() {
      if (!this.#clicked) return;
      this.#clicked = false;
      if (!this.#touchedDuringClick) this.#ensureCurrent();
      this.#touchedDuringClick = false;
    }

    onKey(event: KeyboardEvent) {
      if (event.isComposing || !NAV_KEYS.has(event.key)) return;
      this.#ensureCurrent();
    }

    #ensureCurrent() {
      const cur = this.#view.state.field(caretField, false);
      if (!cur || (cur.at !== null && cur.stamp === stampSeq)) return;
      this.#view.dispatch({ effects: touchCaret.of(this.#view.state.selection.main.head) });
    }
  },
  {
    eventHandlers: {
      mousedown(event) { this.onDown(event); return false; },
      mouseup() { this.onUp(); return false; },
      pointerdown(event) { if ((event as PointerEvent).pointerType !== "mouse") this.onDown(event); return false; },
      pointerup(event) { if ((event as PointerEvent).pointerType !== "mouse") this.onUp(); return false; },
      keydown(event) { this.onKey(event); return false; },
    },
  },
);

export function caretSource(infoField: unknown): Extension {
  const field = infoField as StateField<{ readonly file?: object | null; readonly orbitField?: true } | null>;
  return caretFile.of(state => {
    const info = state.field(field, false);
    return info && !info.orbitField ? info.file ?? null : null;
  });
}

export function caretOf(pane: unknown): CaretInfo | null {
  const state = (pane as { readonly state?: EditorState } | null | undefined)?.state;
  const found = state?.field(caretField, false);
  if (!found) return null;
  if (found.at === null) return { at: null, stamp: found.stamp };
  const bom = state!.doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0;
  return { at: Math.max(0, found.at - bom), stamp: found.stamp };
}

export function setCaretIn(pane: unknown, at: number): void {
  const view = pane as { dispatch?(spec: { readonly effects: unknown }): void } | null | undefined;
  view?.dispatch?.({ effects: touchCaret.of(at) });
}

export const caretLayer: Extension = [caretField, caretActivity];
