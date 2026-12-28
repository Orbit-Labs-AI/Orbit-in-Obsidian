interface Source {
  sourceId: string;
  sequence: number;
  revision: string;
  path: string;
}

export type PassageSource = Readonly<Source>;
export type PassageVersion = Omit<PassageSource, "path">;

export interface Passage {
  readonly passageId: string;
  readonly address: string;
  readonly text: string;
}

export interface PassageQuery {
  readonly literal: string;
  readonly matchCase?: boolean;
  readonly limit?: number;
  readonly batchSize?: number;
}

export interface PassageHit extends PassageSource {
  readonly passageId: string;
  readonly address: string;
  readonly span: { readonly from: number; readonly to: number };
}

export type PassagePage =
  | { readonly state: "stale" }
  | {
    readonly state: "partial" | "complete";
    readonly checked: number;
    readonly matched: number;
    readonly hits: readonly PassageHit[];
  };

interface Row extends Passage {
  readonly source: Source;
}

interface Live {
  readonly source: Source;
  readonly rows: Map<string, Row>;
}

interface Match {
  readonly row: Row;
  readonly from: number;
}

function key(value: string) {
  if (typeof value !== "string" || !value || value.length > 8_192) throw new RangeError("Invalid passage key");
  return value;
}

function bounded(value: number, max: number) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new RangeError("Invalid passage search bound");
  return value;
}

function grams(text: string) {
  const keys = new Set<string>();
  for (const run of text.match(/[a-zA-Z0-9_]+|[\u3400-\u9fff]+/g) ?? []) {
    if (run.charCodeAt(0) >= 0x3400) {
      for (let i = 0; i < run.length; i++) {
        keys.add(run[i]!);
        if (i) keys.add(run.slice(i - 1, i + 1));
      }
    } else {
      const lower = run.toLowerCase();
      for (let i = 3; i <= lower.length; i++) keys.add(lower.slice(i - 3, i));
    }
  }
  return keys;
}

class Postings {
  readonly #all = new Set<Row>();
  readonly #lists = new Map<string, Set<Row> | number>();

  add(row: Row) {
    this.#all.add(row);
    for (const gram of grams(row.text)) {
      const list = this.#lists.get(gram) ?? new Set<Row>();
      if (typeof list === "number") this.#lists.set(gram, list + 1);
      else {
        list.add(row);
        this.#lists.set(gram, list.size > 4_096 ? list.size : list);
      }
    }
  }

  drop(row: Row) {
    this.#all.delete(row);
    for (const gram of grams(row.text)) {
      const list = this.#lists.get(gram)!;
      if (typeof list === "number") {
        if (list > 1) this.#lists.set(gram, list - 1);
        else this.#lists.delete(gram);
      } else {
        list.delete(row);
        if (!list.size) this.#lists.delete(gram);
      }
    }
  }

  candidates(literal: string) {
    let smallest = this.#all;
    for (const gram of grams(literal)) {
      const list = this.#lists.get(gram);
      if (list === undefined) return new Set<Row>();
      if (typeof list !== "number" && list.size < smallest.size) smallest = list;
    }
    return smallest;
  }
}

function precedes(left: Match, right: Match) {
  const a = left.row;
  const b = right.row;
  return a.source.sourceId === b.source.sourceId
    ? a.passageId < b.passageId
    : a.source.sourceId < b.source.sourceId;
}

function offer(top: Match[], match: Match, limit: number) {
  if (top.length === limit && !precedes(match, top[limit - 1]!)) return;
  let position = top.length;
  while (position && precedes(match, top[position - 1]!)) position--;
  top.splice(position, 0, match);
  if (top.length > limit) top.pop();
}

export class PassageIndex {
  readonly #sources = new Map<string, Live | number>();
  readonly #postings = new Postings();
  #generation = 0;

  #current(version: PassageVersion) {
    const live = this.#sources.get(version.sourceId);
    if (live && typeof live !== "number"
      && live.source.sequence === version.sequence && live.source.revision === version.revision) return live;
  }

  #newer(sourceId: string, sequence: number) {
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new RangeError("Invalid source sequence");
    const previous = this.#sources.get(key(sourceId));
    return sequence > (typeof previous === "number" ? previous : previous?.source.sequence ?? -1);
  }

  #publish(sourceId: string, next: Live | number) {
    const previous = this.#sources.get(sourceId);
    if (previous && typeof previous !== "number") {
      for (const row of previous.rows.values()) this.#postings.drop(row);
    }
    this.#sources.set(sourceId, next);
    if (typeof next !== "number") {
      for (const row of next.rows.values()) this.#postings.add(row);
    }
    this.#generation++;
  }

  replace({ sourceId, sequence, revision, path }: PassageSource, passages: readonly Passage[]) {
    if (!this.#newer(sourceId, sequence)) return false;
    if (passages.length > 4_096) throw new RangeError("Too many passages in one source");
    const source = { sourceId, sequence, revision: key(revision), path: key(path) };
    const rows = new Map<string, Row>();
    for (const { passageId, address, text } of passages) {
      if (rows.has(passageId)) throw new RangeError("Duplicate passage");
      if (typeof text !== "string" || text.length > 8_192) throw new RangeError("Invalid passage text");
      rows.set(key(passageId), { source, passageId, address: key(address), text });
    }
    this.#publish(sourceId, { source, rows });
    return true;
  }

  remove(sourceId: string, sequence: number) {
    if (!this.#newer(sourceId, sequence)) return false;
    this.#publish(sourceId, sequence);
    return true;
  }

  rename(current: PassageVersion, nextSequence: number, path: string) {
    const live = this.#current(current);
    if (!live || !this.#newer(current.sourceId, nextSequence)) return false;
    live.source.path = key(path);
    live.source.sequence = nextSequence;
    this.#generation++;
    return true;
  }

  search({ literal, matchCase, limit = 20, batchSize = 256 }: PassageQuery) {
    if (typeof literal !== "string" || !literal || literal.length > 2_000) throw new RangeError("Invalid literal");
    const pattern = new RegExp(literal.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"), matchCase ? "" : "i");
    return this.#scan(this.#generation, this.#postings.candidates(literal), pattern, literal.length,
      bounded(limit, 200), bounded(batchSize, 256));
  }

  *#scan(generation: number, candidates: Set<Row>, pattern: RegExp, length: number,
    limit: number, batchSize: number): Generator<PassagePage, void> {
    const top: Match[] = [];
    let checked = 0;
    let matched = 0;
    const hits = (): PassageHit[] => top.map(({ row, from }) => ({
      ...row.source, passageId: row.passageId, address: row.address, span: { from, to: from + length },
    }));
    if (generation !== this.#generation) {
      yield { state: "stale" };
      return;
    }
    for (const row of candidates) {
      const from = row.text.search(pattern);
      if (from !== -1) {
        matched++;
        offer(top, { row, from }, limit);
      }
      if (++checked % batchSize === 0 && checked < candidates.size) {
        yield { state: "partial", checked, matched, hits: hits() };
        if (generation !== this.#generation) {
          yield { state: "stale" };
          return;
        }
      }
    }
    yield { state: "complete", checked, matched, hits: hits() };
  }
}
