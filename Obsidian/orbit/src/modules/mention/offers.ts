import { addressKey, asks, canonical, type AgentRef, type Ask, type CannotAsk, type NewRequest, type Offer, type Offered, type Runs, type Wish } from "../../contracts/mention.ts";
import type { Key } from "../../kernel/index.ts";
import { state, type Live, type State } from "../../ui/index.ts";

const HOUR = 3_600_000, NOWHERE = { on: { to: "item", item: "comment:terms" as Key }, seen: null, words: null, why: "here" } as const;

export type Reading = Runs | { readonly cannot: CannotAsk } | null;
export const runsOf = ({ model, thinking, account, destination }: Runs): Runs => ({ model, thinking, account, destination });

export interface Ground {
  offer(request: NewRequest): Promise<Offered>;
  me(): string;
  now(): number;
  report(error: unknown): void;
}
interface Seen { readonly agent: AgentRef; readonly wish: Wish; readonly now: State<Reading>; turn: number }

/** What the lines above Send say a request will run on. A Send is held to it: other terms are shown first and never used unseen. */
export class Offers {
  readonly #ground: Ground;
  readonly #seen = new Map<string, Seen>();
  constructor(ground: Ground) { this.#ground = ground; }

  of(agent: AgentRef, wish: Wish): Live<Reading> {
    const key = canonical([addressKey({ to: "agent", ...agent }), wish]);
    let one = this.#seen.get(key);
    if (!one) {
      this.#seen.set(key, one = { agent, wish, now: state<Reading>(null), turn: 0 });
      this.#read(one);
    }
    return one.now;
  }
  renew(): void { for (const one of this.#seen.values()) this.#read(one); }

  isShown({ to: { person, agent }, wish }: Ask, offer: Offer): boolean {
    const one = this.#seen.get(canonical([addressKey({ to: "agent", person, agent }), wish])), runs = runsOf(offer);
    if (!one || canonical(one.now.peek()) === canonical(runs)) return true;
    this.renew();
    one.turn += 1;
    one.now.value = runs;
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
