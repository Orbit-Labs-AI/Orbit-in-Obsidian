import { cannot, consents, startRequest, type Agreed, type Terms } from "../../contracts/agent.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import { Refusal, type Context, type Eye, type Item, type Key, type Look, type Tx } from "../../kernel/index.ts";
import { watchItems } from "../../shared/points.ts";

type Rule = (consent: Key, request: NewRequest, look: Pick<Look, "get">) => Agreed;
interface Create<Seen> { look(request: NewRequest, eye: Eye): Promise<Seen>; do(tx: Tx, request: NewRequest, seen: Seen, agreed?: boolean): unknown }
interface Input extends NewRequest { readonly consent: Key }

const notAgreed = () => new Refusal("not-agreed", startRequest.refuses["not-agreed"]);
const isSame = (a: Agreed, b: Agreed) => a.model === b.model && a.thinking === b.thinking && a.account === b.account && a.destination === b.destination;

/** A request without a press. Whoever calls proves nothing by it: the agreement is looked up by the module that keeps it. */
export function starting<Seen extends { readonly terms: Terms }>(context: Context, create: Create<Seen>) {
  const given = watchItems<Item<{ readonly of: string }, Rule>>(context.signal, show => context.items(consents, show));
  const itemOf = (consent: Key) => {
    const [one, more] = given.now.filter(({ data }) => consent.startsWith(`${data.of}:`));
    if (!one || more) throw notAgreed();
    return one;
  };
  const check = ({ consent, ask, until }: Input, { terms, rule }: { readonly terms: Terms; readonly rule: Rule }, look: Pick<Look, "by" | "get">) => {
    itemOf(consent);
    if (look.by.agent) throw cannot("not-trusted");
    if (!isSame(rule(consent, { ask, until }, look), terms)) throw notAgreed();
  };
  return {
    async look(input: unknown, eye: Eye) {
      const asked = input as Input, { consent, ask, until } = asked;
      if (eye.by.agent) throw cannot("not-trusted");
      const rule = await itemOf(consent).load();
      rule(consent, { ask, until }, eye);
      const seen = await create.look({ ask, until }, eye);
      check(asked, { terms: seen.terms, rule }, eye);
      return { seen, rule };
    },
    do(tx: Tx, input: unknown, { seen, rule }: { readonly seen: Seen; readonly rule: Rule }) {
      const asked = input as Input, { ask, until } = asked;
      check(asked, { terms: seen.terms, rule }, tx);
      create.do(tx, { ask, until }, seen, true);
    },
  };
}
