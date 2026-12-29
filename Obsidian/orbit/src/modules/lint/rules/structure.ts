import type { NoteFinding, NoteRepair } from "../../../contracts/lint.ts";
import { closing } from "../../../shared/markdown/close.ts";
import { conflictsIn, type MergeConflict } from "../../../shared/markdown/conflict.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import type { Block, Change, Heading, MarkdownTree, Span } from "../../../shared/markdown/tree.ts";
import type { CheckNote } from "../parts.ts";
import { links } from "./links.ts";

const sample = (text: string) => text.trim().replace(/\s+/g, " ").slice(0, 60).toWellFormed();
const repair = (en: string, zh: string, changes: readonly Change[]): NoteRepair => ({ says: { en, zh }, changes });

function conflict(text: string, { from, to, ours, theirs }: MergeConflict): NoteFinding {
  const take = (part: Span) => text.slice(part.from, part.to);
  const first = take(ours), second = take(theirs);
  const a = sample(first), b = sample(second);
  const keep = (body: string): Change[] => [{ from, to, insert: /[\r\n]/.test(text[to - 1]!) ? body : body.replace(/\r?\n$/, "") }];
  return {
    rule: "lint.conflict", from, to,
    says: { en: `Choose between “${a}” and “${b}” before editing this note.`, zh: `请先决定保留“${a}”和“${b}”中的哪个版本，再修改笔记。` },
    repairs: [
      repair(`Keep the first: ${a}`, `保留第一版：${a}`, keep(first)),
      repair(`Keep the second: ${b}`, `保留第二版：${b}`, keep(second)),
      repair(`Keep both: ${a} / ${b}`, `都保留：${a} / ${b}`, keep(first + second)),
    ],
  };
}

function openEnd(tree: MarkdownTree, block: Block): NoteFinding {
  const { from, to } = tree.locate(block), raw = tree.text.slice(from, to);
  const first = sample(raw.split("\n", 1)[0]!), close = closing(tree.source(block))?.trimStart();
  const repairs: NoteRepair[] = [];
  if (close) {
    const end = tree.prefix(block) + close;
    const nl = raw.includes("\r\n") ? "\r\n" : "\n";
    const blank = /\r?\n[ \t>]*\r?\n(?=[ \t>]*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|[\p{L}\p{N}]))/u.exec(raw);
    if (blank) {
      const at = from + blank.index;
      repairs.push(repair("Close before the next paragraph", "在下一段之前闭合", [{ from: at, to: at, insert: nl + end }]));
    }
    repairs.push(repair("Close at the end", "在末尾闭合", [{ from: to, to, insert: raw.endsWith("\n") ? end + nl : nl + end }]));
  }
  return { rule: "lint.open-end", from, to: from + raw.split("\n", 1)[0]!.length,
    says: { en: `“${first}” has no closing mark.`, zh: `“${first}”缺少结束标记。` }, repairs };
}

function table(tree: MarkdownTree, block: Extract<Block, { kind: "table" }>): NoteFinding | undefined {
  const { from, to } = tree.locate(block), header = tree.locate(block.children[0]!);
  const width = block.children.reduce((n, row) => Math.max(n, row.children.length), block.align.length);
  const add: Change[] = [];
  let total = 0;
  function pad(at: number, count: number, cell: string) {
    if (count === width) return;
    while (at > from && /[ \t\r]/.test(tree.text[at - 1]!)) at--;
    total += (width - count) * cell.length + 2;
    if (total > 1_000_000) return;
    const join = tree.text[at - 1] === "|" && tree.text[at - 2] !== "\\" ? "" : " |";
    add.push({ from: at, to: at, insert: join + cell.repeat(width - count) });
  }
  pad(header.to, block.children[0]!.children.length, "  |");
  const separator = tree.text.indexOf("\n", header.to) + 1;
  const end = tree.text.indexOf("\n", separator);
  pad(end === -1 ? to : end, block.align.length, " - |");
  for (const row of block.children.slice(1)) pad(tree.locate(row).to, row.children.length, "  |");
  if (!total) return;
  const title = sample(tree.source(block.children[0]!));
  return { rule: "lint.table-cells", from, to,
    says: { en: `The rows in “${title}” have different numbers of cells.`, zh: `表格“${title}”各行的单元格数量不同。` },
    repairs: total > 1_000_000 ? [] : [repair(`Fill empty cells up to ${width} ${width === 1 ? "column" : "columns"}`, `补空单元格至 ${width} 列`, add)] };
}

function headings(tree: MarkdownTree): NoteFinding[] {
  const all = tree.roots.filter((row): row is Heading => row.kind === "heading");
  const results: NoteFinding[] = [];
  for (let i = 1; i < all.length; i++) {
    const here = all[i]!, target = all[i - 1]!.level + 1, by = here.level - target;
    if (by < 1) continue;
    const changes: Change[] = [];
    for (let j = i; j < all.length && (j === i || all[j]!.level > here.level); j++) {
      const at = tree.locate(all[j]!).from;
      const from = at + tree.text.slice(at, at + 4).indexOf("#");
      changes.push({ from, to: from + by, insert: "" });
    }
    const { from, to } = tree.locate(here), title = sample(here.title);
    results.push({ rule: "lint.heading-skip", from, to,
      says: { en: `“${title}” skips heading level ${target}.`, zh: `“${title}”跳过了第 ${target} 级标题。` },
      repairs: [repair(`Move this section up to level ${target}`, `把本节提升到第 ${target} 级`, changes)] });
  }
  return results;
}

export function structure(tree: MarkdownTree): NoteFinding[] {
  const conflicts = conflictsIn(tree.text, tree);
  if (conflicts.length) return conflicts.map(hit => conflict(tree.text, hit));
  const results = headings(tree);
  if (/[\x60~$%<^|]/.test(tree.text)) for (const issue of tree.issues) {
    if (issue.kind === "duplicate-id") {
      const { from, to } = issue, name = sample(tree.text.slice(from, to));
      const start = tree.text[from - 1] === " " ? from - 1 : from;
      results.push({ rule: "lint.duplicate-id", from, to,
        says: { en: `Another block already has the ID “${name}”.`, zh: `已有其他块使用 ID“${name}”。` },
        repairs: [repair("Remove this duplicate ID", "移除重复的 ID", [{ from: start, to, insert: "" }])] });
    } else if (issue.kind !== "table-width") results.push(openEnd(tree, issue.block));
  }
  if (/[|<]/.test(tree.text)) for (const block of tree.blocks()) {
    if (block.kind === "table") {
      const found = table(tree, block);
      if (found) results.push(found);
    } else if (block.kind === "html") {
      const raw = tree.source(block);
      if (raw.trimStart().startsWith("<!--") && !raw.includes("-->")) results.push(openEnd(tree, block));
    }
  }
  return results.sort((a, b) => a.from - b.from);
}

export const checkNote: CheckNote = async ({ text, path }, around) => {
  const tree = parse(text), findings = structure(tree);
  if (findings[0]?.rule === "lint.conflict") return findings;
  return findings.concat(await links(tree, path ?? "", around)).sort((a, b) => a.from - b.from);
};
