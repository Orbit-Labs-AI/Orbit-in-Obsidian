import { splitsCharacter } from "./markdown/text.ts";

export interface TextPreview {
  readonly start: string;
  readonly length: number;
}

export interface TextPreviewResult {
  readonly whole: string | null;
  readonly preview: TextPreview | null;
}

export type TextEdit =
  | { readonly do: "add-step"; readonly text: string; readonly done?: boolean | undefined }
  | { readonly do: "tick-step"; readonly step: string; readonly done?: boolean | undefined }
  | { readonly do: "replace"; readonly find: string; readonly text: string };

export type WholeCheck = "ok" | "unread" | "changed";

const HAS_LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const CHECKBOX = /^(\s*[-*+] +\[)([ xX])(\] )(.*)$/;
let grapheme: Intl.Segmenter | null | undefined;

function segmenter(): Intl.Segmenter | null {
  if (grapheme !== undefined) return grapheme;
  return grapheme = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;
}

const wellFormed = (value: string): string => value.replace(LONE_SURROGATE, "\uFFFD");

function safeEnd(text: string, limit: number): number {
  let end = limit;
  if (end <= 0) return 0;
  if (end >= text.length) return text.length;
  const seg = segmenter();
  if (seg) {
    let winStart = Math.max(0, limit - 64);
    if (splitsCharacter(text, winStart)) winStart--;
    let winEnd = Math.min(text.length, limit + 64);
    if (splitsCharacter(text, winEnd)) winEnd++;
    let best = -1;
    for (const part of seg.segment(text.slice(winStart, winEnd))) {
      const at = winStart + part.index + part.segment.length;
      if (at <= limit) best = at;
      else break;
    }
    if (best >= 0) return best;
  }
  if (splitsCharacter(text, end)) end--;
  return end;
}

export function shortLine(words: string, limit: number): string {
  const line = words.replace(/\s+/g, " ").trim(), letters = [...line];
  return letters.length > limit ? letters.slice(0, limit - 1).join("") + "…" : line;
}

export function previewText(text: string, limit: number): TextPreviewResult {
  if (text.length <= limit) return { whole: wellFormed(text), preview: null };
  const end = safeEnd(text, limit);
  return { whole: null, preview: { start: wellFormed(text.slice(0, end)), length: text.length } };
}

export function stripPreview(length: number): TextPreviewResult {
  return length <= 0 ? { whole: "", preview: null } : { whole: null, preview: { start: "", length } };
}

export function checkWholeRead(
  length: number,
  currentDigest: string,
  limit: number,
  proof: string | undefined,
): WholeCheck {
  if (proof !== undefined) return proof === currentDigest ? "ok" : "changed";
  return length > limit ? "unread" : "ok";
}

export function wholeTextRefusal(
  code: "unread" | "changed",
  length: number,
  limit: number,
  readOp: string,
  editOp?: string,
): { readonly zh: string; readonly en: string } {
  const byEditZh = editOp ? `；添加步骤、勾选步骤或修改一处文字请用 ${editOp}` : "";
  const byEditEn = editOp ? `, or use ${editOp} to add or check a step or change one passage` : "";
  if (code === "unread") {
    return {
      zh: `说明共有 ${length} 字，超过了 ${limit} 字的预览上限。替换全文前请先用 ${readOp} 读取全文并传回校验值${byEditZh}。`,
      en: `The description is ${length} characters, longer than the ${limit}-character preview. Read it whole with ${readOp} first and pass back its digest to replace it${byEditEn}.`,
    };
  }
  return {
    zh: `说明在读取后已有修改，或传入的校验值与当前全文不符。请重新用 ${readOp} 读取全文并传回新的校验值。`,
    en: `The description changed since it was read, or the digest does not match the current text. Read it again with ${readOp} and pass back the fresh digest.`,
  };
}

export function applyTextEdits(
  current: string,
  edits: readonly TextEdit[],
  maxLength: number,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly code: "invalid" | "step-changed" | "passage-not-found" } {
  if (!edits.length) return { ok: false, code: "invalid" };
  let text = current;
  for (const edit of edits) {
    if (edit.do === "add-step") {
      const clean = edit.text.trim();
      if (!clean || /[\r\n]/.test(clean) || HAS_LONE_SURROGATE.test(clean)) return { ok: false, code: "invalid" };
      const line = `- [${edit.done ? "x" : " "}] ${clean}`;
      const eol = text.includes("\r\n") ? "\r\n" : "\n";
      text = !text ? line : text.endsWith("\n") ? `${text}${line}` : `${text}${eol}${line}`;
    } else if (edit.do === "tick-step") {
      const wanted = edit.step.trim();
      if (!wanted || /[\r\n]/.test(wanted)) return { ok: false, code: "step-changed" };
      const parts = text.split(/(\r?\n)/);
      const hits: number[] = [];
      for (let i = 0; i < parts.length; i += 2) {
        const line = parts[i]!, match = CHECKBOX.exec(line);
        if (!match) continue;
        if (line === edit.step || line.trim() === wanted || match[4]!.trim() === wanted) hits.push(i);
      }
      if (hits.length !== 1) return { ok: false, code: "step-changed" };
      const at = hits[0]!, match = CHECKBOX.exec(parts[at]!)!;
      const next = edit.done === undefined ? (match[2] === " " ? "x" : " ") : (edit.done ? "x" : " ");
      parts[at] = `${match[1]}${next}${match[3]}${match[4]}`;
      text = parts.join("");
    } else {
      if (!edit.find || HAS_LONE_SURROGATE.test(edit.text)) return { ok: false, code: "passage-not-found" };
      const first = text.indexOf(edit.find);
      if (first < 0 || text.indexOf(edit.find, first + 1) >= 0) return { ok: false, code: "passage-not-found" };
      if (splitsCharacter(text, first) || splitsCharacter(text, first + edit.find.length)) return { ok: false, code: "passage-not-found" };
      text = text.slice(0, first) + edit.text + text.slice(first + edit.find.length);
    }
    if (text.length > maxLength) return { ok: false, code: "invalid" };
  }
  return { ok: true, text };
}
