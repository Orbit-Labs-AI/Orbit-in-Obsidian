import { conflictLimits, type ConflictChoice, type ConflictIssue, type ConflictVersion } from "../../../contracts/conflict.ts";
import type { NoteChange } from "../../../contracts/docmodel.ts";
import { FileText } from "../../../shared/markdown/text.ts";
import { minimalChange } from "../../../shared/markdown/tree.ts";
import { apply, reviewedPassage, type Clash } from "../../../shared/merge/index.ts";
import { sha256 } from "../../../kernel/index.ts";
import { checksum } from "./sources.ts";

type Take = ConflictChoice["take"];
type Option = { bytes: Uint8Array | null; selected: string; change?: NoteChange };
type Options = Map<Take, Option>;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const unsafe = new Set(["__proto__", "prototype", "constructor"]);
const lf = (s: string) => s.replace(/\r\n?/g, "\n");
const absent = "absent";

export function decoded(bytes: Uint8Array | null) {
  if (!bytes || bytes.includes(0)) return null;
  try { return new FileText(decoder.decode(bytes)); }
  catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

function passage(issue: ConflictIssue): Clash | null {
  const { anchor, kind, first, second } = issue;
  if (!anchor || first.words === null || second.words === null || (kind !== "json" && kind !== "text" && kind !== "frontmatter")) return null;
  const { pointer, repeat, reason, from, to, line } = anchor;
  if ((kind === "json") !== !!pointer || pointer?.some(part => typeof part === "string" && unsafe.has(part))) return null;
  return {
    reason, from, to, line, kind, quote: lf(anchor.quote), prefix: lf(anchor.prefix), suffix: lf(anchor.suffix),
    ours: lf(first.words), theirs: lf(second.words), base: lf(issue.base ?? ""),
    ...(pointer && { pointer: [...pointer] }), ...(repeat && { repeat: [repeat.index, repeat.count] as [number, number] }),
  };
}

function together(c: Clash) {
  if (c.kind !== "text" || !c.ours || !c.theirs || c.ours === c.theirs) return;
  return c.ours + (c.ours.endsWith("\n\n") ? "" : c.ours.endsWith("\n") ? "\n" : "\n\n") + c.theirs;
}

function readPassage(file: FileText, c: Clash, options: Options) {
  const both = together(c);
  const found = reviewedPassage(file.text, c, both);
  if (!found) return null;
  const { quote, from } = found;
  const make = (take: Take, value: string) => {
    let change: NoteChange | undefined;
    if (quote !== value) {
      if (c.kind === "json") {
        const edited = apply(file.text, { ...c, quote, ours: value }, "ours");
        if (edited === null) return;
        change = minimalChange(file.text, edited);
      } else change = { from, to: from + quote.length, insert: value };
    }
    const raw = change ? file.with([change]) : file.raw;
    options.set(take, { bytes: encoder.encode(raw), selected: sha256(value), ...(change && { change }) });
  };
  make("first", c.ours);
  make("second", c.theirs);
  if (both) make("both", both);
  return encoder.encode(quote).length <= conflictLimits.passage ? quote : null;
}

export async function alternatives(issue: ConflictIssue, seen: ConflictVersion, copies: ReadonlyMap<string, ConflictVersion>) {
  const options: Options = new Map();
  const unavailable = { current: null, options };
  const { first, second, anchor, kind } = issue;
  for (const { copy, sum } of [first, second]) {
    if (copy && (!sum || copy.sum !== sum || copies.get(copy.path)?.sum !== sum)) return unavailable;
  }
  const file = kind === "binary" ? null : decoded(seen.bytes);
  let current: string | null = null;
  if (anchor && kind !== "deleted" && kind !== "moved" && kind !== "special" && kind !== "binary") {
    const c = passage(issue);
    if (!file || !c) return unavailable;
    current = readPassage(file, c, options);
  } else if (seen.sum === first.sum || seen.sum === second.sum) {
    for (const take of ["first", "second"] as const) {
      const { sum, copy, words } = issue[take];
      if (sum === null && (kind !== "deleted" || words !== null)) return { current: null, options: new Map<Take, Option>() };
      const bytes = copy ? copies.get(copy.path)!.bytes : words !== null ? encoder.encode(words) : null;
      if (bytes ? await checksum(bytes) !== sum : sum !== null) return { current: null, options: new Map<Take, Option>() };
      options.set(take, { bytes, selected: sum ?? absent });
    }
    if (kind === "binary" && first.copy && second.copy) {
      options.set("both", { bytes: seen.bytes, selected: sha256(JSON.stringify([first.sum, second.sum])) });
    }
  }
  if (file && current === null && seen.bytes!.length <= conflictLimits.passage) current = file.text;
  if (file) options.set("current", { bytes: seen.bytes, selected: seen.sum! });
  return { current, options };
}
