import { EditorSelection, Facet, RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { parse } from "../../shared/markdown/parser.ts";
import { mayBeLinkLine, parseLinkLine, protectedLines, type ParsedLineLink } from "../../shared/markdown/link-line.ts";
import { state as signalState, type Ground, type State } from "../component.ts";
import type { Host, StandIn, StandPlace, TextLink } from "../host.ts";
import type { End, Win } from "../life.ts";
import { mount, type Mounted } from "../mount.ts";
import type { StandInRegistry } from "../stand-ins.ts";

export interface StandInMarkBadge {
  readonly text?: string;
  readonly icon?: string;
  readonly label?: string;
  readonly tone?: string;
}

export interface StandInMark {
  readonly ownerId: string;
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly tone?: string;
  readonly title?: string;
  readonly className?: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly badge?: StandInMarkBadge;
}

export type StandInMarksReader = (state: EditorState) => readonly StandInMark[];

export const standInMarks = Facet.define<StandInMarksReader, readonly StandInMarksReader[]>({
  combine: values => values,
});

export interface StandInEditorHost {
  readonly host: Host;
  readonly registry: StandInRegistry;
  pathOf(state: EditorState): string;
  isLivePreview(state: EditorState): boolean;
  readonly debounceMs?: number;
  readonly onParse?: (kind: "line" | "protected") => void;
}

interface Candidate {
  readonly lineFrom: number;
  readonly lineTo: number;
  readonly linkFrom: number;
  readonly linkTo: number;
  readonly prefixed: boolean;
  readonly link: TextLink;
  readonly standIn: StandIn;
  readonly height: number;
  readonly blocked: boolean;
}

export interface StandInEntry {
  readonly line: number;
  readonly lineFrom: number;
  readonly lineTo: number;
  readonly linkFrom: number;
  readonly linkTo: number;
  readonly prefixed: boolean;
  readonly link: TextLink;
  readonly standIn: StandIn;
  readonly height: number;
  readonly isEdited: boolean;
  readonly marks: readonly StandInMark[];
}

interface StandInState {
  readonly path: string;
  readonly live: boolean;
  readonly version: number;
  readonly lineHeight: number;
  readonly candidates: readonly Candidate[];
  readonly entries: readonly StandInEntry[];
  readonly decorations: DecorationSet;
  readonly needsProtect: boolean;
  readonly hasCandidateLines: boolean;
}

interface MountedSlot {
  entry: StandInEntry;
  path: string;
  readonly version: number;
  readonly isEdited: State<boolean>;
  readonly room: State<number>;
  lastHeight: number;
  readonly badgesEl: HTMLElement;
  readonly applyMarks: (marks: readonly StandInMark[], isEdited: boolean) => void;
  readonly end: End;
}

const DEFAULT_DEBOUNCE_MS = 180;
const INTERACTIVE = 'button, a, input, select, textarea, video, audio, summary, [role="button"], [role="link"], [role="menuitem"], [tabindex], .orbit-note-mark-badge, [data-orbit-interactive]';
const SAFE_ATTR = /^(?:data-[a-z0-9-]+|role|tabindex|title)$/i;
const SAFE_CLASS = /^[a-zA-Z0-9_-]+(?:\s+[a-zA-Z0-9_-]+)*$/;

const refreshStandIns = StateEffect.define<number>();
const setProtected = StateEffect.define<Uint8Array>();
const setLineHeight = StateEffect.define<number>();

const mounted = Symbol("orbit.stand-in");
type SlotElement = HTMLElement & { [mounted]?: MountedSlot };
const EMPTY_MARKS: readonly StandInMark[] = [];

const toTextLink = (parsed: ParsedLineLink): TextLink => ({
  to: parsed.to,
  isNote: parsed.isNote,
  title: parsed.title ?? "",
  label: parsed.label,
});

const sameLink = (a: TextLink, b: TextLink): boolean =>
  a.to === b.to && a.isNote === b.isNote && a.title === b.title && a.label === b.label;

const markSig = (marks: readonly StandInMark[]): string => {
  if (!marks.length) return "";
  return marks.map(m => `${m.ownerId}:${m.id}:${m.tone ?? ""}:${m.badge?.text ?? ""}:${m.badge?.icon ?? ""}`).join("|");
};

const hitsLine = (state: EditorState, from: number, to: number): boolean =>
  state.selection.ranges.some(r => r.from <= to && r.to >= from);

const readMarks = (state: EditorState): readonly StandInMark[] => {
  const readers = state.facet(standInMarks);
  if (!readers.length) return EMPTY_MARKS;
  let all: StandInMark[] | null = null;
  for (const read of readers) {
    const list = read(state);
    if (!list.length) continue;
    all ??= [];
    for (const item of list) all.push(item);
  }
  return all ?? EMPTY_MARKS;
};

const marksOn = (all: readonly StandInMark[], from: number, to: number): readonly StandInMark[] => {
  if (!all.length) return EMPTY_MARKS;
  let found: StandInMark[] | null = null;
  for (const m of all) {
    if (m.from < to && m.to > from) {
      found ??= [];
      found.push(m);
    }
  }
  return found ?? EMPTY_MARKS;
};

const seatOf = (doc: Text, lineFrom: number, lineTo: number): { readonly at: number; readonly side: number } => {
  const line = doc.lineAt(lineFrom);
  return line.number < doc.lines ? { at: lineTo + 1, side: -100 } : { at: lineTo, side: 100 };
};

function scanLine(
  env: StandInEditorHost,
  path: string,
  lineFrom: number,
  text: string,
  blocked: boolean,
): Candidate | null {
  if (!mayBeLinkLine(text)) return null;
  env.onParse?.("line");
  const parsed = parseLinkLine(text);
  if (!parsed) return null;
  const link = toTextLink(parsed);
  const standIn = env.registry.resolve(link, { path, in: "editor" });
  if (!standIn) return null;
  return {
    lineFrom,
    lineTo: lineFrom + text.length,
    linkFrom: lineFrom + parsed.start,
    linkTo: lineFrom + parsed.end,
    prefixed: parsed.start > 0,
    link,
    standIn,
    height: typeof standIn.height === "number" && standIn.height > 0 ? Math.round(standIn.height) : -1,
    blocked,
  };
}

function renderedLines(doc: Text) {
  const tree = parse(doc.toString());
  const blocked = protectedLines(tree);
  for (const block of tree.blocks()) {
    if (block.kind !== "callout") continue;
    const { line, endLine } = tree.locate(block);
    blocked.fill(1, line, endLine + 1);
  }
  return blocked;
}

function scanWholeDoc(env: StandInEditorHost, state: EditorState, path: string): {
  readonly candidates: readonly Candidate[];
  readonly hasCandidateLines: boolean;
} {
  const doc = state.doc;
  const raw: Candidate[] = [];
  let lineFrom = 0;
  let hasCandidateLines = false;
  const iter = doc.iterLines();
  while (!iter.next().done) {
    const text = iter.value;
    if (mayBeLinkLine(text)) {
      hasCandidateLines = true;
      const cand = scanLine(env, path, lineFrom, text, false);
      if (cand) raw.push(cand);
    }
    lineFrom += text.length + 1;
  }
  if (!raw.length) return { candidates: [], hasCandidateLines };
  env.onParse?.("protected");
  const blocked = renderedLines(doc);
  const candidates = raw.map(c => {
    const lineIdx = doc.lineAt(c.lineFrom).number - 1;
    return blocked[lineIdx] ? { ...c, blocked: true } : c;
  });
  return { candidates, hasCandidateLines };
}

class StandInWidget extends WidgetType {
  readonly #env: StandInEditorHost;
  readonly #field: StateField<StandInState>;
  readonly #path: string;
  readonly #version: number;
  readonly #lineHeight: number;
  readonly #entry: StandInEntry;
  readonly #markSig: string;

  constructor(env: StandInEditorHost, field: StateField<StandInState>, path: string, version: number, lineHeight: number, entry: StandInEntry) {
    super();
    this.#env = env;
    this.#field = field;
    this.#path = path;
    this.#version = version;
    this.#lineHeight = lineHeight;
    this.#entry = entry;
    this.#markSig = markSig(entry.marks);
  }

  override get estimatedHeight(): number {
    if (this.#entry.height <= 0) return -1;
    if (!this.#entry.isEdited && !this.#entry.prefixed && this.#lineHeight > 0) {
      return Math.max(1, this.#entry.height - this.#lineHeight);
    }
    return this.#entry.height;
  }

  override eq(other: WidgetType): boolean {
    if (!(other instanceof StandInWidget)) return false;
    return other.#entry.standIn.key === this.#entry.standIn.key
      && other.#version === this.#version
      && other.#path === this.#path
      && other.#entry.isEdited === this.#entry.isEdited
      && other.#markSig === this.#markSig
      && sameLink(other.#entry.link, this.#entry.link);
  }

  override toDOM(view: EditorView): HTMLElement {
    const doc = view.dom.ownerDocument;
    const win = (doc.defaultView ?? this.#env.host.home.win.peek()) as Win;
    const box: SlotElement = doc.createElement("div");
    box.className = "orbit orbit-root orbit-stand-in";
    box.contentEditable = "false";
    const groundEl = doc.createElement("div");
    groundEl.className = "orbit-stand-in-ground";
    const bodyEl = doc.createElement("div");
    bodyEl.className = "orbit-stand-in-body";
    const badgesEl = doc.createElement("div");
    badgesEl.className = "orbit-stand-in-badges";
    groundEl.append(bodyEl, badgesEl);
    box.append(groundEl);

    const widgetLife = this.#env.host.life.child();
    const isEdited = signalState(this.#entry.isEdited);
    const initialWidth = Math.round(view.contentDOM?.clientWidth || box.clientWidth || 680);
    const room = signalState(initialWidth > 0 ? initialWidth : 680);
    const host = this.#env.host;
    const ground: Ground = { ...host.home, win: signalState(win), view: widgetLife };

    const applyMarks = (marks: readonly StandInMark[], edited: boolean) => {
      const activeMarks = edited ? EMPTY_MARKS : marks;
      const primary = activeMarks[0];
      box.classList.toggle("orbit-stand-in-marked", Boolean(primary));
      for (const attr of [...box.attributes]) {
        if (attr.name.startsWith("data-orbit-mark-") || attr.name === "data-orbit-tone" || attr.name === "title") {
          box.removeAttribute(attr.name);
        }
      }
      if (primary) {
        if (primary.attrs) {
          for (const [k, v] of Object.entries(primary.attrs)) {
            if (SAFE_ATTR.test(k)) box.setAttribute(k, v);
          }
        }
        box.setAttribute("data-orbit-mark-owner", primary.ownerId);
        box.setAttribute("data-orbit-mark-id", primary.id);
        box.setAttribute("data-orbit-tone", primary.tone ?? "accent");
        if (primary.title) box.setAttribute("title", primary.title);
      }
      badgesEl.replaceChildren();
      let hasBadges = false;
      for (const mark of activeMarks) {
        if (!mark.badge) continue;
        hasBadges = true;
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "orbit-note-mark-badge";
        if (mark.className && SAFE_CLASS.test(mark.className)) button.className += " " + mark.className;
        button.contentEditable = "false";
        button.tabIndex = 0;
        button.setAttribute("data-orbit-mark-owner", mark.ownerId);
        button.setAttribute("data-orbit-mark-id", mark.id);
        if (mark.badge.tone ?? mark.tone) button.setAttribute("data-orbit-tone", mark.badge.tone ?? mark.tone!);
        if (mark.badge.label) button.title = mark.badge.label;
        if (mark.badge.icon) {
          const iconEl = host.icon(mark.badge.icon);
          if (iconEl) {
            const iconHost = doc.createElement("span");
            iconHost.className = "orbit-note-mark-badge-icon";
            iconHost.append(iconEl);
            button.append(iconHost);
          }
        }
        if (mark.badge.text) {
          const label = doc.createElement("span");
          label.textContent = mark.badge.text;
          button.append(label);
        }
        badgesEl.append(button);
      }
      badgesEl.hidden = !hasBadges;
    };

    const currentEntry = (): StandInEntry | null => {
      const st = view.state.field(this.#field, false);
      if (!st) return slot.entry;
      return st.entries.find(e => e.standIn.key === slot.entry.standIn.key && e.lineFrom === slot.entry.lineFrom)
        ?? st.entries.find(e => e.standIn.key === slot.entry.standIn.key)
        ?? null;
    };

    const place: StandPlace = {
      get link() { return slot.entry.link; },
      in: "editor",
      get path() { return slot.path; },
      isEdited,
      room,
      line: () => currentEntry()?.line ?? null,
    };

    let mounted: Mounted | null = null;
    const slot: MountedSlot = {
      entry: this.#entry,
      path: this.#path,
      version: this.#version,
      isEdited,
      room,
      lastHeight: this.#entry.height,
      badgesEl,
      applyMarks,
      end: () => {
        mounted?.end();
        mounted = null;
        widgetLife.end();
      },
    };
    box[mounted] = slot;
    mounted = mount(host, bodyEl, this.#entry.standIn.draw(place, ground, widgetLife));
    applyMarks(this.#entry.marks, this.#entry.isEdited);

    widgetLife.size(box, ({ width, height }) => {
      const w = Math.round(width);
      const h = Math.round(height);
      if (w > 0 && room.peek() !== w) room.value = w;
      if (h > 0 && h !== slot.lastHeight) {
        slot.lastHeight = h;
        slot.entry.standIn.measured?.(h, w > 0 ? w : room.peek());
        view.requestMeasure();
      }
    });

    widgetLife.on(box, "click", event => {
      if (event.defaultPrevented) return;
      const selection = win.getSelection?.();
      if (selection && !selection.isCollapsed && selection.toString().length > 0) return;
      const target = event.target as Element | null;
      const hit = target?.closest(INTERACTIVE);
      if (hit && hit !== box && box.contains(hit)) return;
      const cur = currentEntry();
      if (!cur) return;
      view.dispatch({
        selection: EditorSelection.single(cur.linkTo),
        userEvent: "select.pointer",
      });
      view.focus();
    });

    return box;
  }

  override updateDOM(dom: SlotElement): boolean {
    const slot = dom[mounted];
    if (!slot || slot.entry.standIn.key !== this.#entry.standIn.key || slot.version !== this.#version || slot.path !== this.#path) {
      return false;
    }
    slot.entry = this.#entry;
    if (slot.isEdited.peek() !== this.#entry.isEdited) slot.isEdited.value = this.#entry.isEdited;
    slot.applyMarks(this.#entry.marks, this.#entry.isEdited);
    return true;
  }

  override destroy(dom: SlotElement): void {
    const slot = dom[mounted];
    if (!slot) return;
    delete dom[mounted];
    slot.end();
  }

  override ignoreEvent(event: Event): boolean {
    if (event.type === "keydown" || event.type === "keyup") return false;
    const target = event.target as Element | null;
    if (target?.closest?.(".orbit-note-mark-badge")) return false;
    return true;
  }
}

function buildEntriesAndDecorations(
  env: StandInEditorHost,
  field: StateField<StandInState>,
  state: EditorState,
  path: string,
  version: number,
  lineHeight: number,
  candidates: readonly Candidate[],
): { readonly entries: readonly StandInEntry[]; readonly decorations: DecorationSet } {
  const visible = candidates.filter(c => !c.blocked);
  if (!visible.length) return { entries: [], decorations: Decoration.none };
  const doc = state.doc;
  const allMarks = readMarks(state);
  const entries: StandInEntry[] = [];
  const ranges: Range<Decoration>[] = [];
  const bareLine = Decoration.line({ class: "orbit-stand-in-line" });
  const prefixedLine = Decoration.line({ class: "orbit-stand-in-line orbit-stand-in-line-prefixed" });
  const hide = Decoration.replace({});

  for (const cand of visible) {
    const lineObj = doc.lineAt(cand.lineFrom);
    const isEdited = hitsLine(state, cand.lineFrom, cand.lineTo);
    const lineMarks = marksOn(allMarks, cand.lineFrom, cand.lineTo);
    const entry: StandInEntry = {
      line: lineObj.number,
      lineFrom: cand.lineFrom,
      lineTo: cand.lineTo,
      linkFrom: cand.linkFrom,
      linkTo: cand.linkTo,
      prefixed: cand.prefixed,
      link: cand.link,
      standIn: cand.standIn,
      height: cand.height,
      isEdited,
      marks: lineMarks,
    };
    entries.push(entry);
    if (!isEdited) {
      ranges.push((cand.prefixed ? prefixedLine : bareLine).range(cand.lineFrom));
      if (cand.linkTo > cand.linkFrom) ranges.push(hide.range(cand.linkFrom, cand.linkTo));
    }
    const { at, side } = seatOf(doc, cand.lineFrom, cand.lineTo);
    const widget = new StandInWidget(env, field, path, version, lineHeight, entry);
    ranges.push(Decoration.widget({ widget, block: true, side }).range(at));
  }

  return { entries, decorations: Decoration.set(ranges, true) };
}

function sameViewEntries(a: readonly StandInEntry[], b: readonly StandInEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    if (x.lineFrom !== y.lineFrom || x.lineTo !== y.lineTo || x.isEdited !== y.isEdited
      || x.standIn.key !== y.standIn.key || !sameLink(x.link, y.link)
      || markSig(x.marks) !== markSig(y.marks)) {
      return false;
    }
  }
  return true;
}

const standInSources = Facet.define<StandInState>();

export function calloutSection(element: HTMLElement, path: string) {
  const block = element.closest<HTMLElement>(".cm-embed-block");
  if (!block || !element.querySelector(".callout") && !element.closest(".callout")) return null;
  const view = EditorView.findFromDOM(block);
  if (!view || !view.state.facet(standInSources).some(source => source.live && source.path === path)) return null;
  const { doc } = view.state;
  const range = view.lineBlockAt(view.posAtDOM(block));
  return { text: doc.toString(), lineStart: doc.lineAt(range.from).number - 1, lineEnd: doc.lineAt(range.to).number - 1 };
}

export function standInsIn(state: EditorState): readonly StandInEntry[] {
  return state.facet(standInSources).flatMap(source => source.entries);
}

export function createStandInsExtension(env: StandInEditorHost): Extension {
  const debounceMs = env.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  const emptyState = (path: string, live: boolean, version: number, lineHeight: number): StandInState => ({
    path,
    live,
    version,
    lineHeight,
    candidates: [],
    entries: [],
    decorations: Decoration.none,
    needsProtect: false,
    hasCandidateLines: false,
  });

  const standInField: StateField<StandInState> = StateField.define<StandInState>({
    create(state) {
      const path = env.pathOf(state);
      const live = env.isLivePreview(state);
      const version = env.registry.version;
      const lineHeight = 0;
      if (!env.registry.hasAny || !live || !path) return emptyState(path, live, version, lineHeight);
      const { candidates, hasCandidateLines } = scanWholeDoc(env, state, path);
      const { entries, decorations } = buildEntriesAndDecorations(env, standInField, state, path, version, lineHeight, candidates);
      return { path, live, version, lineHeight, candidates, entries, decorations, needsProtect: false, hasCandidateLines };
    },
    update(prev, tr) {
      const path = env.pathOf(tr.state);
      const live = env.isLivePreview(tr.state);
      let version = prev.version;
      let lineHeight = prev.lineHeight;
      let refreshed = false;
      let heightChanged = false;
      let nextProtected: Uint8Array | null = null;
      for (const effect of tr.effects) {
        if (effect.is(refreshStandIns)) {
          version = effect.value;
          refreshed = true;
        } else if (effect.is(setProtected)) {
          nextProtected = effect.value;
        } else if (effect.is(setLineHeight) && effect.value > 0 && effect.value !== lineHeight) {
          lineHeight = effect.value;
          heightChanged = true;
        }
      }

      if (!env.registry.hasAny || !live || !path) {
        return prev.entries.length || prev.candidates.length || prev.path !== path || prev.live !== live || prev.version !== version || heightChanged
          ? emptyState(path, live, version, lineHeight)
          : prev;
      }

      if (refreshed || path !== prev.path || !prev.live) {
        const { candidates, hasCandidateLines } = scanWholeDoc(env, tr.state, path);
        const { entries, decorations } = buildEntriesAndDecorations(env, standInField, tr.state, path, version, lineHeight, candidates);
        return { path, live, version, lineHeight, candidates, entries, decorations, needsProtect: false, hasCandidateLines };
      }

      if (nextProtected) {
        let changed = false;
        const candidates = prev.candidates.map(cand => {
          const lineIdx = tr.state.doc.lineAt(cand.lineFrom).number - 1;
          const blocked = Boolean(nextProtected![lineIdx]);
          if (blocked === cand.blocked) return cand;
          changed = true;
          return { ...cand, blocked };
        });
        if (!changed && !heightChanged) return prev.needsProtect ? { ...prev, needsProtect: false } : prev;
        const { entries, decorations } = buildEntriesAndDecorations(env, standInField, tr.state, path, version, lineHeight, candidates);
        return { ...prev, lineHeight, candidates, entries, decorations, needsProtect: false };
      }

      if (tr.docChanged) {
        const changedRanges: { readonly fromLine: number; readonly toLine: number }[] = [];
        tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
          const first = tr.newDoc.lineAt(fromB).number;
          const last = tr.newDoc.lineAt(toB).number;
          const tail = changedRanges.at(-1);
          if (tail && first <= tail.toLine + 1) {
            changedRanges[changedRanges.length - 1] = { fromLine: tail.fromLine, toLine: Math.max(tail.toLine, last) };
          } else {
            changedRanges.push({ fromLine: first, toLine: last });
          }
        });

        const inChanged = (lineNo: number): boolean =>
          changedRanges.some(r => lineNo >= r.fromLine && lineNo <= r.toLine);

        const prevBlockedByLine = new Map<number, boolean>();
        const kept: Candidate[] = [];
        for (const cand of prev.candidates) {
          const mappedFrom = tr.changes.mapPos(cand.lineFrom, 1);
          const lineObj = tr.newDoc.lineAt(Math.min(mappedFrom, tr.newDoc.length));
          if (inChanged(lineObj.number)) {
            if (cand.blocked) prevBlockedByLine.set(lineObj.number, true);
            continue;
          }
          const delta = lineObj.from - cand.lineFrom;
          kept.push({
            ...cand,
            lineFrom: lineObj.from,
            lineTo: lineObj.to,
            linkFrom: cand.linkFrom + delta,
            linkTo: cand.linkTo + delta,
          });
        }

        let sawNewCandidateLine = false;
        const fresh: Candidate[] = [];
        for (const range of changedRanges) {
          for (let n = range.fromLine; n <= range.toLine; n++) {
            const lineObj = tr.newDoc.line(n);
            if (mayBeLinkLine(lineObj.text)) {
              sawNewCandidateLine = true;
              const cand = scanLine(env, path, lineObj.from, lineObj.text, prevBlockedByLine.get(n) ?? false);
              if (cand) fresh.push(cand);
            }
          }
        }

        const candidates = fresh.length
          ? [...kept, ...fresh].sort((a, b) => a.lineFrom - b.lineFrom)
          : kept;
        const hasCandidateLines = prev.hasCandidateLines || sawNewCandidateLine || candidates.length > 0;
        const needsProtect = candidates.length > 0;
        const { entries, decorations } = buildEntriesAndDecorations(env, standInField, tr.state, path, version, lineHeight, candidates);
        return { path, live, version, lineHeight, candidates, entries, decorations, needsProtect, hasCandidateLines };
      }

      if (!prev.candidates.length) return heightChanged ? { ...prev, lineHeight } : prev;

      const allMarks = readMarks(tr.state);
      const nextEntries = prev.entries.map(entry => ({
        ...entry,
        isEdited: hitsLine(tr.state, entry.lineFrom, entry.lineTo),
        marks: marksOn(allMarks, entry.lineFrom, entry.lineTo),
      }));
      if (!heightChanged && sameViewEntries(prev.entries, nextEntries)) return prev;
      const { entries, decorations } = buildEntriesAndDecorations(env, standInField, tr.state, path, version, lineHeight, prev.candidates);
      return { ...prev, lineHeight, entries, decorations };
    },
    provide: field => [
      EditorView.decorations.from(field, value => value.decorations),
      standInSources.from(field),
    ],
  });

  const standInPlugin = ViewPlugin.fromClass(
    class {
      readonly #view: EditorView;
      readonly #stopWatch: End;
      #cancelProtect: End | null = null;
      #cancelLineHeight: End | null = null;
      #destroyed = false;

      #syncLineHeight() {
        const lh = Math.round(this.#view.defaultLineHeight || 0);
        const cur = this.#view.state.field(standInField, false);
        if (lh > 0 && cur && cur.lineHeight !== lh) {
          this.#view.dispatch({ effects: setLineHeight.of(lh) });
        }
      }

      constructor(view: EditorView) {
        this.#view = view;
        this.#stopWatch = env.registry.watch(() => {
          if (this.#destroyed) return;
          this.#cancelProtect?.();
          this.#cancelProtect = null;
          this.#view.dispatch({ effects: refreshStandIns.of(env.registry.version) });
        });
        this.#cancelLineHeight = env.host.clock.after(0, () => {
          this.#cancelLineHeight = null;
          if (!this.#destroyed) this.#syncLineHeight();
        });
      }

      update(update: ViewUpdate) {
        if (this.#destroyed) return;
        const st = update.state.field(standInField, false);
        if (!st || !st.needsProtect) {
          if (!st?.candidates.length && this.#cancelProtect) {
            this.#cancelProtect();
            this.#cancelProtect = null;
          }
          return;
        }
        if (update.docChanged) {
          this.#cancelProtect?.();
          this.#cancelProtect = env.host.clock.after(debounceMs, () => {
            this.#cancelProtect = null;
            if (this.#destroyed) return;
            const now = this.#view.state.field(standInField, false);
            if (!now || !now.candidates.length) return;
            env.onParse?.("protected");
            const blocked = renderedLines(this.#view.state.doc);
            this.#view.dispatch({ effects: setProtected.of(blocked) });
          });
        }
      }

      destroy() {
        this.#destroyed = true;
        this.#cancelProtect?.();
        this.#cancelProtect = null;
        this.#cancelLineHeight?.();
        this.#cancelLineHeight = null;
        this.#stopWatch();
      }
    },
  );

  return [standInField, standInPlugin];
}
