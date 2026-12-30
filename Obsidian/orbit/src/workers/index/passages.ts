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
  readonly vector?: PassageVector;
}

export interface PassageQuery {
  readonly vector: PassageVector;
  readonly limit?: number;
  readonly batchSize?: number;
  readonly include?: (sourceId: string, passageId: string) => boolean;
}

export interface PassageHit extends PassageSource {
  readonly passageId: string;
  readonly address: string;
  readonly score: number;
}

export type PassagePage =
  | { readonly state: "stale" }
  | {
    readonly state: "partial" | "complete";
    readonly checked: number;
    readonly matched: number;
    /** The average score of all that matched: only against it one can say what is near. */
    readonly mean: number;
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

  constructor(space: VectorSpace, { fingerprint, values }: PassageVector) {
    if (fingerprint !== space.fingerprint || values.length !== space.dimensions) {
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

  addTo(sum: Float64Array) {
    for (let i = 0; i < this.#values.length; i++) sum[i]! += this.#values[i]!;
  }

  cosine(other: Direction) {
    const a = this.#values;
    const b = other.#values;
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i]! * b[i]!;
    return Math.max(-1, Math.min(1, dot / Math.sqrt(this.#squared * other.#squared)));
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
  readonly include: PassageQuery["include"];
  readonly direction: Direction;
  readonly limit: number;
  readonly batchSize: number;
}

function* scan({ candidates, current, include, direction, limit, batchSize }: Scan): Generator<PassagePage, void> {
  const top: Match[] = [];
  const iterator = candidates.values();
  let checked = 0;
  let matched = 0, sum = 0;
  while (current()) {
    const end = Math.min(checked + batchSize, candidates.size);
    for (; checked < end; checked++) {
      const row = iterator.next().value!;
      if (include && !include(row.source.sourceId, row.passageId)) continue;
      const score = direction.cosine(row.direction!);
      matched++;
      sum += score;
      offer(top, { row, score }, limit);
    }
    const hits = top.map(({ row, score }) => ({
      ...row.source, passageId: row.passageId, address: row.address, score,
    }));
    const done = checked === candidates.size;
    yield { state: done ? "complete" : "partial", checked, matched, mean: matched && sum / matched, hits };
    if (done) return;
  }
  yield { state: "stale" };
}

export class PassageIndex {
  readonly #sources = new Map<string, Live | number>();
  readonly #vectors = new Set<Row>();
  readonly #space: VectorSpace;
  #generation = 0;

  constructor(space: VectorSpace) {
    const { fingerprint, format, dimensions } = space;
    if (format !== "int8" && format !== "float32") throw new RangeError("Invalid embedding format");
    this.#space = { fingerprint: key(fingerprint), format, dimensions: bounded(dimensions, 4_096) };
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
      for (const row of previous.rows.values()) this.#vectors.delete(row);
    }
    this.#sources.set(sourceId, next);
    if (typeof next !== "number") {
      for (const row of next.rows.values()) if (row.direction) this.#vectors.add(row);
    }
    this.#generation++;
  }

  replace({ sourceId, sequence, revision, path }: PassageSource, passages: readonly Passage[]) {
    if (!this.#newer(sourceId, sequence)) return false;
    if (passages.length > 4_096) throw new RangeError("Too many passages in one source");
    const source = { sourceId, sequence, revision: key(revision), path: key(path) };
    const rows = new Map<string, Row>();
    for (const { passageId, address, vector } of passages) {
      if (rows.has(passageId)) throw new RangeError("Duplicate passage");
      const direction = vector === undefined ? undefined : new Direction(this.#space, vector);
      rows.set(key(passageId), { source, passageId, address: key(address), direction });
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
    row.direction = new Direction(this.#space, vector);
    this.#vectors.add(row);
    this.#generation++;
    return true;
  }

  /** The mean of the vectors of a source, to look for what is near it. */
  vectorOf(sourceId: string): PassageVector | undefined {
    const live = this.#sources.get(sourceId);
    if (!live || typeof live === "number" || this.#space.format !== "int8") return;
    const sum = new Float64Array(this.#space.dimensions);
    let many = 0;
    for (const row of live.rows.values()) {
      if (!row.direction) continue;
      row.direction.addTo(sum);
      many++;
    }
    if (!many) return;
    const values = new Int8Array(sum.length);
    for (let i = 0; i < sum.length; i++) values[i] = Math.max(-128, Math.min(127, Math.round(sum[i]! / many)));
    return { fingerprint: this.#space.fingerprint, values };
  }

  search({ include, vector, limit = 20, batchSize = 256 }: PassageQuery) {
    const generation = this.#generation;
    return scan({
      candidates: this.#vectors,
      current: () => generation === this.#generation,
      direction: new Direction(this.#space, vector),
      include, limit: bounded(limit, 200), batchSize: bounded(batchSize, 256),
    });
  }
}
