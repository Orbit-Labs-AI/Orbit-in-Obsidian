import type { Answer, Findable, FindInput, Found, LeftOut, Place } from "../../contracts/search.ts";
import { addDays, localDay, weekday } from "../../shared/day.ts";
import { hash } from "../../shared/markdown/units.ts";
import { foldPath as fold } from "../../shared/search/closed.ts";
import { itemId, type Near } from "./meaning.ts";
import { withNearness } from "./order.ts";
import { blockKinds, isNote, type Fit, type NamedFile, type PlacesOf, type ReadQuestion, type ReadWords, type Sheet, type SheetOf, type Span, type ToIndex } from "../../shared/search/types.ts";
import { wordsPlaces } from "./word.ts";

export type Ask = Extract<ToIndex, { do: "ask" }>;
export type Item = Findable & { readonly kind: string };
export interface Engine {
  readQuestion: ReadQuestion;
  sheetOf: SheetOf;
  placesOf: PlacesOf;
  nameFit(sheet: Sheet, names: string, matchCase: boolean): Fit | null;
  scoreOf(sheet: Sheet, fit: Fit): number;
}

export { isNote };

const pictures = /^(png|jpe?g|gif|webp|bmp|svg|avif|tiff?|ico|heic)$/i;

function whatOf(path: string) {
  const slash = path.lastIndexOf("/"), dot = path.lastIndexOf(".");
  if (dot <= slash + 1) return null;
  const ending = path.slice(dot + 1).toLowerCase();
  return pictures.test(ending) ? "picture" : ending;
}

function dates(changed: FindInput["changed"], today: string) {
  if (!changed) return () => true;
  let from = "", to = today;
  if ("ref" in changed) {
    switch (changed.ref) {
      case "today": from = today; break;
      case "yesterday": from = to = addDays(today, -1); break;
      case "this-week": from = addDays(today, 1 - weekday(today)); break;
      case "this-month": from = today.slice(0, 8) + "01"; break;
      case "this-year": from = today.slice(0, 5) + "01-01"; break;
      case "last-days": from = addDays(today, 1 - changed.days); break;
    }
  } else {
    from = changed.from ?? "";
    to = changed.to ?? "9999-12-31";
  }
  return (time: number | string | undefined) => {
    if (time === undefined) return false;
    const day = localDay(time);
    return day >= from && day <= to;
  };
}

function kindOf(sheet: Sheet, { from }: Span) {
  const { blocks } = sheet;
  let lo = 0, hi = blocks.from.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (blocks.from[mid]! <= from) lo = mid + 1;
    else hi = mid;
  }
  const kind = blockKinds[blocks.kind[lo - 1]!];
  return kind === "table" || kind === "heading" ? kind : "text";
}

type Position = readonly [number | string, number, string];
const compare = (a: Position, b: Position) =>
  a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);

export class Cursors {
  readonly #long = new Map<string, Position>();

  save(at: Position) {
    const json = JSON.stringify(at);
    if (json.length <= 200) return json;
    const key = hash(json, 12);
    if (this.#long.size >= 200) this.#long.delete(this.#long.keys().next().value!);
    this.#long.set(key, at);
    return key;
  }

  read(after: string | undefined): Position | undefined {
    if (!after) return;
    if (this.#long.has(after)) return this.#long.get(after);
    let parts: unknown;
    try { parts = JSON.parse(after); }
    catch { return; }
    if (Array.isArray(parts) && (typeof parts[0] === "number" || typeof parts[0] === "string")
        && typeof parts[1] === "number" && typeof parts[2] === "string") return [parts[0], parts[1], parts[2]];
  }
}

interface Match { readonly fit: Fit; readonly nearness: number; /** Found by its meaning alone. */ readonly meant: boolean }

export class Results {
  /** What is near to the question in meaning, once that is known. */
  near: ReadonlyMap<string, Near> = new Map();
  readonly #ask: Ask;
  readonly #engine: Engine;
  readonly #words: ReadWords;
  readonly #links: (path: string) => readonly string[];
  readonly #cursors: Cursors;
  readonly #after: Position | undefined;
  readonly #dates: ReturnType<typeof dates>;
  readonly #path: string;
  readonly #kinds: Set<string> | undefined;
  readonly #best: { at: Position; found: Found }[] = [];
  readonly #keys = new Set<string>();
  readonly #far: Found[] = [];
  readonly #limit: number;
  readonly #places: number;
  #more = false;
  #found = 0;
  #matches = 0;
  #notes = 0;
  readonly #left = new Map<string, { why: LeftOut; what: string | null; count: number }>();

  constructor(ask: Ask, engine: Engine, words: ReadWords, links: (path: string) => readonly string[], cursors: Cursors) {
    this.#ask = ask;
    this.#engine = engine;
    this.#words = words;
    this.#links = links;
    this.#cursors = cursors;
    this.#after = cursors.read(ask.input.after);
    this.#dates = dates(ask.input.changed, ask.today);
    this.#path = fold(ask.input.path ?? "").replace(/\/+$/, "");
    this.#kinds = ask.input.kinds?.length ? new Set(ask.input.kinds) : undefined;
    this.#limit = ask.input.limit ?? ask.limits.usualFound;
    this.#places = ask.input.places ?? ask.limits.usualPlaces;
  }

  includes(file: NamedFile) {
    if (this.#path) {
      const path = fold(file.path);
      if (path !== this.#path && !path.startsWith(this.#path + "/")) return false;
    }
    return this.#dates(file.changed) && (!this.#kinds || (isNote(file.path)
      ? ["note", "heading", "text", "table"].some(kind => this.#kinds!.has(kind))
      : this.#kinds.has("file")));
  }

  takes(item: Item) { return !this.#path && (!this.#kinds || this.#kinds.has(item.kind)) && this.#dates(item.changed); }

  #match(sheet: Sheet, id: string): Match | null {
    const near = this.near.get(id), fit = this.#literally(sheet);
    if (fit) return { fit, nearness: near?.nearness ?? 0, meant: false };
    return near && this.#words.binds(sheet, this.#links) ? { fit: { title: [], text: near.spans }, nearness: near.nearness, meant: true } : null;
  }
  #literally(sheet: Sheet) {
    const fit = this.#words.test(sheet, this.#links);
    if (!this.#words.names || fit?.title.length) return fit;
    const name = this.#engine.nameFit(sheet, this.#words.names, this.#ask.input.matchCase ?? false);
    return name && fit ? { title: name.title, text: fit.text } : name ?? fit;
  }

  #offer(sheet: Sheet, { fit, nearness, meant }: Match, key: string, changed: number, created: number | null, make: (matches: number) => Found) {
    const { order, reverse } = this.#ask.input;
    if (this.#ask.input.hops) this.#keys.add(key);
    const first = order === "name" ? fold(sheet.title) : order === "created" ? -(created ?? 0)
      : order === "changed" ? -changed : -withNearness(meant ? 0 : this.#engine.scoreOf(sheet, fit), nearness);
    const at: Position = [first, order === "name" ? 0 : -changed, key];
    const matches = meant ? 0 : Math.max(1, fit.text.length + fit.title.length);
    this.#found++;
    this.#matches += matches;
    const relative = (other: Position) => reverse ? compare(other, at) : compare(at, other);
    if (this.#after && relative(this.#after) <= 0) return;
    const best = this.#best;
    if (best.length === this.#limit) {
      this.#more = true;
      if (relative(best[best.length - 1]!.at) >= 0) return;
      best.pop();
    }
    let lo = 0, hi = best.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (relative(best[mid]!.at) < 0) hi = mid;
      else lo = mid + 1;
    }
    best.splice(lo, 0, { at, found: make(matches) });
  }

  file(file: NamedFile, sheet: Sheet, why: LeftOut | null) {
    const note = isNote(file.path);
    if (note) this.#notes++;
    if (why) {
      const what = note ? null : whatOf(file.path);
      const key = why + "\u0000" + (what ?? "");
      const entry = this.#left.get(key);
      if (entry) entry.count++;
      else this.#left.set(key, { why, what, count: 1 });
    }
    const match = this.#match(sheet, file.path);
    if (!match) return;
    let { fit } = match;
    if (note && this.#kinds) {
      const title = this.#kinds.has("note") ? fit.title : [];
      const text = fit.text.filter(span => this.#kinds!.has(kindOf(sheet, span)));
      if (!text.length && !title.length && (fit.text.length || fit.title.length || !this.#kinds.has("note"))) return;
      fit = { title, text };
    }
    const shown = fit;
    this.#offer(sheet, { ...match, fit }, file.path, file.changed, file.created, matches => {
      const { version, places } = note ? this.#engine.placesOf(sheet, shown, this.#places) : wordsPlaces(sheet, shown, this.#places, this.#ask.limits);
      return {
        kind: note ? "note" : "file", file: file.path, item: null,
        title: sheet.title.slice(0, this.#ask.limits.title), where: file.path.slice(0, file.path.lastIndexOf("/") + 1) || null,
        state: null, version: why ? null : version, changed: new Date(file.changed).toISOString(), matches, places, reached: null,
      };
    });
  }

  item(item: Item) {
    if (!this.takes(item)) return;
    const parts = item.texts ?? [], text = parts.map(part => part.text).join("\n");
    const sheet = { ...this.#engine.sheetOf("", text, () => null), title: item.title, path: null, properties: item.properties ?? {} };
    const match = this.#match(sheet, itemId(item.item));
    if (!match) return;
    const { fit } = match;
    this.#offer(sheet, match, item.item, item.changed ? Date.parse(item.changed) : 0, item.created ? Date.parse(item.created) : null, matches => {
      const { limits } = this.#ask;
      const places: Place[] = [];
      const excerpt = (text: string, at: string | null, spans: readonly Span[], offset: number, kind: "name" | "text") => {
        if (!spans.length || places.length >= this.#places) return;
        const start = Math.max(0, spans[0]!.from - offset - Math.floor(limits.excerpt / 3));
        const shown = text.slice(start, start + limits.excerpt);
        const marks = spans.slice(0, limits.marks).map(({ from, to }) => ({
          from: Math.max(0, from - start - offset), to: Math.min(shown.length, to - start - offset),
        })).filter(mark => mark.to > mark.from);
        places.push({ in: kind, at, excerpt: shown, under: [], marks });
      };
      excerpt(item.title, null, fit.title, 0, "name");
      let start = 0;
      for (const part of parts) {
        const end = start + part.text.length;
        excerpt(part.text, part.at, fit.text.filter(s => s.from >= start && s.from < end), start, "text");
        start = end + 1;
        if (places.length === this.#places) break;
      }
      return { kind: item.kind, file: null, item: item.item, title: item.title.slice(0, limits.title), where: item.where?.slice(0, limits.path) ?? null,
        state: item.state ?? null, version: null, changed: item.changed ?? null, matches, places, reached: null };
    });
  }

  /** Whether the question itself found this note or item. */
  holds(key: string) { return this.#keys.has(key); }

  /** The notes that stand first in the answer, for a walk to go on from. */
  seeds(most: number) {
    return this.#best.filter(({ found }) => found.file && isNote(found.file)).slice(0, most).map(({ found }) => found.file!);
  }

  /** What a walk reached; it stands behind what the question found. */
  far(finds: readonly Found[]) { this.#far.push(...finds); }

  snapshot(complete: boolean, of: number, unmeant = 0): Answer {
    const left: Answer["left"][number][] = [...this.#left.values()].slice(0, 30);
    if (unmeant) left.push({ why: "meaning-partly", what: null, count: unmeant });
    return { found: [...this.#best.map(entry => entry.found), ...this.#far], all: { found: this.#found, matches: this.#matches },
      looked: { notes: this.#notes, of }, complete, left,
      next: this.#more ? this.#cursors.save(this.#best[this.#best.length - 1]!.at) : null };
  }
}
