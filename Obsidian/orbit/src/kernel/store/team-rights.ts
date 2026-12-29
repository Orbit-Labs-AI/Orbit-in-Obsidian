import { parents, type Act, type ActId, type Change } from "./act.ts";
import type { AnyCollection } from "./record.ts";
import { stampOf, type Order } from "./seen.ts";
import { Table } from "./table.ts";
import type { Stamp } from "../declare.ts";
import { sha256 } from "../sha256.ts";

export interface TeamWrite {
  readonly role: NonNullable<AnyCollection["teamRight"]>;
  readonly wrote: Stamp;
  readonly signedBy: string | null;
  readonly local: boolean;
  readonly operation: string;
  readonly via: string;
  readonly teamApproval: boolean;
  readonly change: Change;
  readonly previous?: unknown;
  readonly concurrentHere?: readonly TeamWrite[];
  readonly sum?: string | null;
}

interface Entry {
  readonly act: Act;
  readonly of: AnyCollection;
  readonly write: TeamWrite;
  accepted: boolean;
  sum?: string;
}

export interface Review {
  reconsider(): void;
  refused(): readonly TeamWrite[];
  accepted(of: string, id: string, act: string): boolean;
  sum(act: ActId): string | null | undefined;
  sums(keep: (write: TeamWrite, accepted: boolean) => boolean): string[];
}

export const personalRow = ({ role, change }: Pick<TeamWrite, "role" | "change">) => role === "setting" && change.id.includes("@");

const canonical = (value: unknown): string => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value !== null && typeof value === "object"
    ? "{" + Object.entries(value).filter(([, one]) => one !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([name, one]) => JSON.stringify(name) + ":" + canonical(one)).join(",") + "}"
    : JSON.stringify(value) ?? "null";

const sumOf = (entry: Entry) => entry.sum ??= sha256(canonical(entry.act)).slice(0, 32);

const ownRow = (id: string, person: string) => [person, "me"].includes(id.slice(id.indexOf("@") + 1));

type Proof = Pick<TeamWrite, "local" | "signedBy"> & { readonly here: boolean };

export class TeamRights {
  readonly #rows = new Map<string, Map<string, Entry>>();
  readonly #sums = new Map<ActId, Set<string>>();
  #judge: ((write: TeamWrite) => boolean) | undefined;
  readonly #restore: (of: string, id: string, acts: Act[]) => void;
  readonly #order: () => Order;
  readonly #proof: (act: Act) => Proof;

  constructor(order: () => Order, proof: (act: Act) => Proof, restore: (of: string, id: string, acts: Act[]) => void) {
    this.#order = order;
    this.#proof = proof;
    this.#restore = restore;
  }

  #allowed(write: TeamWrite) {
    return this.#judge ? this.#judge(write) : write.local && (!write.wrote.by?.agent || personalRow(write));
  }

  #sum(entry: Entry): string | null {
    return (this.#sums.get(entry.act.act)?.size ?? 0) > 1 ? null : sumOf(entry);
  }

  #concurrent(entries: ReadonlyMap<ActId, Entry>, act: Act): TeamWrite[] {
    const name = this.#order().name, past = new Map<ActId, Set<ActId>>();
    const ancestors = (id: ActId): Set<ActId> => {
      let found = past.get(id);
      if (found) return found;
      past.set(id, found = new Set());
      const entry = entries.get(id);
      for (const change of entry?.act.do ?? []) {
        if (change.in !== entry!.write.change.in || change.id !== entry!.write.change.id) continue;
        for (const parent of parents(change).map(name)) {
          found.add(parent);
          for (const older of ancestors(parent)) found.add(older);
        }
      }
      return found;
    };
    const mine = ancestors(act.act);
    return [...entries.values()].filter(other => other.write.local && other.act.act !== act.act && !mine.has(other.act.act) && !ancestors(other.act.act).has(act.act)).map(other => other.write);
  }

  refusedSetting(of: string, id: string, name: string) {
    const entries = this.#rows.get(of + "/" + id);
    if (!entries) return false;
    for (const { write, accepted } of entries.values()) {
      if (!accepted && (Object.hasOwn(write.change.set, "values/" + name) || Object.hasOwn(write.change.set, "locks/" + name))) return true;
    }
    return false;
  }

  admit(act: Act, change: Change, role: TeamWrite["role"], table: Table): boolean {
    const { here, ...proof } = this.#proof(act);
    if (personalRow({ role, change }) && (this.#order().personal.has(act.act) || here && ownRow(change.id, act.by.person))) return true;
    const key = change.in + "/" + change.id;
    let entries = this.#rows.get(key);
    if (!entries) this.#rows.set(key, entries = new Map());
    const write: TeamWrite = { role, wrote: stampOf(act), ...proof, operation: act.op, via: act.via, teamApproval: act.teamApproval === true, change };
    const entry: Entry = { act, of: table.of, write, accepted: false };
    entries.set(act.act, entry);
    const sums = this.#sums.get(act.act) ?? new Set<string>();
    this.#sums.set(act.act, sums.add(sumOf(entry)));
    const sum = this.#sum(entry);
    entry.accepted = this.#allowed(role === "roster" ? { ...write, sum, previous: table.get(change.id), concurrentHere: this.#concurrent(entries, act) } : { ...write, sum });
    return entry.accepted;
  }

  review(judge: (write: TeamWrite) => boolean, signal: AbortSignal): Review {
    if (this.#judge) throw new Error("The team already has a rights checker");
    this.#judge = judge;
    const reconsider = () => {
      for (const entries of this.#rows.values()) {
        const first = entries.values().next().value;
        if (!first) continue;
        const history = first.write.role === "roster" ? new Table(first.of, this.#order()) : undefined;
        const ordered = history ? Array.from(this.#order().replay([...entries.values()].map(e => e.act)), act => entries.get(act.act)!) : entries.values();
        let changed: Change | undefined;
        for (const entry of ordered) {
          const write = entry.write;
          const sum = this.#sum(entry);
          const allowed = this.#allowed(history ? { ...write, sum, previous: history.get(write.change.id), concurrentHere: this.#concurrent(entries, entry.act) } : { ...write, sum });
          if (allowed) history?.fold(write.wrote, write.change);
          if (entry.accepted === allowed) continue;
          entry.accepted = allowed;
          changed = entry.write.change;
        }
        if (changed) this.#restore(changed.in, changed.id, [...entries.values()].filter(item => item.accepted).map(item => item.act));
      }
    };
    signal.addEventListener("abort", () => { this.#judge = undefined; reconsider(); }, { once: true });
    reconsider();
    return {
      reconsider,
      accepted: (of, id, act) => this.#rows.get(of + "/" + id)?.get(act)?.accepted === true,
      sum: act => {
        const sums = this.#sums.get(act);
        return !sums ? undefined : sums.size > 1 ? null : [...sums][0];
      },
      sums: keep => [...new Set([...this.#rows.values()].flatMap(rows => [...rows.values()].filter(entry => keep(entry.write, entry.accepted)).map(entry => this.#sum(entry)))
        .filter((sum): sum is string => sum !== null))],
      refused: () => [...this.#rows.values()].flatMap(rows => [...rows.values()].filter(entry => !entry.accepted).map(entry => entry.write)),
    };
  }
}
