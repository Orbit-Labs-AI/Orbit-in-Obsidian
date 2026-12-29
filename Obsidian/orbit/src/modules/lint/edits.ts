import type { NoteEdit } from "../../contracts/docmodel.ts";
import { nameOf, placeOf, spotOf, type FileKey } from "../../shared/markdown/place.ts";
import { apply, areSafeChanges } from "../../shared/markdown/text.ts";
import type { Block, Change, MarkdownTree } from "../../shared/markdown/tree.ts";
import { isUnit } from "../../shared/markdown/units.ts";
import type { AsEdits } from "./parts.ts";

function words(tree: MarkdownTree, { from, to, insert }: Change): NoteEdit | null {
  if (from === to || insert.includes("\n") || tree.text.slice(from, to).includes("\n")) return null;
  for (const block of tree.blocks(from, to)) {
    if (!isUnit(tree, block)) continue;
    if ((block.kind === "code" && !block.closed) || block.kind === "comment" || block.kind === "formula" || block.kind === "html") return null;
    const { own } = tree.locate(block);
    if (own.from > from || to > own.to) continue;
    const find = tree.text.slice(from, to), raw = tree.text.slice(own.from, own.to);
    if (raw.indexOf(find) === raw.lastIndexOf(find)) return { do: "words", at: nameOf(tree, block), find, text: insert };
    const a = Math.max(own.from, tree.text.lastIndexOf("\n", from - 1) + 1), end = tree.text.indexOf("\n", to);
    const b = end < 0 ? own.to : Math.min(own.to, end), line = tree.text.slice(a, b);
    if (raw.indexOf(line) === raw.lastIndexOf(line)) {
      return { do: "words", at: nameOf(tree, block), find: line, text: tree.text.slice(a, from) + insert + tree.text.slice(to, b) };
    }
  }
  return null;
}

function replacement(tree: MarkdownTree, blocks: readonly Block[], changes: readonly Change[]): NoteEdit | null {
  const first = blocks[0]!, from = tree.locate(first).from, to = tree.locate(blocks.at(-1)!).to;
  const last = Math.max(to, changes.at(-1)!.to);
  if (changes[0]!.from < from || tree.text.slice(to, last).trim()) return null;
  const relative = changes.map(c => ({ from: c.from - from, to: c.to - from, insert: c.insert }));
  const text = apply(tree.text.slice(from, last), relative).replace(/\n+$/, "");
  const at = blocks.length === 1 && isUnit(tree, first) ? nameOf(tree, first) : placeOf(tree, "" as FileKey, spotOf(blocks));
  return text ? { do: "replace", at, text } : { do: "remove", at };
}

export const asEdits: AsEdits = (tree, changes) => {
  const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
  if (!tree.roots.length || !areSafeChanges(tree.text, sorted)) return null;
  const { roots } = tree, groups: { first: number; last: number; changes: Change[] }[] = [];
  let i = 0;
  for (const change of sorted) {
    while (i + 1 < roots.length && tree.locate(roots[i]!).to < change.from) i++;
    const first = tree.locate(roots[i]!).from > change.from && i > 0 ? i - 1 : i;
    while (i + 1 < roots.length && tree.locate(roots[i + 1]!).from < change.to) i++;
    const prior = groups.at(-1);
    if (prior && first <= prior.last) {
      prior.last = i;
      prior.changes.push(change);
    } else groups.push({ first, last: i, changes: [change] });
  }
  const edits: NoteEdit[] = [];
  for (const group of groups) {
    const { first, last, changes } = group;
    const one = first === last && changes.length === 1 ? words(tree, changes[0]!) : null;
    const edit = one ?? replacement(tree, roots.slice(first, last + 1), changes);
    if (!edit) return null;
    edits.push(edit);
  }
  return edits.length <= 200 ? edits : null;
};
