import { parse, reparse } from "../../../shared/markdown/parser.ts";

export interface Stands { readonly picture: string; readonly formula: string }

const PICTURE = /\.(?:avif|bmp|gif|heic|jpe?g|png|svg|webp)$/i;

export function firstWords(text: string, { picture, formula }: Stands): string {
  const tree = parse(text), changes = [...tree.blocks()].flatMap(block => {
    if (block.kind === "formula") { const { from, to } = tree.locate(block); return [{ from, to, insert: formula }]; }
    return tree.inline(block).flatMap(part => {
      const { from, to, kind } = part;
      if (kind === "formula") return [{ from, to, insert: formula }];
      return "embed" in part && part.embed && (kind !== "wikilink" || PICTURE.test(part.target)) ? [{ from, to, insert: picture }] : [];
    });
  });
  const said = changes.length ? reparse(tree, changes) : tree;
  for (const block of said.roots) {
    const line = said.plainText(block).split("\n").find(one => one.trim());
    if (line) return line.trim();
  }
  return text.split("\n").find(line => line.trim())?.trim() ?? "";
}
