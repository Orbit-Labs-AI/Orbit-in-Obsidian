import { anchorMoves } from "../../../src/modules/anchor/follow-move.ts";
import { oldPassages } from "../../../src/modules/anchor/old.ts";
import { anchorModule, oldPassagesWriter, passages, type AnchorKey, type Anchors, type Evidence, type PassageReport, type Shown } from "../../../src/contracts/anchor.ts";
import { implement, Refusal, type Key, type Module } from "../../../src/kernel/index.ts";

export const NOTE: Key<"file"> = "file:k7m2q9xd4p";
export const SINCE = "v1";

export const read = (words: string, from = 0): Evidence => ({
  version: SINCE, place: `${NOTE}/p/abc`, around: null, span: { from, to: from + words.length }, words, end: "", length: words.length,
  before: "", after: "", headings: ["Harbour"], sum: words.padEnd(16, "0").slice(0, 16), rest: "",
});
export const shownFor = (words: string) => ({ standing: { is: "looking" }, now: { is: "here", text: words } }) as unknown as Shown;

/** What anchor.get-passage answers. */
export const told: { now: readonly PassageReport[] } = { now: [] };
export const watched = new Map<string, Set<(all: ReadonlyMap<AnchorKey, Shown>) => void>>();
export const engine: Anchors = {
  async read(at, since, span) {
    if (since !== SINCE) throw new Refusal("stale", { zh: "已变", en: "Changed" });
    const file = at.split("/")[0] as Key<"file">;
    return { file, read: { ...read(`words ${span?.from ?? 0}`, span?.from ?? 0), place: `${file}/p/abc` } };
  },
  watch(file, show) {
    const all = watched.get(file) ?? new Set();
    watched.set(file, all.add(show));
    return () => { all.delete(show); };
  },
  see: (_, text) => ({ version: SINCE, text }),
  versionOf: () => SINCE,
  report: async () => [],
  locate: async (_, version, read) => ({ span: read.span ?? null, changed: version !== read.version }),
};
export const anchorStand: Module = {
  of: anchorModule,
  load: async () => ({ default: implement(anchorModule, context => ({
    operations: {
      importTeamPassages: oldPassagesWriter.take, importSoloPassages: oldPassagesWriter.take,
      createAnchor: (tx, { file, read: evidence }) => ({ anchor: tx.create(passages, { file, read: evidence }) }),
      removeAnchor: (tx, { anchor }) => { tx.delete(passages, anchor); return { anchor }; },
      getPassage: () => ({ passages: [...told.now] }),
      moveAnchor: (tx, { anchor, to }) => { tx.change(passages, anchor, { chosen: to ? read("words " + (to.span?.from ?? 0), to.span?.from) : null }); },
      followAnchor: anchorMoves().write,
      setSeen: () => {},
      setStep: () => {},
      scrubSeen: () => ({ removed: 0 }),
    },
    gives: { "anchor.anchors": engine, "anchor.old-passages": oldPassages(context), "anchor.erase-copies": { scrub: async () => ({ scrubbed: 0 }) } },
  })) }),
};
