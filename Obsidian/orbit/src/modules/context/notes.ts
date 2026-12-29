import { hashOf, placeOf, read, spanOf, spotOf, type FileKey, type Place, type Spot } from "../../shared/markdown/place.ts";
import { columnName, tableOf } from "../../shared/markdown/table.ts";
import type { Block, Heading, MarkdownTree } from "../../shared/markdown/tree.ts";

export interface BoundedBlocks {
  readonly text: string;
  readonly spot: Spot | null;
  readonly included: number;
  readonly omittedBlocks: number;
  readonly omittedChars: number;
}

export interface AroundSlice {
  readonly before: BoundedBlocks | null;
  readonly after: BoundedBlocks | null;
  readonly omittedBlocks: number;
  readonly omittedChars: number;
}

export interface TableSlice {
  readonly text: string;
  readonly includedRows: number;
  readonly omittedRows: number;
  readonly omittedChars: number;
}

export function noteTitleOf(path: string): string {
  const leaf = path.split("/").at(-1) ?? path;
  return leaf.endsWith(".md") ? leaf.slice(0, -3) : leaf;
}

export function fileKeyOfPlace(place: string): FileKey | null {
  const parsed = read(place as Place);
  if (!parsed || !parsed.file.startsWith("file:")) return null;
  return parsed.file as FileKey;
}

export function rootOfBlock(tree: MarkdownTree, block: Block): Block {
  let current = block;
  for (;;) {
    const parent = tree.locate(current).parent;
    if (!parent) return current;
    current = parent;
  }
}

export function headingsAbove(tree: MarkdownTree, spot: Spot): readonly Heading[] {
  const first = spot.blocks[0];
  const targetFrom = spanOf(tree, spot).from;
  const targetLevel = first.kind === "heading" ? first.level : 7;
  const stack: Heading[] = [];
  for (const root of tree.roots) {
    const loc = tree.locate(root);
    if (loc.from >= targetFrom) break;
    if (root.kind !== "heading") continue;
    while (stack.length > 0 && stack.at(-1)!.level >= root.level) stack.pop();
    stack.push(root);
  }
  while (stack.length > 0 && stack.at(-1)!.level >= targetLevel) stack.pop();
  return stack;
}

export function formatHeadings(tree: MarkdownTree, headings: readonly Heading[]): string {
  return headings
    .map(heading => `${"#".repeat(heading.level)} ${tree.plainText(heading) || heading.title}`)
    .join("\n");
}

function escapeCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function formatTableRow(cells: readonly string[]): string {
  return `| ${cells.map(escapeCell).join(" | ")} |`;
}

function enclosingTable(tree: MarkdownTree, spot: Spot): {
  readonly table: Block;
  readonly targetRows: readonly number[];
  readonly targetCell: { readonly rowIndex: number; readonly column: string; readonly value: string } | null;
} | null {
  const first = spot.blocks[0];
  if (first.kind === "table") {
    const allRows = first.children.map((_, index) => index).slice(1);
    return { table: first, targetRows: allRows, targetCell: null };
  }
  if (first.kind === "row") {
    const parent = tree.locate(first).parent;
    if (!parent || parent.kind !== "table") return null;
    const indices: number[] = [];
    for (const block of spot.blocks) {
      if (block.kind === "row" && tree.locate(block).parent === parent) {
        indices.push(tree.locate(block).index);
      }
    }
    return { table: parent, targetRows: indices, targetCell: null };
  }
  if (first.kind === "cell") {
    const rowLoc = tree.locate(first);
    const row = rowLoc.parent;
    if (!row || row.kind !== "row") return null;
    const tableLoc = tree.locate(row);
    const table = tableLoc.parent;
    if (!table || table.kind !== "table") return null;
    return {
      table,
      targetRows: [tableLoc.index],
      targetCell: {
        rowIndex: tableLoc.index,
        column: columnName(tree, first),
        value: tree.plainText(first).trim(),
      },
    };
  }
  return null;
}

export function isTableSpot(tree: MarkdownTree, spot: Spot): boolean {
  return enclosingTable(tree, spot) !== null;
}

export function formatTableSpot(tree: MarkdownTree, spot: Spot, budget: number): TableSlice | null {
  const info = enclosingTable(tree, spot);
  if (!info) return null;
  const parsed = tableOf(tree, info.table);
  if (!parsed) return null;

  const headerLine = formatTableRow(parsed.columns);
  const sepLine = `| ${parsed.columns.map(() => "---").join(" | ")} |`;
  const prefixLines: string[] = [];
  if (info.targetCell) {
    const label = info.targetCell.column ? `${info.targetCell.column}: ${info.targetCell.value}` : info.targetCell.value;
    prefixLines.push(`Cell [${label}]`, "");
  }
  const headText = [...prefixLines, headerLine, sepLine].join("\n");
  if (headText.length > budget) {
    const total = tree.source(info.table).length;
    return { text: "", includedRows: 0, omittedRows: parsed.rows.length, omittedChars: total };
  }

  const targetDataIndices = info.targetRows
    .map(rowIdx => rowIdx - 1)
    .filter(idx => idx >= 0 && idx < parsed.rows.length);

  const selectedIndices: number[] = [];
  let used = headText.length;
  let omittedRows = 0;
  let omittedChars = 0;

  if (targetDataIndices.length === 0) {
    return { text: headText, includedRows: 0, omittedRows: 0, omittedChars: 0 };
  }

  for (const idx of targetDataIndices) {
    const rowLine = formatTableRow(parsed.rows[idx]!);
    const needed = 1 + rowLine.length;
    if (used + needed <= budget) {
      selectedIndices.push(idx);
      used += needed;
    } else {
      omittedRows += 1;
      omittedChars += needed;
    }
  }

  if (selectedIndices.length === 0) {
    return { text: "", includedRows: 0, omittedRows: targetDataIndices.length, omittedChars: headText.length + omittedChars };
  }

  const lines = [headText, ...selectedIndices.map(idx => formatTableRow(parsed.rows[idx]!))];
  return {
    text: lines.join("\n"),
    includedRows: selectedIndices.length,
    omittedRows,
    omittedChars,
  };
}

export function extractPassageText(tree: MarkdownTree, spot: Spot): string {
  const span = spanOf(tree, spot);
  if (spot.words) {
    const selected = tree.text.slice(spot.words.from, spot.words.to);
    const block = spot.blocks[0];
    const blockText = tree.source(block);
    if (blockText !== selected && blockText.includes(selected)) {
      return `Selected: ${selected}\n\n${blockText}`;
    }
    return selected;
  }
  return tree.text.slice(span.from, span.to);
}

export function passageMatchesWords(tree: MarkdownTree, spot: Spot, words: string): boolean {
  const span = spanOf(tree, spot);
  const exact = tree.text.slice(span.from, span.to);
  if (exact === words) return true;
  if (spot.blocks.length === 1) {
    const single = spot.blocks[0];
    if (tree.source(single) === words || tree.plainText(single) === words) return true;
  }
  return false;
}

export function revisionOfSpot(tree: MarkdownTree, noteVersion: string, spot: Spot): string {
  return `${noteVersion}:${hashOf(tree, spot)}`;
}

export function canonicalPlace(tree: MarkdownTree, file: FileKey, spot: Spot): string {
  return placeOf(tree, file, spot);
}

export function fitLeadingBlocks(tree: MarkdownTree, budget: number): BoundedBlocks {
  const roots = tree.roots;
  if (roots.length === 0) {
    return { text: "", spot: null, included: 0, omittedBlocks: 0, omittedChars: 0 };
  }
  const chosen: Block[] = [];
  const parts: string[] = [];
  let used = 0;
  let omittedBlocks = 0;
  let omittedChars = 0;
  let stopped = false;

  for (const block of roots) {
    const text = tree.source(block);
    const sep = parts.length > 0 ? 2 : 0;
    if (!stopped && used + sep + text.length <= budget) {
      chosen.push(block);
      parts.push(text);
      used += sep + text.length;
    } else {
      stopped = true;
      omittedBlocks += 1;
      omittedChars += text.length;
    }
  }

  return {
    text: parts.join("\n\n"),
    spot: chosen.length > 0 ? spotOf(chosen) : null,
    included: chosen.length,
    omittedBlocks,
    omittedChars,
  };
}

export function collectAroundBlocks(tree: MarkdownTree, spot: Spot, budget: number): AroundSlice {
  const roots = tree.roots;
  if (roots.length === 0) {
    return { before: null, after: null, omittedBlocks: 0, omittedChars: 0 };
  }
  const firstRoot = rootOfBlock(tree, spot.blocks[0]);
  const lastRoot = rootOfBlock(tree, spot.blocks.at(-1)!);
  let startIdx = roots.indexOf(firstRoot);
  let endIdx = roots.indexOf(lastRoot);
  if (startIdx < 0) startIdx = 0;
  if (endIdx < 0) endIdx = startIdx;

  if (spot.section && firstRoot.kind === "heading") {
    const sectionEnd = tree.section(firstRoot).to;
    while (endIdx + 1 < roots.length && tree.locate(roots[endIdx + 1]!).from < sectionEnd) {
      endIdx += 1;
    }
  }

  const beforeIdx: number[] = [];
  const afterIdx: number[] = [];
  const omittedIdx = new Set<number>();
  let remaining = budget;
  let left = startIdx - 1;
  let right = endIdx + 1;
  let leftBlocked = false;
  let rightBlocked = false;

  while ((left >= 0 && !leftBlocked) || (right < roots.length && !rightBlocked)) {
    if (left >= 0 && !leftBlocked) {
      const block = roots[left]!;
      if (block.kind === "properties") {
        left -= 1;
      } else {
        const text = tree.source(block);
        const sep = beforeIdx.length > 0 ? 2 : 0;
        if (text.length + sep <= remaining) {
          beforeIdx.unshift(left);
          remaining -= text.length + sep;
          left -= 1;
        } else {
          leftBlocked = true;
        }
      }
    }
    if (right < roots.length && !rightBlocked) {
      const block = roots[right]!;
      const text = tree.source(block);
      const sep = afterIdx.length > 0 ? 2 : 0;
      if (text.length + sep <= remaining) {
        afterIdx.push(right);
        remaining -= text.length + sep;
        right += 1;
      } else {
        rightBlocked = true;
      }
    }
  }

  for (let i = 0; i <= left; i++) {
    if (roots[i]!.kind !== "properties") omittedIdx.add(i);
  }
  for (let i = right; i < roots.length; i++) {
    omittedIdx.add(i);
  }

  let omittedChars = 0;
  for (const i of omittedIdx) omittedChars += tree.source(roots[i]!).length;

  const makeGroup = (indices: readonly number[]): BoundedBlocks | null => {
    if (indices.length === 0) return null;
    const blocks = indices.map(i => roots[i]!);
    return {
      text: blocks.map(b => tree.source(b)).join("\n\n"),
      spot: spotOf(blocks),
      included: blocks.length,
      omittedBlocks: 0,
      omittedChars: 0,
    };
  };

  return {
    before: makeGroup(beforeIdx),
    after: makeGroup(afterIdx),
    omittedBlocks: omittedIdx.size,
    omittedChars,
  };
}
