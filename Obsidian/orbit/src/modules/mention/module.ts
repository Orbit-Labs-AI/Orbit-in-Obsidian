import { canonical, isWhole, mentionModule, refusals, requestKey, sendings, type Sending } from "../../contracts/mention.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import { Asking, type Around } from "./ask.ts";
import { gone, keptBy, sendingOf, standing } from "./sendings.ts";

const refuse = (code: keyof typeof refusals): never => { throw new Refusal(code, refusals[code]); };

export const createMentionModule = (around: Around) => implement(mentionModule, context => ({
  gives: { "mention.asker": new Asking(around, keptBy(work => context.work.run({ lane: "now" }, work), context)) },
  operations: {
    storeSending(tx, { key, asks, source, at, until }) {
      const [first] = asks;
      if (!first || new Set(asks.map(({ request }) => request)).size !== asks.length || !asks.every(ask => ask.asker === first.asker && ask.request === requestKey(key, ask.to) && isWhole(ask))) return refuse("invalid");
      if (first.asker !== around.me()) return refuse("other-person");
      const next: Sending = { key, asks: asks as Sending["asks"], source, at, until }, there = tx.get(sendings, key);
      if (there) { if (canonical(sendingOf(there)) !== canonical(next)) refuse("stored"); return; }
      const already = gone(next, around);
      if (already) refuse(already);
      tx.create(sendings, { asks, source, at, until }, { key });
    },
    settleSending(tx, { key }) {
      const there = tx.get(sendings, key);
      if (!there) return;
      if (there.asks[0]?.asker !== around.me()) refuse("other-person");
      const is = standing(sendingOf(there), around);
      if (is !== "finished" && is !== "draft") refuse("open");
      tx.delete(sendings, key);
    },
  },
}));
