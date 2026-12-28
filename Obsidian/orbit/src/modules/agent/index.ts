import { agentModule, requests, stopRequest } from "../../contracts/agent.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import { implement, Refusal, type Look } from "../../kernel/index.ts";
import { admit, itemsOf } from "./admission.ts";
import { Runs } from "./requests.ts";

export default implement(agentModule, async context => {
  const runs = new Runs(context, crypto.randomUUID());
  await runs.open();
  const check = (request: NewRequest, now: number, look: Pick<Look, "get" | "all">): void =>
    admit(request, { me: context.me, now, session: runs.session, had: look.get(requests, request.ask.request), rows: look.all(requests) });
  return {
    gives: { "agent.here": { session: runs.session } },
    operations: {
      createRequest: {
        async look(input, eye) {
          const request = input as NewRequest;
          check(request, context.now(), eye);
          return { terms: await runs.terms(request, eye.signal), now: context.now() };
        },
        do(tx, input, { terms, now }) {
          const request = input as NewRequest, { ask, until } = request;
          check(request, now, tx);
          tx.create(requests, {
            state: "working", on: itemsOf(request), digest: ask.digest, until, ask, terms, session: runs.session, run: runs.runOf(ask.request),
          }, { key: ask.request });
          return { device: context.device, pays: context.me, stays: "device" as const, starts: "at-once" as const, change: "suggest" as const, ...terms };
        },
      },
      stopRequest(tx, { request }) {
        const row = tx.get(requests, request);
        if (!row) tx.create(requests, { state: "stopped", on: [], digest: "", until: "", session: runs.session }, { key: request });
        else if (row.state === "working") tx.change(requests, request, { state: "stopped", ask: null });
        else if (row.state === "publishing") throw new Refusal("late", stopRequest.refuses.late);
      },
      moveRequest(tx, input) { runs.move(tx, input); },
    },
  };
});
