import { parse } from "./markdown/parser.ts";
import { apply, areSafeChanges } from "./markdown/text.ts";
import type { Change, Span } from "./markdown/tree.ts";
import { composeCuts, mapCutsToTextSpans } from "./outgoing/compose.ts";
import { runSinglePass } from "./outgoing/pass.ts";
import { extractAddresses, extractHeading, normalize, refKey } from "./outgoing/helpers.ts";

/**
 * What leaves the vault is the author's own text with named edits on it. Whatever no cut names goes out letter by letter,
 * so `text === apply(source, cuts)` is the whole proof, and `isWhole` checks it before anything is sent or saved.
 */
export const taken = {
  property: { zh: "笔记属性", en: "Properties" },
  comment: { zh: "注释", en: "Comments" },
  review: { zh: "审阅记录", en: "Review lines" },
  "orbit-mark": { zh: "Orbit 的隐藏标记", en: "Hidden marks of Orbit" },
  "block-id": { zh: "块编号", en: "Block IDs" },
  "vault-link": { zh: "指向其他笔记的链接，已改为文字", en: "Links to other notes, now plain words" },
  "local-address": { zh: "只在这台设备上有效的地址", en: "Addresses that only this device knows" },
  "card-mark": { zh: "链接卡片的标记", en: "Marks of link cards" },
  mention: { zh: "提及，已去掉 @", en: "Mentions, now without @" },
  attachment: { zh: "图片和附件", en: "Images and attachments" },
  embed: { zh: "嵌入的笔记", en: "Embedded notes" },
  query: { zh: "查询", en: "Queries" },
  "live-block": { zh: "交互块", en: "Interactive blocks" },
} as const satisfies Readonly<Record<string, { readonly zh: string; readonly en: string }>>;
export type Taken = keyof typeof taken;

export interface NoteRef { readonly note: string; readonly heading: string | null; readonly block: string | null }
export interface FileRef { readonly target: string; readonly words: string; readonly width: number | null }

/**
 * What the caller answers. Everything here is synchronous on purpose: call `outgo` with nothing, look at what its cuts name,
 * have the answers ready, call it again, until it names nothing new. What stays without an answer (`null`) is taken out and named.
 */
export interface Ways {
  /** Properties that the person ticked, by name. Without it none goes out. */
  readonly keep?: ReadonlySet<string>;
  /** Where a picture or file lies beside the text, once the person sends it along. */
  readonly along?: (file: FileRef) => string | null;
  /** The address of a note, heading or block that goes out as well; asked for headings of the note itself too. */
  readonly link?: (to: NoteRef) => string | null;
  /** The raw text of an embedded note or section, once the person sends its words along. The same rules clean it. */
  readonly embed?: (of: NoteRef) => string | null;
  /** What a live block shows now, as Markdown. The same rules clean it. */
  readonly freeze?: (block: string, info: string) => string | null;
  /** Ways for links, pictures, and nested embeds inside an embedded note. */
  readonly inside?: (of: NoteRef) => Ways;
}

export interface Cut extends Change {
  readonly kind: Taken;
  readonly does: "out" | "changed" | "brought in";
  /** What a list shows: the name of the property, the note, the file, the address. Never shown to anybody but the author. */
  readonly what: string;
  /** Where a link or picture leads outside, when `link` or `along` answered. Without it only the words stayed. */
  readonly goes?: string;
  /** For words that were brought in: their own source and cuts. */
  readonly inner?: Outgoing;
  readonly ref?: NoteRef | FileRef;
}

export interface Outgoing {
  /** The note with \n as line end and without a byte order mark; `from` and `to` of the cuts count in it. */
  readonly source: string;
  readonly cuts: readonly Cut[];
  readonly text: string;
  /** The first heading of level one, where it stands in `text`. */
  readonly heading: Span & { readonly words: string } | null;
  /** Files of the vault that go along, and where `along` put them. */
  readonly files: readonly { readonly ref: FileRef; readonly to: string }[];
  /** Other notes whose words go out too, nested ones as well. Each has to be allowed to leave like the note itself. */
  readonly notes: readonly NoteRef[];
  /** Every address of the web that stands in `text`. */
  readonly addresses: readonly string[];
}
export type Outgo = (raw: string, ways?: Ways) => Outgoing;

/** The same lines, each behind the indent or quotation marks of the place where they now stand. */
function stands(insert: string, words: string): boolean {
  const there = insert.split("\n"), own = words.split("\n");
  return there.length === own.length && there.every((line, i) => line.endsWith(own[i]!) && /^[ \t>]*$/.test(line.slice(0, line.length - own[i]!.length)));
}

/** Nothing but the author's own letters and the named edits, in what was brought in as well. */
export const isWhole = ({ source, cuts, text }: Pick<Outgoing, "source" | "cuts" | "text">): boolean =>
  areSafeChanges(source, cuts) && apply(source, cuts) === text && cuts.every(({ does, insert, inner }) =>
    does === "out" ? insert === "" : does === "changed" ? !inner : !!inner && stands(insert, inner.text) && isWhole(inner));

/** What stays here, one line for each kind in the order of the note, words that were brought in included. */
export function listTaken({ cuts }: Pick<Outgoing, "cuts">): readonly { readonly kind: Taken; readonly what: readonly string[] }[] {
  const lines = new Map<Taken, string[]>();
  const add = (some: readonly Cut[]): void => {
    for (const { kind, does, what, goes, inner } of some) {
      if (does !== "brought in" && goes === undefined) lines.set(kind, [...lines.get(kind) ?? [], what]);
      if (inner) add(inner.cuts);
    }
  };
  add(cuts);
  return [...lines].map(([kind, what]) => ({ kind, what }));
}

const MAX_FIXPOINT_PASSES = 6;

function collectResolvedSpans(cuts: readonly Cut[], baseOffset: number, out: Span[]): void {
  for (const item of mapCutsToTextSpans(cuts)) {
    if (item.tFrom >= item.tTo) continue;
    if (item.cut.goes !== undefined) {
      out.push({ from: baseOffset + item.tFrom, to: baseOffset + item.tTo });
    } else if (item.cut.does === "brought in" && item.cut.inner) {
      const innerSpans: Span[] = [];
      collectResolvedSpans(item.cut.inner.cuts, 0, innerSpans);
      if (innerSpans.length === 0) continue;
      const ownLines = item.cut.inner.text.split("\n");
      const thereLines = item.cut.insert.split("\n");
      const lineStarts: number[] = [];
      const shifts: number[] = [];
      let ownPos = 0;
      let shift = 0;
      for (let i = 0; i < ownLines.length; i++) {
        lineStarts.push(ownPos);
        shift += (thereLines[i]?.length ?? ownLines[i]!.length) - ownLines[i]!.length;
        shifts.push(shift);
        ownPos += ownLines[i]!.length + 1;
      }
      const mapPos = (p: number): number => {
        let lo = 0;
        let hi = lineStarts.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (lineStarts[mid]! <= p) lo = mid + 1;
          else hi = mid;
        }
        return baseOffset + item.tFrom + p + (shifts[Math.max(0, lo - 1)] ?? 0);
      };
      for (const s of innerSpans) out.push({ from: mapPos(s.from), to: mapPos(s.to) });
    }
  }
}

function runOutgo(
  raw: string,
  ways: Ways | undefined,
  ancestors: ReadonlySet<string>,
  depth: number,
  isNested: boolean,
): Outgoing {
  const source = normalize(raw);
  const tree = parse(source);
  const pass1 = runSinglePass(source, tree, ways, ancestors, depth, isNested, [], runOutgo);
  let cuts = pass1.cuts;
  const files = [...pass1.files];
  const notes = [...pass1.notes];
  const seenNoteKeys = new Set(notes.map(refKey));
  let text = cuts.length ? apply(source, cuts) : source;
  let outTree = cuts.length ? parse(text) : tree;

  if (cuts.length > 0) {
    for (let round = 0; round < MAX_FIXPOINT_PASSES; round++) {
      const resolvedSpans: Span[] = [];
      collectResolvedSpans(cuts, 0, resolvedSpans);
      const nextPass = runSinglePass(text, outTree, ways, ancestors, depth, isNested, resolvedSpans, runOutgo);
      if (nextPass.cuts.length === 0) break;
      const composed = composeCuts(text, cuts, nextPass.cuts);
      const nextText = apply(source, composed);
      if (nextText === text) break;
      cuts = composed;
      for (const f of nextPass.files) files.push(f);
      for (const n of nextPass.notes) {
        const k = refKey(n);
        if (!seenNoteKeys.has(k)) {
          seenNoteKeys.add(k);
          notes.push(n);
        }
      }
      text = nextText;
      outTree = parse(text);
    }
  }

  return {
    source,
    cuts,
    text,
    heading: extractHeading(outTree),
    files,
    notes,
    addresses: extractAddresses(text, outTree),
  };
}

/** Clean a note for leaving the vault: every difference from `source` is a named `Cut`, verified by `isWhole`. */
export const outgo: Outgo = (raw: string, ways?: Ways): Outgoing =>
  runOutgo(raw, ways, new Set<string>(), 0, false);
