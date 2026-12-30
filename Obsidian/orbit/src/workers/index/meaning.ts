import type { FromIndex, Sheet, Span, ToIndex, Wanted } from "../../shared/search/types.ts";
import { piecesOf, type Piece } from "./cut.ts";
import { PassageIndex, type PassagePage } from "./passages.ts";
import type { VectorKind, VectorStore } from "./vector-store.ts";

/** How near a note or an item is to the question, from 0 for the average of all to 1 for the nearest, and where. */
export interface Near { readonly nearness: number; readonly spans: readonly Span[] }
/** Notes go by their path; no path begins like this. */
export const itemId = (key: string) => "\0" + key;
interface Doc { readonly kind: VectorKind; readonly pieces: readonly Piece[]; readonly sequence: number; readonly makes: boolean; readonly counts: boolean; left: number }
interface Home {
  readonly store: VectorStore;
  /** The title and the text of a note or an item, as long as they are held. */
  read(id: string): { readonly title: string; readonly sheet: Pick<Sheet, "text" | "blocks"> } | undefined;
  whose(id: string): Wanted["of"];
  now(): number;
  send(message: FromIndex): void;
  wake(): void;
}

const AT_ONCE = 200, MOST_NEAR = 40, FLOOR = 0.45, SPREAD = 0.1, NEAR = 0.5;

export class Meaning {
  readonly #home: Home;
  readonly #docs = new Map<string, Doc>();
  readonly #holders = new Map<string, Set<string>>();
  readonly #fresh = new Map<string, { readonly kind: VectorKind; readonly makes: boolean; readonly counts: boolean }>();
  readonly #unknown = new Set<string>();
  readonly #hungry = new Set<string>();
  readonly #known = new Set<string>();
  readonly #underWay = new Set<string>();
  readonly #refused = new Set<string>();
  #by: { readonly fingerprint: string; readonly most: number } | null = null;
  #index: PassageIndex | undefined;
  #size = 0;
  #turn: Promise<unknown> = Promise.resolve();
  #busy = 0;
  #round = 0;
  #sequence = 0;
  #asked: Extract<ToIndex, { do: "lacking" }> | undefined;
  #changed = false;
  #unkept = false;
  #isUnlike = false;

  constructor(home: Home) { this.#home = home; }

  get isOn() { return !!this.#by; }
  /** Whether something is still being looked up, so that a question would miss what is there already. */
  get isLookingUp() { return this.#busy > 0 || this.#unknown.size > 0; }
  get ready() {
    let ready = 0;
    if (!this.#isUnlike) for (const doc of this.#docs.values()) if (doc.kind === "notes" && doc.counts && !doc.left) ready++;
    return ready;
  }

  /** What touches the disk goes one after another. An answer that comes after the vectors were switched off or changed is nobody's any more. */
  #soon<T>(work: () => Promise<T>, then: (value: T) => void): void {
    const round = this.#round;
    this.#busy++;
    this.#turn = this.#turn.then(async () => {
      try {
        if (round !== this.#round) return;
        const value = await work();
        if (round === this.#round) then(value);
      } catch {
        if (round === this.#round) this.#stop("disk");
      } finally {
        this.#busy--;
        this.#home.wake();
      }
    });
  }
  #stop(why: "disk" | "unlike") {
    this.#asked = undefined;
    if (why === "unlike") this.#isUnlike = true;
    if (!this.#unkept) this.#home.send({ is: "unkept", why });
    this.#unkept = true;
  }

  switch({ home, by, forget }: Extract<ToIndex, { do: "meaning" }>, ids: Iterable<string>, counted: (id: string) => boolean = () => true) {
    if (by && by.fingerprint === this.#by?.fingerprint && by.most === this.#by.most) return;
    this.#round++;
    this.#by = by;
    this.#index = undefined;
    this.#asked = undefined;
    this.#changed = !!by;
    this.#unkept = this.#isUnlike = false;
    for (const all of [this.#docs, this.#holders, this.#fresh, this.#unknown, this.#hungry, this.#known, this.#underWay, this.#refused]) all.clear();
    if (by) {
      this.#soon(() => this.#home.store.open(home, by.fingerprint), () => undefined);
      for (const id of ids) this.offer(id, "notes", true, counted(id));
    } else if (forget) this.#soon(() => this.#home.store.forget(home), () => undefined);
  }

  /** There is a new or changed text; it is cut when nobody waits for an answer. */
  offer(id: string, kind: VectorKind, makes: boolean, counts = true) {
    if (!this.#by) return;
    this.drop(id);
    this.#fresh.set(id, { kind, makes, counts });
  }

  drop(id: string) {
    this.#fresh.delete(id);
    const doc = this.#docs.get(id);
    if (!doc) return;
    this.#docs.delete(id);
    this.#hungry.delete(id);
    this.#index?.remove(id, ++this.#sequence);
    for (const { digest } of doc.pieces) {
      const holders = this.#holders.get(digest);
      holders?.delete(id);
      if (holders && !holders.size) for (const all of [this.#holders, this.#unknown, this.#known]) all.delete(digest);
    }
    this.#changed = true;
  }

  #register(id: string, doc: Doc) {
    this.#index?.replace({ sourceId: id, sequence: doc.sequence, revision: String(doc.sequence), path: id },
      doc.pieces.map(({ from, to }, at) => ({ passageId: String(at), address: `${from}:${to}` })));
  }
  #cut(id: string, { kind, makes, counts }: { readonly kind: VectorKind; readonly makes: boolean; readonly counts: boolean }) {
    const text = this.#home.read(id);
    if (!text) return;
    const pieces = [...piecesOf(text.title, text.sheet, this.#by!.most)].map(({ digest, from, to }) => ({ digest, from, to }));
    const doc: Doc = { kind, makes, counts, pieces, sequence: ++this.#sequence, left: pieces.length };
    this.#docs.set(id, doc);
    this.#changed = true;
    this.#register(id, doc);
    for (const { digest } of pieces) {
      const holders = this.#holders.get(digest);
      if (holders) holders.add(id); else this.#holders.set(digest, new Set([id]));
      this.#unknown.add(digest);
    }
  }

  /** Some work, until `end`. True: there is more at once. */
  step(end: number): boolean {
    if (!this.#by) return false;
    for (const [id, how] of this.#fresh) {
      if (this.#home.now() >= end) return true;
      this.#fresh.delete(id);
      this.#cut(id, how);
    }
    if (this.#busy) return false;
    if (this.#unknown.size) this.#lookUp();
    else if (this.#asked) this.#compose(this.#asked);
    return false;
  }

  #lookUp() {
    const digests: string[] = [];
    for (const digest of this.#unknown) {
      this.#unknown.delete(digest);
      digests.push(digest);
      if (digests.length === AT_ONCE) break;
    }
    this.#soon(() => this.#home.store.get(digests), found => {
      for (const [i, digest] of digests.entries()) {
        const vector = found[i];
        if (vector) this.#attach(digest, vector);
        else if (this.#refused.has(digest)) this.#settle(digest);
        else for (const id of this.#holders.get(digest) ?? []) if (this.#docs.get(id)!.makes) this.#hungry.add(id);
      }
    });
  }

  #settle(digest: string) {
    for (const id of this.#holders.get(digest) ?? []) {
      const doc = this.#docs.get(id)!;
      doc.left -= doc.pieces.filter(piece => piece.digest === digest).length;
      if (!doc.left) this.#hungry.delete(id);
    }
  }
  #attach(digest: string, values: Int8Array) {
    const { fingerprint } = this.#by!;
    if (!this.#index) {
      this.#size = values.length;
      this.#index = new PassageIndex({ fingerprint, format: "int8", dimensions: values.length });
      for (const [id, doc] of this.#docs) this.#register(id, doc);
    }
    // Another model answers under the same name. Its vectors can't be compared with those before, and asking once more would bring the same.
    if (values.length !== this.#size) return this.#stop("unlike");
    this.#known.add(digest);
    for (const id of this.#holders.get(digest) ?? []) {
      const doc = this.#docs.get(id)!;
      for (const [at, piece] of doc.pieces.entries()) if (piece.digest === digest
        && this.#index.attach({ sourceId: id, sequence: doc.sequence, revision: String(doc.sequence) }, String(at), { fingerprint, values })) doc.left--;
      if (!doc.left) this.#hungry.delete(id);
    }
  }

  ask(message: Extract<ToIndex, { do: "lacking" }>) { if (this.#by && !this.#unkept) this.#asked = message; }

  #compose({ most, characters }: Extract<ToIndex, { do: "lacking" }>) {
    const passages: Wanted[] = [], taken = new Set<string>();
    let size = 0;
    for (const id of this.#hungry) {
      const text = this.#home.read(id);
      if (!text) { this.#hungry.delete(id); continue; }
      const doc = this.#docs.get(id)!, lacks = new Set(doc.pieces.map(({ digest }) => digest));
      for (const { digest, words } of piecesOf(text.title, text.sheet, this.#by!.most)) {
        if (!lacks.has(digest) || taken.has(digest) || this.#underWay.has(digest) || this.#refused.has(digest) || this.#known.has(digest)) continue;
        if (passages.length && (passages.length === most || size + words.length > characters)) break;
        passages.push({ digest, of: this.#home.whose(id), words });
        taken.add(digest);
        size += words.length;
      }
      if (passages.length === most || size >= characters) break;
    }
    if (!passages.length) return;
    this.#asked = undefined;
    for (const digest of taken) this.#underWay.add(digest);
    this.#home.send({ is: "passages", passages });
  }

  made({ made, refused }: Extract<ToIndex, { do: "vectors" }>) {
    if (!this.#by) return;
    this.#underWay.clear();
    for (const digest of refused) { this.#refused.add(digest); this.#settle(digest); }
    const rows: Record<VectorKind, (readonly [string, Int8Array])[]> = { notes: [], items: [] };
    for (const row of made) {
      const holders = [...this.#holders.get(row[0]) ?? []];
      if (!holders.length) continue;
      rows[holders.some(id => this.#docs.get(id)!.kind === "notes") ? "notes" : "items"].push(row);
      this.#attach(...row);
    }
    for (const kind of ["notes", "items"] as const) if (rows[kind].length) this.#soon(() => this.#home.store.put(kind, rows[kind]), () => undefined);
  }

  /** Once every text of this kind has been read, the vectors of all others go from the disk, those of a folder that was closed among them. */
  sweep(kind: VectorKind, ids?: ReadonlySet<string>): boolean {
    if (!this.#by) return true;
    if (this.#fresh.size || this.isLookingUp) return false;
    if (kind === "notes" && !this.#changed) return true;
    const digests = new Set<string>();
    for (const [id, doc] of this.#docs) if (doc.kind === kind && (!ids || ids.has(id))) for (const { digest } of doc.pieces) digests.add(digest);
    if (kind === "notes") this.#changed = false;
    this.#soon(() => this.#home.store.keep(kind, digests), () => undefined);
    return true;
  }

  /** What is nearest to the vectors of a note or an item, among those that `fits` lets through. */
  *nearTo(id: string, fits: (id: string) => boolean): Generator<void, ReadonlyMap<string, Near>> {
    const vector = this.#index?.vectorOf(id);
    if (!vector || !(vector.values instanceof Int8Array)) return new Map();
    return yield* this.near(vector.values, fits);
  }

  /** What is nearest to a question among those that `fits` lets through. */
  *near(sense: Int8Array, fits: (id: string) => boolean): Generator<void, ReadonlyMap<string, Near>> {
    const near = new Map<string, { nearness: number; spans: Span[] }>();
    if (!this.#index || !this.#by) return near;
    if (sense.length !== this.#size) { this.#stop("unlike"); return near; }
    const { fingerprint } = this.#by, asked = new Map<string, boolean>();
    const include = (id: string) => { let fit = asked.get(id); if (fit === undefined) asked.set(id, fit = fits(id)); return fit; };
    let page: Exclude<PassagePage, { state: "stale" }> | undefined;
    for (let turn = 1; !page || page.state !== "complete"; turn++) for (const next of this.#index.search({ include, vector: { fingerprint, values: sense }, limit: 200 })) {
      if (next.state === "stale") { page = undefined; break; }
      page = next;
      // New vectors that come in between make a scan begin again; after three times it goes through at one stretch.
      if (turn < 4) yield;
    }
    const best = page.hits[0]?.score ?? 0;
    if (best < FLOOR) return near;
    const spread = Math.max(best - page.mean, SPREAD);
    for (const { sourceId, address, score } of page.hits) {
      if (score < FLOOR) break;
      const nearness = page.matched < 4 || (best >= 0.85 && best - page.mean < SPREAD) ? score / best : (score - page.mean) / spread;
      const from = Number(address.slice(0, address.indexOf(":")));
      if (nearness < NEAR) break;
      const had = near.get(sourceId);
      if (had) had.spans.push({ from, to: from });
      else if (near.size < MOST_NEAR) near.set(sourceId, { nearness, spans: [{ from, to: from }] });
    }
    return near;
  }
}
