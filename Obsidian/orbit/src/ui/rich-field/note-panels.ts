import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type {
  ContributedNotePanels,
  FieldLife,
  NotePaneId,
  NotePanelHost,
  NotePanelSpec,
  NoteParagraph,
  NoteViewMode,
} from "../../contracts/editor.ts";
import { setAccessibleLabel } from "./frame.ts";
import { noteInfoOf, paneIdOf, paragraphAt } from "./paragraph.ts";
import { picksOf } from "./picks.ts";

export interface NotePanelsPaneHandle {
  sync(): void;
  clear(): void;
}

export interface NotePanelsRuntime {
  isActive(): boolean;
  contributors(): readonly ContributedNotePanels[];
  registerPane(handle: NotePanelsPaneHandle): () => void;
}

interface TrackedPanel {
  readonly spec: NotePanelSpec;
  readonly at: number;
}

interface PanelsState {
  readonly byOwner: ReadonlyMap<string, readonly TrackedPanel[]>;
  readonly decorations: DecorationSet;
}

const setPanelsEffect = StateEffect.define<{ readonly ownerId: string; readonly panels: readonly NotePanelSpec[] }>();
const clearPanelsEffect = StateEffect.define<{ readonly ownerId?: string }>();
const removeOnePanelEffect = StateEffect.define<{ readonly ownerId: string; readonly id: string }>();

function clamp(n: number, len: number): number {
  return Math.max(0, Math.min(n, len));
}

function makePanelLife(): { readonly life: FieldLife; end(): void } {
  const ends = new Set<() => void>();
  let ended = false;
  const life: FieldLife = {
    get ended() {
      return ended;
    },
    own(fn: () => void) {
      if (ended) {
        fn();
        return () => {};
      }
      const once = () => {
        if (ends.delete(once)) fn();
      };
      ends.add(once);
      return once;
    },
  };
  return {
    life,
    end() {
      if (ended) return;
      ended = true;
      for (const fn of [...ends].reverse()) {
        try {
          fn();
        } catch {
        }
      }
      ends.clear();
    },
  };
}

class NotePanelWidget extends WidgetType {
  readonly #ownerId: string;
  readonly #spec: NotePanelSpec;
  readonly #note: string;
  readonly #paragraph: NoteParagraph;
  #endLife: (() => void) | undefined;
  #cleanup: (() => void) | undefined;

  constructor(ownerId: string, spec: NotePanelSpec, note: string, paragraph: NoteParagraph) {
    super();
    this.#ownerId = ownerId;
    this.#spec = spec;
    this.#note = note;
    this.#paragraph = paragraph;
  }

  override eq(other: WidgetType): boolean {
    if (!(other instanceof NotePanelWidget)) return false;
    return (
      this.#spec.key !== undefined
      && other.#ownerId === this.#ownerId
      && other.#spec.id === this.#spec.id
      && other.#spec.key === this.#spec.key
      && other.#note === this.#note
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const doc = view.dom.ownerDocument;
    const host = doc.createElement("div");
    host.className = "orbit-note-panel";
    host.contentEditable = "false";
    host.setAttribute("data-orbit-panel-owner", this.#ownerId);
    host.setAttribute("data-orbit-panel-id", this.#spec.id);
    const body = doc.createElement("div");
    body.className = "orbit-note-panel-body";
    host.appendChild(body);
    if (this.#spec.label) {
      setAccessibleLabel(host, this.#spec.label, host);
    }
    const { life, end } = makePanelLife();
    this.#endLife = end;
    const close = (): void => {
      if (life.ended) return;
      view.dispatch({ effects: removeOnePanelEffect.of({ ownerId: this.#ownerId, id: this.#spec.id }) });
    };
    const pane = paneIdOf(view);
    const maybeCleanup = this.#spec.render(body, {
      id: this.#spec.id,
      note: this.#note,
      pane,
      paragraph: this.#paragraph,
      life,
      close,
    });
    if (typeof maybeCleanup === "function") {
      this.#cleanup = maybeCleanup;
    }
    return host;
  }

  override ignoreEvent(): boolean {
    return true;
  }

  override destroy(): void {
    const cleanup = this.#cleanup;
    const endLife = this.#endLife;
    this.#cleanup = undefined;
    this.#endLife = undefined;
    try {
      cleanup?.();
    } catch {
    }
    endLife?.();
  }
}

function buildPanelDecorations(
  byOwner: ReadonlyMap<string, readonly TrackedPanel[]>,
  state: EditorState,
): DecorationSet {
  if (!byOwner.size) return Decoration.none;
  const info = noteInfoOf(state);
  const note = info?.note ?? "";
  const doc = state.doc;
  const activePicks = picksOf(state);
  const ranges: Range<Decoration>[] = [];
  for (const [ownerId, panels] of byOwner) {
    for (const tracked of panels) {
      let anchorPos = clamp(tracked.at, doc.length);
      if (tracked.spec.pickId) {
        const pick = activePicks.find(item => item.id === tracked.spec.pickId);
        if (pick) anchorPos = clamp(pick.to, doc.length);
      }
      const paragraph = paragraphAt(doc, anchorPos);
      const line = doc.lineAt(paragraph.to);
      const { at, side } = line.number < doc.lines ? { at: line.to + 1, side: -1 } : { at: line.to, side: 1 };
      ranges.push(
        Decoration.widget({ block: true, side, widget: new NotePanelWidget(ownerId, tracked.spec, note, paragraph) }).range(at),
      );
    }
  }
  return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
}

const notePanelsField = StateField.define<PanelsState>({
  create: () => ({ byOwner: new Map(), decorations: Decoration.none }),
  update(prev, tr) {
    const hasEffect = tr.effects.some(
      effect => effect.is(setPanelsEffect) || effect.is(clearPanelsEffect) || effect.is(removeOnePanelEffect),
    );
    const noteChanged = noteInfoOf(tr.startState)?.note !== noteInfoOf(tr.state)?.note;
    if (!hasEffect && !tr.docChanged && !noteChanged) return prev;
    if (!hasEffect && prev.byOwner.size === 0) return prev;
    const next = new Map<string, readonly TrackedPanel[]>();
    const docLen = tr.newDoc.length;
    if (!noteChanged) {
      for (const [ownerId, list] of prev.byOwner) {
        if (tr.docChanged) {
          next.set(
            ownerId,
            list.map(item => ({ spec: item.spec, at: clamp(tr.changes.mapPos(item.at, 1), docLen) })),
          );
        } else {
          next.set(ownerId, list);
        }
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(setPanelsEffect)) {
        const { ownerId, panels } = effect.value;
        if (!panels.length) next.delete(ownerId);
        else next.set(ownerId, panels.map(spec => ({ spec, at: clamp(spec.at, docLen) })));
      } else if (effect.is(clearPanelsEffect)) {
        if (effect.value.ownerId === undefined) next.clear();
        else next.delete(effect.value.ownerId);
      } else if (effect.is(removeOnePanelEffect)) {
        const { ownerId, id } = effect.value;
        const current = next.get(ownerId);
        if (current) {
          const filtered = current.filter(item => item.spec.id !== id);
          if (filtered.length) next.set(ownerId, filtered);
          else next.delete(ownerId);
        }
      }
    }
    return {
      byOwner: next,
      decorations: buildPanelDecorations(next, tr.state),
    };
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
});

export function createNotePanelsExtension(runtime: NotePanelsRuntime): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      readonly #view: EditorView;
      readonly #pane: NotePaneId;
      readonly #unregister: () => void;
      readonly #watchers = new Map<string, { readonly stop: () => void; active: boolean }>();
      #pending: { readonly ownerId?: string; readonly effect: StateEffect<unknown> }[] = [];
      #flushing = false;
      #deferring = false;
      #note = "";
      #mode: Exclude<NoteViewMode, "reading"> = "live";
      #alive = true;

      constructor(view: EditorView) {
        this.#view = view;
        this.#pane = paneIdOf(view);
        const info = noteInfoOf(view.state);
        if (info) {
          this.#note = info.note;
          this.#mode = info.mode;
          this.#deferring = true;
          this.#reconcile();
          this.#deferring = false;
        }
        this.#unregister = runtime.registerPane({
          sync: () => this.#reconcile(),
          clear: () => this.#teardownAll(),
        });
      }

      #dispatchEffect(effect: StateEffect<unknown>, ownerId?: string): void {
        if (!this.#alive) return;
        if (!this.#deferring) {
          this.#view.dispatch({ effects: effect });
          return;
        }
        this.#pending.push(ownerId !== undefined ? { ownerId, effect } : { effect });
        if (this.#flushing) return;
        this.#flushing = true;
        Promise.resolve().then(() => {
          this.#flushing = false;
          if (!this.#alive || !this.#pending.length) {
            this.#pending = [];
            return;
          }
          const effects = this.#pending.map(item => item.effect);
          this.#pending = [];
          this.#view.dispatch({ effects });
        });
      }

      #teardownOwner(ownerId: string, clearDecorations: boolean): void {
        const entry = this.#watchers.get(ownerId);
        if (entry) {
          entry.active = false;
          this.#watchers.delete(ownerId);
          try {
            entry.stop();
          } catch {
          }
        }
        const beforePending = this.#pending.length;
        if (beforePending) {
          this.#pending = this.#pending.filter(item => item.ownerId !== ownerId);
        }
        const droppedPending = this.#pending.length !== beforePending;
        if (
          clearDecorations
          && this.#alive
          && (droppedPending || this.#view.state.field(notePanelsField, false)?.byOwner.has(ownerId))
        ) {
          this.#dispatchEffect(clearPanelsEffect.of({ ownerId }));
        }
      }

      #teardownAll(): void {
        this.#pending = [];
        for (const ownerId of [...this.#watchers.keys()]) {
          this.#teardownOwner(ownerId, false);
        }
        if (this.#alive && (this.#view.state.field(notePanelsField, false)?.byOwner.size ?? 0) > 0) {
          this.#dispatchEffect(clearPanelsEffect.of({}));
        }
      }

      #reconcile(): void {
        if (!this.#alive) return;
        const info = noteInfoOf(this.#view.state);
        if (!runtime.isActive() || !info || !info.note) {
          this.#teardownAll();
          return;
        }
        this.#note = info.note;
        this.#mode = info.mode;
        const wanted = new Map<string, ContributedNotePanels>();
        for (const item of runtime.contributors()) {
          wanted.set(item.id, item);
        }
        for (const existingId of [...this.#watchers.keys()]) {
          if (!wanted.has(existingId)) {
            this.#teardownOwner(existingId, true);
          }
        }
        const view = this.#view;
        for (const [ownerId, contributor] of wanted) {
          if (this.#watchers.has(ownerId)) continue;
          const token = { stop: () => {}, active: true };
          const host: NotePanelHost = {
            get note() {
              return noteInfoOf(view.state)?.note ?? "";
            },
            pane: this.#pane,
            get mode() {
              return noteInfoOf(view.state)?.mode ?? "live";
            },
            set: panels => {
              if (!token.active || !this.#alive) return;
              this.#dispatchEffect(setPanelsEffect.of({ ownerId, panels }), ownerId);
            },
          };
          this.#watchers.set(ownerId, token);
          try {
            const stop = contributor.code.watch(host);
            if (!token.active) {
              stop();
            } else {
              (token as { stop: () => void }).stop = stop;
            }
          } catch {
            this.#watchers.delete(ownerId);
          }
        }
      }

      update(update: ViewUpdate): void {
        const info = noteInfoOf(update.state);
        if (!info) {
          if (this.#watchers.size) {
            this.#deferring = true;
            this.#teardownAll();
            this.#deferring = false;
          }
          return;
        }
        if (info.note !== this.#note || info.mode !== this.#mode) {
          this.#note = info.note;
          this.#mode = info.mode;
          this.#deferring = true;
          this.#teardownAll();
          this.#reconcile();
          this.#deferring = false;
        }
      }

      destroy(): void {
        this.#alive = false;
        this.#pending = [];
        this.#unregister();
        for (const ownerId of [...this.#watchers.keys()]) {
          this.#teardownOwner(ownerId, false);
        }
      }
    },
  );

  return [notePanelsField, plugin];
}
