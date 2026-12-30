import { openCompose } from "../../contracts/compose.ts";
import type { NoteText } from "../../contracts/docmodel.ts";
import { Refusal } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { placeFor } from "../../shared/markdown/place.ts";
import type { Screens } from "../../ui/index.ts";
import { refused } from "./journal.ts";

export type Picked = NonNullable<ReturnType<Screens["notes"]["picked"]>>;

export function choice(source: NoteText, picked: Picked | null, caret: number | null) {
  if (picked && (picked.path !== source.path || picked.text !== source.text)) refused("changed");
  const tree = parse(source.text), spans = picked?.spans ?? (caret === null ? [] : [{ from: caret, to: caret }]);
  const blocks = [];
  let until = -1;
  for (const block of tree.roots) {
    const { from, to } = tree.locate(block);
    if (from < until || block.kind === "properties" || !spans.some(s => s.from === s.to ? s.from >= from && s.from <= to : s.to > from && s.from < to)) continue;
    blocks.push(placeFor(tree, block));
    until = block.kind === "heading" ? tree.section(block).to : to;
  }
  if (!blocks.length) throw new Refusal("empty", openCompose.refuses.empty!);
  return { file: source.path, since: source.version, blocks };
}

export function reorder(paths: readonly string[], index: number, by: number) {
  const ordered = [...paths], next = index + by;
  if (next >= 0 && next < paths.length) ordered.splice(next, 0, ...ordered.splice(index, 1));
  return ordered;
}
