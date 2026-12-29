import type { ContributedNoteMarks, NoteMark, NoteMarkClick, NoteSpan } from "../../contracts/editor.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { wordsOf, type Words } from "../../shared/markdown/shown.ts";
import type { Life } from "../life.ts";
import { clear, draw, NOTHING, type Drawing, type Placed } from "./block-marks.ts";
import type { EditorCalls } from "./editor-calls.ts";
import { MarkdownRenderChild, type MarkdownPostProcessor, type MarkdownPostProcessorContext } from "./internals.ts";
import { MarkWatchers, overWords } from "./note-marks.ts";
import { fieldLife } from "./ports.ts";

const WORDLESS = "img, video, audio, iframe, canvas, svg:not(.svg-icon), mjx-container";
const TAKES_PRESSES = "a, button:not(.orbit-note-mark-badge), input, summary";
/** So often in one frame the marks come back that somebody else has taken out. A plugin that answers each of our changes would otherwise hold Obsidian for ever. */
const MOST = 20;

/** How a block was drawn last. */
interface Block extends Drawing { turn: number; readonly source: string; readonly key: string; readonly marks: readonly Placed[]; readonly words: readonly Words[] | undefined }

/** What only Obsidian's vault and workspace know of a drawn note. */
export interface NoteViews {
  /** The path of this file follows when the note is renamed; what a drawn section says of its note stays as it was. */
  fileAt(path: string): { readonly path: string } | null;
  /** Goes to a line in the view that draws in this element. False for a note inside another one or in a hover window. */
  showLine(root: HTMLElement, line: number): boolean;
}

export interface NoteReadingHost {
  readonly processor: MarkdownPostProcessor;
  /** Other modules mark now than before, or none, or a note has another name. */
  sync(): void;
}

export function createNoteReadingHost(getContributors: () => readonly ContributedNoteMarks[], calls: EditorCalls, views?: NoteViews): NoteReadingHost {
  const taken = new WeakSet<Event>();
  let serial = 0;
  const standing = new WeakMap<Element, readonly Placed[]>();
  const marksAt = (el: Element): readonly Placed[] => standing.get(el) ?? [];
  const asked = new WeakMap<Element, { readonly context: MarkdownPostProcessorContext; readonly file: { readonly path: string } | null }>();
  const blocks = new WeakMap<Element, Block>(), panes = new Map<HTMLElement, { sync(): void; end(): void }>(), fresh: HTMLElement[] = [];
  let items: readonly ContributedNoteMarks[] = [];
  const fault = (error: unknown) => calls.fault("editor.note-marks", "reading", error);

  /** One drawn note. Only its sections that are on the page are ever looked at, and those only once something is marked. */
  const open = (root: HTMLElement) => {
    const pane = "reading-pane-" + String(++serial);
    const owners = new Map<string, { readonly contributor: ContributedNoteMarks; readonly marks: readonly NoteMark[]; readonly version: number }>();
    let life: Life | undefined, note = "", text = "", starts: readonly number[] | undefined;
    let version = 0, turn = 0, tries = 0, isBusy = false, wasMarked = false, over: NoteMarkClick & { readonly owner: string } | null = null;

    const infoOf = (el: Element) => asked.get(el)?.context.getSectionInfo(el as HTMLElement);
    const lines = () => starts ??= [0, ...Array.from(text.matchAll(/\r\n?|\n/g), ({ index, 0: { length } }) => index + length)];
    const spanOf = ({ lineStart, lineEnd }: { readonly lineStart: number; readonly lineEnd: number }): NoteSpan => {
      const from = lines()[lineStart] ?? text.length;
      return { from, to: from + text.slice(from, lines()[lineEnd + 1]).trimEnd().length };
    };
    const spans = () => [...root.children].flatMap(el => {
      const info = infoOf(el);
      return info ? [{ el, ...spanOf(info) }] : [];
    });
    /** Who hasn't answered yet to a new text still means the same words where the block is the same. */
    const marksIn = ({ from, to }: NoteSpan, before: readonly Placed[]) => [...owners].flatMap(([owner, { marks, version: at }]) => at !== version
      ? before.filter(one => one.owner === owner)
      : marks.filter(mark => mark.from < to && mark.to > from).map(mark => ({ owner, mark: { ...mark, from: mark.from - from, to: mark.to - from }, endsHere: !text.slice(to, mark.to).trim() })));

    const show = () => {
      let isLost = false;
      wasMarked ||= [...owners.values()].some(({ marks }) => marks.length > 0);
      if (wasMarked) for (const el of root.children as Iterable<HTMLElement>) {
        const before = blocks.get(el), isWhole = !!before && before.stands.every(one => el.contains(one)), info = isWhole && before.turn === turn ? null : infoOf(el);
        if (!info) continue;
        const span = spanOf(info), source = text.slice(span.from, span.to), isSame = before?.source === source, marks = marksIn(span, isSame ? before.marks : []);
        const key = JSON.stringify(marks, (name, value) => name === "data" ? undefined : value);
        if (isSame && before.key === key) {
          before.turn = turn;
          if (isWhole || tries > MOST) continue;
          isLost = true;
        }
        clear(el, before);
        const words = marks.length ? isSame && before.words || wordsOf(parse(source)) : undefined;
        blocks.set(el, { turn, source, key, marks, words, ...words ? draw(el, source, marks, words, standing) : NOTHING });
      }
      if (!isLost) return;
      if (!tries++) life?.frame(() => { tries = 0; });
      if (tries > MOST) fault(new Error("Something else keeps taking the marks out of a note"));
    };
    /** Whatever the modules answer meanwhile is drawn once, after the last answer. */
    const together = (run: () => void) => {
      if (isBusy) return run();
      isBusy = true;
      try { run(); } finally { isBusy = false; }
      show();
    };

    const find = (event: MouseEvent, method: "onClick" | "onHover") => {
      const target = event.target as Element;
      for (let el: Element | null = taken.has(event) ? null : target; el && el !== root; el = el.parentElement) {
        for (const { owner, mark: { id } } of [...marksAt(el)].reverse()) {
          const found = owners.get(owner), mark = found?.marks.find(one => one.id === id);
          if (!mark || !found!.contributor.code[method]) continue;
          if (method === "onClick" && event.detail && !target.closest(WORDLESS) && !overWords(el as HTMLElement, event)) continue;
          taken.add(event);
          return { owner, mark, note, pane, mode: "reading" as const, event, target: el as HTMLElement, rect: el.getBoundingClientRect() };
        }
      }
      return null;
    };
    const press = (event: MouseEvent) => {
      if (event.defaultPrevented || (event.target as Element).closest(TAKES_PRESSES) || event.detail && root.ownerDocument.getSelection()?.isCollapsed === false) return;
      const found = find(event, "onClick");
      if (found) calls.run(found.owner, "onClick", () => owners.get(found.owner)!.contributor.code.onClick!(found));
    };
    const hover = (next: typeof over) => {
      if (over?.owner === next?.owner && over?.mark.id === next?.mark.id) return;
      const tell = (owner: string, click: NoteMarkClick | null) => calls.run(owner, "onHover", () => owners.get(owner)?.contributor.code.onHover?.(click));
      if (over && over.owner !== next?.owner) tell(over.owner, null);
      over = next;
      if (next) tell(next.owner, next);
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
          .find(el => marksAt(el).some(one => one.owner === id && one.mark.id === mark))?.getBoundingClientRect() ?? null,
        scrollTo: (at: number) => {
          if (!views?.showLine(root, lines().findLastIndex(start => start <= at))) spans().find(({ from, to }) => at >= from && at <= to)?.el.scrollIntoView({ block: "center" });
        },
      };
    };
    /** Asks one section which text is drawn now, tells the modules of another one, and draws what isn't as it should be. */
    const look = (): boolean => {
      for (const el of root.children) {
        const info = infoOf(el);
        if (!info) continue;
        const { context, file } = asked.get(el)!, path = file?.path ?? context.sourcePath;
        together(() => {
          if (path !== note) watchers.clear();
          if (path !== note || info.text !== text) {
            [note, text, starts] = [path, info.text, undefined];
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
        life = fieldLife(root, undefined, fault);
        life.on(root, "click", press);
        life.on(root, "mouseover", event => hover(find(event, "onHover")));
        life.on(root, "mouseleave", () => hover(null));
        if (root.parentElement) life.on(root.parentElement, "scroll", () => watchers.viewport(), { passive: true });
        life.changes(look).watch([root]);
      }
      look();
    };
    return { sync, end };
  };

  /** Runs when Obsidian has drawn a batch of sections, because only then the first of them have a place on the page. */
  const begin = () => {
    for (const el of fresh.splice(0)) {
      const root = el.parentElement, { context } = asked.get(el)!;
      if (!root || panes.has(root) || !context.getSectionInfo(el)) continue;
      const pane = open(root), guard = new MarkdownRenderChild(root);
      panes.set(root, pane);
      guard.register(() => { panes.delete(root); pane.end(); });
      context.addChild(guard);
      pane.sync();
    }
  };
  return {
    processor(el, context) {
      asked.set(el, { context, file: views?.fileAt(context.sourcePath) ?? null });
      if (fresh.push(el) === 1) void Promise.resolve().then(begin);
    },
    sync() {
      items = getContributors().filter(({ data: { modes } }) => !modes || modes.includes("reading"));
      for (const pane of panes.values()) pane.sync();
    },
  };
}
