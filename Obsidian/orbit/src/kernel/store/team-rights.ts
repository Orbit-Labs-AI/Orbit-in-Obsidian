import { parents, type Act, type ActId, type Change } from "./act.ts";
import type { AnyCollection } from "./record.ts";
import { stampOf, type Order } from "./seen.ts";
import { Table } from "./table.ts";
import type { Stamp } from "../declare.ts";

export interface TeamWrite {
  readonly role: NonNullable<AnyCollection["teamRight"]>;
  readonly wrote: Stamp;
  readonly after?: string;
  readonly signedBy: string | null;
  readonly local: boolean;
  readonly operation: string;
  readonly via: string;
  readonly teamApproval: boolean;
  readonly change: Change;
  readonly previous?: unknown;
}

interface Entry {
  readonly act: Act;
  readonly of: AnyCollection;
  readonly write: TeamWrite;
  accepted: boolean;
}

export interface Review {
  reconsider(): void;
  refused(): readonly TeamWrite[];
  accepted(of: string, id: string, act: string): boolean;
}

export const personalRow = ({ role, change }: Pick<TeamWrite, "role" | "change">) => role === "setting" && change.id.includes("@");

const later = (a: string, b: string) => Date.parse(a) > Date.parse(b);

const ownRow = (id: string, person: string) => [person, "me"].includes(id.slice(id.indexOf("@") + 1));

type Proof = Pick<TeamWrite, "local" | "signedBy"> & { readonly here: boolean };

export class TeamRights {
  readonly #rows = new Map<string, Map<string, Entry>>();
  readonly #latest = new Map<ActId, string>();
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

  #after(act: Act): string | undefined {
    let latest: string | undefined;
    for (const id of act.do.flatMap(parents)) {
      const known = this.#latest.get(this.#order().name(id));
      if (known !== undefined && (latest === undefined || later(known, latest))) latest = known;
    }
    return latest;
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
    const after = this.#after(act);
    this.#latest.set(act.act, after !== undefined && later(after, act.at) ? after : act.at);
    const key = change.in + "/" + change.id;
    let entries = this.#rows.get(key);
    if (!entries) this.#rows.set(key, entries = new Map());
    const write: TeamWrite = { role, wrote: stampOf(act), ...after !== undefined && { after }, ...proof, operation: act.op, via: act.via, teamApproval: act.teamApproval === true, change };
    const accepted = this.#allowed(role === "roster" ? { ...write, previous: table.get(change.id) } : write);
    entries.set(act.act, { act, of: table.of, write, accepted });
    return accepted;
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
          const allowed = this.#allowed(history ? { ...write, previous: history.get(write.change.id) } : write);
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
      refused: () => [...this.#rows.values()].flatMap(rows => [...rows.values()].filter(entry => !entry.accepted).map(entry => entry.write)),
    };
  }
}
