import type { FileKey } from "../../contracts/document.ts";
import type { Route } from "../../contracts/compose.ts";
import { find, limitOf, placeOf, read, spanOf, spotOf, type Place, type Spot } from "../../shared/markdown/place.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { dress } from "../../shared/markdown/units.ts";
import { refused } from "./journal.ts";

export function at(tree: MarkdownTree, name: string, file: string | undefined, moving: boolean): Spot {
  const place = name as Place, reference = read(place);
  if (!reference || !reference.first || reference.file && reference.file !== file || limitOf(place)) refused("unsure");
  const found = find(tree, place, true);
  if (found.state === "gone" || found.state === "unsure") refused(found.state);
  if (found.state !== "same" && !(reference.first.id && !reference.whole)) refused("changed");
  const spot = found.at, first = spot.blocks[0];
  if (spot.words || first.kind === "cell" || first.kind === "row" || first.kind === "properties") refused("managed");
  return moving && first.kind === "heading" && spot.blocks.length === 1 ? spotOf(spot.blocks, true) : spot;
}

export function selected(tree: MarkdownTree, places: readonly string[], file?: string) {
  if (!places.length) refused("empty");
  const items = places.map(was => {
    const spot = at(tree, was, file, true);
    return { was, spot, ...spanOf(tree, spot) };
  }).sort((a, b) => a.from - b.from);
  if (items.some((item, i) => i > 0 && item.from < items[i - 1]!.to)) refused("overlap");
  return items;
}

export function insert(tree: MarkdownTree, input: { readonly at?: string; readonly where?: string } | { readonly blocks: readonly string[] }, file: string | undefined, body: string, definitions: string) {
  const spot = "at" in input && input.at ? at(tree, input.at, file, false) : null;
  const where = "where" in input && input.where || (spot ? "after" : "end");
  const first = spot?.blocks[0], last = spot?.blocks.at(-1);
  let prefix = "", offset = tree.text.length;
  if (spot && first && last) {
    const span = spanOf(tree, spot);
    offset = where === "before" ? span.from : span.to;
    prefix = tree.prefix(where === "before" ? first : last);
    if (where === "end" && first.kind === "heading") offset = tree.section(first).to;
    else if (where === "end" && first.children.length) prefix = tree.prefix(first.children[0]!);
  }
  const line = "\n" + prefix;
  const before = tree.text.slice(0, offset), after = tree.text.slice(offset);
  const top = !before || before.endsWith("\n\n") ? "" : where === "before" && spot ? "" : before.endsWith("\n") ? line : line + line;
  const end = !after ? (!tree.text || tree.text.endsWith("\n") ? "\n" : "") : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? line : line + line;
  const edit = { from: offset, to: offset, insert: top + dress(body, prefix) + end };
  const edits = [edit];
  if (definitions) {
    if (!after.trim()) edit.insert = top + dress(body, prefix) + "\n\n" + definitions + end;
    else edits.push({ from: tree.text.length, to: tree.text.length, insert: (tree.text.endsWith("\n") ? "\n" : "\n\n") + definitions + "\n" });
  }
  return { edits, offset, start: top.length, prefix };
}


export function mapping(before: MarkdownTree, source: Spot, after: MarkdownTree, target: Spot, was?: string): Route["blocks"][number] {
  const first = spanOf(before, source), next = spanOf(after, target);
  return {
    was: was ?? placeOf(before, "" as FileKey, source), is: placeOf(after, "" as FileKey, target),
    start: first.from, end: first.to, now: next.from, until: next.to,
  };
}
