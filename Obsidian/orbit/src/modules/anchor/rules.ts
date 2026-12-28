import type {
  Choice,
  Evidence as StoredEvidence,
  FileKey,
  OldPassage,
  PassageNow,
  PassageRow,
  PassageWas,
  Place,
  SeenRow,
  Selection,
  Span,
  Standing,
  Step as StoredStep,
  Target,
  Version,
} from "../../contracts/anchor.ts";
import type { Act, Moment, Stamp } from "../../kernel/index.ts";
import { find, follow, nameOf as shortNameOf, placeOf, spanOf, spotOf } from "../../shared/markdown/place.ts";
import type { Place as MdPlace, Spot as MdSpot } from "../../shared/markdown/place.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";
import { hash } from "../../shared/markdown/units.ts";
import { createPassageEngine, fileOfPlace, limits } from "../../shared/passage/index.ts";
import type * as engine from "../../shared/passage/index.ts";
import { sha256Hex } from "./sha256.ts";

export { fileOfPlace, limits };
export type EngineEvidence = engine.Evidence<Place, Version>;
export type EngineStep = engine.Step<Place, Version>;
export type EngineKept = engine.Kept<Place, Version>;
export type EngineStanding = engine.Standing<Block>;
export type EngineTarget = engine.Target<Place, Version>;

export const digestOld = (text: string): string => sha256Hex(text);
export const digest = (text: string): string => digestOld(text).slice(0, 16);

const versionCache = new WeakMap<MarkdownTree, Version>();
export function versionOf(tree: MarkdownTree): Version {
  let cached = versionCache.get(tree);
  if (!cached) {
    cached = hash(tree.text, 10);
    versionCache.set(tree, cached);
  }
  return cached;
}

export function normalizeText(raw: string): string {
  return new FileText(raw).text;
}

export const { nameOf, evidenceOf, stepOf, spotAt, stand, targetOf, trail, worthSharing } =
  createPassageEngine<Block, MarkdownTree, Place>({
    placeOf: (tree, file, spot) => placeOf(tree, file, spot),
    find: (tree, at, isSource) => find(tree, at as MdPlace, isSource),
    follow,
    spanOf,
    spotOf,
    digest: { short: digest, full: digestOld },
  });

function splitsSurrogate(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return false;
  const high = text.charCodeAt(at - 1);
  const low = text.charCodeAt(at);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
}

export function sliceSafe(text: string, rawFrom: number, rawTo: number): string {
  const fromClamped = Math.max(0, Math.min(text.length, rawFrom));
  const from = splitsSurrogate(text, fromClamped) ? fromClamped + 1 : fromClamped;
  const toClamped = Math.max(0, Math.min(text.length, rawTo));
  const to = splitsSurrogate(text, toClamped) ? toClamped - 1 : toClamped;
  return to > from ? text.slice(from, to) : "";
}

export function headingsAt(tree: MarkdownTree, at: number): string[] {
  const open: { level: number; text: string }[] = [];
  const limit = Math.min(tree.text.length, at + 1);
  for (const block of tree.blocks(0, limit)) {
    if (block.kind !== "heading") continue;
    const loc = tree.locate(block);
    if (loc.from > at) continue;
    while (open.length > 0 && open[open.length - 1]!.level >= block.level) open.pop();
    const raw = tree.text.slice(loc.from, loc.to).replace(/^#+\s*/, "");
    open.push({ level: block.level, text: sliceSafe(raw, 0, limits.heading) });
  }
  return open.map(entry => entry.text).slice(-limits.headings);
}

export function pick(source: MarkdownTree, { at, since, span }: Selection): StoredEvidence | null {
  const file = fileOfPlace(at);
  if (!file || !file.startsWith("file:")) return null;
  const isAt = (spot: MdSpot): boolean =>
    placeOf(source, file, spot) === at
    || (!spot.words && !spot.section && spot.blocks.length === 1 && file + shortNameOf(source, spot.blocks[0]) === at);
  const whole = at === placeOf(source, file, null);
  const found = whole ? null : find(source, at as MdPlace, true);
  const named = found && "at" in found && isAt(found.at) ? found.at : null;
  if (!span) return whole || named ? evidenceOf(source, file, named, since) : null;
  const exact = spotAt(source, span);
  const within = named && spanOf(source, named);
  return exact && (whole || isAt(exact) || (within && span.from >= within.from && span.to <= within.to))
    ? evidenceOf(source, file, exact, since)
    : null;
}

const readEvidence = (one: StoredEvidence): EngineEvidence => ({
  ...one,
  around: one.around ?? null,
  span: one.span ?? null,
});

const readStep = (one: StoredStep | null | undefined): EngineStep | null =>
  one ? { ...one, around: one.around ?? null, span: one.span ?? null } : null;

const readOld = (one: OldPassage): engine.Old => ({ ...one, to: one.from + one.length });

const rivals = (row: PassageRow) =>
  row.$.open.flatMap(one =>
    one.is === "other-value" && one.field === "chosen"
      ? [{ value: one.value as unknown as StoredEvidence | null, wrote: one.wrote }]
      : [],
  );

export function keptOf(row: PassageRow, seenStep: EngineStep | null): EngineKept {
  return {
    read: row.read ? readEvidence(row.read) : null,
    old: row.old ? readOld(row.old.last ?? row.old.first) : null,
    chosen: row.chosen ? readEvidence(row.chosen) : null,
    step: readStep(row.step),
    seen: seenStep,
    others: rivals(row).map(({ value }) =>
      value ? { is: "evidence" as const, evidence: readEvidence(value) } : { is: "original" as const },
    ),
  };
}

export function choicesOf(row: PassageRow, wrote: Stamp | null): readonly Choice[] {
  const first = row.read?.words ?? (row.old?.last ?? row.old?.first)?.quote ?? "";
  const format = (take: string, value: StoredEvidence | null, stamp: Stamp): Choice => ({
    take,
    original: !value,
    by: stamp.by.person,
    at: stamp.at,
    text: sliceSafe(value?.words ?? first, 0, 400),
  });
  return [
    ...(wrote ? [format("shown", row.chosen ?? null, wrote)] : []),
    ...rivals(row).map(({ value, wrote: rivalStamp }) => format(rivalStamp.act, value, rivalStamp)),
  ];
}

export interface ChoiceHistoryEntry {
  readonly act: string;
  readonly op: string;
  readonly by: string;
  readonly device: string;
  readonly at: Moment;
  readonly original: boolean;
  readonly text: string;
}

export function choiceHistoryOf(row: PassageRow, acts: readonly Act[]): readonly ChoiceHistoryEntry[] {
  const first = row.read?.words ?? (row.old?.last ?? row.old?.first)?.quote ?? "";
  const entries: ChoiceHistoryEntry[] = [];
  for (const act of acts) {
    const change = act.do.find(one => one.in === "anchor.passages" && one.id === row.key);
    if (!change) continue;
    if (change.made) {
      const readVal = change.set.read as StoredEvidence | null | undefined;
      entries.push({
        act: act.act,
        op: act.op,
        by: act.by.person,
        device: act.device,
        at: act.at,
        original: true,
        text: sliceSafe(readVal?.words ?? first, 0, 400),
      });
    }
    if (Object.hasOwn(change.set, "chosen")) {
      const chosenVal = change.set.chosen as StoredEvidence | null | undefined;
      entries.push({
        act: act.act,
        op: act.op,
        by: act.by.person,
        device: act.device,
        at: act.at,
        original: !chosenVal,
        text: sliceSafe(chosenVal?.words ?? first, 0, 400),
      });
    }
  }
  return entries;
}

export interface Now {
  readonly file: FileKey;
  readonly version: Version;
  readonly tree: MarkdownTree;
}

function leadsTo(tree: MarkdownTree, atPlace: Place, at: MdSpot): boolean {
  const found = find(tree, atPlace as MdPlace, true);
  if (!("at" in found)) return false;
  const a = spanOf(tree, found.at);
  const b = spanOf(tree, at);
  return a.from === b.from && a.to === b.to;
}

export function shownOf(
  { file, version, tree }: Now,
  row: PassageRow,
  seenStep: EngineStep | null,
  same: (a: FileKey, b: FileKey) => boolean,
): { readonly standing: EngineStanding; readonly target: Target | null } {
  if (row.file && !same(row.file as FileKey, file)) {
    return { standing: { is: "gone", near: null }, target: null };
  }
  const standing = stand(tree, version, keptOf(row, seenStep), { sameFile: one => same(one, file) });
  if (standing.is !== "here") return { standing, target: null };
  const rawTarget = row.$.open.length === 0 ? targetOf(tree, version, file, standing) : null;
  const proven = rawTarget !== null && (standing.at === null || leadsTo(tree, rawTarget.at, standing.at));
  return {
    standing: { ...standing, proven },
    target: proven ? (rawTarget as unknown as Target) : null,
  };
}

export function projectWas(row: PassageRow): PassageWas | null {
  if (row.read) {
    return {
      version: row.read.version,
      text: row.read.words,
      end: row.read.end,
      length: row.read.length,
      headings: [...row.read.headings],
      pointedBy: row.$.made.by.person,
      at: row.$.made.at,
    };
  }
  const old = row.old?.last ?? row.old?.first;
  if (!old) return null;
  return {
    version: old.text.slice(0, 80),
    text: old.quote,
    end: "",
    length: old.length,
    headings: [...old.headings],
    pointedBy: row.$.made.by.person,
    at: row.$.made.at,
  };
}

export interface GoneLast {
  readonly version: Version;
  readonly at?: Moment | null;
  readonly text?: string | null;
}

export type HistoryStatus = "no-source" | "not-here-yet" | "unreadable";

export function projectNow(
  now: Now,
  standing: EngineStanding,
  target: Target | null,
  seenRow: SeenRow | undefined,
  historyState: HistoryStatus | null = null,
  lastInfo: GoneLast | null = null,
): PassageNow {
  const { tree, version } = now;
  if (standing.is === "here") {
    if (!standing.at) {
      return {
        is: "here",
        version,
        text: sliceSafe(tree.text, 0, limits.whole),
        length: tree.text.length,
        headings: [],
        words: standing.words,
        around: standing.around,
        target: target ? { at: target.at, since: target.since } : null,
      };
    }
    const { from, to } = spanOf(tree, standing.at);
    const words = tree.text.slice(from, to);
    return {
      is: "here",
      version,
      text: sliceSafe(words, 0, limits.whole),
      length: words.length,
      headings: headingsAt(tree, from),
      words: standing.words,
      around: standing.around,
      target: target ? { at: target.at, since: target.since } : null,
    };
  }
  if (standing.is === "rewritten") {
    const { from, to } = spanOf(tree, standing.at);
    return {
      is: "rewritten",
      version,
      text: sliceSafe(tree.text.slice(from, to), 0, limits.whole),
      headings: headingsAt(tree, from),
    };
  }
  if (standing.is === "unsure") {
    return {
      is: "unsure",
      version,
      why: standing.why,
      among: standing.among.slice(0, limits.candidates).map(spot => {
        const { from, to } = spanOf(tree, spot);
        return {
          text: sliceSafe(tree.text.slice(from, to), 0, 400),
          headings: headingsAt(tree, from),
        };
      }),
    };
  }
  const near = standing.near
    ? (() => {
        const loc = tree.locate(standing.near);
        return sliceSafe(tree.text.slice(loc.from, loc.to), 0, 400);
      })()
    : null;
  const last = lastInfo
    ? {
        version: lastInfo.version,
        at: lastInfo.at ?? null,
        text: lastInfo.text ? sliceSafe(lastInfo.text, 0, limits.whole) : null,
      }
    : seenRow?.ended
      ? { version: seenRow.ended.last, at: null, text: null }
      : null;
  return {
    is: "gone",
    version,
    near,
    last,
    history: historyState,
  };
}

export function spotSpan(tree: MarkdownTree, standing: EngineStanding): { readonly at: MdSpot | null; readonly span: Span | null } {
  if (standing.is === "here") {
    return {
      at: standing.at,
      span: standing.at ? spanOf(tree, standing.at) : null,
    };
  }
  if (standing.is === "rewritten") {
    return {
      at: standing.at,
      span: spanOf(tree, standing.at),
    };
  }
  return { at: null, span: null };
}

export const toStoredStep = (step: EngineStep): StoredStep => ({
  of: step.of,
  version: step.version,
  place: step.place,
  around: step.around,
  span: step.span,
  blocks: step.blocks,
  sure: step.sure,
});

export function sameEvidence(
  a: StoredEvidence | null | undefined,
  b: StoredEvidence | null | undefined,
): boolean {
  if (!a || !b) return a === b;
  const sa = a.span ?? null;
  const sb = b.span ?? null;
  return (
    a.version === b.version
    && a.place === b.place
    && (a.around ?? null) === (b.around ?? null)
    && (sa === null ? sb === null : sb !== null && sa.from === sb.from && sa.to === sb.to)
    && a.words === b.words
    && a.end === b.end
    && a.length === b.length
    && a.before === b.before
    && a.after === b.after
    && a.sum === b.sum
    && a.rest === b.rest
    && a.headings.length === b.headings.length
    && a.headings.every((heading, index) => heading === b.headings[index])
  );
}

const SHORT_HEX = /^[0-9a-f]{16}$/;

export function validEvidence(read: StoredEvidence): boolean {
  if (!Number.isInteger(read.length) || read.length < 0) return false;
  if (read.length === 0) {
    return (
      read.words === ""
      && read.end === ""
      && read.sum === ""
      && read.rest === ""
      && (read.span === null || read.span === undefined)
      && (read.around === null || read.around === undefined)
      && !read.place.includes("/")
    );
  }
  if (read.span !== null && read.span !== undefined) {
    if (read.span.to <= read.span.from || (read.span.to - read.span.from) !== read.length) return false;
  }
  if (read.length <= limits.whole) {
    return read.words.length === read.length && read.end === "" && digest(read.words) === read.sum;
  }
  return (
    read.words.length >= limits.head - 1
    && read.words.length <= limits.head
    && read.end.length >= limits.tail - 1
    && read.end.length <= limits.tail
    && SHORT_HEX.test(read.sum)
  );
}

export function textAtSpot(tree: MarkdownTree, spot: MdSpot): string {
  const { from, to } = spanOf(tree, spot);
  return tree.text.slice(from, to);
}

export const toEngineStep = (step: StoredStep | null | undefined): EngineStep | null => readStep(step);
export const toStanding = (standing: EngineStanding): Standing => standing;
