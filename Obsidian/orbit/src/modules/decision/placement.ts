import type { DecisionKey } from "../../contracts/decision.ts";
import type { NoteChange } from "../../contracts/docmodel.ts";
import { key, Refusal } from "../../kernel/index.ts";
import { cutLines } from "../../shared/block/lines.ts";
import { text as blockValue, unquote } from "../../shared/block/values.ts";
import { write } from "../../shared/block/write.ts";
import { closing } from "../../shared/markdown/close.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";

const card = { name: "decision", lines: { id: { words: { zh: "决策编号", en: "Decision ID" }, takes: blockValue(200) } } };
const id = key("decision");
const tags = new Set(["decision", "决策", "decision-needed", "待决策"]);
const fence = "\x60\x60\x60";
const unsafe = (): never => { throw new Refusal("unsafe-place", {
  zh: "请在正文中插入决策，避开属性、注释、代码和未结束的块。",
  en: "Insert the decision in the note body, outside properties, comments, code and unfinished blocks.",
}); };

export function blockText(decision: DecisionKey, question: string) {
  if (/[\r\n]/.test(decision)) unsafe();
  const body = write({ kind: card, title: question.replace(/[\r\n]+/g, " ").trim(), values: { id: decision }, inputs: {}, at: {} }, null);
  return [fence + "orbit", body, fence].join("\n");
}

function linked(tree: MarkdownTree, block: Block): DecisionKey | null {
  if (block.kind !== "code" || !block.closed || !block.fence) return null;
  const name = block.info.trim();
  if (name !== "orbit" && name !== "orbit-decision" && name !== "orbit-choice") return null;
  const lines = tree.source(block).trimEnd().split(/\r?\n/).slice(1, -1);
  let raw: unknown;
  if (name === "orbit") {
    const { pairs } = cutLines(lines, false, name => name === "decision");
    if (pairs[0]?.name !== "decision") return null;
    const ids = pairs.filter(pair => pair.name === "id");
    if (ids.length !== 1) return null;
    raw = unquote(ids[0]!.raw.trim());
  } else {
    try { raw = JSON.parse(lines.join("\n"))?.id; }
    catch (error) { if (error instanceof SyntaxError) return null; throw error; }
    if (typeof raw === "string" && /^[\w-]+$/.test(raw)) raw = "decision:" + raw;
  }
  const found = id.check(raw);
  return found.ok ? found.value : null;
}

type Hidden = { readonly from: number; readonly to: number; readonly closed: boolean };

function codeSpanEnd(text: string, from: number): number {
  let width = 0;
  while (text[from + width] === "\x60") width++;
  let i = from + width;
  while (i < text.length) {
    if (text[i] === "\n" && (text[i + 1] === "\n" || text[i + 1] === "\r" && text[i + 2] === "\n")) return 0;
    if (text[i] === "\x60") {
      let run = 0;
      while (text[i + run] === "\x60") run++;
      if (run === width) return i + run;
      i += run;
      continue;
    }
    i++;
  }
  return 0;
}

function hiddenSpans(tree: MarkdownTree): Hidden[] {
  const { text } = tree, spans: Hidden[] = [];
  let i = tree.properties ? tree.properties.to : 0;
  while (i < text.length) {
    const block = tree.blockAt(i);
    if (block && (block.kind === "code" || block.kind === "formula")) {
      const loc = tree.locate(block);
      if (loc.from === i) { i = Math.max(i + 1, loc.to); continue; }
    }
    const c = text[i]!;
    if (c === "\\") { i += 2; continue; }
    if (c === "\x60") {
      const end = codeSpanEnd(text, i);
      if (end) { i = end; continue; }
      while (text[i] === "\x60") i++;
      continue;
    }
    if (c === "%" && text[i + 1] === "%") {
      const close = text.indexOf("%%", i + 2);
      if (close >= 0) { spans.push({ from: i, to: close + 2, closed: true }); i = close + 2; }
      else { spans.push({ from: i, to: text.length, closed: false }); break; }
      continue;
    }
    if (c === "<" && text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      if (close >= 0) { spans.push({ from: i, to: close + 3, closed: true }); i = close + 3; }
      else { spans.push({ from: i, to: text.length, closed: false }); break; }
      continue;
    }
    i++;
  }
  return spans;
}

export function locations(text: string) {
  const tree = parse(text), hidden = hiddenSpans(tree), result: { decision: DecisionKey; from: number; to: number }[] = [];
  for (const block of tree.blocks()) {
    const decision = linked(tree, block);
    if (decision) {
      const { from, to } = tree.locate(block);
      if (!hidden.some(span => span.from <= from && from < span.to)) result.push({ decision, from, to });
    }
  }
  return result;
}

function safe(tree: MarkdownTree, at: number, hidden = hiddenSpans(tree)) {
  const { text } = tree;
  if (!Number.isInteger(at) || at < 0 || at > text.length) unsafe();
  if (tree.properties && at < tree.properties.to) unsafe();
  if (!tree.properties && /^\uFEFF?---[ \t]*(?:\r?\n|$)/.test(text)) unsafe();
  const row = text.lastIndexOf("\n", at - 1) + 1, next = text.indexOf("\n", at);
  const end = next === -1 ? text.length : next;
  const lineEnd = row + text.slice(row, end).replace(/\r$/, "").length;
  if (closing(text.slice(0, end)) !== "") unsafe();
  if (hidden.some(span => span.closed
    ? (span.from <= at && at < span.to) || (span.from < lineEnd && lineEnd < span.to)
    : at >= span.from || lineEnd >= span.from)) unsafe();
  const block = tree.blockAt(at === end && at > row ? at - 1 : at);
  if (block) {
    if (block.kind === "code" || block.kind === "comment" || block.kind === "formula" || block.kind === "html" || block.kind === "properties") {
      const source = tree.source(block).trimEnd();
      if (at < tree.locate(block).to || !(block.kind === "code" && block.fence && block.closed || source.endsWith("%%") || source.endsWith("-->"))) unsafe();
    }
    if (tree.inline(block).some(one => ["code", "comment", "formula"].includes(one.kind) && ((one.from <= at && at < one.to) || (one.from < lineEnd && lineEnd < one.to)))) unsafe();
  }
  return { row, end, block };
}

export function insertBlock(text: string, at: number, body: string): NoteChange {
  const tree = parse(text), { row, end, block } = safe(tree, at);
  const line = text.slice(row, end).replace(/\r$/, ""), empty = /^(?:[ \t]*>[ \t]?)*[ \t]*$/.test(line);
  const marks = empty ? line : block ? tree.prefix(block) : "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const insert = body.split("\n").map(part => marks + part).join(eol);
  const to = row + line.length;
  return { from: empty ? row : to, to, insert: empty ? insert : eol + insert };
}

export interface ListSelection {
  readonly question: string;
  readonly options: readonly string[];
  readonly from: number;
  readonly to: number;
  readonly indent: string;
  readonly eol: string;
}

export function listSelection(text: string, from: number, to: number): ListSelection {
  const tree = parse(text);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > text.length) unsafe();
  const hidden = hiddenSpans(tree);
  if (tree.issues.some(one => one.from < to && one.to > from)) unsafe();
  const selected = parse(text.slice(from, to)), list = selected.roots[0];
  if (selected.roots.length !== 1 || !list || list.kind !== "list" || list.children.some(one => one.children.length !== 1 || one.children[0]?.kind !== "paragraph")) return unsafe();
  const loc = selected.locate(list), start = from + loc.from, finish = from + loc.to;
  if (hidden.some(span => span.from < finish && span.to > start)) unsafe();
  safe(tree, start, hidden);
  safe(tree, Math.max(start, finish - 1), hidden);
  const row = text.lastIndexOf("\n", start - 1) + 1, indent = text.slice(row, start);
  if (!/^[ \t]*$/.test(indent) || !/^[ \t]*(?:\r?\n|$)/.test(text.slice(finish))) unsafe();
  const question = text.slice(0, start).trimEnd().split(/\r?\n/).at(-1)?.replace(/^\s*(?:>\s*)*(?:#{1,6}\s+)?/, "").trim() ?? "";
  const options = list.children.map(item => selected.source(item.children[0]!).trim());
  if (!question || options.length < 2 || options.some(option => !option)) throw new Refusal("needs-options", { zh: "请在问题下选择至少两项。", en: "Select at least two list items under a question." });
  return { question, options, from: row, to: finish, indent, eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

export function replaceSelection(selection: ListSelection, body: string): NoteChange {
  return { from: selection.from, to: selection.to, insert: body.split("\n").map(part => selection.indent + part).join(selection.eol) };
}

export function optionsFrom(text: string, from: number, to: number) {
  const { question, options } = listSelection(text, from, to);
  return { question, options };
}

export function requestAt(text: string, at: number) {
  const tree = parse(text), block = tree.blockAt(at);
  if (block?.kind !== "paragraph") return null;
  const { from, to } = tree.locate(block);
  const marks = tree.inline(block).filter(one => one.kind === "tag" && tags.has(one.name.toLowerCase()));
  if (!marks.length) return null;
  for (const next of tree.blocks(to)) {
    if (tree.locate(next).from < to) continue;
    if (linked(tree, next)) return null;
    break;
  }
  let words = text.slice(from, to);
  for (const mark of marks.reverse()) words = words.slice(0, mark.from - from) + words.slice(mark.to - from);
  return words.trim() || null;
}
