import type { ContributedNoteMarks, NoteMark, NoteMarkClick, NoteSpan } from "../../contracts/editor.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { FORMULA, isLetter, letters, lettersIn, wordsOf, type Words } from "../../shared/markdown/shown.ts";
import type { Life } from "../life.ts";
import type { EditorCalls } from "./editor-calls.ts";
import { setAccessibleLabel } from "./frame.ts";
import { MarkdownRenderChild, type MarkdownPostProcessor, type MarkdownPostProcessorContext } from "./internals.ts";
import { MarkBadgeWidget, markAttrs, MarkWatchers, overWords, SAFE_CLASS } from "./note-marks.ts";
import { fieldLife } from "./ports.ts";

const BOXES = "div, p, li, td, th, pre, h1, h2, h3, h4, h5, h6, blockquote, section";
/** Drawn in a block, but not from the words of its source. */
const OTHERS = "button, svg, .internal-embed, .footnote-ref, .footnote-backref, .collapse-indicator, .code-block-flair, .orbit, .math *";
const WORDLESS = "img, video, audio, iframe, canvas, svg, mjx-container";
const TAKES_CLICKS = "a, button:not(.orbit-note-mark-badge), input, summary";
/** So often a block is marked again after somebody else changed it. A plugin that answers each of our changes would otherwise never let Obsidian rest. */
const MOST = 20;

/** A mark in one block, counted from the start of the block. */
interface Placed extends NoteSpan { readonly owner: string; readonly mark: NoteMark; readonly endsHere: boolean }
/** The words of one drawn paragraph, heading, item, cell or code block, and the nodes that draw them. */
interface Line { readonly box: HTMLElement; text: string; readonly pieces: { readonly node: Text | HTMLElement; readonly from: number }[] }
interface Drawing { readonly stands: readonly HTMLElement[]; readonly ends: readonly (() => void)[] }
/** How a block was drawn last. */
interface Block extends Drawing { turn: number; marks: readonly Placed[]; readonly source: string; readonly key: string; readonly again: number; readonly words?: readonly Words[] }

const standing = new WeakMap<Element, readonly Placed[]>();
const taken = new WeakSet<Event>();
let serial = 0;

const byText = <T extends { readonly text: string }>(all: readonly T[]) => Map.groupBy(all, ({ text }) => text);

function linesOf(root: HTMLElement): readonly Line[] {
  const lines = new Map<HTMLElement, Line>(), take = (el: Element) => el.matches(OTHERS) ? 2 : el.matches(".math") ? 1 : 3;
  const walker = root.ownerDocument.createTreeWalker(root, 5, node => node.nodeType === 1 ? take(node as Element) : take(node.parentElement!) === 1 ? 2 : 1);
  for (let node = walker.nextNode() as Text | HTMLElement | null; node; node = walker.nextNode() as Text | HTMLElement | null) {
    const box = node.parentElement!.closest<HTMLElement>(BOXES)!, line = lines.get(box) ?? { box, text: "", pieces: [] };
    lines.set(box, line);
    line.pieces.push({ node, from: line.text.length });
    line.text += "data" in node ? letters(node.data) : FORMULA;
  }
  return [...lines.values()];
}

/** The nodes that draw these letters, cut so that they draw nothing else. */
function nodesOf({ pieces }: Line, first: number, end: number): readonly (Text | HTMLElement)[] {
  const cut = (letter: number, after: 0 | 1) => {
    const index = pieces.findLastIndex(({ from }) => from <= letter), { node, from } = pieces[index]!;
    if (!("data" in node)) return index;
    let at = 0;
    for (let left = letter - from; !isLetter(node.data, at) || left-- > 0; at++);
    at += after;
    if (!at || at === node.data.length) return index;
    pieces.splice(index + 1, 0, { node: node.splitText(at), from: letter + after });
    return index + 1 - after;
  };
  const start = cut(first, 0);
  return pieces.slice(start, cut(end - 1, 1) + 1).map(({ node }) => node);
}

function boxOf(lines: readonly Line[]): HTMLElement {
  let box = lines[0]!.box;
  while (!lines.every(line => box.contains(line.box))) box = box.parentElement!;
  return box.closest<HTMLElement>(":not(table, thead, tbody, tr)")!;
}

/** Takes the marks out of a block, also those that came with a piece Obsidian took over from an older one, but not those of a note embedded in it. */
function clear(el: HTMLElement, ends: Drawing["ends"] = []): void {
  for (const end of [...ends].reverse()) end();
  const own = [...el.querySelectorAll<HTMLElement>(".orbit-note-mark, .orbit-note-mark-badge")].filter(one => {
    const embed = one.closest(".internal-embed");
    return !embed || !el.contains(embed);
  });
  for (const one of own) one.replaceWith(...one.matches(".orbit-note-mark") ? one.childNodes : []);
  if (own.length) el.normalize();
}

/**
 * Lays the drawn words of a block and those of its source beside each other, and draws all its marks.
 * Equal lines are told apart by their order, if as many are drawn as written. A mark whose words aren't certain stands on the whole block.
 */
function draw(el: HTMLElement, source: string, marks: readonly Placed[], words: readonly Words[]): Drawing {
  const doc = el.ownerDocument, written = byText(words), drawn = byText(linesOf(el)), stands: HTMLElement[] = [], ends: (() => void)[] = [];
  const lineOf = (one: Words) => {
    const here = written.get(one.text)!, there = drawn.get(one.text);
    return there?.length === here.length ? there[here.indexOf(one)] : undefined;
  };
  const stand = (one: HTMLElement, placed: Placed) => {
    stands.push(one);
    standing.set(one, [...standing.get(one) ?? [], placed]);
    return one;
  };
  for (const placed of [...marks].sort((a, b) => b.to - b.from - (a.to - a.from))) {
    const { owner, mark, from, to, endsHere } = placed, attrs = markAttrs(owner, mark);
    const parts = words.flatMap(one => {
      if (one.to.at(-1)! <= from || one.from[0]! >= to) return [];
      const span = lettersIn(one, placed);
      return span.from < span.to ? [{ line: lineOf(one), ...span }] : [];
    });
    const lines = parts.flatMap(({ line }) => line ?? []), certain = lines.length > 0 && lines.length === parts.length;
    let last: HTMLElement | undefined;
    if (certain && mark.kind !== "block" && mark.kind !== "line") {
      for (const node of parts.flatMap(({ line, from, to }) => nodesOf(line!, from, to))) {
        if (!last || node.previousSibling !== last) {
          const span = stand(doc.createElement("span"), placed);
          span.className = "orbit-note-mark" + (mark.className && SAFE_CLASS.test(mark.className) ? " " + mark.className : "");
          for (const [name, value] of Object.entries(attrs)) span.setAttribute(name, value);
          if (!last && mark.label) setAccessibleLabel(span, mark.label, span);
          node.before(span);
          last = span;
        }
        last.append(node);
      }
    } else {
      const box = stand(certain ? boxOf(lines) : el, placed), isAll = !(source.slice(0, Math.max(0, from)) + source.slice(to)).trim();
      if (!certain && !isAll) attrs["data-orbit-tone"] = "muted";
      box.classList.add("orbit-note-mark-line");
      ends.push(() => { box.classList.remove("orbit-note-mark-line"); standing.delete(box); });
      for (const [name, value] of Object.entries(attrs)) {
        const old = box.getAttribute(name);
        box.setAttribute(name, value);
        ends.push(() => old === null ? box.removeAttribute(name) : box.setAttribute(name, old));
      }
    }
    if (!mark.badge || !endsHere) continue;
    const badge = new MarkBadgeWidget(owner, mark.id, mark.badge).render(doc);
    if (last) last.after(badge); else stands.at(-1)!.append(badge);
    stand(badge, placed);
  }
  return { stands, ends };
}

export interface NoteReadingHost {
  readonly processor: MarkdownPostProcessor;
  /** Other modules mark now than before, or none. */
  sync(): void;
}

export function createNoteReadingHost(getContributors: () => readonly ContributedNoteMarks[], calls: EditorCalls): NoteReadingHost {
  const asked = new WeakMap<Element, MarkdownPostProcessorContext>(), blocks = new WeakMap<Element, Block>();
  const panes = new Map<HTMLElement, { sync(): void; end(): void }>(), fresh: HTMLElement[] = [];
  let items: readonly ContributedNoteMarks[] = [];

  /** One drawn note. Only its sections that are on the page are ever looked at, and those only once something is marked. */
  const open = (root: HTMLElement) => {
    const pane = "reading-pane-" + String(++serial);
    const owners = new Map<string, { readonly contributor: ContributedNoteMarks; readonly marks: readonly NoteMark[]; readonly version: number }>();
    let life: Life | undefined, note = "", text = "", starts: number[] | undefined, version = 0, turn = 0, busy = false, isMarked = false;
    let over: NoteMarkClick & { readonly owner: string } | null = null;

    const infoOf = (el: Element) => asked.get(el)?.getSectionInfo(el as HTMLElement);
    const spanOf = ({ lineStart, lineEnd }: { readonly lineStart: number; readonly lineEnd: number }): NoteSpan => {
      starts ??= [0, ...Array.from(text.matchAll(/\r\n?|\n/g), ({ index, 0: { length } }) => index + length)];
      const from = starts[lineStart] ?? text.length;
      return { from, to: from + text.slice(from, starts[lineEnd + 1]).trimEnd().length };
    };
    const spans = () => [...root.children].flatMap(el => {
      const info = infoOf(el);
      return info ? [{ el, ...spanOf(info) }] : [];
    });

    const show = () => {
      isMarked ||= [...owners.values()].some(({ marks }) => marks.length > 0);
      if (isMarked) for (const el of root.children as Iterable<HTMLElement>) {
        const before = blocks.get(el), isWhole = before?.stands.every(one => el.contains(one)), info = isWhole && before!.turn === turn ? null : infoOf(el);
        if (!info) continue;
        const { from, to } = spanOf(info), source = text.slice(from, to), isSame = before?.source === source;
        const marks = [...owners].flatMap(([owner, { marks, version: at }]) =>
          /** Who hasn't answered yet to a new text still means the same words where the block is the same. */
          at !== version ? isSame ? before.marks.filter(one => one.owner === owner) : []
            : marks.filter(mark => mark.from < to && mark.to > from).map(mark => ({ owner, mark, from: mark.from - from, to: mark.to - from, endsHere: !text.slice(to, mark.to).trim() })));
        const key = JSON.stringify(marks.map(({ mark: { data, ...look }, ...at }) => ({ ...at, mark: { ...look, from: 0, to: 0 } })));
        const isKept = isSame && before.key === key, again = isKept && !isWhole ? before.again + 1 : 0;
        if (again > MOST) calls.fault("editor.note-marks", "reading", new Error("Something else keeps taking the marks out of a block"));
        if (isKept && (isWhole || again > MOST)) { Object.assign(before, { turn, marks }); continue; }
        clear(el, before?.ends);
        const words = marks.length ? isSame && before.words || wordsOf(parse(source)) : undefined;
        blocks.set(el, { turn, source, key, marks, again, ...words && { words }, ...words ? draw(el, source, marks, words) : { stands: [], ends: [] } });
      }
    };
    /** Whatever the modules answer meanwhile is drawn once, after the last answer. */
    const together = (run: () => void) => {
      if (busy) return run();
      busy = true;
      try { run(); } finally { busy = false; }
      show();
    };
    const find = (event: MouseEvent, method: "onClick" | "onHover") => {
      const target = event.target as Element;
      for (let el: Element | null = taken.has(event) ? null : target; el && el !== root; el = el.parentElement) {
        for (const { owner, mark: { id } } of [...standing.get(el) ?? []].reverse()) {
          const found = owners.get(owner), mark = found?.marks.find(one => one.id === id);
          if (!mark || !found!.contributor.code[method]) continue;
          if (method === "onClick" && event.detail && !target.closest(WORDLESS) && !overWords(el as HTMLElement, event)) continue;
          taken.add(event);
          return { owner, mark, note, pane, mode: "reading" as const, event, target: el as HTMLElement, rect: el.getBoundingClientRect() };
        }
      }
      return null;
    };
    const tell = (owner: string, method: "onClick" | "onHover", click: NoteMarkClick | null) => calls.run(owner, method, () => owners.get(owner)?.contributor.code[method]?.(click!));
    const hover = (next: typeof over) => {
      if (over?.owner === next?.owner && over?.mark.id === next?.mark.id) return;
      if (over && over.owner !== next?.owner) tell(over.owner, "onHover", null);
      over = next;
      if (next) tell(next.owner, "onHover", next);
    };
    const watchers = new MarkWatchers(calls, owner => together(() => {
      if (over?.owner === owner) hover(null);
      owners.delete(owner);
      turn++;
    }));
    const surface = (contributor: ContributedNoteMarks) => {
      const { id } = contributor, answer = (marks: readonly NoteMark[]) => { owners.set(id, { contributor, marks, version }); turn++; };
      answer([]);
      return {
        note, pane, mode: "reading" as const,
        get length() { return text.length; },
        set: (marks: readonly NoteMark[]) => together(() => answer(marks)),
        slice: (from: number, to: number) => text.slice(Math.max(0, from), Math.max(0, to)),
        visible: () => spans().map(({ from, to }) => ({ from, to })),
        rectOf: (mark: string) => [...root.children].flatMap(el => blocks.get(el)?.stands ?? [])
          .find(el => standing.get(el)?.some(one => one.owner === id && one.mark.id === mark))?.getBoundingClientRect() ?? null,
        scrollTo: (at: number) => spans().find(({ from, to }) => at >= from && at <= to)?.el.scrollIntoView({ block: "center" }),
      };
    };
    /** Asks one section which text is drawn now, tells the modules of another one, and draws what isn't as it should be. */
    const look = (): boolean => {
      for (const el of root.children) {
        const info = infoOf(el), path = asked.get(el)?.sourcePath;
        if (!info) continue;
        together(() => {
          if (path !== note) watchers.clear();
          if (path !== note || info.text !== text) {
            [note, text, starts] = [path!, info.text, undefined];
            version++;
            turn++;
            watchers.changed([{ from: 0, to: text.length }]);
          }
          watchers.sync(items, surface, look);
        });
        return true;
      }
      return false;
    };
    const end = () => {
      watchers.clear();
      life?.end();
      life = undefined;
    };
    const sync = () => {
      if (!items.length) return end();
      if (!life) {
        life = fieldLife(root, undefined, error => calls.fault("editor.note-marks", "reading", error));
        life.on(root, "click", event => {
          if (event.defaultPrevented || (event.target as Element).closest(TAKES_CLICKS) || root.ownerDocument.getSelection()?.isCollapsed === false) return;
          const click = find(event, "onClick");
          if (click) tell(click.owner, "onClick", click);
        });
        life.on(root, "mouseover", event => hover(find(event, "onHover")));
        life.on(root, "mouseleave", () => hover(null));
        if (root.parentElement) life.on(root.parentElement, "scroll", () => watchers.viewport(), { passive: true });
        life.changes(look).watch([root]);
      }
      look();
    };
    return { sync, end };
  };

  return {
    processor(el, context) {
      const before = blocks.get(el);
      if (before) clear(el, before.ends);
      blocks.delete(el);
      asked.set(el, context);
      if (fresh.push(el) === 1) void Promise.resolve().then(() => {
        for (const el of fresh.splice(0)) {
          const root = el.parentElement, context = asked.get(el)!;
          if (!root || panes.has(root) || !context.getSectionInfo(el)) continue;
          const pane = open(root), guard = new MarkdownRenderChild(root);
          panes.set(root, pane);
          guard.register(() => { panes.delete(root); pane.end(); });
          context.addChild(guard);
          pane.sync();
        }
      });
    },
    sync() {
      items = getContributors().filter(({ data: { modes } }) => !modes || modes.includes("reading"));
      for (const pane of panes.values()) pane.sync();
    },
  };
}
