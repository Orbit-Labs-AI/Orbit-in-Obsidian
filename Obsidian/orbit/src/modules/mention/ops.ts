import {
  askAgents, deleteSending, listSendings, noWish, refusals, sendings, type Asker, type Handle, type Outcome, type Recipient, type Sending, type Stopped,
} from "../../contracts/mention.ts";
import { whyNot } from "../../contracts/agent.ts";
import { Refusal, type Context, type Eye, type Of, type Tx } from "../../kernel/index.ts";
import type { Around } from "./ask.ts";
import { sendingOf, standing } from "./sendings.ts";

type AskInput = Of<typeof askAgents.input>;
type AskOutput = Of<typeof askAgents.output>;
type ListInput = Of<typeof listSendings.input>;
type ListOutput = Of<typeof listSendings.output>;

function stopRefusal(stopped: Stopped): Refusal {
  const code = stopped.stopped in askAgents.refuses
    ? stopped.stopped as keyof typeof askAgents.refuses
    : "unavailable";
  return new Refusal(code, whyNot(stopped.stopped, stopped));
}

function resultOf(out: Outcome | Stopped): AskOutput {
  if ("stopped" in out) throw stopRefusal(out);
  return {
    asked: [...out.asked],
    open: out.open.map(({ ask, why }) => ({ request: ask.request, to: ask.to, why })),
  };
}

export function mentionFieldOps(context: Context, asker: Asker, around: Around) {
  return {
    async listSendings({ source }: ListInput, eye: Eye): Promise<ListOutput> {
      const unfinished = await asker.unfinished();
      const me = eye.by.person;
      const rows = unfinished.filter(({ sending }) =>
        sending.asks[0]?.asker === me && (!source || sending.source === source),
      );
      return {
        sendings: rows.map(({ sending, open }) => ({
          key: sending.key,
          source: sending.source,
          at: sending.at,
          until: sending.until,
          open: [...open],
        })),
      };
    },
    deleteSending: {
      async look({ key }: Of<typeof deleteSending.input>, eye: Eye): Promise<{ readonly skip: boolean }> {
        const there = eye.get(sendings, key);
        if (!there) return { skip: true };
        const sending: Sending = sendingOf(there);
        if (sending.asks[0]?.asker !== around.me()) throw new Refusal("other-person", refusals["other-person"]);
        const is = standing(sending, around);
        if (is === "unsure") throw new Refusal("unsure", refusals.unsure);
        if (is === "committed") {
          for (const { request } of sending.asks) {
            if (around.known(request) === "never") await around.stop(request);
          }
          const after = standing(sending, around);
          if (after !== "finished") throw new Refusal(after === "unsure" ? "unsure" : "open", after === "unsure" ? refusals.unsure : refusals.open);
        }
        return { skip: false };
      },
      do(tx: Tx, { key }: Of<typeof deleteSending.input>, seen: { readonly skip: boolean }): void {
        if (seen.skip) return;
        const there = tx.get(sendings, key);
        if (!there) return;
        if (there.asks[0]?.asker !== around.me()) throw new Refusal("other-person", refusals["other-person"]);
        tx.delete(sendings, key);
      },
    },
    askAgents: {
      async run(input: AskInput, turn: Eye): Promise<AskOutput> {
        if (turn.by.agent || turn.by.person !== context.me) throw new Refusal("person-only", askAgents.refuses["person-only"]);
        if ("sending" in input) return resultOf(await asker.again(input.sending, asker.terms(), turn.signal));
        const [first, ...rest] = input.about;
        if (!first || !input.to.length) throw new Refusal("invalid", refusals.invalid);
        const about: [Handle, ...Handle[]] = [first, ...rest];
        const to: Recipient[] = input.to.map(({ agent, wish }) => ({
          agent,
          wish: wish ? { ...noWish, model: wish.model ?? null, thinking: wish.thinking ?? null } : null,
        }));
        return resultOf(await asker.send({
          key: input.key,
          asker: context.me,
          words: input.words,
          names: [],
          to,
          dropped: [],
          about,
          answer: input.answer,
          source: input.source ?? null,
          at: new Date(context.now()).toISOString(),
          signal: turn.signal,
          terms: asker.terms(),
          leave: async () => undefined,
        }));
      },
    },
  };
}
