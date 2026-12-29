import { EditorSelection, StateEffect, StateField, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type {
  ContributedNoteMarks,
  NoteMark,
  NoteMarkBadge,
  NoteMarkClick,
  NoteMarkHost,
  NotePaneId,
  NoteSpan,
  NoteViewMode,
} from "../../contracts/editor.ts";
import type { Life } from "../life.ts";
import { setAccessibleLabel } from "./frame.ts";
import { setIcon } from "./internals.ts";
import { noteInfoOf, paneIdOf, rectFromCoords } from "./paragraph.ts";
import { fieldLife } from "./ports.ts";

export interface NoteMarksPaneHandle {
  sync(): void;
  clear(): void;
}

export interface NoteMarksRuntime {
  isActive(): boolean;
  contributors(): readonly ContributedNoteMarks[];
  registerPane(handle: NoteMarksPaneHandle): () => void;
}

interface TrackedMark {
  readonly mark: NoteMark;
  readonly from: number;
  readonly to: number;
}

interface MarksState {
  readonly byOwner: ReadonlyMap<string, readonly TrackedMark[]>;
  readonly decorations: DecorationSet;
}

const setMarksEffect = StateEffect.define<{ readonly ownerId: string; readonly marks: readonly NoteMark[] }>();
const clearMarksEffect = StateEffect.define<{ readonly ownerId?: string }>();

const SAFE_ATTR = /^(?:data-[a-z0-9-]+|role|tabindex|title)$/i;
export const SAFE_CLASS = /^[a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+)*$/;

export function sanitizeAttrs(attrs: Readonly<Record<string, string>> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!attrs) return out;
  for (const [key, value] of Object.entries(attrs)) {
    if (SAFE_ATTR.test(key)) out[key] = value;
  }
  return out;
}

function clamp(n: number, len: number): number {
  return Math.max(0, Math.min(n, len));
}

class MarkBadgeWidget extends WidgetType {
  readonly #ownerId: string;
  readonly #markId: string;
  readonly #badge: NoteMarkBadge;

  constructor(ownerId: string, markId: string, badge: NoteMarkBadge) {
    super();
    this.#ownerId = ownerId;
    this.#markId = markId;
    this.#badge = badge;
  }

  override eq(other: WidgetType): boolean {
    if (!(other instanceof MarkBadgeWidget)) return false;
    return (
      other.#ownerId === this.#ownerId
      && other.#markId === this.#markId
      && other.#badge.text === this.#badge.text
      && other.#badge.icon === this.#badge.icon
      && other.#badge.label === this.#badge.label
      && other.#badge.tone === this.#badge.tone
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const doc = view.dom.ownerDocument;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "orbit-note-mark-badge";
    button.contentEditable = "false";
    button.tabIndex = 0;
    button.setAttribute("data-orbit-mark-owner", this.#ownerId);
    button.setAttribute("data-orbit-mark-id", this.#markId);
    if (this.#badge.tone) button.setAttribute("data-orbit-tone", this.#badge.tone);
    if (this.#badge.icon) {
      const iconHost = doc.createElement("span");
      iconHost.className = "orbit-note-mark-badge-icon";
      setIcon(iconHost, this.#badge.icon);
      button.appendChild(iconHost);
    }
    if (this.#badge.text) {
      const span = doc.createElement("span");
      span.textContent = this.#badge.text;
      button.appendChild(span);
    }
    if (this.#badge.label) {
      setAccessibleLabel(button, this.#badge.label, button);
    }
    return button;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

function buildDecorations(byOwner: ReadonlyMap<string, readonly TrackedMark[]>, doc: Text): DecorationSet {
  if (!byOwner.size) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  for (const [ownerId, list] of byOwner) {
    for (const tracked of list) {
      const { mark, from, to } = tracked;
      const tone = mark.tone ?? "accent";
      const extraClass = mark.className && SAFE_CLASS.test(mark.className) ? " " + mark.className : "";
      const attrs: Record<string, string> = {
        ...sanitizeAttrs(mark.attrs),
        "data-orbit-mark-owner": ownerId,
        "data-orbit-mark-id": mark.id,
        "data-orbit-tone": tone,
        ...(mark.title ? { title: mark.title } : {}),
      };
      const kind = mark.kind ?? "inline";
      if (kind === "line" || kind === "block") {
        const startLine = doc.lineAt(clamp(from, doc.length)).number;
        const endPos = to > from ? clamp(to - 1, doc.length) : clamp(from, doc.length);
        const endLine = doc.lineAt(endPos).number;
        for (let lineNo = startLine; lineNo <= endLine; lineNo++) {
          const line = doc.line(lineNo);
          ranges.push(
            Decoration.line({
              attributes: {
                ...attrs,
                class: "orbit-note-mark-line" + extraClass,
              },
            }).range(line.from),
          );
        }
        if (mark.badge) {
          const badgeLine = doc.line(startLine);
          ranges.push(
            Decoration.widget({
              side: 1,
              widget: new MarkBadgeWidget(ownerId, mark.id, mark.badge),
            }).range(badgeLine.to),
          );
        }
      } else {
        if (from < to) {
          ranges.push(
            Decoration.mark({
              class: "orbit-note-mark" + extraClass,
              attributes: attrs,
            }).range(from, to),
          );
        }
        if (mark.badge) {
          ranges.push(
            Decoration.widget({
              side: 1,
              widget: new MarkBadgeWidget(ownerId, mark.id, mark.badge),
            }).range(clamp(to, doc.length)),
          );
        }
      }
    }
  }
  return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
}

const noteMarksField = StateField.define<MarksState>({
  create: () => ({ byOwner: new Map(), decorations: Decoration.none }),
  update(prev, tr) {
    const hasEffect = tr.effects.some(effect => effect.is(setMarksEffect) || effect.is(clearMarksEffect));
    const noteChanged = noteInfoOf(tr.startState)?.note !== noteInfoOf(tr.state)?.note;
    if (!hasEffect && !tr.docChanged && !noteChanged) return prev;
    if (!hasEffect && prev.byOwner.size === 0) return prev;
    const next = new Map<string, readonly TrackedMark[]>();
    const docLen = tr.newDoc.length;
    if (!noteChanged) {
      for (const [ownerId, list] of prev.byOwner) {
        if (tr.docChanged) {
          const mapped: TrackedMark[] = [];
          for (const item of list) {
            const from = clamp(tr.changes.mapPos(item.from, 1), docLen);
            const to = clamp(tr.changes.mapPos(item.to, -1), docLen);
            mapped.push({ mark: item.mark, from, to: Math.max(from, to) });
          }
          next.set(ownerId, mapped);
        } else {
          next.set(ownerId, list);
        }
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(setMarksEffect)) {
        const { ownerId, marks } = effect.value;
        if (!marks.length) {
          next.delete(ownerId);
        } else {
          next.set(
            ownerId,
            marks.map(mark => {
              const from = clamp(mark.from, docLen);
              const to = clamp(Math.max(mark.from, mark.to), docLen);
              return { mark, from, to };
            }),
          );
        }
      } else if (effect.is(clearMarksEffect)) {
        if (effect.value.ownerId === undefined) next.clear();
        else next.delete(effect.value.ownerId);
      }
    }
    return {
      byOwner: next,
      decorations: buildDecorations(next, tr.newDoc),
    };
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
});

function findMarkElement(root: HTMLElement, ownerId: string, markId: string): HTMLElement | null {
  const candidates = root.querySelectorAll?.("[data-orbit-mark-owner][data-orbit-mark-id]");
  if (!candidates) return null;
  for (const el of candidates) {
    if (
      el.getAttribute("data-orbit-mark-owner") === ownerId
      && el.getAttribute("data-orbit-mark-id") === markId
    ) {
      return el as HTMLElement;
    }
  }
  return null;
}

export function createNoteMarksExtension(runtime: NoteMarksRuntime): Extension {
  const lookupClick = (
    view: EditorView,
    target: EventTarget | null,
  ): {
    readonly contributor: ContributedNoteMarks;
    readonly tracked: TrackedMark;
    readonly el: HTMLElement;
    readonly note: string;
    readonly mode: Exclude<NoteViewMode, "reading">;
  } | null => {
    if (!runtime.isActive() || !target || typeof (target as Element).closest !== "function") return null;
    const info = noteInfoOf(view.state);
    if (!info) return null;
    const matched = (target as Element).closest("[data-orbit-mark-owner][data-orbit-mark-id]") as HTMLElement | null;
    if (!matched || !view.dom.contains(matched)) return null;
    const ownerId = matched.getAttribute("data-orbit-mark-owner");
    const markId = matched.getAttribute("data-orbit-mark-id");
    if (!ownerId || !markId) return null;
    const contributor = runtime.contributors().find(item => item.id === ownerId);
    if (!contributor) return null;
    const state = view.state.field(noteMarksField, false);
    const tracked = state?.byOwner.get(ownerId)?.find(item => item.mark.id === markId);
    if (!tracked) return null;
    return { contributor, tracked, el: matched, note: info.note, mode: info.mode };
  };

  const makeClickPayload = (
    found: NonNullable<ReturnType<typeof lookupClick>>,
    view: EditorView,
    event: Event,
  ): NoteMarkClick => ({
    mark: { ...found.tracked.mark, from: found.tracked.from, to: found.tracked.to },
    note: found.note,
    pane: paneIdOf(view),
    mode: found.mode,
    event,
    target: found.el,
    rect: found.el.getBoundingClientRect(),
  });

  let lastHover: { readonly pane: NotePaneId; readonly owner: string; readonly id: string } | null = null;

  const clearHoverIf = (pane: NotePaneId, ownerId?: string): void => {
    if (!lastHover || lastHover.pane !== pane) return;
    if (ownerId !== undefined && lastHover.owner !== ownerId) return;
    const prevOwner = lastHover.owner;
    lastHover = null;
    runtime.contributors().find(c => c.id === prevOwner)?.code.onHover?.(null);
  };

  const plugin = ViewPlugin.fromClass(
    class {
      readonly #view: EditorView;
      readonly #pane: NotePaneId;
      readonly #unregister: () => void;
      readonly #watchers = new Map<
        string,
        { stop: () => void; active: boolean; readonly cleanups: Set<() => void> }
      >();
      readonly #viewportListeners = new Set<() => void>();
      readonly #changeListeners = new Set<(changed: readonly NoteSpan[]) => void>();
      #pending: { readonly ownerId?: string; readonly effect: StateEffect<unknown> }[] = [];
      #flushing = false;
      #deferring = false;
      #scrollLife: Life | undefined;
      #note = "";
      #mode: Exclude<NoteViewMode, "reading"> = "live";
      #alive = true;

      constructor(view: EditorView) {
        this.#view = view;
        this.#pane = paneIdOf(view);
        if (view.scrollDOM) {
          this.#scrollLife = fieldLife(view.scrollDOM);
          this.#scrollLife.on(view.scrollDOM, "scroll", () => {
            this.#notifyViewport();
          }, { passive: true });
        }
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

      #notifyViewport(): void {
        for (const fn of [...this.#viewportListeners]) {
          try {
            fn();
          } catch {
          }
        }
      }

      #teardownOwner(ownerId: string, clearDecorations: boolean): void {
        const entry = this.#watchers.get(ownerId);
        if (entry) {
          entry.active = false;
          this.#watchers.delete(ownerId);
          for (const cleanup of [...entry.cleanups]) {
            cleanup();
          }
          entry.cleanups.clear();
          try {
            entry.stop();
          } catch {
          }
        }
        clearHoverIf(this.#pane, ownerId);
        const beforePending = this.#pending.length;
        if (beforePending) {
          this.#pending = this.#pending.filter(item => item.ownerId !== ownerId);
        }
        const droppedPending = this.#pending.length !== beforePending;
        if (
          clearDecorations
          && this.#alive
          && (droppedPending || this.#view.state.field(noteMarksField, false)?.byOwner.has(ownerId))
        ) {
          this.#dispatchEffect(clearMarksEffect.of({ ownerId }));
        }
      }

      #teardownAll(): void {
        this.#pending = [];
        clearHoverIf(this.#pane);
        for (const ownerId of [...this.#watchers.keys()]) {
          this.#teardownOwner(ownerId, false);
        }
        this.#viewportListeners.clear();
        this.#changeListeners.clear();
        if (this.#alive && (this.#view.state.field(noteMarksField, false)?.byOwner.size ?? 0) > 0) {
          this.#dispatchEffect(clearMarksEffect.of({}));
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
        const wanted = new Map<string, ContributedNoteMarks>();
        for (const item of runtime.contributors()) {
          if (item.data.modes && !item.data.modes.includes(info.mode)) continue;
          wanted.set(item.id, item);
        }
        for (const existingId of [...this.#watchers.keys()]) {
          if (!wanted.has(existingId)) {
            this.#teardownOwner(existingId, true);
          }
        }
        for (const [ownerId, contributor] of wanted) {
          if (this.#watchers.has(ownerId)) continue;
          const token = { stop: () => {}, active: true, cleanups: new Set<() => void>() };
          const host: NoteMarkHost = {
            get note() {
              return noteInfoOf(view.state)?.note ?? "";
            },
            pane: this.#pane,
            get mode() {
              return noteInfoOf(view.state)?.mode ?? "live";
            },
            get length() {
              return view.state.doc.length;
            },
            set: marks => {
              if (!token.active || !this.#alive) return;
              this.#dispatchEffect(setMarksEffect.of({ ownerId, marks }), ownerId);
            },
            slice: (from, to) => {
              const len = view.state.doc.length;
              const a = clamp(from, len);
              const b = clamp(Math.max(a, to), len);
              return view.state.doc.sliceString(a, b);
            },
            visible: () => view.visibleRanges.map(({ from, to }) => ({ from, to })),
            rectOf: id => {
              const el = findMarkElement(view.dom, ownerId, id);
              if (el) return el.getBoundingClientRect();
              const tracked = view.state.field(noteMarksField, false)?.byOwner.get(ownerId)?.find(m => m.mark.id === id);
              if (!tracked) return null;
              return rectFromCoords(view.coordsAtPos(tracked.from)) ?? null;
            },
            scrollTo: (from, to) => {
              const len = view.state.doc.length;
              const a = clamp(from, len);
              const b = clamp(to ?? a, len);
              view.dispatch({
                effects: EditorView.scrollIntoView(EditorSelection.range(a, Math.max(a, b)), { y: "center" }),
              });
            },
            onViewport: listener => {
              if (!token.active || !this.#alive) return () => {};
              this.#viewportListeners.add(listener);
              const off = (): void => {
                this.#viewportListeners.delete(listener);
                token.cleanups.delete(off);
              };
              token.cleanups.add(off);
              return off;
            },
            onChange: listener => {
              if (!token.active || !this.#alive) return () => {};
              this.#changeListeners.add(listener);
              const off = (): void => {
                this.#changeListeners.delete(listener);
                token.cleanups.delete(off);
              };
              token.cleanups.add(off);
              return off;
            },
          };
          const view = this.#view;
          this.#watchers.set(ownerId, token);
          try {
            const stop = contributor.code.watch(host);
            if (!token.active) {
              stop();
            } else {
              token.stop = stop;
            }
          } catch {
            for (const cleanup of [...token.cleanups]) cleanup();
            token.cleanups.clear();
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
          return;
        }
        if (update.docChanged && this.#changeListeners.size) {
          const changed: NoteSpan[] = [];
          update.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
            changed.push({ from: fromB, to: toB });
          });
          if (changed.length) {
            for (const fn of [...this.#changeListeners]) {
              try {
                fn(changed);
              } catch {
              }
            }
          }
        }
        if ((update.viewportChanged || update.geometryChanged) && this.#viewportListeners.size) {
          this.#notifyViewport();
        }
      }

      destroy(): void {
        this.#alive = false;
        this.#pending = [];
        this.#unregister();
        this.#scrollLife?.end();
        this.#scrollLife = undefined;
        for (const ownerId of [...this.#watchers.keys()]) {
          this.#teardownOwner(ownerId, false);
        }
        this.#viewportListeners.clear();
        this.#changeListeners.clear();
      }
    },
  );

  const lookupClickByPos = (
    view: EditorView,
    event: MouseEvent,
  ): NonNullable<ReturnType<typeof lookupClick>> | null => {
    if (!runtime.isActive() || typeof view.posAtCoords !== "function") return null;
    const info = noteInfoOf(view.state);
    if (!info) return null;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return null;
    const state = view.state.field(noteMarksField, false);
    if (!state?.byOwner.size) return null;
    for (const contributor of runtime.contributors()) {
      if (!contributor.code.onClick) continue;
      const list = state.byOwner.get(contributor.id);
      if (!list) continue;
      const tracked = list.find(item => pos >= item.from && pos <= item.to);
      if (!tracked) continue;
      const el = findMarkElement(view.dom, contributor.id, tracked.mark.id) ?? view.dom;
      return { contributor, tracked, el, note: info.note, mode: info.mode };
    }
    return null;
  };

  const domHandlers = EditorView.domEventHandlers({
    click(event, view) {
      const found = lookupClick(view, event.target) ?? lookupClickByPos(view, event);
      if (!found?.contributor.code.onClick) return false;
      found.contributor.code.onClick(makeClickPayload(found, view, event));
      return false;
    },
    keydown(event, view) {
      if (event.key !== "Enter" && event.key !== " ") return false;
      const target = event.target as HTMLElement | null;
      if (!target?.classList?.contains("orbit-note-mark-badge")) return false;
      const found = lookupClick(view, target);
      if (!found?.contributor.code.onClick) return false;
      event.preventDefault();
      event.stopPropagation();
      found.contributor.code.onClick(makeClickPayload(found, view, event));
      return true;
    },
    mouseover(event, view) {
      if (!runtime.contributors().some(c => c.code.onHover)) return false;
      const found = lookupClick(view, event.target);
      const pane = paneIdOf(view);
      const next = found ? { pane, owner: found.contributor.id, id: found.tracked.mark.id } : null;
      if (
        lastHover?.pane === next?.pane
        && lastHover?.owner === next?.owner
        && lastHover?.id === next?.id
      ) {
        return false;
      }
      if (lastHover && lastHover.owner !== next?.owner) {
        runtime.contributors().find(c => c.id === lastHover!.owner)?.code.onHover?.(null);
      }
      lastHover = next;
      if (found) {
        found.contributor.code.onHover?.(makeClickPayload(found, view, event));
      }
      return false;
    },
    mouseout(event, view) {
      if (!lastHover) return false;
      const pane = paneIdOf(view);
      if (lastHover.pane !== pane) return false;
      const next = lookupClick(view, event.relatedTarget);
      if (next && next.contributor.id === lastHover.owner && next.tracked.mark.id === lastHover.id) return false;
      const prevOwner = lastHover.owner;
      lastHover = null;
      runtime.contributors().find(c => c.id === prevOwner)?.code.onHover?.(null);
      return false;
    },
  });

  return [noteMarksField, plugin, domHandlers];
}
