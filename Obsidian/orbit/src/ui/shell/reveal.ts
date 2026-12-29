import { foldedRanges, unfoldEffect } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { parse } from "../../shared/markdown/parser.ts";
import type { Span } from "../../shared/markdown/tree.ts";
import type { NotePlace } from "../host.ts";
import type { Life } from "../life.ts";

const GLOWS_MS = 1_600, GLOW = "orbit-place", FOLDS = 12;

const literal = (word: string) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** Where the place stands in this text, which has LF ends. The words count for more than the line: they may have moved. Null: it is gone. */
export function locate(text: string, { span, line, block, words }: NotePlace): Span | null {
  if (span) return 0 <= span.from && span.from <= span.to && span.to <= text.length ? span : null;
  const starts = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)], start = line === undefined ? undefined : starts[line];
  const tree = block === undefined ? null : parse(text), [marked] = tree?.named(block!) ?? [], named = marked && tree!.locate(marked);
  const parts = words?.trim().split(/\s+/).map(literal) ?? [];
  if (parts[0]) {
    const found = [...text.matchAll(new RegExp(parts.join("\\s+"), "g"))].map(({ index, 0: { length } }): Span => ({ from: index, to: index + length }));
    const near = named?.from ?? start ?? 0, away = ({ from, to }: Span) => near < from ? from - near : near > to ? near - to : 0;
    return found.reduce<Span | null>((best, one) => best && away(best) <= away(one) ? best : one, null);
  }
  if (block !== undefined) return named ? { from: named.from, to: named.to } : null;
  return start === undefined ? null : { from: start, to: (starts[line! + 1] ?? text.length + 1) - 1 };
}

/** Opens the headings and lists of an editor that hide this place. A collapsed callout opens by itself where the cursor stands in it. */
export function unfoldSource({ state, dispatch }: EditorView, { from, to }: Span): void {
  const effects: ReturnType<typeof unfoldEffect.of>[] = [];
  foldedRanges(state).between(from, to, (start, end) => { effects.push(unfoldEffect.of({ from: start, to: end })); });
  if (effects.length) dispatch({ effects });
}

/** Opens the callouts and lists of a drawn section that hide this node. */
export function unfoldDrawn(node: Node, within: Element): void {
  for (let one = node.parentElement; one && within.contains(one); one = one.parentElement) if (one.classList.contains("is-collapsed")) {
    [...one.querySelectorAll<HTMLElement>(".callout-title, .collapse-indicator")].find(fold => fold.closest(".is-collapsed") === one && !fold.contains(node))?.click();
  }
}

const collapsed = (element: Element) => element.matches(".is-collapsed") ? element : element.querySelector(":scope > .is-collapsed:not(.callout)");
/** Opens the collapsed headings above this place until it is drawn. `drawn` gives the section that shows it; `above` the sections drawn before it, nearest first. */
export async function unfoldHeadings(drawn: () => HTMLElement | null, above: () => readonly HTMLElement[], frame: () => Promise<void>): Promise<HTMLElement | null> {
  for (let left = FOLDS; left; left--) {
    const found = drawn();
    if (found?.offsetHeight) return found;
    const fold = above().map(collapsed).find(one => one?.querySelector(".heading-collapse-indicator"));
    fold?.querySelector<HTMLElement>(".heading-collapse-indicator")?.click();
    await frame();
  }
  return drawn();
}

/** Marks these words for a moment without touching the page. */
export function glow(range: Range, life: Life): void {
  const win = range.startContainer.ownerDocument!.defaultView, marks = win?.CSS.highlights;
  if (!win || !marks || life.ended) return;
  const mark = new win.Highlight(range);
  marks.set(GLOW, mark);
  const stop = life.own(() => { if (marks.get(GLOW) === mark) marks.delete(GLOW); });
  life.after(GLOWS_MS, stop);
}
