import type { Anchors, FileKey } from "../../contracts/anchor.ts";
import { parse } from "../markdown/parser.ts";
import { Moves, type Shift } from "../markdown/place.ts";
import { limits } from "./rules.ts";
import type { PassageSpan } from "./types.ts";

export interface PassageBeside {
  readonly before: string;
  readonly after: string;
  readonly most: number;
}

export interface AnchorShown {
  readonly standing:
    | { readonly is: "here"; readonly proven?: boolean; readonly words?: string }
    | { readonly is: "unsure"; readonly among: readonly { readonly words?: PassageSpan | null }[] }
    | { readonly is: string };
  readonly span: PassageSpan | null;
  readonly version: string | null;
}

export interface PassageItem<K extends string = string, S extends AnchorShown = AnchorShown> {
  readonly anchor: K;
  readonly shown: S;
}

export interface PlacedPassage<T extends PassageItem = PassageItem> {
  readonly one: T;
  readonly id: string;
  readonly span: PassageSpan;
  readonly sure: boolean;
}

export const OLD_BESIDE = 64;

export function besideOfRead(row: {
  readonly chosen?: { readonly before: string; readonly after: string } | null;
  readonly read?: { readonly before: string; readonly after: string } | null;
  readonly old?: { readonly first: { readonly before: string; readonly after: string }; readonly last?: { readonly after: string } | null } | null;
} | undefined): PassageBeside | null {
  const read = row?.chosen ?? row?.read, old = row?.old;
  if (read) return { before: read.before, after: read.after, most: limits.beside };
  if (old) return { before: old.first.before, after: (old.last ?? old.first).after, most: OLD_BESIDE };
  return null;
}

export function standsAsRead(text: string, { from, to }: PassageSpan, beside: PassageBeside | null): boolean {
  if (!beside) return false;
  const { before, after, most } = beside, start = from - before.length, end = to + after.length;
  return start >= 0 && text.startsWith(before, start) && text.startsWith(after, to)
    && (before.length >= most - 1 || start === 0) && (after.length >= most - 1 || end === text.length);
}

const spansOf = ({ standing, span }: AnchorShown): readonly PassageSpan[] =>
  span ? [span] : standing.is === "unsure" && "among" in standing ? standing.among.flatMap(({ words }) => words ? [words] : []) : [];

export function placedPassages<T extends PassageItem>(
  found: readonly T[],
  text: string,
  held: ReadonlyMap<T["anchor"], PassageSpan>,
  besideOf: (anchor: T["anchor"]) => PassageBeside | null,
): readonly PlacedPassage<T>[] {
  return found.flatMap(one => {
    const { anchor, shown: { standing } } = one, before = held.get(anchor);
    return spansOf(one.shown).map(({ from, to }, nth) => ({
      one, id: nth ? `${anchor}/${nth}` : anchor, span: { from, to },
      sure: standing.is === "here" && (
        Boolean("proven" in standing && standing.proven)
        || ("words" in standing && standing.words === "same" && standsAsRead(text, { from, to }, besideOf(anchor)))
        || (before?.from === from && before.to === to)
      ),
    }));
  });
}

export function groupMarks<T extends PassageItem, M>(
  placed: readonly PlacedPassage<T>[],
  rank: (item: PlacedPassage<T>) => number,
  build: (lead: PlacedPassage<T>, all: readonly PlacedPassage<T>[]) => M,
): readonly M[] {
  const stretches = new Map<string, PlacedPassage<T>[]>();
  for (const item of placed) {
    const at = `${item.span.from}:${item.span.to}`, list = stretches.get(at);
    if (list) list.push(item); else stretches.set(at, [item]);
  }
  return [...stretches.values()].map(all => {
    const lead = all.reduce((best, next) => rank(next) < rank(best) ? next : best);
    return build(lead, all);
  });
}

export function drawnQuote(quote: string): string {
  const tree = parse(quote);
  const words = tree.roots.map(block => tree.plainText(block)).filter(Boolean).join("\n").replace(/\*\*|~~/g, "");
  return words.trim() || quote;
}

export interface MarkEditStepLike extends Shift {
  readonly origin?: "editor" | "disk";
  readonly invertedDesc: MarkEditStepLike;
}

export function passageWatcher<T>(need: {
  readonly signal: { readonly aborted: boolean };
  readonly readers: Set<() => void>;
  anchorsNow(): Promise<Anchors | undefined>;
  textOf(file: FileKey): Promise<string | null>;
  watch(anchors: Pick<Anchors, "watch">, file: FileKey, show: (rows: readonly T[]) => void): () => void;
}) {
  const seen = (engine: Anchors): Pick<Anchors, "watch"> => ({
    watch(note, tell) {
      let stop: (() => void) | undefined, ended = false;
      void need.textOf(note).then(text => {
        if (ended || need.signal.aborted) return;
        if (text !== null) engine.see(note, text);
        stop = engine.watch(note, tell);
      });
      return () => { ended = true; stop?.(); };
    },
  });
  return {
    watch(file: FileKey, show: (rows: readonly T[]) => void) {
      let stop: (() => void) | undefined, turn = 0;
      const restart = () => {
        const mine = ++turn;
        stop?.();
        stop = undefined;
        void need.anchorsNow().then(engine => {
          if (mine !== turn || need.signal.aborted) return;
          if (!engine) return show([]);
          stop = need.watch(seen(engine), file, show);
        });
      };
      need.readers.add(restart);
      restart();
      return () => { need.readers.delete(restart); turn++; stop?.(); };
    },
  };
}

export interface MarkHostLike<M extends PassageSpan> {
  readonly note: string;
  readonly length: number;
  readonly version: symbol;
  slice(from: number, to: number): string;
  set(marks: readonly M[], at: symbol): boolean;
  onChange(listener: (changed: readonly PassageSpan[], step?: MarkEditStepLike) => void): () => void;
}

export interface MarksDriverNeed<F extends string, T extends PassageItem, M extends PassageSpan> {
  readonly watch: (file: F, show: (all: readonly T[]) => void) => () => void;
  readonly keyOf: (note: string) => F | undefined;
  readonly onKeys: (run: () => void) => () => void;
  readonly see: (file: F, text: string, edits?: readonly MarkEditStepLike[]) => string | null;
  readonly open: (mark: M) => void;
  readonly marks: (found: readonly T[], text: string, held: ReadonlyMap<T["anchor"], PassageSpan>) => {
    readonly marks: readonly M[];
    readonly sure: ReadonlyMap<T["anchor"], PassageSpan>;
  };
  readonly after: (ms: number, id: string, run: () => void) => void;
  readonly forget: (id: string) => void;
  readonly aborted: () => boolean;
  readonly extraStops?: (redraw: () => void) => readonly (() => void)[];
}

const REST_MS = 500;

interface Base { readonly text: string; readonly version: string | null; readonly at: symbol }

export function createMarksDriver<F extends string, T extends PassageItem, M extends PassageSpan>(need: MarksDriverNeed<F, T, M>) {
  const told = new Map<F, { readonly version: string; sure: ReadonlyMap<T["anchor"], PassageSpan> }>();
  let serial = 0;

  const tell = (file: F, text: string, from: Base | null, edits: readonly MarkEditStepLike[]): string | null => {
    const last = told.get(file), follows = from?.version != null && last?.version === from.version;
    if (follows && edits.length) need.see(file, from.text);
    const version = need.see(file, text, follows ? edits : undefined);
    if (version !== null && told.get(file)?.version !== version) told.set(file, { version, sure: new Map() });
    return version;
  };

  return {
    onClick({ mark, event }: { readonly mark: M; readonly event: { readonly defaultPrevented: boolean } }) {
      need.after(0, "marks:press", () => { if (!event.defaultPrevented) need.open(mark); });
    },
    watch(host: MarkHostLike<M>): () => void {
      const resting = `marks:${++serial}`;
      let file: F | undefined, stopPassages: (() => void) | undefined, stopTyping: (() => void) | undefined;
      let found: readonly T[] = [], base: Base | null = null, steps: MarkEditStepLike[] = [];
      let stale: ReadonlySet<T["shown"]> = new Set();
      let marks: readonly M[] | null = [], held: ReadonlyMap<T["anchor"], PassageSpan> = new Map();

      const set = (next: readonly M[], at: symbol) => {
        if (JSON.stringify(next) !== JSON.stringify(marks) && host.set(next, at)) marks = next;
      };
      const draw = () => {
        if (!file || !base || steps.length || found.some(({ shown }) => stale.has(shown) || shown.version !== base!.version)) return;
        const last = told.get(file), known = last?.version === base.version ? last : null;
        const built = need.marks(found, base.text, new Map([...known?.sure ?? [], ...held]));
        held = built.sure;
        if (known) known.sure = held;
        set(built.marks, base.at);
      };
      const look = () => {
        if (!file) return;
        need.forget(resting);
        const text = host.slice(0, host.length), moves = new Moves(steps);
        marks = marks && marks.flatMap(mark => { const now = moves.span(mark); return now ? [{ ...mark, ...now }] : []; });
        held = new Map([...held].flatMap(([anchor, span]) => { const now = moves.span(span); return now ? [[anchor, now] as const] : []; }));
        stale = new Set(found.map(({ shown }) => shown));
        base = { text, at: host.version, version: tell(file, text, base, steps) };
        steps = [];
      };
      const afresh = () => { base = null; steps = []; held = new Map(); };
      const typed = (changed: readonly PassageSpan[], step?: MarkEditStepLike) => {
        const follows = step && step.origin !== "disk" && !changed.some(({ from, to }) => from === 0 && to === host.length);
        if (follows && base) steps.push(step);
        else { afresh(); marks = null; }
        if (need.aborted()) return;
        if (step?.origin === "disk") look();
        else need.after(follows ? REST_MS : 0, resting, look);
      };
      const forget = () => {
        stopTyping?.();
        stopTyping = undefined;
        need.forget(resting);
        afresh();
      };
      const show = (all: readonly T[]) => {
        found = all;
        if (!all.length) { forget(); set([], host.version); return; }
        stopTyping ??= host.onChange(typed);
        if (base) draw(); else look();
      };
      const follow = () => {
        const now = need.keyOf(host.note);
        if (now === file) return;
        stopPassages?.();
        file = now;
        show([]);
        stopPassages = now && need.watch(now, show);
      };
      const stops = [need.onKeys(follow), ...(need.extraStops?.(draw) ?? [])];
      return () => { for (const stop of stops) stop(); stopPassages?.(); forget(); };
    },
  };
}
