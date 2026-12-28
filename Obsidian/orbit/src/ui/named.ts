import { createElement, type VNode } from "preact";
import { drawCell, isNothing, lastWord, type Entries, type Row } from "./entries.ts";
import type { Words } from "./words.ts";

/** A name with the small facts behind it, which never stand alone on the next line. */
export function named({ name, title, after }: Pick<Entries<Row>, "name" | "title" | "after">, row: Row, say: (words: Words) => string, attributes: { readonly class: string }): readonly (VNode | string | unknown)[] {
  const behind = after?.(row), text = name(row);
  if (title || isNothing(behind)) return [title ? drawCell(say, title(row)) : text, !isNothing(behind) && createElement("span", attributes, drawCell(say, behind))];
  const last = lastWord(text);
  return [text.slice(0, text.length - last.length), createElement("span", { class: "orbit", "data-together": "" }, last, createElement("span", attributes, drawCell(say, behind)))];
}
