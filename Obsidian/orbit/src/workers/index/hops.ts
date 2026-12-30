import type { Found, limits } from "../../contracts/search.ts";
import { blockKinds, isNote, type NamedFile, type PlacesOf, type Sheet, type Span } from "../../shared/search/types.ts";
import type { Near } from "./meaning.ts";

/** What a walk needs: the notes that are held, the answer so far, the places of a note and the clock. */
export interface Walk {
  readonly limits: typeof limits;
  readonly placesOf: PlacesOf;
  readonly shelf: {
    get(path: string): { readonly meta: NamedFile; readonly sheet: Sheet | undefined } | undefined;
    held(): Iterable<string>;
    resolve(link: string, from?: string): string | null;
  };
  readonly answers: {
    includes(file: NamedFile): boolean;
    holds(key: string): boolean;
    seeds(most: number): readonly string[];
    far(finds: readonly Found[]): void;
  };
  now(): number;
  /** What is nearest to the vectors of a note, among the ids that `fits` lets through. */
  near(id: string, fits: (id: string) => boolean): Generator<void, ReadonlyMap<string, Near>>;
}

/** The best finds a walk begins with, and how many notes it goes on from and shows. */
const SEEDS = 6, FRONTIER = 8, NEAR_FROM = 3;
/** A walk ends after this many milliseconds, whatever it has reached. */
const BUDGET = 800, SLICE = 500;
/** The longest name a phrase may hold: with the words around it, `reached` stays within the 200 characters of its contract. */
const NAME = 180;
const HEADING = blockKinds.indexOf("heading"), PROPERTIES = blockKinds.indexOf("properties");
/** A note bound by a link or by meaning is a find; one that only shares a tag or a heading is a bridge to the next step. */
const rank = { out: 0, in: 1, near: 2, tag: 3, heading: 4 } as const;
type How = keyof typeof rank;

const said = {
  out: (name: string) => ({ zh: `由「${name}」链接而来`, en: `Linked from ${name}` }),
  in: (name: string) => ({ zh: `链接到「${name}」`, en: `Links to ${name}` }),
  near: (name: string) => ({ zh: `与「${name}」意思相近`, en: `Near ${name} in meaning` }),
} as const;

function* headings(sheet: Sheet): Generator<Span> {
  const { blocks } = sheet;
  for (let i = 0; i < blocks.from.length; i++) if (blocks.kind[i] === HEADING) yield { from: blocks.from[i]!, to: blocks.to[i]! };
}

const words = (sheet: Sheet, span: Span) => sheet.text.slice(span.from, span.to).replace(/^\s*#+\s*|\s*#*\s*$/g, "");

/** The first block that holds words, which is where a find that was reached rather than matched is quoted. */
function opening(sheet: Sheet): Span {
  const { blocks } = sheet;
  let at = 0;
  for (let i = 0; i < blocks.from.length; i++) {
    if (blocks.kind[i] === PROPERTIES) continue;
    at = i;
    if (blocks.kind[i] !== HEADING) break;
  }
  return blocks.from.length ? { from: blocks.from[at]!, to: blocks.to[at]! } : { from: 0, to: 0 };
}

/**
 * Goes on from the best finds of a question, a step at a time, and hands over what it reached.
 * A find of a later step is linked with or near in meaning one of the best notes of the step before;
 * a note that only shares a tag or a heading with them carries the walk on but is not shown.
 * Only notes that the question itself could have found are looked at, so that nothing hidden is a bridge.
 */
export function* walk(home: Walk, steps: number): Generator<void, void> {
  const began = home.now(), { shelf, answers } = home, most = home.limits.reached;
  const allowed = (path: string) => {
    const file = shelf.get(path);
    return !!file?.sheet && isNote(path) && answers.includes(file.meta) && !answers.holds(path);
  };
  const reached = new Map<string, Found>(), met = new Set<string>();
  let frontier = answers.seeds(SEEDS).filter(path => { met.add(path); return !!shelf.get(path)?.sheet; });
  for (let step = 0; step < steps && frontier.length && reached.size < most; step++) {
    const found = new Map<string, { how: How; from: string; span: Span | null }>();
    const offer = (path: string, how: How, from: string, span: Span | null = null) => {
      if (met.has(path) || !allowed(path)) return;
      const had = found.get(path);
      if (had && rank[had.how] <= rank[how]) return;
      found.set(path, { how, from, span });
    };
    const wanted = new Set(frontier), tags = new Map<string, string>();
    for (const path of frontier) {
      const sheet = shelf.get(path)?.sheet;
      if (!sheet) continue;
      for (const link of sheet.links) {
        const to = shelf.resolve(link, path);
        if (to && to !== path) offer(to, "out", path);
      }
      for (const tag of sheet.tags) if (!tags.has(tag)) tags.set(tag, path);
      for (const span of headings(sheet)) {
        const to = shelf.resolve(words(sheet, span), path);
        if (to && to !== path) offer(to, "heading", path);
      }
    }
    let looked = 0;
    for (const path of shelf.held()) {
      const file = shelf.get(path), sheet = file?.sheet;
      if (sheet && isNote(path) && !wanted.has(path)) {
        for (const link of sheet.links) {
          const to = shelf.resolve(link, path);
          if (to && wanted.has(to)) offer(path, "in", to);
        }
        for (const tag of sheet.tags) {
          const from = tags.get(tag);
          if (from) offer(path, "tag", from);
        }
        for (const span of headings(sheet)) {
          const to = shelf.resolve(words(sheet, span), path);
          if (to && wanted.has(to)) offer(path, "heading", to, span);
        }
      }
      if (++looked % SLICE === 0) {
        yield;
        if (home.now() - began > BUDGET) return answers.far([...reached.values()]);
      }
    }
    for (const path of frontier.slice(0, NEAR_FROM)) {
      if (home.now() - began > BUDGET) break;
      const near = yield* home.near(path, id => !met.has(id) && allowed(id));
      for (const id of near.keys()) offer(id, "near", path);
    }
    yield;
    const fresh = [...found].sort((a, b) => rank[a[1].how] - rank[b[1].how]);
    if (!fresh.length) break;
    const next: string[] = [];
    for (const [path, { how, from, span }] of fresh) {
      if (reached.size >= most) break;
      met.add(path);
      if (next.length < FRONTIER) next.push(path);
      if (how !== "out" && how !== "in" && how !== "near") continue;
      const file = shelf.get(path)!, sheet = file.sheet!;
      const fit = span ?? opening(sheet);
      const quoted = sheet.blocks.from.length ? home.placesOf(sheet, { title: [], text: [fit] }, 1)
        : home.placesOf(sheet, { title: [{ from: 0, to: sheet.title.length }], text: [] }, 1);
      reached.set(path, {
        kind: "note", file: path, item: null, title: sheet.title.slice(0, home.limits.title),
        where: path.slice(0, path.lastIndexOf("/") + 1) || null, state: null, version: quoted.version,
        changed: new Date(file.meta.changed).toISOString(), matches: 0, places: quoted.places,
        reached: said[how]((shelf.get(from)?.sheet?.title ?? from).slice(0, NAME)),
      });
    }
    frontier = next;
  }
  answers.far([...reached.values()]);
}
