import { EditorSelection, StateEffect, StateField, Transaction, type Extension, type Range, type Text as CMText } from "@codemirror/state";
import { BlockType, Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type {
  ContributedNoteMarks,
  NoteEditStep,
  NoteMark,
  NoteMarkBadge,
  NoteMarkClick,
  NoteMarkHost,
  NotePaneId,
  NoteSpan,
  NoteViewMode,
} from "../../contracts/editor.ts";
import type { Life } from "../life.ts";
import { standInMarks, type StandInMark } from "../note-layer/stand-ins.ts";
import { NoteEffects, type EditorCalls } from "./editor-calls.ts";
import { setIcon } from "./internals.ts";
import { noteInfoOf, paneIdOf, rectFromCoords } from "./paragraph.ts";
import { fieldLife } from "./ports.ts";

export interface NoteMarksPaneHandle {
  sync(): void;
  clear(): void;
}

export interface NoteMarksRuntime {
  readonly calls: EditorCalls;
  isActive(): boolean;
  contributors(): readonly ContributedNoteMarks[];
  registerPane(handle: NoteMarksPaneHandle): () => void;
}

type ChangeListener = Parameters<NoteMarkHost["onChange"]>[0];
type MarkSurface = Omit<NoteMarkHost, "version" | "onChange" | "onViewport" | "set"> & {
  set(marks: readonly NoteMark[]): void;
};

interface Watcher {
  readonly change: Set<ChangeListener>;
  readonly viewport: Set<() => void>;
  stop?: () => void;
}

export class MarkWatchers {
  readonly #owners = new Map<string, Watcher>();
  readonly #calls: EditorCalls;
  readonly #remove: (owner: string) => void;
  #version = Symbol();

  constructor(calls: EditorCalls, remove: (owner: string) => void) {
    this.#calls = calls;
    this.#remove = remove;
  }

  get size(): number {
    return this.#owners.size;
  }

  #drop(id: string): void {
    const watcher = this.#owners.get(id);
    if (!watcher) return;
    this.#owners.delete(id);
    watcher.change.clear();
    watcher.viewport.clear();
    this.#remove(id);
    if (watcher.stop) this.#calls.run(id, "stop", watcher.stop);
  }

  clear(): void {
    for (const id of this.#owners.keys()) this.#drop(id);
  }

  sync(
    items: readonly ContributedNoteMarks[],
    create: (owner: ContributedNoteMarks) => MarkSurface,
    checkSource?: () => boolean,
  ): void {
    for (const id of this.#owners.keys()) {
      if (!items.some(item => item.id === id)) this.#drop(id);
    }
    for (const item of items) {
      const { id } = item;
      if (this.#owners.has(id)) continue;
      const watcher: Watcher = { change: new Set(), viewport: new Set() };
      this.#owners.set(id, watcher);
      const active = () => this.#owners.get(id) === watcher;
      const surface = create(item);
      const version = () => this.#version;
      const host: NoteMarkHost = {
        ...surface,
        get length() { return surface.length; },
        get version() { return version(); },
        set: (marks, source) => {
          if (!active()) return false;
          if (checkSource?.() === false || source !== this.#version) {
            this.#calls.fault(id, "set", new Error("Note marks require the current source version"));
            return false;
          }
          surface.set(marks.filter(mark => mark.from >= 0 && mark.from < mark.to && mark.to <= surface.length));
          return true;
        },
        onChange: listener => {
          if (active()) watcher.change.add(listener);
          return () => watcher.change.delete(listener);
        },
        onViewport: listener => {
          if (active()) watcher.viewport.add(listener);
          return () => watcher.viewport.delete(listener);
        },
      };
      const stop = this.#calls.run(id, "watch", () => item.code.watch(host));
      if (!active()) {
        if (stop) this.#calls.run(id, "stop", stop);
      } else if (stop) watcher.stop = stop;
      else this.#drop(id);
    }
  }

  changed(spans: readonly NoteSpan[], step?: NoteEditStep): void {
    this.#version = Symbol();
    for (const [id, watcher] of this.#owners) {
      for (const notify of [...watcher.change]) this.#calls.run(id, "onChange", () => notify(spans, step));
    }
  }

  viewport(): void {
    for (const [id, watcher] of this.#owners) {
      for (const notify of [...watcher.viewport]) this.#calls.run(id, "onViewport", notify);
    }
  }
}

interface MarksState {
  readonly byOwner: ReadonlyMap<string, readonly NoteMark[]>;
  readonly decorations: DecorationSet;
}

function mapMarks(marks: readonly NoteMark[], step: NoteEditStep): NoteMark[] {
  return marks.map(mark => ({
    ...mark, from: step.mapPos(mark.from, 1), to: step.mapPos(mark.to, -1),
  })).filter(mark => mark.from < mark.to);
}

const setMarksEffect = StateEffect.define<{ readonly ownerId: string; readonly marks: readonly NoteMark[] }>({
  map: ({ ownerId, marks }, step) => ({ ownerId, marks: mapMarks(marks, step) }),
});
const clearMarksEffect = StateEffect.define<string>();

const SAFE_ATTR = /^(?:data-[a-z0-9-]+|role|tabindex|title)$/i;
export const SAFE_CLASS = /^[a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+)*$/;

function sanitizeAttrs(attrs: Readonly<Record<string, string>> | undefined): Record<string, string> {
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

export class MarkBadgeWidget extends WidgetType {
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
      && other.#badge.still === this.#badge.still
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    return this.render(view.dom.ownerDocument);
  }

  render(doc: Document): HTMLElement {
    const { still } = this.#badge, button = doc.createElement(still ? "span" : "button");
    button.className = "orbit orbit-note-mark-badge";
    button.contentEditable = "false";
    if (!still) {
      button.setAttribute("type", "button");
      button.tabIndex = 0;
    }
    button.setAttribute("data-orbit-mark-owner", this.#ownerId);
    button.setAttribute("data-orbit-mark-id", this.#markId);
    if (this.#badge.tone) button.setAttribute("data-orbit-tone", this.#badge.tone);
    if (this.#badge.icon) {
      const iconHost = doc.createElement("span");
      iconHost.className = "orbit orbit-note-mark-badge-icon";
      setIcon(iconHost, this.#badge.icon);
      button.appendChild(iconHost);
    }
    if (this.#badge.text) button.setAttribute("data-orbit-text", this.#badge.text);
    if (this.#badge.label) button.setAttribute("data-orbit-label", this.#badge.label);
    return button;
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === "keydown" || event.type === "keyup";
  }
}

export function markAttrs(ownerId: string, mark: NoteMark): Record<string, string> {
  return {
    ...sanitizeAttrs(mark.attrs),
    "data-orbit-mark-owner": ownerId,
    "data-orbit-mark-id": mark.id,
    "data-orbit-tone": mark.tone ?? "accent",
    ...(mark.title ? { title: mark.title } : {}),
  };
}

interface AppliedWidgetMark {
  readonly classes: readonly string[];
  readonly prevAttrs: ReadonlyMap<string, string | null>;
  readonly signature: string;
}

interface DesiredWidgetMark {
  readonly classes: readonly string[];
  readonly attrs: Readonly<Record<string, string>>;
  readonly signature: string;
}

function tableColumnAt(lineText: string, ch: number): number {
  let i = 0;
  while (i < lineText.length && (lineText[i] === " " || lineText[i] === "\t")) i++;
  if (lineText[i] === "|") i++;
  if (ch < i) return -1;
  let col = 0;
  while (i < ch && i < lineText.length) {
    const c = lineText[i]!;
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "`") {
      let ticks = 1;
      while (lineText[i + ticks] === "`") ticks++;
      const close = lineText.indexOf("`".repeat(ticks), i + ticks);
      if (close >= 0) {
        i = close + ticks;
        continue;
      }
      i += ticks;
      continue;
    }
    if (c === "|") col++;
    i++;
  }
  return col;
}

function firstTableLine(doc: CMText, widgetFrom: number, widgetTo: number): number {
  const start = doc.lineAt(widgetFrom).number;
  const end = doc.lineAt(Math.max(widgetFrom, widgetTo - 1)).number;
  for (let n = start; n <= end; n++) {
    if (doc.line(n).text.includes("|")) return n;
  }
  return start;
}

function findTableTarget(
  widgetEl: HTMLElement,
  doc: CMText,
  widgetFrom: number,
  widgetTo: number,
  markFrom: number,
  markTo: number,
): { readonly el: HTMLElement; readonly isCell: boolean } | null {
  const firstLine = firstTableLine(doc, widgetFrom, widgetTo);
  const markLine = doc.lineAt(markFrom);
  const offset = markLine.number - firstLine;
  if (offset < 0 || offset === 1) return null;
  const domRow = offset === 0 ? 0 : offset - 1;
  const rows = widgetEl.querySelectorAll<HTMLElement>("tr");
  const row = rows[domRow];
  if (!row) return null;
  const startCol = tableColumnAt(markLine.text, markFrom - markLine.from);
  const endPos = Math.max(markFrom, markTo - 1);
  const endCol = tableColumnAt(markLine.text, endPos - markLine.from);
  if (startCol >= 0 && startCol === endCol) {
    const cell = row.querySelectorAll<HTMLElement>("th, td")[startCol];
    if (cell) return { el: cell, isCell: true };
  }
  return { el: row, isCell: false };
}

function findCalloutPart(widgetEl: HTMLElement, rawSlice: string, taken: ReadonlySet<HTMLElement>): HTMLElement | null {
  const needle = rawSlice.replace(/^>\s?/gm, "").trim();
  if (!needle) return null;
  const parts = widgetEl.querySelectorAll<HTMLElement>(".callout-title-inner, .callout-title, p, li, pre");
  let best: HTMLElement | null = null;
  for (const part of parts) {
    if (taken.has(part)) continue;
    const text = part.textContent ?? "";
    if (!text.includes(needle)) continue;
    if (!best || text.length < (best.textContent ?? "").length) best = part;
  }
  return best;
}

function replacedWidgetsOf(view: EditorView): Array<{ readonly el: HTMLElement; readonly from: number; readonly to: number }> {
  const content = view.contentDOM ?? view.dom;
  if (!content || typeof view.posAtDOM !== "function") return [];
  const doc = view.state.doc;
  const widgetRanges = new Map<number, number>();
  const lineBlocks = (view as unknown as { readonly viewportLineBlocks?: readonly { from: number; to: number; type: unknown }[] }).viewportLineBlocks;
  if (Array.isArray(lineBlocks)) {
    for (const block of lineBlocks) {
      const parts = Array.isArray(block.type) ? block.type as readonly { from: number; to: number; type: unknown }[] : [block];
      for (const part of parts) {
        if (part.type === BlockType.WidgetRange && part.to > part.from) widgetRanges.set(part.from, part.to);
      }
    }
  }
  const widgets: Array<{ readonly el: HTMLElement; readonly from: number; readonly to: number }> = [];
  let childIndex = 0;
  for (let node = content.firstChild; node; node = node.nextSibling, childIndex++) {
    if (node.nodeType !== 1) continue;
    const el = node as HTMLElement;
    if (
      el.classList.contains("cm-line")
      || el.classList.contains("orbit-note-panel")
      || el.classList.contains("cm-gap")
      || el.classList.contains("cm-widgetBuffer")
    ) continue;
    let from = -1;
    try {
      from = view.posAtDOM(el, 0);
    } catch {
      continue;
    }
    if (from < 0 || from >= doc.length) continue;
    let to = widgetRanges.get(from) ?? -1;
    if (to <= from && el.parentNode) {
      try {
        const nextFrom = view.posAtDOM(el.parentNode, childIndex + 1);
        if (nextFrom > from) {
          to = nextFrom < doc.length && doc.sliceString(nextFrom - 1, nextFrom) === "\n" ? nextFrom - 1 : nextFrom;
        }
      } catch {
        to = -1;
      }
    }
    if (to > from) widgets.push({ el, from, to });
  }
  return widgets;
}

function desiredForWidgetMarks(
  view: EditorView,
  byOwner: MarksState["byOwner"],
): Map<HTMLElement, DesiredWidgetMark> {
  const desired = new Map<HTMLElement, DesiredWidgetMark>();
  const widgets = replacedWidgetsOf(view);
  if (!widgets.length) return desired;
  const doc = view.state.doc;
  const allMarks: Array<{ readonly ownerId: string; readonly mark: NoteMark }> = [];
  for (const [ownerId, list] of byOwner) {
    for (const mark of list) allMarks.push({ ownerId, mark });
  }
  for (const widget of widgets) {
    const overlapping = allMarks.filter(({ mark }) => mark.from < widget.to && mark.to > widget.from);
    if (!overlapping.length) continue;
    const isTable = widget.el.classList.contains("cm-table-widget") || Boolean(widget.el.querySelector("table"));
    const coversWidget = (mark: NoteMark) =>
      (mark.from <= widget.from || doc.sliceString(widget.from, mark.from).trim().length === 0)
      && (mark.to >= widget.to || doc.sliceString(mark.to, widget.to).trim().length === 0);
    const ordered = [...overlapping].sort((a, b) => Number(coversWidget(b.mark)) - Number(coversWidget(a.mark)));
    for (const { ownerId, mark } of ordered) {
      const extra = mark.className && SAFE_CLASS.test(mark.className) ? mark.className.split(/\s+/).filter(Boolean) : [];
      const attrs = markAttrs(ownerId, mark);
      let target: HTMLElement | null = null;
      let baseClasses: string[] = ["orbit-note-mark-widget"];
      if (!coversWidget(mark) && mark.from >= widget.from && mark.to <= widget.to) {
        if (isTable && doc.lineAt(mark.from).number === doc.lineAt(mark.to - 1).number) {
          const hit = findTableTarget(widget.el, doc, widget.from, widget.to, mark.from, mark.to);
          if (hit && !desired.has(hit.el)) {
            target = hit.el;
            baseClasses = hit.isCell ? ["orbit-note-mark", "orbit-note-mark-widget-cell"] : ["orbit-note-mark-widget"];
          }
        } else {
          const part = findCalloutPart(widget.el, doc.sliceString(mark.from, mark.to), new Set(desired.keys()));
          if (part) {
            target = part;
            baseClasses = ["orbit-note-mark", "orbit-note-mark-widget-cell"];
          }
        }
      }
      if (!target && !desired.has(widget.el)) {
        target = widget.el;
      }
      if (!target) continue;
      const classes = [...baseClasses, ...extra];
      const signature = classes.join(" ") + "|" + JSON.stringify(attrs);
      desired.set(target, { classes, attrs, signature });
    }
  }
  return desired;
}

function buildDecorations(byOwner: MarksState["byOwner"], doc: CMText): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const [ownerId, list] of byOwner) {
    for (const mark of list) {
      const { from, to } = mark;
      const extra = mark.className && SAFE_CLASS.test(mark.className) ? " " + mark.className : "";
      const attributes = markAttrs(ownerId, mark);
      let badgeAt = to;
      if (mark.kind === "line" || mark.kind === "block") {
        const first = doc.lineAt(from);
        const last = doc.lineAt(to - 1);
        badgeAt = first.to;
        for (let n = first.number; n <= last.number; n++) {
          const line = Decoration.line({ attributes: { ...attributes, class: "orbit-note-mark-line" + extra } });
          ranges.push(line.range(doc.line(n).from));
        }
      } else {
        ranges.push(Decoration.mark({ class: "orbit-note-mark" + extra, attributes }).range(from, to));
      }
      if (mark.badge) {
        const widget = new MarkBadgeWidget(ownerId, mark.id, mark.badge);
        ranges.push(Decoration.widget({ side: 1, widget }).range(badgeAt));
      }
    }
  }
  return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
}

const noteMarksField = StateField.define<MarksState>({
  create: () => ({ byOwner: new Map(), decorations: Decoration.none }),
  update(prev, tr) {
    const hasEffect = tr.effects.some(effect => effect.is(setMarksEffect) || effect.is(clearMarksEffect));
    if (!hasEffect && !prev.byOwner.size) return prev;
    const noteChanged = noteInfoOf(tr.startState)?.note !== noteInfoOf(tr.state)?.note;
    if (!hasEffect && !tr.docChanged && !noteChanged) return prev;
    const next = new Map(noteChanged ? [] : prev.byOwner);
    if (tr.docChanged) {
      for (const [id, list] of next) {
        const mapped = mapMarks(list, tr.changes);
        if (mapped.length) next.set(id, mapped);
        else next.delete(id);
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(setMarksEffect)) {
        const { ownerId, marks } = effect.value;
        if (marks.length) next.set(ownerId, marks);
        else next.delete(ownerId);
      } else if (effect.is(clearMarksEffect)) next.delete(effect.value);
    }
    return { byOwner: next, decorations: buildDecorations(next, tr.newDoc) };
  },
  provide: field => [
    EditorView.decorations.from(field, value => value.decorations),
    standInMarks.of(state => {
      const byOwner = state.field(field, false)?.byOwner;
      if (!byOwner?.size) return [];
      const out: StandInMark[] = [];
      for (const [ownerId, list] of byOwner) for (const mark of list) out.push({ ownerId, ...mark });
      return out;
    }),
  ],
});

const markSelector = "[data-orbit-mark-owner][data-orbit-mark-id]";

function findMarkElement(root: HTMLElement, ownerId: string, markId: string): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>(markSelector)) {
    if (el.getAttribute("data-orbit-mark-owner") === ownerId && el.getAttribute("data-orbit-mark-id") === markId) return el;
  }
  return null;
}

function textNodesOf(root: HTMLElement): Text[] {
  const out: Text[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      out.push(node as Text);
      return;
    }
    if (node.nodeType === 1) {
      const el = node as HTMLElement;
      if (el.classList?.contains("orbit-note-mark-badge")) return;
      for (let child = el.firstChild; child; child = child.nextSibling) {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

export function overWords(el: HTMLElement, event: MouseEvent): boolean {
  const contains = (rects: DOMRectList) => {
    for (const r of rects) {
      if (event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom) return true;
    }
    return false;
  };
  if (!el.classList.contains("orbit-note-mark-line")) return contains(el.getClientRects());
  const range = el.ownerDocument.createRange();
  return textNodesOf(el).some(node => {
    range.selectNodeContents(node);
    return contains(range.getClientRects());
  });
}

export function createNoteMarksExtension(runtime: NoteMarksRuntime): Extension {
  const lookup = (view: EditorView, target: EventTarget | null, method: "onClick" | "onHover", pointer?: MouseEvent) => {
    const info = noteInfoOf(view.state);
    const owners = view.state.field(noteMarksField, false)?.byOwner;
    if (!runtime.isActive() || !info || !owners?.size) return null;
    const contributors = runtime.contributors();
    const resolve = (el: HTMLElement) => {
      const owner = el.getAttribute("data-orbit-mark-owner");
      const id = el.getAttribute("data-orbit-mark-id");
      const contributor = contributors.find(c => c.id === owner && c.code[method]);
      const mark = contributor && owners.get(contributor.id)?.find(m => m.id === id);
      if (!contributor || !mark) return null;
      const payload = (event: Event): NoteMarkClick => ({
        mark, note: info.note, pane: paneIdOf(view), mode: info.mode, event, target: el, rect: el.getBoundingClientRect(),
      });
      return { contributor, mark, payload };
    };
    let el = (target as Element | null)?.closest?.<HTMLElement>(markSelector);
    while (el && view.dom.contains(el)) {
      const found = resolve(el);
      const keyboard = pointer?.detail === 0 && el.classList.contains("orbit-note-mark-badge");
      if (found && (!pointer || keyboard || overWords(el, pointer))) return found;
      el = (el.parentNode as Element | null)?.closest?.<HTMLElement>(markSelector);
    }
    if (!pointer || typeof view.posAtCoords !== "function") return null;
    const pos = view.posAtCoords({ x: pointer.clientX, y: pointer.clientY });
    if (pos === null) return null;
    for (const candidate of Array.from(view.dom.querySelectorAll<HTMLElement>(".orbit-note-mark")).reverse()) {
      const found = resolve(candidate);
      if (found && pos >= found.mark.from && pos <= found.mark.to && overWords(candidate, pointer)) return found;
    }
    return null;
  };

  let lastHover: { pane: NotePaneId; owner: string; id: string } | null = null;

  const clearHoverIf = (pane: NotePaneId, ownerId?: string): void => {
    if (!lastHover || lastHover.pane !== pane || (ownerId !== undefined && lastHover.owner !== ownerId)) return;
    const owner = lastHover.owner;
    lastHover = null;
    runtime.calls.run(owner, "onHover", () => runtime.contributors().find(c => c.id === owner)?.code.onHover?.(null));
  };

  const plugin = ViewPlugin.fromClass(
    class {
      readonly #view: EditorView;
      readonly #unregister: () => void;
      readonly #watchers: MarkWatchers;
      readonly #effects: NoteEffects;
      readonly #scrollLife?: Life;
      readonly #appliedWidgets = new Map<HTMLElement, AppliedWidgetMark>();
      #note = "";
      #mode: NoteViewMode = "live";
      #alive = true;

      constructor(view: EditorView) {
        this.#view = view;
        this.#effects = new NoteEffects(view);
        this.#watchers = new MarkWatchers(runtime.calls, ownerId => {
          clearHoverIf(paneIdOf(view), ownerId);
          this.#effects.drop(ownerId);
          if (this.#alive && view.state.field(noteMarksField, false)?.byOwner.has(ownerId)) {
            this.#effects.send(clearMarksEffect.of(ownerId));
          }
        });
        if (view.scrollDOM) {
          this.#scrollLife = fieldLife(view.scrollDOM);
          this.#scrollLife.on(view.scrollDOM, "scroll", () => this.#watchers.viewport(), { passive: true });
        }
        this.#reconcile();
        this.#unregister = runtime.registerPane({
          sync: () => this.#reconcile(),
          clear: () => this.#watchers.clear(),
        });
      }

      #restoreWidget(el: HTMLElement, applied: AppliedWidgetMark): void {
        for (const cls of applied.classes) el.classList.remove(cls);
        for (const [key, prev] of applied.prevAttrs) {
          if (prev === null) el.removeAttribute(key);
          else el.setAttribute(key, prev);
        }
        this.#appliedWidgets.delete(el);
      }

      #clearWidgetMarks(): void {
        for (const [el, applied] of [...this.#appliedWidgets]) this.#restoreWidget(el, applied);
      }

      #syncWidgetMarks(): void {
        const byOwner = this.#view.state.field(noteMarksField, false)?.byOwner;
        if (!byOwner?.size || this.#mode !== "live") {
          if (this.#appliedWidgets.size) this.#clearWidgetMarks();
          return;
        }
        const desired = desiredForWidgetMarks(this.#view, byOwner);
        for (const [el, applied] of [...this.#appliedWidgets]) {
          const next = desired.get(el);
          if (!next || next.signature !== applied.signature) this.#restoreWidget(el, applied);
        }
        for (const [el, next] of desired) {
          if (this.#appliedWidgets.has(el)) continue;
          const addedClasses: string[] = [];
          for (const cls of next.classes) {
            if (!el.classList.contains(cls)) {
              el.classList.add(cls);
              addedClasses.push(cls);
            }
          }
          const prevAttrs = new Map<string, string | null>();
          for (const [key, value] of Object.entries(next.attrs)) {
            prevAttrs.set(key, el.getAttribute(key));
            el.setAttribute(key, value);
          }
          this.#appliedWidgets.set(el, { classes: addedClasses, prevAttrs, signature: next.signature });
        }
      }

      #reconcile(): void {
        const view = this.#view;
        const info = noteInfoOf(view.state);
        if (!runtime.isActive() || !info?.note) {
          this.#watchers.clear();
          return;
        }
        this.#note = info.note;
        this.#mode = info.mode;
        const items = runtime.contributors().filter(item => !item.data.modes || item.data.modes.includes(info.mode));
        this.#watchers.sync(items, ({ id: ownerId }) => ({
          note: info.note,
          pane: paneIdOf(view),
          mode: info.mode,
          get length() { return view.state.doc.length; },
          set: marks => this.#effects.send(setMarksEffect.of({ ownerId, marks }), ownerId),
          slice: (from, to) => {
            const len = view.state.doc.length;
            return view.state.doc.sliceString(clamp(from, len), clamp(Math.max(from, to), len));
          },
          visible: () => view.visibleRanges.map(({ from, to }) => ({ from, to })),
          rectOf: id => {
            const el = findMarkElement(view.dom, ownerId, id);
            if (el) return el.getBoundingClientRect();
            const mark = view.state.field(noteMarksField, false)?.byOwner.get(ownerId)?.find(m => m.id === id);
            return mark ? rectFromCoords(view.coordsAtPos(mark.from)) ?? null : null;
          },
          scrollTo: (from, to = from) => {
            const len = view.state.doc.length;
            const range = EditorSelection.range(clamp(from, len), clamp(Math.max(from, to), len));
            this.#effects.send(EditorView.scrollIntoView(range, { y: "center" }), ownerId);
          },
        }));
      }

      update(update: ViewUpdate): void {
        const info = noteInfoOf(update.state);
        if (!info || info.note !== this.#note || info.mode !== this.#mode) {
          this.#clearWidgetMarks();
          this.#watchers.clear();
          if (info) this.#reconcile();
          this.#syncWidgetMarks();
          return;
        }
        const prevMarks = update.startState.field(noteMarksField, false)?.byOwner;
        const nextMarks = update.state.field(noteMarksField, false)?.byOwner;
        if (nextMarks?.size || prevMarks?.size || this.#appliedWidgets.size) {
          this.#syncWidgetMarks();
        }
        if (!this.#watchers.size) return;
        if (update.docChanged) {
          this.#effects.map(update.changes);
          const changed: NoteSpan[] = [];
          update.changes.iterChangedRanges((_fromA, _toA, from, to) => changed.push({ from, to }));
          const desc = update.changes.desc;
          const written = update.transactions.filter(tr => tr.docChanged);
          const disk = written.some(tr => tr.isUserEvent("orbit.sync") || tr.annotation(Transaction.remote));
          const editor = written.length > 0 && written.every(tr => ["input", "delete", "move", "undo", "redo"].some(kind => tr.isUserEvent(kind)));
          this.#watchers.changed(changed, disk || editor ? {
            origin: disk ? "disk" : "editor",
            mapPos: (at, side) => desc.mapPos(at, side),
            get invertedDesc() { return desc.invertedDesc; },
          } : desc);
        }
        if (update.viewportChanged || update.geometryChanged) this.#watchers.viewport();
      }

      destroy(): void {
        this.#alive = false;
        this.#clearWidgetMarks();
        this.#effects.drop();
        this.#unregister();
        this.#scrollLife?.end();
        this.#watchers.clear();
      }
    },
  );

  const domHandlers = EditorView.domEventHandlers({
    click(event, view) {
      if (!view.state.selection.main.empty) return false;
      const found = lookup(view, event.target, "onClick", event);
      if (found) runtime.calls.run(found.contributor.id, "onClick", () => found.contributor.code.onClick?.(found.payload(event)));
      return false;
    },
    mouseover(event, view) {
      const found = lookup(view, event.target, "onHover");
      const pane = paneIdOf(view);
      if (lastHover?.pane === pane && lastHover.owner === found?.contributor.id && lastHover.id === found.mark.id) return false;
      if (lastHover && lastHover.owner !== found?.contributor.id) clearHoverIf(lastHover.pane);
      if (found) {
        lastHover = { pane, owner: found.contributor.id, id: found.mark.id };
        runtime.calls.run(found.contributor.id, "onHover", () => found.contributor.code.onHover?.(found.payload(event)));
      }
      return false;
    },
    mouseout(event, view) {
      if (!lastHover || lastHover.pane !== paneIdOf(view)) return false;
      const next = lookup(view, event.relatedTarget, "onHover");
      if (next?.contributor.id !== lastHover.owner || next.mark.id !== lastHover.id) clearHoverIf(lastHover.pane);
      return false;
    },
  });

  return [noteMarksField, plugin, domHandlers];
}
