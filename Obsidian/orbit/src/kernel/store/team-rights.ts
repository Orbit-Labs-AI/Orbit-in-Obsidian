import { canonical, parents, type Act, type ActId, type Change } from "./act.ts";
import type { AnyCollection } from "./record.ts";
import { Order, stampOf } from "./seen.ts";
import { Table, type Recovery } from "./table.ts";
import type { Stamp } from "../declare.ts";
import { sha256 } from "../sha256.ts";
import { slot } from "../slot.ts";

export interface TeamWrite {
  readonly role: NonNullable<AnyCollection["teamRight"]>;
  readonly wrote: Stamp;
  readonly signedBy: string | null;
  readonly local: boolean;
  readonly operation: string;
  readonly via: string;
  readonly teamApproval: boolean;
  readonly change: Change;
  /** Digest of this change and of who wrote it when: a second act under a used ID has another one. */
  readonly sum: string;
  /** The record as the accepted acts before this one left it. */
  readonly previous?: unknown;
  readonly concurrentHere?: readonly TeamWrite[];
}
export type JudgeWrite = (write: TeamWrite) => boolean;
/** `counts`: accepted. `known`: it stands for its author, whether she might do it or not. */
export interface TeamAct { readonly key: string | null; readonly device: string; readonly person: string; readonly sum: string; readonly personal: boolean; readonly known: boolean; readonly counts: boolean }

interface Node {
  readonly act: Act;
  readonly write: TeamWrite;
  readonly own: boolean;
  readonly twice: boolean;
  known: boolean;
  accepted: boolean;
  waits: boolean;
  past: ReadonlySet<Node>;
}
type History = Map<ActId, Node[]>;
interface Shelf {
  readonly of: AnyCollection;
  readonly table: Table;
  readonly records: Map<string, History>;
  readonly folded: Map<string, readonly Node[]>;
  readonly waiting: Map<string, readonly Act[]>;
  open: boolean;
}

export interface Review {
  reconsider(): void;
  refused(): readonly TeamWrite[];
  /** Whether another change of the very same act counts; the act of somebody else under the same ID says nothing. */
  accepted(of: string, id: string, write: TeamWrite): boolean;
  /** The accepted acts of a record, each after all that it had seen. No clock has a part in it. */
  inOrder(of: string, id: string): readonly ActId[];
  sumsOf(wrote: Stamp): string[];
  acts(): readonly TeamAct[];
}

export const personalRow = ({ role, change }: Pick<TeamWrite, "role" | "change">) => role === "setting" && change.id.includes("@");
const ownRow = (id: string, person: string) => [person, "me"].includes(id.slice(id.indexOf("@") + 1));

const sumOf = ({ act, n, at, by, device, via, op, teamApproval }: Act, change: Change) =>
  sha256(canonical({ act, n, at, by, device, via, op, teamApproval, change })).slice(0, 32);

class Write implements TeamWrite {
  readonly role: TeamWrite["role"];
  readonly wrote: Stamp;
  readonly signedBy: string | null;
  readonly local: boolean;
  readonly change: Change;
  readonly #act: Act;
  #sum: string | undefined;
  constructor(role: TeamWrite["role"], act: Act, change: Change, { signedBy, local }: Proof, stamp?: Stamp) {
    this.role = role;
    this.wrote = stamp ?? stampOf(act, signedBy ? { key: signedBy } : undefined);
    this.signedBy = signedBy;
    this.local = local;
    this.change = change;
    this.#act = act;
  }
  get operation() { return this.#act.op; }
  get via() { return this.#act.via; }
  get teamApproval() { return this.#act.teamApproval === true; }
  get sum() { return this.#sum ??= sumOf(this.#act, this.change); }
  at(previous: unknown, concurrentHere: () => readonly TeamWrite[]): TeamWrite {
    const { role, wrote, signedBy, local, change, operation, via, teamApproval } = this, sum = () => this.sum;
    return { role, wrote, signedBy, local, change, operation, via, teamApproval, get sum() { return sum(); }, previous, get concurrentHere() { return concurrentHere(); } };
  }
}

type Proof = Pick<TeamWrite, "local" | "signedBy"> & { readonly here: boolean };
export interface TeamStore {
  /** Without a key this device can't check any signature. It takes what the team wrote at its word, like every other record. */
  readonly canCheck: boolean;
  order(): Order;
  proof(act: Act): Proof;
  stamp?(act: Act): Stamp;
  changed(of: string, id: string, act: Act | undefined): void;
}

const byAge = (a: Node, b: Node) => a.act.n - b.act.n || (a.act.act < b.act.act ? -1 : a.act.act > b.act.act ? 1 : 0)
  || Number(b.write.signedBy !== null) - Number(a.write.signedBy !== null) || (a.write.sum < b.write.sum ? -1 : 1);
const nothing: ReadonlySet<Node> = new Set();

/**
 * Keeps every act that wants to change a record of the team, also two under one ID, and folds only those that count.
 * What an act may is read from the accepted acts that it had seen. Neither the order of arrival, nor the record as it is
 * now, nor a file that no known device signed has a part in that; such a file therefore never enters the order of the others.
 */
export class TeamRights {
  readonly #store: TeamStore;
  readonly #shelves = new Map<string, Shelf>();
  readonly #acts = new Map<ActId, Set<Node>>();
  #order: Order;
  #twins = new Map<ActId, boolean>();
  #judge: JudgeWrite | undefined;
  #known: JudgeWrite | undefined;
  /** Collects what arrives while a table is read from the log. */
  arriving: [Act, boolean][] | undefined;

  constructor(store: TeamStore) {
    this.#store = store;
    this.#order = this.#newOrder();
  }

  #stampOf = (act: Act): Stamp => this.#store.stamp ? this.#store.stamp(act) : stampOf(act, this.#store.proof(act).signedBy ? { key: this.#store.proof(act).signedBy! } : undefined);

  #newOrder(): Order {
    const shared = ["personal", "privateIds", "erasedPrivate", "erasedShared", "erasedDigests", "withheld"] as const;
    return Object.defineProperties(new Order(this.#stampOf), Object.fromEntries(shared.map(name => [name, { get: () => this.#store.order()[name] }])));
  }

  table(of: AnyCollection, acts: Iterable<readonly [Act, boolean]>, recovery?: Recovery): Table {
    this.close(of.id);
    const table = new Table(of, this.#order, recovery, (act, change) => this.#at(of.id, change.id, act).some(node => node.accepted && canonical(node.write.change) === canonical(change)), undefined, this.#stampOf);
    const shelf: Shelf = { of, table, records: new Map(), folded: new Map(), waiting: new Map(), open: false };
    this.#shelves.set(of.id, shelf);
    for (const [act, mine] of acts) this.#add(shelf, act, mine);
    for (const id of shelf.records.keys()) this.#settle(shelf, id);
    shelf.open = true;
    return table;
  }

  close(name: string): void {
    const shelf = this.#shelves.get(name);
    if (!shelf) return;
    this.#shelves.delete(name);
    for (const history of shelf.records.values()) for (const [act, nodes] of history) {
      const all = this.#acts.get(act)!;
      for (const node of nodes) all.delete(node);
      if (!all.size) this.#acts.delete(act);
    }
  }

  receive(act: Act, mine: boolean): boolean {
    this.arriving?.push([act, mine]);
    let counts = false;
    for (const name of new Set(act.do.map(change => change.in))) {
      const shelf = this.#shelves.get(name);
      if (shelf) for (const id of this.#add(shelf, act, mine)) {
        this.#settle(shelf, id, act);
        counts ||= this.#at(name, id, act).some(node => node.accepted);
      }
    }
    return counts;
  }

  waiting(name: string, id: string): readonly Act[] { return this.#shelves.get(name)?.waiting.get(id) ?? []; }

  /** What counts comes first, the roster before all else: where a list has a bound, no flood of other acts pushes out what the team rests on. */
  acts(): TeamAct[] {
    const weight = { roster: 0, maintainer: 1, setting: 1, member: 2 }, rank = ({ accepted, write }: Node) => (accepted ? 0 : 4) + (personalRow(write) ? 3 : weight[write.role]);
    return [...this.#nodes()].sort((a, b) => rank(a) - rank(b) || byAge(a, b)).flatMap(({ known, accepted, write }) => write.wrote.device && write.wrote.by
      ? [{ key: write.signedBy, device: write.wrote.device, person: write.wrote.by.person, sum: write.sum, personal: personalRow(write), known, counts: accepted }] : []);
  }

  refusedSetting(of: string, id: string, name: string): boolean {
    for (const nodes of this.#shelves.get(of)?.records.get(id)?.values() ?? []) for (const { accepted, write: { change: { set } } } of nodes) {
      if (!accepted && (Object.hasOwn(set, "values/" + name) || Object.hasOwn(set, "locks/" + name))) return true;
    }
    return false;
  }

  #at(name: string, id: string, act: Act): readonly Node[] { return this.#shelves.get(name)?.records.get(id)?.get(act.act) ?? []; }
  *#nodes(): Iterable<Node> { for (const nodes of this.#acts.values()) yield* nodes; }

  #add({ of, records }: Shelf, act: Act, mine: boolean): string[] {
    const role = of.teamRight!, proof = this.#store.proof(act), changes = act.do.filter(change => change.in === of.id), added: string[] = [];
    for (const id of new Set(changes.map(change => change.id))) {
      const [change, second] = changes.filter(one => one.id === id), write = new Write(role, act, change!, proof, this.#stampOf(act));
      const own = mine || !this.#store.canCheck || personalRow(write) && proof.here && ownRow(id, act.by.person);
      const same = slot(slot(records, id, (): History => new Map()), act.act, (): Node[] => []);
      const copy = same.findIndex(one => one.own === own && (one.write.signedBy === write.signedBy || !one.write.signedBy || !write.signedBy) && one.write.sum === write.sum);
      if (copy >= 0 && (same[copy]!.write.signedBy || !write.signedBy)) continue;
      const node: Node = { act, write, own, twice: !!second, known: false, accepted: false, waits: false, past: nothing }, acts = slot(this.#acts, act.act, () => new Set<Node>());
      if (copy >= 0) acts.delete(same.splice(copy, 1)[0]!);
      same.push(node);
      acts.add(node);
      added.push(id);
    }
    return added;
  }

  #settle(shelf: Shelf, id: string, act?: Act): void {
    const { of, table, records, folded, waiting } = shelf, history = records.get(id)!, isRoster = of.teamRight === "roster";
    const all = [...history.values()].flat();
    for (const node of all) {
      node.known = node.own || (this.#known ? this.#known(node.write) : node.write.local || of.teamRight === "member");
      node.accepted = node.waits = false;
      node.past = nothing;
    }
    const nodes = all.filter(node => node.known && !node.twice).sort(byAge), named = new Map<ActId, Node[]>();
    for (const node of nodes) slot(named, node.act.act, (): Node[] => []).push(node);
    const { seen, skipped } = this.#store.order(), next: Node[] = [], late: Node[] = [];
    let running: Table | undefined;
    const read = (acts: Iterable<Node>) => {
      const before = new Table(of, this.#order, undefined, undefined, undefined, this.#stampOf);
      for (const node of acts) before.fold(this.#stampOf(node.act), node.write.change);
      return before;
    };
    for (const node of this.#ordered(nodes, named)) {
      const before = parents(node.write.change);
      node.waits = before.some(parent => !history.has(parent) && !seen.has(parent) && !skipped.has(parent));
      const past = new Set<Node>();
      if (isRoster) for (const parent of before) {
        const found = named.get(parent)?.find(one => one.accepted);
        if (found) for (const one of [found, ...found.past]) past.add(one);
      }
      node.past = past;
      const previous = !isRoster ? undefined : (node.waits || past.size === next.length ? running ??= read(next) : read(next.filter(one => past.has(one)))).get(id);
      const allowed = !named.get(node.act.act)!.some(one => one.accepted) && this.#allowed(node, previous, () => this.#concurrentHere(node, named));
      if (node.waits) { if (allowed) late.push(node); continue; }
      node.accepted = allowed;
      if (!allowed) continue;
      running?.fold(this.#stampOf(node.act), node.write.change);
      next.push(node);
    }
    const before = folded.get(id) ?? [], kept = before.every((node, i) => node === next[i]), waited = waiting.get(id) ?? [];
    if (kept && before.length === next.length && waited.length === late.length && late.every((node, i) => node.act === waited[i])) return;
    if (late.length) waiting.set(id, late.map(node => node.act)); else waiting.delete(id);
    folded.set(id, next);
    if (!kept && before.some(node => node.act.req)) this.#refold();
    else {
      if (!kept) table.erase(id);
      for (const node of kept ? next.slice(before.length) : next) this.#fold(table, node);
    }
    const row = table.rows.get(id);
    if (row) row.shown = undefined;
    if (shelf.open) this.#store.changed(of.id, id, kept ? act : undefined);
  }

  /** Parents first. Where forged parents run in a circle, the oldest goes on without them. */
  *#ordered(nodes: readonly Node[], named: ReadonlyMap<ActId, readonly Node[]>): Iterable<Node> {
    const left = new Map<Node, Set<Node>>(), after = new Map<Node, Node[]>();
    for (const node of nodes) {
      const need = new Set(parents(node.write.change).flatMap(id => named.get(id) ?? []).filter(one => one !== node));
      left.set(node, need);
      for (const one of need) slot(after, one, (): Node[] => []).push(node);
    }
    const ready = nodes.filter(node => !left.get(node)!.size);
    for (let i = 0; left.size; i++) {
      if (i === ready.length) ready.push(nodes.find(node => left.has(node))!);
      const node = ready[i]!;
      if (!left.delete(node)) continue;
      yield node;
      for (const child of after.get(node) ?? []) {
        const need = left.get(child);
        if (need?.delete(node) && !need.size) ready.push(child);
      }
    }
  }

  #concurrentHere(node: Node, named: ReadonlyMap<ActId, readonly Node[]>): TeamWrite[] {
    const saw = (from: Node) => {
      const seen = new Set<ActId>(), open = [from];
      for (const one of open) for (const id of parents(one.write.change)) if (!seen.has(id)) {
        seen.add(id);
        open.push(...named.get(id) ?? []);
      }
      return seen;
    };
    const mine = saw(node);
    return [...named.values()].flat().filter(other => other.write.local && other.act.act !== node.act.act && !mine.has(other.act.act) && !saw(other).has(node.act.act)).map(other => other.write);
  }

  #allowed({ own, write }: Node, previous: unknown, concurrentHere: () => readonly TeamWrite[]): boolean {
    if (own) return true;
    return this.#judge ? this.#judge((write as Write).at(previous, concurrentHere)) : write.role === "member" || write.local && (!write.wrote.by?.agent || personalRow(write));
  }

  #fold(table: Table, { act, write: { change } }: Node): void {
    if (!this.#twins.has(act.act)) this.#twins.set(act.act, this.#order.admit(act));
    table.fold(this.#stampOf(act), change, this.#twins.get(act.act));
  }

  /** A request that no longer counts may have lent its name to a repetition that does. */
  #refold(): void {
    this.#order.forget();
    this.#twins = new Map();
    for (const { table, folded } of this.#shelves.values()) for (const [id, nodes] of folded) {
      table.erase(id);
      for (const node of nodes) this.#fold(table, node);
    }
  }

  review(judge: JudgeWrite, signal: AbortSignal, known: JudgeWrite = write => write.local || write.signedBy !== null): Review {
    if (this.#judge) throw new Error("The team already has a rights checker");
    this.#judge = judge;
    this.#known = known;
    const reconsider = () => { for (const shelf of this.#shelves.values()) for (const id of shelf.records.keys()) this.#settle(shelf, id); };
    signal.addEventListener("abort", () => { this.#judge = this.#known = undefined; reconsider(); }, { once: true });
    reconsider();
    return {
      reconsider,
      accepted: (of, id, { wrote, signedBy }) => this.#shelves.get(of)?.records.get(id)?.get(wrote.act)
        ?.some(node => node.accepted && node.write.signedBy === signedBy && node.write.wrote.by?.person === wrote.by?.person) === true,
      inOrder: (of, id) => this.#shelves.get(of)?.folded.get(id)?.map(node => node.act.act) ?? [],
      sumsOf: ({ act, by }) => [...this.#acts.get(act) ?? []].flatMap(({ accepted, write: { wrote, sum } }) => accepted && wrote.by?.person === by?.person ? [sum] : []),
      acts: () => this.acts(),
      refused: () => [...this.#nodes()].filter(node => !node.accepted).map(node => node.write),
    };
  }
}
