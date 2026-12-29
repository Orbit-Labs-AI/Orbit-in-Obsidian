import type { NoteEdit } from "../../contracts/docmodel.ts";
import type { FoundInNote, NoteFinding } from "../../contracts/lint.ts";
import { digest, type Context, type Json, type Words } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { nameOf } from "../../shared/markdown/place.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { isUnit } from "../../shared/markdown/units.ts";
import { asEdits } from "./edits.ts";
import type { Checked, Found } from "./parts.ts";

const MAX_REPAIRS = 10;

export const asideKey = (rule: string, words: string): string => digest(`${rule}\0${words}`).slice(0, 40);

export const normalizeFolder = (folder: string): string => folder.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
export const isMarkdown = (path: string): boolean => /\.md$/i.test(path);
export const typedPath = (asked: string): string => asked.trim().replace(/^\[\[|\]\]$/g, "").replaceAll("\\", "/").replace(/^\.?\/+/, "").normalize("NFC");

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

export function lineAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

export function blockPlaceAt(tree: MarkdownTree, from: number, to: number): string | undefined {
  let found: string | undefined;
  for (const block of tree.blocks(from, Math.max(from, to))) {
    if (isUnit(tree, block)) found = nameOf(tree, block);
  }
  return found;
}

export function localPlaces(tree: MarkdownTree): string[] {
  const names: string[] = [];
  for (const block of tree.blocks()) {
    if (block.kind === "heading") names.push(block.title);
    for (const mark of tree.marks(block)) if (mark.kind === "id") names.push("^" + mark.value);
  }
  return names;
}

export function compareChecked(a: Checked, b: Checked): number {
  const aWrong = a.findings.filter(f => f.level === "wrong" && !f.aside).length;
  const bWrong = b.findings.filter(f => f.level === "wrong" && !f.aside).length;
  if (aWrong !== bWrong) return bWrong - aWrong;
  if (a.findings.length !== b.findings.length) return b.findings.length - a.findings.length;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

export const yieldSlice = (work: Context["work"], own: Context["own"]): Promise<void> => new Promise(resolve => {
  work.after(0, "lint:slice", () => resolve(), own);
});

export function formatFindings(
  path: string | null,
  text: string,
  rawFindings: readonly NoteFinding[],
  levels: ReadonlyMap<string, "hint" | "wrong">,
  asides: ReadonlySet<string>,
  say: (words: Words) => string,
  includeRepairs: boolean,
  version: string | null,
): { readonly checked: Checked; readonly tree: MarkdownTree; readonly apiFindings: readonly FoundInNote[] } {
  const sorted = [...rawFindings].sort((a, b) => a.from - b.from || a.to - b.to || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
  const starts = lineStarts(text);
  const tree = parse(text);
  const foundList: Found[] = [];
  const apiList: FoundInNote[] = [];

  for (const item of sorted) {
    const from = Math.max(0, Math.min(item.from, text.length));
    const to = Math.max(from, Math.min(item.to, text.length));
    const snippet = text.slice(from, to).slice(0, 500).toWellFormed();
    const line = lineAt(starts, from);
    const level = item.level ?? levels.get(item.rule) ?? "wrong";
    const at = blockPlaceAt(tree, from, to);
    const isAside = asides.has(asideKey(item.rule, snippet));
    const says = say(item.says);
    const repairs = (item.repairs ?? []).slice(0, MAX_REPAIRS);

    foundList.push({
      rule: item.rule,
      level,
      says,
      line,
      words: snippet,
      from,
      to,
      ...(at && { at }),
      ...(isAside && { aside: true }),
      repairs,
    });

    const apiRepairs: { says: string; edits?: NoteEdit[]; call?: { operation: string; input: Json } }[] = [];
    if (includeRepairs) {
      for (const r of repairs) {
        if ("changes" in r) {
          const edits = asEdits(tree, r.changes);
          if (edits?.length) apiRepairs.push({ says: say(r.says), edits: [...edits] });
        } else if ("by" in r.press) {
          apiRepairs.push({
            says: say(r.says),
            call: { operation: r.press.by.id, input: (r.press.input ?? {}) as Json },
          });
        }
      }
    }
    apiList.push({
      rule: item.rule,
      level,
      says,
      line,
      words: snippet,
      from,
      to,
      ...(at && { at }),
      ...(isAside && { aside: true }),
      ...(includeRepairs && apiRepairs.length && { repairs: apiRepairs }),
    });
  }

  return { checked: { path: path ?? "", version, findings: foundList }, tree, apiFindings: apiList };
}
