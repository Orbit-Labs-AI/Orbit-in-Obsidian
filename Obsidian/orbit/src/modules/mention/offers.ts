import { addressKey, asks, canonical, type AgentRef, type Ask, type NewRequest, type Offer, type Offered, type Remote, type Runs, type TermsShown, type Wish } from "../../contracts/mention.ts";
import type { Key } from "../../kernel/index.ts";
import { state, type Live, type State } from "../../ui/index.ts";

const HOUR = 3_600_000, NOWHERE = { on: { to: "item", item: "comment:terms" as Key }, seen: null, words: null, why: "here" } as const;

export type Reading = TermsShown extends ReadonlyMap<string, infer One> ? One : never;
export const termsKey = ({ person, agent }: AgentRef, wish: Wish): string => canonical([addressKey({ to: "agent", person, agent }), wish]);
export const runsOf = (offer: Runs | Remote): Runs | Remote => {
  if ("remote" in offer) return { remote: offer.remote };
  const { model, thinking, account, destination } = offer;
  return { model, thinking, account, destination };
};

export interface Ground {
  offer(request: NewRequest): Promise<Offered>;
  me(): string;
  now(): number;
  report(error: unknown): void;
}
interface Seen { readonly agent: AgentRef; readonly wish: Wish; readonly now: State<Reading>; turn: number; readonly tracked: boolean; held: number }

export class Offers {
  readonly #ground: Ground;
  readonly #seen = new Map<string, Seen>();
  constructor(ground: Ground) { this.#ground = ground; }

  of(agent: AgentRef, wish: Wish): Live<Reading> {
    const key = termsKey(agent, wish);
    let one = this.#seen.get(key);
    if (!one) {
      this.#seen.set(key, one = { agent, wish, now: state<Reading>(null), turn: 0, tracked: false, held: 0 });
      this.#read(one);
    }
    return one.now;
  }

  hold(agent: AgentRef, wish: Wish): () => void {
    const key = termsKey(agent, wish);
    let one = this.#seen.get(key);
    if (!one) {
      this.#seen.set(key, one = { agent, wish, now: state<Reading>(null), turn: 0, tracked: true, held: 1 });
      this.#read(one);
    } else {
      one.held += 1;
    }
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      one.held -= 1;
      if (one.held <= 0 && one.tracked && this.#seen.get(key) === one) {
        one.turn += 1;
        this.#seen.delete(key);
      }
    };
  }

  renew(): void { for (const one of this.#seen.values()) this.#read(one); }

  now(): TermsShown { return new Map([...this.#seen].map(([key, { now }]) => [key, now.peek()])); }
  isShown({ to, wish }: Ask, offer: Offer, terms: TermsShown): boolean {
    const key = termsKey(to, wish), runs = runsOf(offer);
    if (canonical(terms.get(key) ?? null) === canonical(runs)) return true;
    const one = this.#seen.get(key);
    if (one) {
      this.renew();
      one.turn += 1;
      one.now.value = runs;
    }
    return false;
  }

  #read(one: Seen): void {
    const turn = ++one.turn, { offer, me, now, report } = this.#ground, { agent, wish } = one;
    const [ask] = asks({ key: "terms", asker: me(), words: "@", names: [], to: [{ agent, wish }], about: [NOWHERE], answer: "reply" });
    const tell = (is: Reading): void => { if (turn === one.turn) one.now.value = is; };
    void Promise.resolve().then(() => offer({ ask: ask!, until: new Date(now() + HOUR).toISOString() })).then(
      out => tell("cannot" in out ? out : runsOf(out.offer)),
      error => { tell({ cannot: "unavailable" }); report(error); },
    );
  }
}
