interface Source {
  sourceId: string;
  sequence: number;
  revision: string;
  path: string;
}

export type PassageSource = Readonly<Source>;
export type PassageVersion = Omit<PassageSource, "path">;

export interface VectorSpace {
  readonly fingerprint: string;
  readonly format: "int8" | "float32";
  readonly dimensions: number;
}

export interface PassageVector {
  readonly fingerprint: string;
  readonly values: Int8Array | Float32Array;
}

export interface Passage {
  readonly passageId: string;
  readonly address: string;
  readonly text: string;
  readonly vector?: PassageVector;
}

export type PassageQuery = {
  readonly limit?: number;
  readonly batchSize?: number;
} & (
  | { readonly literal: string; readonly matchCase?: boolean; readonly vector?: PassageVector }
  | { readonly literal?: never; readonly matchCase?: never; readonly vector: PassageVector }
);

export interface PassageHit extends PassageSource {
  readonly passageId: string;
  readonly address: string;
  readonly span?: { readonly from: number; readonly to: number };
  readonly score?: number;
}

export type PassagePage =
  | { readonly state: "stale" }
  | {
    readonly state: "partial" | "complete";
    readonly checked: number;
    readonly matched: number;
    readonly hits: readonly PassageHit[];
  };

interface Row extends Omit<Passage, "vector"> {
  readonly source: Source;
  direction: Direction | undefined;
}

interface Live {
  readonly source: Source;
  readonly rows: Map<string, Row>;
}

interface Match {
  readonly row: Row;
  readonly from: number;
  readonly score: number;
}

function key(value: string) {
  if (typeof value !== "string" || !value || value.length > 8_192) throw new RangeError("Invalid passage key");
  return value;
}

function bounded(value: number, max: number) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new RangeError("Invalid passage search bound");
  return value;
}

class Direction {
  readonly #values: Int8Array | Float32Array;
  readonly #squared: number;

  constructor(space: VectorSpace | undefined, { fingerprint, values }: PassageVector) {
    if (!space || fingerprint !== space.fingerprint || values.length !== space.dimensions) {
      throw new RangeError("Incompatible embedding space");
    }
    if (space.format === "int8" && values instanceof Int8Array) this.#values = new Int8Array(values);
    else if (space.format === "float32" && values instanceof Float32Array) this.#values = new Float32Array(values);
    else throw new RangeError("Incompatible embedding format");
    let squared = 0;
    for (const value of this.#values) squared += value * value;
    if (!Number.isFinite(squared) || !squared) throw new RangeError("Invalid vector norm");
    this.#squared = squared;
  }

  cosine(other: Direction) {
    const a = this.#values;
    const b = other.#values;
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i]! * b[i]!;
    return Math.max(-1, Math.min(1, dot / Math.sqrt(this.#squared * other.#squared)));
  }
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

const OVERFLOW = 4_096;
const LOW_WATER = 256;

class Postings {
  readonly #all = new Set<Row>();
  readonly #embedded = new Set<Row>();
  readonly #lists = new Map<string, Set<Row> | number>();

  add(row: Row) {
    this.#all.add(row);
    if (row.direction) this.#embedded.add(row);
    for (const gram of grams(row.text)) {
      const list = this.#lists.get(gram) ?? new Set<Row>();
      if (typeof list === "number") this.#lists.set(gram, list + 1);
      else {
        list.add(row);
        this.#lists.set(gram, list.size > OVERFLOW ? list.size : list);
      }
    }
  }

  drop(row: Row) {
    this.#all.delete(row);
    this.#embedded.delete(row);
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

  attach(row: Row, direction: Direction) {
    row.direction = direction;
    this.#embedded.add(row);
  }

  #raise(gram: string) {
    const rows = new Set<Row>();
    for (const row of this.#all) if (grams(row.text).has(gram)) rows.add(row);
    this.#lists.set(gram, rows);
    return rows;
  }

  candidates(literal: string, embedded: boolean) {
    let smallest = embedded ? this.#embedded : this.#all, raised = false;
    for (const gram of grams(literal)) {
      const list = this.#lists.get(gram);
      if (list === undefined) return new Set<Row>();
      if (typeof list === "number") {
        if (raised || list > LOW_WATER) continue;
        raised = true;
      }
      const rows = typeof list === "number" ? this.#raise(gram) : list;
      if (rows.size < smallest.size) smallest = rows;
    }
    return smallest;
  }
}

function precedes(left: Match, right: Match) {
  if (left.score !== right.score) return left.score > right.score;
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

interface Scan {
  readonly candidates: Set<Row>;
  readonly current: () => boolean;
  readonly pattern: RegExp | undefined;
  readonly length: number;
  readonly direction: Direction | undefined;
  readonly limit: number;
  readonly batchSize: number;
}

function* scan({ candidates, current, pattern, length, direction, limit, batchSize }: Scan): Generator<PassagePage, void> {
  const top: Match[] = [];
  const iterator = candidates.values();
  let checked = 0;
  let matched = 0;
  while (current()) {
    const end = Math.min(checked + batchSize, candidates.size);
    for (; checked < end; checked++) {
      const row = iterator.next().value!;
      if (direction && !row.direction) continue;
      const from = pattern ? row.text.search(pattern) : 0;
      if (from < 0) continue;
      const score = direction ? direction.cosine(row.direction!) : 0;
      matched++;
      offer(top, { row, from, score }, limit);
    }
    const hits = top.map(({ row, from, score }) => ({
      ...row.source, passageId: row.passageId, address: row.address,
      ...(pattern && { span: { from, to: from + length } }),
      ...(direction && { score }),
    }));
    const done = checked === candidates.size;
    yield { state: done ? "complete" : "partial", checked, matched, hits };
    if (done) return;
  }
  yield { state: "stale" };
}

export class PassageIndex {
  readonly #sources = new Map<string, Live | number>();
  readonly #postings = new Postings();
  readonly #space: VectorSpace | undefined;
  #generation = 0;
  #attachments = 0;

  constructor(space?: VectorSpace) {
    if (space) {
      const { fingerprint, format, dimensions } = space;
      if (format !== "int8" && format !== "float32") throw new RangeError("Invalid embedding format");
      this.#space = { fingerprint: key(fingerprint), format, dimensions: bounded(dimensions, 4_096) };
    }
  }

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
    for (const { passageId, address, text, vector } of passages) {
      if (rows.has(passageId)) throw new RangeError("Duplicate passage");
      if (typeof text !== "string" || text.length > 8_192) throw new RangeError("Invalid passage text");
      const direction = vector === undefined ? undefined : new Direction(this.#space, vector);
      rows.set(key(passageId), { source, passageId, address: key(address), text, direction });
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

  attach(current: PassageVersion, passageId: string, vector: PassageVector) {
    const row = this.#current(current)?.rows.get(passageId);
    if (!row || row.direction) return false;
    this.#postings.attach(row, new Direction(this.#space, vector));
    this.#attachments++;
    return true;
  }

  search({ literal, matchCase, vector, limit = 20, batchSize = 256 }: PassageQuery) {
    if (literal === undefined && vector === undefined) throw new RangeError("Missing passage query");
    let pattern: RegExp | undefined;
    if (literal !== undefined) {
      if (typeof literal !== "string" || !literal || literal.length > 2_000) throw new RangeError("Invalid literal");
      pattern = new RegExp(literal.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"), matchCase ? "" : "i");
    }
    const direction = vector === undefined ? undefined : new Direction(this.#space, vector);
    const generation = this.#generation;
    const attachments = this.#attachments;
    return scan({
      candidates: this.#postings.candidates(literal ?? "", !!direction),
      current: () => generation === this.#generation && (!direction || attachments === this.#attachments),
      pattern, length: literal?.length ?? 0, direction, limit: bounded(limit, 200), batchSize: bounded(batchSize, 256),
    });
  }
}
