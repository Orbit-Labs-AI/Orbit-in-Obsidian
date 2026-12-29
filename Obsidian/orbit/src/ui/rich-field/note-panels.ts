import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type {
  ContributedNotePanels,
  NotePaneId,
  NotePanelHost,
  NotePanelSpec,
  NoteParagraph,
  NoteViewMode,
} from "../../contracts/editor.ts";
import { seatOf } from "../note-layer/index.ts";
import { isComposingKey } from "./core.ts";
import { NoteEffects, type EditorCalls } from "./editor-calls.ts";
import { setAccessibleLabel } from "./frame.ts";
import { Platform } from "./internals.ts";
import { noteInfoOf, paneIdOf, paragraphAt } from "./paragraph.ts";
import { picksOf } from "./picks.ts";
import { fieldLife } from "./ports.ts";
import { FIELD_WORDS, say } from "./words.ts";

export interface NotePanelsPaneHandle {
  sync(): void;
  clear(): void;
  focusPanel(): boolean;
  hasFocus(): boolean;
}

export interface NotePanelsRuntime {
  readonly calls: EditorCalls;
  isActive(): boolean;
  contributors(): readonly ContributedNotePanels[];
  registerPane(handle: NotePanelsPaneHandle): () => void;
}

interface PanelOwner {
  readonly id: string;
  readonly active: boolean;
  readonly calls: EditorCalls;
  readonly effects: NoteEffects;
}

interface TrackedPanel {
  readonly owner: PanelOwner;
  readonly spec: NotePanelSpec;
  readonly at: number;
}

interface PanelsState {
  readonly byOwner: ReadonlyMap<string, readonly TrackedPanel[]>;
  readonly decorations: DecorationSet;
}

const setPanelsEffect = StateEffect.define<{ readonly owner: PanelOwner; readonly panels: readonly NotePanelSpec[] }>();
const clearPanelsEffect = StateEffect.define<{ readonly ownerId?: string }>();
const removeOnePanelEffect = StateEffect.define<{ readonly ownerId: string; readonly id: string }>();

function clamp(n: number, len: number): number {
  return Math.max(0, Math.min(n, len));
}

const FOCUSABLE_SELECTOR = "button, a, input, select, textarea, [tabindex]";

function isFocusableControl(el: HTMLElement): boolean {
  if (el.getAttribute("disabled") !== null || el.getAttribute("aria-disabled") === "true") return false;
  if ((el as { disabled?: boolean }).disabled) return false;
  const tabAttr = el.getAttribute("tabindex");
  if (tabAttr === "-1" || (tabAttr === null && el.tabIndex < 0)) return false;
  if (el.tagName === "A" && el.getAttribute("href") === null && tabAttr === null) return false;
  return true;
}

function focusInsidePanel(panel: HTMLElement): boolean {
  for (const candidate of panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (isFocusableControl(candidate)) {
      candidate.focus();
      return true;
    }
  }
  panel.tabIndex = -1;
  panel.focus();
  return true;
}

function focusPanelInView(view: EditorView, step: 1 | -1 = 1): boolean {
  const panels = [...view.dom.querySelectorAll<HTMLElement>(".orbit-note-panel")];
  if (!panels.length) return false;
  const active = view.dom.ownerDocument.activeElement;
  const currentIndex = active ? panels.findIndex(panel => panel.contains(active)) : -1;
  if (currentIndex >= 0) {
    if (panels.length > 1) {
      const nextIndex = (currentIndex + step + panels.length) % panels.length;
      return focusInsidePanel(panels[nextIndex]!);
    }
    view.focus();
    return true;
  }
  const byOwner = view.state.field(notePanelsField, false)?.byOwner;
  let target: HTMLElement | undefined;
  if (byOwner?.size) {
    const head = view.state.selection.main.head;
    const cursorParagraph = paragraphAt(view.state.doc, head);
    const activePicks = picksOf(view.state);
    let bestSame: { ownerId: string; id: string; dist: number } | undefined;
    let bestAny: { ownerId: string; id: string; dist: number } | undefined;
    for (const [ownerId, list] of byOwner) {
      for (const tracked of list) {
        let anchorPos = clamp(tracked.at, view.state.doc.length);
        if (tracked.spec.pickId) {
          const pick = activePicks.find(item => item.id === tracked.spec.pickId);
          if (pick) anchorPos = clamp(pick.to, view.state.doc.length);
        }
        const para = paragraphAt(view.state.doc, anchorPos);
        const dist = Math.abs(anchorPos - head);
        if (para.from === cursorParagraph.from && para.to === cursorParagraph.to) {
          if (!bestSame || dist < bestSame.dist) bestSame = { ownerId, id: tracked.spec.id, dist };
        }
        if (!bestAny || dist < bestAny.dist) bestAny = { ownerId, id: tracked.spec.id, dist };
      }
    }
    const chosen = bestSame ?? bestAny;
    if (chosen) {
      target = panels.find(
        el =>
          el.getAttribute("data-orbit-panel-owner") === chosen.ownerId
          && el.getAttribute("data-orbit-panel-id") === chosen.id,
      );
    }
  }
  return focusInsidePanel(target ?? panels[0]!);
}

class NotePanelWidget extends WidgetType {
  readonly #owner: PanelOwner;
  readonly #spec: NotePanelSpec;
  readonly #note: string;
  readonly #paragraph: NoteParagraph;
  #endLife: (() => void) | undefined;
  #host: HTMLElement | undefined;
  #view: EditorView | undefined;

  constructor(owner: PanelOwner, spec: NotePanelSpec, note: string, paragraph: NoteParagraph) {
    super();
    this.#owner = owner;
    this.#spec = spec;
    this.#note = note;
    this.#paragraph = paragraph;
  }

  override eq(other: WidgetType): boolean {
    if (!(other instanceof NotePanelWidget)) return false;
    return (
      other.#owner === this.#owner
      && other.#spec.id === this.#spec.id
      && (other.#spec.key ?? other.#spec.id) === (this.#spec.key ?? this.#spec.id)
      && other.#spec.beside === this.#spec.beside
      && other.#note === this.#note
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const doc = view.dom.ownerDocument;
    const { beside } = this.#spec, host = doc.createElement(beside ? "span" : "div");
    host.className = "orbit-note-panel";
    if (beside) host.setAttribute("data-beside", "");
    host.contentEditable = "false";
    host.setAttribute("data-orbit-panel-owner", this.#owner.id);
    host.setAttribute("data-orbit-panel-id", this.#spec.id);
    const body = doc.createElement(beside ? "span" : "div");
    body.className = "orbit-note-panel-body";
    host.appendChild(body);
    if (this.#spec.label) {
      setAccessibleLabel(host, this.#spec.label, host);
    }
    const { calls, id: ownerId, effects } = this.#owner;
    const life = fieldLife(host, undefined, error => calls.fault(ownerId, "cleanup", error));
    this.#host = host;
    this.#view = view;
    life.on(host, "keydown", event => {
      if (event.defaultPrevented || isComposingKey(event) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        view.focus();
        return;
      }
      if (!Platform.isMobile && event.key === "F6") {
        event.preventDefault();
        event.stopPropagation();
        focusPanelInView(view, event.shiftKey ? -1 : 1);
      }
    });
    this.#endLife = () => life.end();
    const drawn = calls.run(ownerId, "render", () => {
      const cleanup = this.#spec.render(body, {
        id: this.#spec.id,
        note: this.#note,
        pane: paneIdOf(view),
        paragraph: this.#paragraph,
        life,
        close: () => {
          if (!life.ended) effects.send(removeOnePanelEffect.of({ ownerId, id: this.#spec.id }), ownerId);
        },
      });
      if (cleanup) life.own(cleanup);
      return true;
    });
    if (!drawn) {
      life.end();
      this.#endLife = calls.language.subscribe(now => { body.textContent = say(FIELD_WORDS.panelFailed, now); });
    }
    return host;
  }

  override ignoreEvent(): boolean {
    return true;
  }

  override destroy(): void {
    const host = this.#host;
    const view = this.#view;
    const active = host?.ownerDocument.activeElement;
    const hadFocus = Boolean(host && active && host.contains(active));
    this.#host = undefined;
    this.#view = undefined;
    this.#endLife?.();
    this.#endLife = undefined;
    if (hadFocus && view && host) void Promise.resolve().then(() => {
      if (!this.#owner.active) return;
      const { activeElement, body } = host.ownerDocument;
      if (!activeElement || activeElement === active || activeElement === body) view.focus();
    });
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
  for (const panels of byOwner.values()) {
    for (const tracked of panels) {
      let anchorPos = clamp(tracked.at, doc.length);
      if (tracked.spec.pickId) {
        const pick = activePicks.find(item => item.id === tracked.spec.pickId);
        if (pick) anchorPos = clamp(pick.to, doc.length);
      }
      const paragraph = paragraphAt(doc, anchorPos);
      if (tracked.spec.beside) {
        ranges.push(Decoration.widget({ side: 2, widget: new NotePanelWidget(tracked.owner, tracked.spec, note, paragraph) }).range(doc.lineAt(anchorPos).to));
        continue;
      }
      const { at, side } = seatOf(state, { ...paragraph, where: "after" });
      ranges.push(
        Decoration.widget({ block: true, side, widget: new NotePanelWidget(tracked.owner, tracked.spec, note, paragraph) }).range(at),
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
            list.map(item => ({ ...item, at: clamp(tr.changes.mapPos(item.at, 1), docLen) })),
          );
        } else {
          next.set(ownerId, list);
        }
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(setPanelsEffect)) {
        const { owner, panels } = effect.value;
        if (!panels.length) next.delete(owner.id);
        else next.set(owner.id, panels.map(spec => ({ owner, spec, at: clamp(spec.at, docLen) })));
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
      readonly #effects: NoteEffects;
      #note = "";
      #mode: NoteViewMode = "live";
      #alive = true;

      constructor(view: EditorView) {
        this.#view = view;
        this.#effects = new NoteEffects(view);
        this.#pane = paneIdOf(view);
        const info = noteInfoOf(view.state);
        if (info) {
          this.#note = info.note;
          this.#mode = info.mode;
          this.#reconcile();
        }
        this.#unregister = runtime.registerPane({
          sync: () => this.#reconcile(),
          clear: () => this.#teardownAll(),
          focusPanel: () => focusPanelInView(this.#view, 1),
          hasFocus: () => {
            if (this.#view.hasFocus) return true;
            const active = this.#view.dom.ownerDocument.activeElement;
            return Boolean(active && this.#view.dom.contains(active));
          },
        });
      }

      #teardownOwner(ownerId: string, clearDecorations: boolean): void {
        const entry = this.#watchers.get(ownerId);
        if (entry) {
          entry.active = false;
          this.#watchers.delete(ownerId);
          runtime.calls.run(ownerId, "stop", () => entry.stop());
        }
        this.#effects.drop(ownerId);
        if (clearDecorations && this.#alive && this.#view.state.field(notePanelsField, false)?.byOwner.has(ownerId)) {
          this.#effects.send(clearPanelsEffect.of({ ownerId }));
        }
      }

      #teardownAll(): void {
        this.#effects.drop();
        for (const ownerId of [...this.#watchers.keys()]) {
          this.#teardownOwner(ownerId, false);
        }
        if (this.#alive && (this.#view.state.field(notePanelsField, false)?.byOwner.size ?? 0) > 0) {
          this.#effects.send(clearPanelsEffect.of({}));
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
          const owner = { id: ownerId, calls: runtime.calls, effects: this.#effects, get active() { return token.active; } };
          const host: NotePanelHost = {
            get note() {
              return noteInfoOf(view.state)?.note ?? "";
            },
            pane: this.#pane,
            get mode() {
              return noteInfoOf(view.state)?.mode ?? "live";
            },
            text: () => view.state.doc.toString(),
            set: panels => {
              if (!token.active || !this.#alive) return;
              this.#effects.send(setPanelsEffect.of({ owner, panels }), ownerId);
            },
          };
          this.#watchers.set(ownerId, token);
          const stop = runtime.calls.run(ownerId, "watch", () => contributor.code.watch(host));
          if (!stop) this.#teardownOwner(ownerId, true);
          else if (!token.active) runtime.calls.run(ownerId, "stop", stop);
          else token.stop = stop;
        }
      }

      update(update: ViewUpdate): void {
        const info = noteInfoOf(update.state);
        if (!info) {
          if (this.#watchers.size) this.#teardownAll();
          return;
        }
        if (info.note !== this.#note || info.mode !== this.#mode) {
          this.#note = info.note;
          this.#mode = info.mode;
          this.#teardownAll();
          this.#reconcile();
        }
      }

      destroy(): void {
        this.#alive = false;
        this.#effects.drop();
        this.#unregister();
        for (const ownerId of [...this.#watchers.keys()]) {
          this.#teardownOwner(ownerId, false);
        }
      }
    },
  );

  const domHandlers = EditorView.domEventHandlers({
    keydown(event, view) {
      if (
        Platform.isMobile
        || event.defaultPrevented
        || isComposingKey(event)
        || event.key !== "F6"
        || event.altKey
        || event.ctrlKey
        || event.metaKey
      ) return false;
      if (!focusPanelInView(view, event.shiftKey ? -1 : 1)) return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
  });

  return [notePanelsField, plugin, domHandlers];
}
