import type { MarkdownReader } from "../contracts/export.ts";
import { parse } from "./markdown/parser.ts";
import { apply } from "./markdown/text.ts";
import type { Block, Change, MarkdownTree } from "./markdown/tree.ts";

export interface Diagram { readonly info: string; readonly source: string }
export interface TravelWays {
  /** \`github\` and what understands the same draws callouts, formulas, diagrams and footnotes itself; \`plain\` may be any editor or a mail. */
  readonly reader: MarkdownReader;
  /** For the names of callouts that a reader doesn't know. */
  readonly language: "zh" | "en";
  /** Whether a single line end shows as a line break, as it does in Obsidian unless strict line breaks are on. */
  readonly breaks: boolean;
  /** Where the picture of a diagram lies beside the text. Asked like the ways of \`outgo\`: call \`travel\` once, draw what \`diagrams\` names, call it again. Without an answer the source stays as code. */
  readonly drawn?: (diagram: Diagram) => string | null;
}
export interface Travelled {
  /** \`apply(text, changes)\`; without changes where the author's own way of writing shows everywhere. */
  readonly text: string;
  readonly changes: readonly Change[];
  readonly diagrams: readonly Diagram[];
}
/**
 * The second step on the way out. \`outgoing.ts\` has decided what leaves the vault; this only changes how it is written, so that
 * it shows elsewhere what Obsidian showed. It brings nothing from the vault, and every word of the text is still there afterwards.
 */
export type Travel = (text: string, ways: TravelWays) => Travelled;

/** The address of each heading, in their order, as GitHub makes it: \`Tides & winds\` is \`tides--winds\`, and the second of the same name ends in \`-1\`. */
export type Slugs = (headings: readonly string[]) => readonly string[];

export interface Part { readonly title: string; readonly text: string }
/** Several notes as one text: each title above its note, headings below it, and the labels of footnotes and link definitions kept apart. */
export type Join = (parts: readonly Part[]) => string;

const alertKinds: Readonly<Record<string, string>> = {
  note: "NOTE", info: "NOTE", todo: "NOTE",
  tip: "TIP", hint: "TIP",
  important: "IMPORTANT",
  warning: "WARNING", caution: "WARNING", attention: "WARNING",
  danger: "CAUTION", error: "CAUTION", bug: "CAUTION", failure: "CAUTION",
};

const calloutNames: Readonly<Record<string, { readonly zh: string; readonly en: string }>> = {
  note: { zh: "笔记", en: "Note" }, info: { zh: "信息", en: "Info" }, todo: { zh: "待办", en: "To do" },
  tip: { zh: "提示", en: "Tip" }, hint: { zh: "提示", en: "Hint" }, important: { zh: "重要", en: "Important" },
  warning: { zh: "警告", en: "Warning" }, caution: { zh: "注意", en: "Caution" }, attention: { zh: "注意", en: "Attention" },
  danger: { zh: "危险", en: "Danger" }, error: { zh: "错误", en: "Error" }, bug: { zh: "问题", en: "Bug" },
  failure: { zh: "失败", en: "Failure" }, example: { zh: "示例", en: "Example" }, quote: { zh: "引用", en: "Quote" },
  success: { zh: "成功", en: "Success" }, question: { zh: "问题", en: "Question" }, abstract: { zh: "摘要", en: "Abstract" },
  summary: { zh: "摘要", en: "Summary" }, tldr: { zh: "摘要", en: "TL;DR" }, cite: { zh: "引用", en: "Cite" },
  check: { zh: "完成", en: "Check" }, done: { zh: "完成", en: "Done" }, help: { zh: "帮助", en: "Help" }, faq: { zh: "常见问题", en: "FAQ" },
};

const kindName = (kind: string, language: "zh" | "en"): string => {
  const named = calloutNames[kind.toLowerCase()];
  if (named) return named[language];
  return language === "en" && kind ? kind[0]!.toUpperCase() + kind.slice(1) : kind;
};

const isPunct = (ch: string | undefined): boolean => ch !== undefined && /[\p{P}\p{S}]/u.test(ch);
const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/u.test(ch);

function fixMarker(text: string, from: number, to: number, marker: string, add: (from: number, to: number, insert: string) => void): void {
  if (!text.startsWith(marker, from) || !text.endsWith(marker, to)) return;
  const width = marker.length;
  const contentFrom = from + width, contentTo = to - width;
  if (contentTo <= contentFrom) return;
  const leftOk = (first: number, before: string | undefined): boolean => !isSpace(text[first]) && (!isPunct(text[first]) || isSpace(before) || isPunct(before));
  const rightOk = (last: number, after: string | undefined): boolean => !isSpace(text[last - 1]) && (!isPunct(text[last - 1]) || isSpace(after) || isPunct(after));
  let lead = contentFrom, trail = contentTo;
  if (!leftOk(lead, text[from - 1])) while (lead < trail - 1 && isPunct(text[lead])) lead++;
  if (!rightOk(trail, text[to])) while (trail > lead + 1 && isPunct(text[trail - 1])) trail--;
  if (lead >= trail) return;
  const beforeOpen = lead > contentFrom ? text[lead - 1] : text[from - 1];
  const afterClose = trail < contentTo ? text[trail] : text[to];
  const left = !isSpace(text[lead]) && (!isPunct(text[lead]) || isSpace(beforeOpen) || isPunct(beforeOpen));
  const right = !isSpace(text[trail - 1]) && (!isPunct(text[trail - 1]) || isSpace(afterClose) || isPunct(afterClose));
  if (!left || !right) return;
  if (marker[0] === "_") {
    const openRight = !isSpace(beforeOpen) && (!isPunct(beforeOpen) || isSpace(text[lead]) || isPunct(text[lead]));
    if (openRight && !isPunct(beforeOpen)) return;
    const closeLeft = !isSpace(afterClose) && (!isPunct(afterClose) || isSpace(text[trail - 1]) || isPunct(text[trail - 1]));
    if (closeLeft && !isPunct(afterClose)) return;
  }
  if (lead > contentFrom) add(from, lead, text.slice(contentFrom, lead) + marker);
  if (trail < contentTo) add(trail, to, marker + text.slice(trail, contentTo));
}

function fixEmphasis(text: string, part: { readonly from: number; readonly to: number; readonly style: string }, add: (from: number, to: number, insert: string) => void): void {
  const raw = text.slice(part.from, part.to);
  const width = part.style === "italic" ? 1 : 2;
  const marker = raw.slice(0, width);
  if (marker.length !== width || !/^(\*{1,2}|_{1,2}|~{2})$/.test(marker)) return;
  fixMarker(text, part.from, part.to, marker, add);
}

function inlineParts(tree: MarkdownTree): readonly { readonly block: Block; readonly part: Extract<ReturnType<MarkdownTree["inline"]>[number], { kind: "emphasis" | "highlight" | "footnote" }> }[] {
  const found: { block: Block; part: Extract<ReturnType<MarkdownTree["inline"]>[number], { kind: "emphasis" | "highlight" | "footnote" }> }[] = [];
  for (const block of tree.blocks()) {
    if (block.kind !== "paragraph" && block.kind !== "cell" && block.kind !== "heading") continue;
    for (const part of tree.inline(block))
      if (part.kind === "emphasis" || part.kind === "highlight" || part.kind === "footnote") found.push({ block, part });
  }
  return found;
}

export const travel: Travel = (text, ways) => {
  const tree = parse(text);
  const changes: Change[] = [];
  const diagrams: Diagram[] = [];
  const guarded: { readonly from: number; readonly to: number }[] = [];
  const add = (from: number, to: number, insert: string): void => {
    if (text.slice(from, to) !== insert) changes.push({ from, to, insert });
  };
  const guards = (from: number, to: number): boolean => guarded.some((span) => from < span.to && to > span.from);

  for (const block of tree.blocks()) {
    if (block.kind !== "callout") continue;
    const loc = tree.locate(block);
    let nested = false;
    for (let parent = loc.parent; parent; parent = tree.locate(parent).parent) if (parent.kind === "callout") { nested = true; break; }
    const own = text.slice(loc.own.from, loc.own.to);
    const match = /\[!([^\]\s]+)\]([+-]?)(?:[ \t]+(.*))?$/.exec(own);
    if (!match) continue;
    const start = loc.own.from + match.index, end = loc.own.to;
    const prefix = own.slice(0, match.index), blank = prefix.replace(/[ \t]+$/, "");
    const kind = match[1]!, rawTitle = (match[3] ?? "").trimEnd();
    const shownTitle = tree.shown(block).map((span) => text.slice(span.from, span.to)).join("");
    const title = shownTitle || rawTitle;
    const mapped = alertKinds[kind.toLowerCase()];
    if (ways.reader === "github" && !nested && mapped) {
      let insert = "[!" + mapped + "]";
      if (title) {
        insert += "\n" + prefix + "**" + title + "**";
        if (block.children.length) insert += "\n" + blank;
      }
      add(start, end, insert);
    } else {
      let insert = "**" + (title || kindName(kind, ways.language)) + "**";
      if (block.children.length) insert += "\n" + blank;
      add(start, end, insert);
    }
  }

  if (ways.reader === "plain") {
    for (const block of tree.blocks()) {
      if (block.kind !== "code" || block.info.trim().split(/\s+/)[0]?.toLowerCase() !== "mermaid") continue;
      const source = tree.source(block).split("\n").slice(1, block.closed ? -1 : undefined).join("\n");
      const diagram: Diagram = { info: block.info, source };
      const location = ways.drawn?.(diagram) ?? null;
      if (typeof location === "string" && location) {
        const loc = tree.locate(block);
        add(loc.from, loc.to, "![" + (ways.language === "zh" ? "图表" : "Diagram") + "](" + location + ")");
        guarded.push({ from: loc.from, to: loc.to });
      } else diagrams.push(diagram);
    }
  }

  const parts = inlineParts(tree);
  const usedLabels = new Set<string>();
  for (const block of tree.blocks()) {
    if (block.kind === "footnote") usedLabels.add(block.label.toLowerCase());
    if (block.kind === "paragraph" || block.kind === "cell" || block.kind === "heading")
      for (const part of tree.inline(block)) if (part.kind === "footnote" && !part.inline) usedLabels.add(part.label.toLowerCase());
  }
  const definitions: string[] = [];
  let footnoteNumber = 1;
  for (const { part } of parts) {
    if (part.kind !== "footnote" || !part.inline) continue;
    let label = "note-" + footnoteNumber;
    while (usedLabels.has(label.toLowerCase())) label = "note-" + ++footnoteNumber;
    footnoteNumber++;
    usedLabels.add(label.toLowerCase());
    add(part.from, part.to, "[^" + label + "]");
    guarded.push({ from: part.from, to: part.to });
    definitions.push("[^" + label + "]: " + part.label);
  }

  const emphasis = parts.filter(({ part }) => part.kind === "emphasis" && !guards(part.from, part.to));
  const crosses = (p: { readonly from: number; readonly to: number }, q: { readonly from: number; readonly to: number }): boolean =>
    (p.from < q.from && q.from < p.to && p.to < q.to) || (q.from < p.from && p.from < q.to && q.to < p.to);
  const crossing = new Set<number>();
  for (let i = 0; i < emphasis.length; i++) for (let j = i + 1; j < emphasis.length; j++) {
    if (crosses(emphasis[i]!.part, emphasis[j]!.part)) { crossing.add(i); crossing.add(j); }
  }
  const grouped = new Set<number>();
  for (let i = 0; i < emphasis.length; i++) {
    if (!crossing.has(i) || grouped.has(i)) continue;
    const group = [i];
    grouped.add(i);
    for (let j = i + 1; j < emphasis.length; j++) {
      if (grouped.has(j)) continue;
      if (group.some((k) => crosses(emphasis[k]!.part, emphasis[j]!.part))) { group.push(j); grouped.add(j); }
    }
    const from = Math.min(...group.map((k) => emphasis[k]!.part.from)), to = Math.max(...group.map((k) => emphasis[k]!.part.to));
    const raw = text.slice(from, to);
    const leadRun = /^[*_~]+/.exec(raw)?.[0], trailRun = /[*_~]+$/.exec(raw)?.[0];
    if (leadRun && leadRun === trailRun && !guards(from, to)) fixMarker(text, from, to, leadRun, (f, t, insert) => { if (!guards(f, t)) add(f, t, insert); });
  }
  for (let i = 0; i < emphasis.length; i++) {
    if (crossing.has(i)) continue;
    fixEmphasis(text, emphasis[i]!.part, (from, to, insert) => { if (!guards(from, to)) add(from, to, insert); });
  }
  for (const { part } of parts) {
    if (part.kind === "highlight") {
      if (guards(part.from, part.to)) continue;
      const contentFrom = part.from + 2, contentTo = part.to - 2;
      if (contentTo <= contentFrom || !text.startsWith("==", part.from) || !text.endsWith("==", part.to)) continue;
      if (ways.reader === "github") {
        add(part.from, contentFrom, "<mark>");
        add(contentTo, part.to, "</mark>");
      } else {
        add(part.from, contentFrom, "**");
        add(contentTo, part.to, "**");
      }
    }
  }

  for (const block of tree.blocks()) {
    if (block.kind !== "item" || (block.checkbox !== "/" && block.checkbox !== "-")) continue;
    const loc = tree.locate(block);
    const line = text.slice(loc.own.from, loc.own.to);
    const at = line.indexOf("[" + block.checkbox + "]");
    if (at >= 0) add(loc.own.from + at, loc.own.from + at + 3, "[x]");
  }

  if (ways.breaks) {
    for (const block of tree.blocks()) {
      if (block.kind !== "paragraph") continue;
      const loc = tree.locate(block);
      for (let i = loc.from; i < loc.to; i++) {
        if (text[i] !== "\n" || guards(i, i + 1)) continue;
        let slashes = 0;
        while (i - 1 - slashes >= 0 && text[i - 1 - slashes] === "\\") slashes++;
        if (slashes % 2 === 1) continue;
        if (i >= 2 && text[i - 1] === " " && text[i - 2] === " ") continue;
        add(i, i, ways.reader === "github" ? "\\" : "  ");
      }
    }
  }

  for (const block of tree.blocks()) {
    if (block.kind !== "formula") continue;
    const loc = tree.locate(block);
    const lineStart = text.lastIndexOf("\n", loc.from - 1) + 1;
    const prefix = text.slice(lineStart, loc.from);
    const blankLine = (line: string): boolean => /^[ \t>]*$/.test(line);
    if (lineStart > 0) {
      const before = text.slice(text.lastIndexOf("\n", lineStart - 2) + 1, lineStart - 1);
      if (!blankLine(before)) add(loc.from, loc.from, "\n" + prefix);
    }
    if (loc.to < text.length && text[loc.to] === "\n") {
      const nextStart = loc.to + 1;
      const nextEnd = text.indexOf("\n", nextStart);
      const after = text.slice(nextStart, nextEnd < 0 ? text.length : nextEnd);
      if (!blankLine(after)) add(loc.to, loc.to, "\n" + prefix);
    }
  }

  if (definitions.length) {
    const separator = text.length === 0 ? "" : text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
    add(text.length, text.length, separator + definitions.join("\n") + "\n");
  }

  const ordered = changes.map((change, index) => ({ ...change, index })).sort((a, b) => a.from - b.from || a.to - b.to || a.index - b.index);
  const kept: Change[] = [];
  for (const change of ordered) {
    const previous = kept.at(-1);
    if (previous && change.from < previous.to) continue;
    kept.push({ from: change.from, to: change.to, insert: change.insert });
  }
  return { text: apply(text, kept), changes: kept, diagrams };
};

const slugOf = (heading: string): string =>
  heading
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target: string, alias: string | undefined) => alias ?? target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\x60/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s/g, " ")
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");

export const slugs: Slugs = (headings) => {
  const used = new Set<string>();
  return headings.map((heading) => {
    const base = slugOf(heading);
    let slug = base;
    if (used.has(slug)) {
      let number = 1;
      while (used.has(base + "-" + number)) number++;
      slug = base + "-" + number;
    }
    used.add(slug);
    return slug;
  });
};

export const join: Join = (parts) => {
  const usedFootnotes = new Set<string>();
  const usedLinks = new Set<string>();
  const rendered = parts.map(({ title, text }) => {
    const tree = parse(text);
    const changes: Change[] = [];
    const add = (from: number, to: number, insert: string): void => {
      if (text.slice(from, to) !== insert) changes.push({ from, to, insert });
    };
    const footLabels: string[] = [], linkLabels: string[] = [];
    for (const block of tree.blocks()) {
      if (block.kind === "footnote") footLabels.push(block.label);
      if (block.kind === "linkDefinition") linkLabels.push(block.label);
      if (block.kind === "paragraph" || block.kind === "cell" || block.kind === "heading")
        for (const part of tree.inline(block)) {
          if (part.kind === "footnote" && !part.inline) footLabels.push(part.label);
          if (part.kind === "reference") linkLabels.push(part.reference);
        }
    }
    const rename = (labels: readonly string[], used: Set<string>): Map<string, string> => {
      const local = new Set(labels.map((label) => label.toLowerCase()));
      const map = new Map<string, string>();
      for (const label of labels) {
        if (map.has(label)) continue;
        const key = label.toLowerCase();
        if (!used.has(key)) {
          used.add(key);
          map.set(label, label);
          continue;
        }
        let number = 2, candidate = label + "-" + number;
        while (used.has(candidate.toLowerCase()) || local.has(candidate.toLowerCase())) candidate = label + "-" + ++number;
        used.add(candidate.toLowerCase());
        map.set(label, candidate);
      }
      return map;
    };
    const feet = rename(footLabels, usedFootnotes);
    const links = rename(linkLabels, usedLinks);

    const demote = Array.from(tree.blocks()).some((block) => block.kind === "heading" && block.level === 1);
    if (demote)
      for (const block of tree.blocks()) {
        if (block.kind !== "heading" || block.level >= 6) continue;
        const loc = tree.locate(block);
        if (!block.setext) {
          if (text[loc.from] === "#") add(loc.from, loc.from, "#");
          continue;
        }
        const raw = text.slice(loc.from, loc.to), lines = raw.split("\n");
        if (block.level === 1) {
          const underlineStart = loc.to - lines.at(-1)!.length;
          add(underlineStart, loc.to, "-".repeat(lines.at(-1)!.length));
        } else add(loc.from, loc.to, "### " + lines.slice(0, -1).join(" ").trim());
      }

    for (const block of tree.blocks()) {
      if (block.kind === "footnote") {
        const loc = tree.locate(block), raw = text.slice(loc.from, loc.to), at = raw.indexOf("[^");
        const label = feet.get(block.label);
        if (at >= 0 && label) add(loc.from + at + 2, loc.from + at + 2 + block.label.length, label);
      } else if (block.kind === "linkDefinition") {
        const loc = tree.locate(block), raw = text.slice(loc.from, loc.to), at = raw.indexOf("[");
        const label = links.get(block.label);
        if (at >= 0 && label) add(loc.from + at + 1, loc.from + at + 1 + block.label.length, label);
      }
      if (block.kind === "paragraph" || block.kind === "cell" || block.kind === "heading")
        for (const part of tree.inline(block)) {
          if (part.kind === "footnote" && !part.inline) {
            const label = feet.get(part.label);
            if (label) add(part.from + 2, part.to - 1, label);
          } else if (part.kind === "reference") {
            const label = links.get(part.reference);
            if (!label || label === part.reference) continue;
            const raw = text.slice(part.from, part.to);
            const firstClose = raw.indexOf("]");
            const secondOpen = raw.indexOf("[", firstClose + 1);
            if (secondOpen >= 0) add(part.from + secondOpen + 1, part.to - 1, label);
            else add(part.from, part.to, raw.slice(0, -1) + "][" + label + "]");
          }
        }
    }

    const ordered = changes.map((change, index) => ({ ...change, index })).sort((a, b) => a.from - b.from || a.to - b.to || a.index - b.index);
    const kept: Change[] = [];
    for (const change of ordered) {
      const previous = kept.at(-1);
      if (previous && change.from < previous.to) continue;
      kept.push({ from: change.from, to: change.to, insert: change.insert });
    }
    const body = apply(text, kept).replace(/^\n+/, "").replace(/\n+$/, "");
    return "# " + title + (body ? "\n\n" + body : "");
  });
  return rendered.join("\n\n") + "\n";
};
