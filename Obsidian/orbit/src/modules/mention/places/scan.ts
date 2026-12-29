import { sha256Url } from "../../../kernel/index.ts";
import type { Address, Name } from "../../../contracts/mention.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { placeOf, spotOf, type FileKey } from "../../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../../shared/markdown/tree.ts";
import { nowhere, read, type Names } from "../names.ts";

export interface Entry {
  readonly id: string;
  readonly at: string;
  readonly words: string;
  readonly names: readonly Name[];
  readonly inherited: readonly Address[];
}

export function scan(input: string | MarkdownTree, path: string, roster: Names): readonly Entry[] {
  const text = typeof input === "string" ? input : input.text;
  if (!/@|obsidian:\/\/orbit\?/.test(text)) return [];
  const tree = typeof input === "string" ? parse(text) : input, grouped = new Map<Block, Name[]>();
  const items = new Set<Block>();
  for (const name of read(tree, roster, nowhere).names) {
    if (name.quoted) continue;
    let owner = name.block;
    for (let at = tree.locate(owner).parent; at; at = tree.locate(at).parent) {
      if (at.kind !== "item" || owner.kind === "cell") continue;
      owner = at;
      if (at.checkbox !== null) break;
    }
    const found = grouped.get(owner) ?? [];
    found.push(name);
    grouped.set(owner, found);
    if (owner.kind === "item") items.add(owner);
  }
  if (items.size) {
    for (const block of tree.blocks()) {
      if (block.kind === "item" && block.checkbox !== null && !grouped.has(block)) grouped.set(block, []);
    }
  }
  const result: Entry[] = [];
  for (const [block, direct] of [...grouped].sort(([a], [b]) => tree.locate(a).from - tree.locate(b).from)) {
    const inherited: Address[] = [];
    for (let parent = tree.locate(block).parent; parent; parent = tree.locate(parent).parent) {
      for (const { target } of grouped.get(parent) ?? []) {
        if (target.to === "person" || target.to === "agent" || target.to === "group" || target.to === "everyone") inherited.push(target);
      }
    }
    if (!direct.length && !inherited.length) continue;
    const where = tree.locate(block), end = block.kind === "heading" ? where.own.to : where.to;
    const start = Math.max(where.from, (direct[0]?.from ?? where.from) - 500);
    const words = text.slice(start, Math.min(start + 4000, end));
    const names = direct.filter(one => one.to <= start + words.length).slice(0, 1000)
      .map(({ from, to, target }) => ({ from: from - start, to: to - start, target }));
    const at = placeOf(tree, "" as FileKey, spotOf([block]));
    result.push({ id: "mention:" + sha256Url(JSON.stringify([path, at])), at, words, names, inherited });
  }
  return result;
}
