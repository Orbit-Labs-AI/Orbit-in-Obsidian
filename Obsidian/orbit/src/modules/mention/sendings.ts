import {
  canonical, digestOf, mentionModule, refusals, sendings, settleSending, storeSending, type Ask, type Known, type RequestKey, type Sending,
} from "../../contracts/mention.ts";
import { implement, Refusal, type Eye, type Json, type Key, type Rec, type Speaker } from "../../kernel/index.ts";

export interface Evidence {
  known(request: RequestKey): Known;
  made(source: Key): Known;
}

export type Standing = "draft" | "committed" | "finished" | "unsure";

export function standing({ asks, source }: Pick<Sending, "asks" | "source">, evidence: Evidence): Standing {
  const known = asks.map(({ request }) => evidence.known(request));
  if (known.every(one => one === "here")) return "finished";
  if (source === null || known.includes("here")) return "committed";
  const made = evidence.made(source);
  if (made === "here") return "committed";
  return made === "never" && known.every(one => one === "never") ? "draft" : "unsure";
}

export const sendingOf = ({ key, asks, source, at, until }: Rec<typeof sendings>): Sending =>
  ({ key, asks: asks as unknown as Sending["asks"], source: source ?? null, at, until });

const matches = (asks: unknown): asks is Sending["asks"] => {
  if (!Array.isArray(asks) || !asks.length) return false;
  const requests = new Set((asks as Ask[]).map(({ request }) => request));
  return requests.size === asks.length && (asks as Ask[]).every(ask => typeof ask.request === "string" && digestOf(ask) === ask.digest);
};

export const createMentionModule = (evidence: Evidence) => implement(mentionModule, () => ({
  operations: {
    storeSending(tx, { key, asks, source, at, until }) {
      if (!matches(asks)) throw new Refusal("invalid", refusals.invalid);
      const next: Sending = { key, asks, source, at, until }, there = tx.get(sendings, key);
      if (there && canonical(sendingOf(there)) !== canonical(next)) throw new Refusal("stored", refusals.stored);
      if (!there) tx.create(sendings, { asks: asks as unknown as Json, source, at, until }, { key });
    },
    settleSending(tx, { key }) {
      const there = tx.get(sendings, key);
      if (!there) return;
      const is = standing(sendingOf(there), evidence);
      if (is !== "finished" && is !== "draft") throw new Refusal("open", refusals.open);
      tx.delete(sendings, key);
    },
  },
}));

export interface Kept {
  sendings(): readonly Sending[];
  store(sending: Sending): Promise<void>;
  settle(key: string): Promise<void>;
}

export const keptBy = (me: Speaker & Pick<Eye, "all" | "get">): Kept => ({
  sendings: () => [...me.all(sendings)].map(sendingOf),
  async store(sending) { await me.call(storeSending, { ...sending, asks: sending.asks as unknown as Json }); },
  async settle(key) {
    const there = me.get(sendings, key);
    if (there) await me.call(settleSending, { key }, { expect: there.$.revision });
  },
});
