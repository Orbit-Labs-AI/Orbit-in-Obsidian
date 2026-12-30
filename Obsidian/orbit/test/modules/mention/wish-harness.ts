import type { Ask, Asker, NewRequest, Offered, RequestKey, Sending, Wish } from "../../../src/contracts/mention.ts";
import { Asking } from "../../../src/modules/mention/ask.ts";
import { Offers } from "../../../src/modules/mention/offers.ts";

export const pass = async (turns = 4): Promise<void> => {
  for (let i = 0; i < turns; i++) await new Promise(done => setTimeout(done, 5));
};

export function termsBench(
  answerFor: (wish: Wish) => { readonly model: string; readonly thinking: string | null },
  cannotFor?: (wish: Wish) => readonly [string, string] | null,
) {
  const created: Ask[] = [];
  const accepted = new Set<RequestKey>();
  const stored = new Map<string, Sending>(), posted = new Set<string>();
  const offer = async ({ ask }: NewRequest): Promise<Offered> => {
    const cannot = cannotFor?.(ask.wish);
    if (cannot) return { cannot: "unavailable", says: { zh: cannot[0], en: cannot[1] } };
    const { model, thinking } = answerFor(ask.wish);
    return {
      offer: {
        model, thinking, account: "account:home", destination: "nowhere.example",
        device: null, pays: ask.asker, stays: "workspace", starts: "at-once", change: "reply",
      },
      seal: `seal:${model}:${thinking ?? "own"}:${ask.wish.at?.device ?? ""}`,
    };
  };
  const offers = new Offers({ me: () => "ada", now: () => Date.UTC(2026, 11, 30, 1, 0, 0), report: error => { throw error; }, offer });
  const asking = new Asking({
    offer,
    create: async ({ ask }) => { accepted.add(ask.request); created.push(ask); return null; },
    known: request => accepted.has(request) ? "here" : "never",
    stop: async request => { accepted.delete(request); },
    me: () => "ada",
    made: source => posted.has(source) ? "here" : "never",
    shares: () => true,
    terms: () => offers.now(),
    isShown: (ask, offered, terms) => offers.isShown(ask, offered, terms),
    outside: () => null,
    stands: () => true,
    watch: () => undefined,
    question: async () => true,
  }, {
    sendings: () => [...stored.values()],
    store: async sending => { stored.set(sending.key, sending); },
    settle: async key => { stored.delete(key); },
  });
  const asker: Pick<Asker, "terms" | "send"> = { terms: () => asking.terms(), send: from => asking.send(from) };
  return { offers, asker, created, posted };
}
