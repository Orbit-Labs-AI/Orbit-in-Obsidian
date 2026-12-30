import { jobOf } from "./erase.ts";
import { parents, splitId, type Act, type ActId } from "./act.ts";
import type { Stamp } from "../declare.ts";

export class Seen {
  readonly #runs = new Map<string, number[]>();

  hasWriter(id: string): boolean { return this.#runs.has(id.split(/[.:]/, 1)[0]!); }

  has(id: ActId): boolean {
    const [writer, number] = splitId(id);
    return this.covers(writer, number, number);
  }

  covers(writer: string, from: number, to: number): boolean {
    const runs = this.#runs.get(writer);
    if (!runs) return false;
    for (let i = runs.length - 2; i >= 0; i -= 2) if (runs[i]! <= from) return runs[i + 1]! >= to;
    return false;
  }

  add(writer: string, from: number, to = from): void {
    const runs = this.#runs.get(writer);
    if (!runs) return void this.#runs.set(writer, [from, to]);
    if (runs.at(-1) === from - 1) return void (runs[runs.length - 1] = to);
    const kept: number[] = [];
    for (let i = 0; i < runs.length; i += 2) {
      const a = runs[i]!, b = runs[i + 1]!;
      if (b < from - 1 || a > to + 1) kept.push(a, b);
      else { from = Math.min(from, a); to = Math.max(to, b); }
    }
    let at = 0;
    while (at < kept.length && kept[at]! < from) at += 2;
    kept.splice(at, 0, from, to);
    this.#runs.set(writer, kept);
  }

  *runs(): Iterable<[writer: string, from: number, to: number]> {
    for (const [writer, runs] of this.#runs) for (let i = 0; i < runs.length; i += 2) yield [writer, runs[i]!, runs[i + 1]!];
  }

  common(other: Seen): Seen {
    const both = new Seen();
    for (const [writer, mine] of this.#runs) {
      const theirs = other.#runs.get(writer) ?? [];
      for (let i = 0, j = 0; i < mine.length && j < theirs.length;) {
        const from = Math.max(mine[i]!, theirs[j]!), to = Math.min(mine[i + 1]!, theirs[j + 1]!);
        if (from <= to) both.add(writer, from, to);
        if (mine[i + 1]! < theirs[j + 1]!) i += 2; else j += 2;
      }
    }
    return both;
  }

  within(other: Seen): boolean {
    for (const [writer, from, to] of this.runs()) if (!other.covers(writer, from, to)) return false;
    return true;
  }

  gaps(): string[] {
    const gaps: string[] = [];
    for (const [writer, runs] of this.#runs) {
      let next = 1;
      for (let i = 0; i < runs.length; i += 2) {
        if (runs[i]! > next) gaps.push(`${writer}:${next}-${runs[i]! - 1}`);
        next = runs[i + 1]! + 1;
      }
    }
    return gaps;
  }

  toString(): string {
    return [...this.#runs].map(([writer, runs]) => {
      const parts: string[] = [];
      for (let i = 0; i < runs.length; i += 2) parts.push(`${runs[i]}-${runs[i + 1]}`);
      return `${writer}:${parts.join(",")}`;
    }).join(";");
  }

  static from(text: string): Seen {
    const seen = new Seen(), byWriter = new Map<string, [number, number][]>();
    for (const entry of text ? text.split(";") : []) {
      const colon = entry.indexOf(":");
      if (colon <= 0) continue;
      const writer = entry.slice(0, colon), runs: [number, number][] = [];
      let ok = true;
      for (const part of entry.slice(colon + 1).split(",")) {
        const match = /^(\d+)-(\d+)$/.exec(part);
        const from = match ? Number(match[1]) : NaN, to = match ? Number(match[2]) : NaN;
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || from > to) { ok = false; break; }
        runs.push([from, to]);
      }
      if (ok) byWriter.set(writer, [...byWriter.get(writer) ?? [], ...runs]);
    }
    for (const [writer, runs] of byWriter) {
      runs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const merged: number[] = [];
      for (const [from, to] of runs) {
        if (merged.length && from <= merged[merged.length - 1]! + 1) merged[merged.length - 1] = Math.max(merged[merged.length - 1]!, to);
        else merged.push(from, to);
      }
      seen.#runs.set(writer, merged);
    }
    return seen;
  }

  static valid(text: string): boolean {
    return text === "" || text.split(";").every(entry => {
      const colon = entry.indexOf(":");
      if (colon <= 0) return false;
      return entry.slice(colon + 1).split(",").every(part => {
        const match = /^(\d+)-(\d+)$/.exec(part);
        if (!match) return false;
        const from = Number(match[1]), to = Number(match[2]);
        return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from > 0 && from <= to;
      });
    });
  }
}

export const created = (a: Pick<Stamp, "act" | "n">, b: Pick<Stamp, "act" | "n">): number => a.n - b.n || (a.act < b.act ? -1 : a.act === b.act ? 0 : 1);
export const stampOf = ({ act, n, at, by, device }: Act, proof?: { readonly key?: string | undefined; readonly group?: string | undefined }): Stamp => ({
  act, n, at, by, device,
  ...(proof?.key ? { key: proof.key } : proof?.group ? { group: proof.group } : undefined),
});
export interface Receipt { act: ActId; sum: string; out: unknown; jobs: [string, ActId][] }
export interface Ready { act: Act; past: boolean; twin: boolean }

export class Order {
  readonly #stampFor: (act: Act) => Stamp;
  constructor(stampFor: (act: Act) => Stamp = stampOf) { this.#stampFor = stampFor; }
  readonly erasedPrivate = new Map<string, Set<ActId>>();
  readonly erasedShared = new Map<string, Set<ActId>>();
  readonly erasedDigests = new Map<ActId, string>();
  readonly withheld = new Map<ActId, Set<string>>();
  erasedScope = (mine: boolean): Map<string, Set<ActId>> => mine ? this.erasedPrivate : this.erasedShared;
  hasErased = (): boolean => this.erasedPrivate.size > 0 || this.erasedShared.size > 0;
  isErased = (key: string, mine?: boolean): boolean => mine === undefined
    ? this.erasedPrivate.has(key) || this.erasedShared.has(key)
    : this.erasedScope(mine).has(key);
  erasedBy = (key: string, id: ActId, mine: boolean): boolean => this.erasedScope(mine).get(key)?.has(id) === true;
  markErased = (key: string, id: ActId, mine: boolean): boolean => {
    const map = this.erasedScope(mine), existing = map.get(key);
    if (existing) { existing.add(id); return false; }
    map.set(key, new Set([id]));
    return true;
  };
  seen = new Seen();
  personal = new Seen();
  privateIds = new Set<string>();
  readonly skipped = new Set<ActId>();
  readonly waiting = new Map<ActId, Set<ActId>>();
  readonly blocked = new Map<ActId, [Act, boolean]>();
  readonly keys = new Map<string, Receipt>();
  readonly reused = new Map<ActId, Receipt>();
  readonly names = new Map<ActId, ActId>();
  readonly first = new Map<ActId, Stamp>();
  name = (id: ActId): ActId => this.names.get(id) ?? id;
  stamp = (stamp: Stamp): Stamp => {
    const first = this.first.get(this.name(stamp.act));
    if (!first) return stamp;
    if (first.act === stamp.act && !first.key && (stamp.key || (!first.group && stamp.group))) {
      const enriched: Stamp = { ...first, ...(stamp.key ? { key: stamp.key } : stamp.group ? { group: stamp.group } : undefined) };
      this.first.set(this.name(stamp.act), enriched);
      return enriched;
    }
    return first;
  };
  absent = (id: ActId): boolean => !this.seen.has(id) && !this.skipped.has(id);

  compare = (a: Stamp | Act, b: Stamp | Act): number => this.privateIds.size && Number(this.personal.has(a.act)) - Number(this.personal.has(b.act)) || created(a, b);

  notePrivate(act: Act): void {
    this.personal.add(...splitId(act.act));
    if (act.after) this.personal.add(...splitId(act.after));
    for (const change of act.do) this.privateIds.add(change.id);
  }

  remember(key: string, receipt: Receipt): void {
    this.keys.set(key, receipt);
    if (!receipt.sum) for (const [, root] of receipt.jobs) this.reused.set(root, receipt);
  }

  #request(act: Act): boolean {
    if (!act.req) return false;
    const job = jobOf(act, this.name);
    const had = this.keys.get(act.req) ?? { act: act.act, sum: act.sum!, out: act.out, jobs: [] };
    const twin = had.jobs.find(([work]) => job === work)?.[1], root = twin ?? act.act;
    if (twin) this.names.set(act.act, root); else had.jobs.push([job, root]);
    const next = this.#stampFor(act), prev = this.first.get(root);
    if (!twin || !prev || this.compare(act, prev) < 0 || (prev.act === act.act && !prev.key && (next.key || (!prev.group && next.group)))) this.first.set(root, next);
    if (had.sum !== act.sum) { had.sum = had.act = ""; had.out = null; }
    else if (had.act && this.compare(act, this.first.get(this.name(had.act))!) <= 0) { had.act = act.act; had.out = act.out; }
    this.remember(act.req, had);
    return !!twin;
  }

  take(act: Act, past = false, mark?: (act: Act, needs: string[]) => void): Ready[] {
    if (this.seen.has(act.act) || this.blocked.has(act.act)) return [];
    const need = act.do.flatMap(parents).filter(this.absent);
    if (need.length) {
      this.blocked.set(act.act, [act, past]);
      for (const id of need) this.waiting.set(id, (this.waiting.get(id) ?? new Set()).add(act.act));
      mark?.(act, need);
      return [];
    }
    const ready: Ready[] = [], queue: [Act, boolean][] = [[act, past]];
    for (const [line, old] of queue) {
      this.seen.add(...splitId(line.act));
      ready.push({ act: line, past: old, twin: this.#request(line) });
      for (const id of [line.act, ...line.skips ?? []]) {
        if (id !== line.act) this.skipped.add(id);
        for (const key of this.waiting.get(id) ?? []) {
          const next = this.blocked.get(key);
          if (!next || next[0].do.some(c => parents(c).some(this.absent))) continue;
          this.blocked.delete(key);
          mark?.(next[0], []);
          queue.push(next);
        }
        this.waiting.delete(id);
      }
    }
    return ready;
  }

  /** Takes in an act whose place is known already and tells whether it repeats an earlier request. */
  admit(act: Act): boolean {
    this.seen.add(...splitId(act.act));
    return this.#request(act);
  }
  forget(): void {
    this.keys.clear();
    this.reused.clear();
    this.names.clear();
    this.first.clear();
  }

  repair(acts: Iterable<Act>, prefer?: (act: Act) => boolean | number): void {
    this.forget();
    for (const act of this.replay(acts, prefer)) this.#request(act);
  }

  *replay(acts: Iterable<Act>, prefer?: (act: Act) => boolean | number): Iterable<Act> {
    const rank = (act: Act): number => {
      if (!prefer) return 1;
      const value = prefer(act);
      return typeof value === "number" ? value : value ? 1 : 0;
    };
    const lines = new Map<ActId, { act: Act; ok: number }>(), wait = new Map<ActId, number>(), after = new Map<ActId, ActId[]>(), ready: ActId[] = [];
    for (const act of acts) if (this.seen.has(act.act)) {
      const root = this.name(act.act), prev = lines.get(root), ok = rank(act);
      if (!prev || ok > prev.ok || ok === prev.ok && act.do.length > prev.act.do.length) lines.set(root, { act, ok });
    }
    for (const [id, { act }] of lines) {
      const need = new Set(act.do.flatMap(parents).map(this.name).filter(key => lines.has(key) && key !== id));
      if (!need.size) ready.push(id); else wait.set(id, need.size);
      for (const key of need) { if (!after.has(key)) after.set(key, []); after.get(key)!.push(id); }
    }
    for (const id of ready) {
      yield lines.get(id)!.act;
      for (const key of after.get(id) ?? []) {
        const left = wait.get(key)! - 1;
        if (left) wait.set(key, left); else ready.push(key);
      }
    }
    if (ready.length !== lines.size) throw new Error("cyclic act dependencies");
  }
}
