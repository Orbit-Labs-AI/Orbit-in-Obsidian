import type {
  ContributedNoteMarks,
  NoteMark,
  NoteMarkHost,
  NotePaneId,
  NoteSpan,
} from "../../contracts/editor.ts";
import type { Life } from "../life.ts";
import { setAccessibleLabel } from "./frame.ts";
import { MarkdownRenderChild, setIcon, type MarkdownPostProcessor, type MarkdownPostProcessorContext } from "./internals.ts";
import { SAFE_CLASS, sanitizeAttrs } from "./note-marks.ts";
import { fieldLife } from "./ports.ts";

interface ReadingSection {
  readonly el: HTMLElement;
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly applied: Map<string, () => void>;
  readonly blockOwners: Set<string>;
}

interface ReadingPane {
  readonly id: NotePaneId;
  readonly doc: Document;
  readonly note: string;
  readonly sections: Set<ReadingSection>;
  readonly marksByOwner: Map<string, readonly NoteMark[]>;
  readonly watchers: Map<string, { readonly stop: () => void; active: boolean }>;
  fullText: string;
}

let nextReadingPane = 0;

function sectionOffsets(text: string, lineStart: number, lineEnd: number): { readonly from: number; readonly to: number } {
  const lines = text.split("\n");
  let offset = 0;
  let from = 0;
  let to = text.length;
  for (let i = 0; i < lines.length; i++) {
    if (i === lineStart) from = offset;
    offset += lines[i]!.length;
    if (i === lineEnd) {
      to = offset;
      break;
    }
    offset += 1;
  }
  return { from, to };
}

function unwrapElement(span: HTMLElement): void {
  const parent = span.parentNode;
  if (!parent) return;
  while (span.firstChild) {
    parent.insertBefore(span.firstChild, span);
  }
  parent.removeChild(span);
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

function plainExcerpt(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target)
    .replace(/[*_~`]+/g, "")
    .trim();
}

function wrapMatchRanges(root: HTMLElement, needle: string, makeWrapper: () => HTMLElement): HTMLElement[] {
  if (!needle) return [];
  const nodes = textNodesOf(root);
  if (!nodes.length) return [];
  let combined = "";
  const offsets: { readonly node: Text; readonly start: number; readonly end: number }[] = [];
  for (const node of nodes) {
    const text = node.data ?? "";
    offsets.push({ node, start: combined.length, end: combined.length + text.length });
    combined += text;
  }
  const matchAt = combined.indexOf(needle);
  if (matchAt < 0) return [];
  const matchEnd = matchAt + needle.length;
  const doc = root.ownerDocument;
  const wrappers: HTMLElement[] = [];
  for (const entry of offsets) {
    if (entry.end <= matchAt || entry.start >= matchEnd) continue;
    const localStart = Math.max(0, matchAt - entry.start);
    const localEnd = Math.min(entry.node.data.length, matchEnd - entry.start);
    if (localStart >= localEnd) continue;
    const parent = entry.node.parentNode;
    if (!parent) continue;
    const before = entry.node.data.slice(0, localStart);
    const mid = entry.node.data.slice(localStart, localEnd);
    const after = entry.node.data.slice(localEnd);
    const wrapper = makeWrapper();
    wrapper.textContent = mid;
    if (before) parent.insertBefore(doc.createTextNode(before), entry.node);
    parent.insertBefore(wrapper, entry.node);
    if (after) parent.insertBefore(doc.createTextNode(after), entry.node);
    parent.removeChild(entry.node);
    wrappers.push(wrapper);
  }
  return wrappers;
}

export interface NoteReadingHost {
  readonly processor: MarkdownPostProcessor;
  sync(): void;
  dispose(): void;
}

export function createNoteReadingHost(
  isActive: () => boolean,
  getContributors: () => readonly ContributedNoteMarks[],
): NoteReadingHost {
  const panes = new Map<string, ReadingPane>();
  const docIds = new WeakMap<Document, number>();
  let nextDocId = 0;

  const paneKey = (doc: Document, note: string): string => {
    let id = docIds.get(doc);
    if (id === undefined) {
      id = ++nextDocId;
      docIds.set(doc, id);
    }
    return String(id) + ":" + note;
  };

  const clearOwnerOnSection = (section: ReadingSection, ownerId: string): void => {
    const cleanup = section.applied.get(ownerId);
    if (cleanup) {
      section.applied.delete(ownerId);
      cleanup();
    }
  };

  const applyOwnerToSection = (
    pane: ReadingPane,
    section: ReadingSection,
    contributor: ContributedNoteMarks,
    marks: readonly NoteMark[],
  ): void => {
    clearOwnerOnSection(section, contributor.id);
    if (!marks.length) return;
    const overlapping = marks.filter(m => m.to > section.from && m.from < section.to);
    if (!overlapping.length) return;

    const wrapped: HTMLElement[] = [];
    const addedBadges: HTMLElement[] = [];
    const lives: Life[] = [];
    let touchedBlock = false;
    const doc = section.el.ownerDocument;

    const makePayload = (el: HTMLElement, mark: NoteMark, event: Event) => ({
      mark,
      note: pane.note,
      pane: pane.id,
      mode: "reading" as const,
      event,
      target: el,
      rect: el.getBoundingClientRect(),
    });

    const attachPointer = (el: HTMLElement, mark: NoteMark, stopBubble: boolean): void => {
      const life = fieldLife(el);
      lives.push(life);
      life.on(el, "click", event => {
        if (stopBubble) event.stopPropagation();
        contributor.code.onClick?.(makePayload(el, mark, event));
      });
      if (contributor.code.onHover) {
        life.on(el, "mouseenter", event => {
          contributor.code.onHover?.(makePayload(el, mark, event));
        });
        life.on(el, "mouseleave", () => {
          contributor.code.onHover?.(null);
        });
      }
    };

    const appendBadge = (host: HTMLElement, mark: NoteMark, afterHost: boolean): void => {
      if (!mark.badge) return;
      const badge = doc.createElement("button");
      badge.type = "button";
      badge.className = "orbit-note-mark-badge";
      badge.setAttribute("data-orbit-mark-owner", contributor.id);
      badge.setAttribute("data-orbit-mark-id", mark.id);
      if (mark.badge.tone) badge.setAttribute("data-orbit-tone", mark.badge.tone);
      if (mark.badge.icon) {
        const iconEl = doc.createElement("span");
        iconEl.className = "orbit-note-mark-badge-icon";
        setIcon(iconEl, mark.badge.icon);
        badge.appendChild(iconEl);
      }
      if (mark.badge.text) {
        const span = doc.createElement("span");
        span.textContent = mark.badge.text;
        badge.appendChild(span);
      }
      if (mark.badge.label) setAccessibleLabel(badge, mark.badge.label, badge);
      attachPointer(badge, mark, true);
      if (afterHost && host.parentNode) {
        host.parentNode.insertBefore(badge, host.nextSibling);
      } else {
        host.appendChild(badge);
      }
      addedBadges.push(badge);
    };

    for (const mark of overlapping) {
      const tone = mark.tone ?? "accent";
      const kind = mark.kind ?? "inline";
      const extraClass = mark.className && SAFE_CLASS.test(mark.className) ? " " + mark.className : "";
      const safeAttrs = sanitizeAttrs(mark.attrs);
      if (kind === "block" || kind === "line") {
        touchedBlock = true;
        section.blockOwners.add(contributor.id);
        section.el.classList.add("orbit-note-mark-line");
        section.el.setAttribute("data-orbit-mark-owner", contributor.id);
        section.el.setAttribute("data-orbit-mark-id", mark.id);
        section.el.setAttribute("data-orbit-tone", tone);
        for (const [k, v] of Object.entries(safeAttrs)) section.el.setAttribute(k, v);
        if (mark.title) section.el.title = mark.title;
        attachPointer(section.el, mark, false);
        appendBadge(section.el, mark, false);
      } else {
        const slice = section.text.slice(Math.max(section.from, mark.from), Math.min(section.to, mark.to));
        const needle = plainExcerpt(slice) || slice.trim();
        const spans = wrapMatchRanges(section.el, needle, () => {
          const el = doc.createElement("span");
          el.className = "orbit-note-mark" + extraClass;
          for (const [k, v] of Object.entries(safeAttrs)) el.setAttribute(k, v);
          el.setAttribute("data-orbit-mark-owner", contributor.id);
          el.setAttribute("data-orbit-mark-id", mark.id);
          el.setAttribute("data-orbit-tone", tone);
          if (mark.title) el.title = mark.title;
          return el;
        });
        if (spans.length) {
          for (const span of spans) {
            wrapped.push(span);
            attachPointer(span, mark, false);
          }
          if (mark.label) setAccessibleLabel(spans[0]!, mark.label, spans[0]!);
          appendBadge(spans[spans.length - 1]!, mark, true);
        }
      }
    }

    section.applied.set(contributor.id, () => {
      for (const life of lives) life.end();
      for (const badge of addedBadges) badge.remove();
      for (const span of wrapped) unwrapElement(span);
      if (touchedBlock) {
        section.blockOwners.delete(contributor.id);
        if (section.blockOwners.size === 0) {
          section.el.classList.remove("orbit-note-mark-line");
        }
        if (section.el.getAttribute("data-orbit-mark-owner") === contributor.id) {
          section.el.removeAttribute("data-orbit-mark-owner");
          section.el.removeAttribute("data-orbit-mark-id");
          section.el.removeAttribute("data-orbit-tone");
        }
      }
    });
  };

  const applyOwnerAcrossPane = (pane: ReadingPane, contributor: ContributedNoteMarks): void => {
    const marks = pane.marksByOwner.get(contributor.id) ?? [];
    for (const section of pane.sections) {
      applyOwnerToSection(pane, section, contributor, marks);
    }
  };

  const teardownOwnerOnPane = (pane: ReadingPane, ownerId: string): void => {
    const watcher = pane.watchers.get(ownerId);
    if (watcher) {
      watcher.active = false;
      pane.watchers.delete(ownerId);
      try {
        watcher.stop();
      } catch {
      }
    }
    pane.marksByOwner.delete(ownerId);
    for (const section of pane.sections) {
      clearOwnerOnSection(section, ownerId);
    }
  };

  const reconcilePane = (pane: ReadingPane): void => {
    if (!isActive() || !pane.sections.size) {
      for (const ownerId of [...pane.watchers.keys()]) {
        teardownOwnerOnPane(pane, ownerId);
      }
      return;
    }
    const wanted = new Map<string, ContributedNoteMarks>();
    for (const item of getContributors()) {
      if (item.data.modes && !item.data.modes.includes("reading")) continue;
      wanted.set(item.id, item);
    }
    for (const existingId of [...pane.watchers.keys()]) {
      if (!wanted.has(existingId)) {
        teardownOwnerOnPane(pane, existingId);
      }
    }
    for (const [ownerId, contributor] of wanted) {
      if (pane.watchers.has(ownerId)) {
        applyOwnerAcrossPane(pane, contributor);
        continue;
      }
      const token = { stop: () => {}, active: true };
      const host: NoteMarkHost = {
        note: pane.note,
        pane: pane.id,
        mode: "reading",
        get length() {
          return pane.fullText.length;
        },
        set: marks => {
          if (!token.active) return;
          pane.marksByOwner.set(ownerId, marks);
          applyOwnerAcrossPane(pane, contributor);
        },
        slice: (from, to) => {
          const a = Math.max(0, Math.min(from, pane.fullText.length));
          const b = Math.max(a, Math.min(to, pane.fullText.length));
          return pane.fullText.slice(a, b);
        },
        visible: (): readonly NoteSpan[] =>
          [...pane.sections].map(section => ({ from: section.from, to: section.to })),
        rectOf: id => {
          for (const section of pane.sections) {
            const found = section.el.querySelectorAll?.("[data-orbit-mark-owner][data-orbit-mark-id]");
            if (found) {
              for (const el of found) {
                if (
                  el.getAttribute("data-orbit-mark-owner") === ownerId
                  && el.getAttribute("data-orbit-mark-id") === id
                ) {
                  return (el as HTMLElement).getBoundingClientRect();
                }
              }
            }
            if (
              section.el.getAttribute("data-orbit-mark-owner") === ownerId
              && section.el.getAttribute("data-orbit-mark-id") === id
            ) {
              return section.el.getBoundingClientRect();
            }
          }
          return null;
        },
        scrollTo: from => {
          for (const section of pane.sections) {
            if (from >= section.from && from <= section.to) {
              section.el.scrollIntoView?.({ block: "center" });
              return;
            }
          }
        },
        onViewport: () => () => {},
        onChange: () => () => {},
      };
      pane.watchers.set(ownerId, token);
      try {
        const stop = contributor.code.watch(host);
        if (!token.active) stop();
        else (token as { stop: () => void }).stop = stop;
      } catch {
        pane.watchers.delete(ownerId);
      }
    }
  };

  const processor: MarkdownPostProcessor = (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    if (!isActive() || !ctx.sourcePath) return;
    const info = ctx.getSectionInfo(el);
    if (!info) return;
    const doc = el.ownerDocument;
    const key = paneKey(doc, ctx.sourcePath);
    let pane = panes.get(key);
    if (!pane) {
      pane = {
        id: "reading-pane-" + String(++nextReadingPane),
        doc,
        note: ctx.sourcePath,
        sections: new Set(),
        marksByOwner: new Map(),
        watchers: new Map(),
        fullText: info.text,
      };
      panes.set(key, pane);
    } else {
      pane.fullText = info.text;
    }
    const { from, to } = sectionOffsets(info.text, info.lineStart, info.lineEnd);
    const section: ReadingSection = {
      el,
      from,
      to,
      text: info.text,
      applied: new Map(),
      blockOwners: new Set(),
    };
    pane.sections.add(section);

    const guard = new MarkdownRenderChild(el);
    const boundPane = pane;
    guard.register(() => {
      for (const cleanup of [...section.applied.values()]) cleanup();
      section.applied.clear();
      boundPane.sections.delete(section);
      if (boundPane.sections.size === 0) {
        for (const ownerId of [...boundPane.watchers.keys()]) {
          teardownOwnerOnPane(boundPane, ownerId);
        }
        panes.delete(key);
      }
    });
    ctx.addChild(guard);
    reconcilePane(pane);
  };

  return {
    processor,
    sync() {
      for (const pane of [...panes.values()]) {
        reconcilePane(pane);
      }
    },
    dispose() {
      for (const pane of [...panes.values()]) {
        for (const ownerId of [...pane.watchers.keys()]) {
          teardownOwnerOnPane(pane, ownerId);
        }
        for (const section of pane.sections) {
          for (const cleanup of [...section.applied.values()]) cleanup();
          section.applied.clear();
        }
        pane.sections.clear();
      }
      panes.clear();
    },
  };
}
