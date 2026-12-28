import { agentModule, requests, stopRequest } from "../../contracts/agent.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import { admit, itemsOf, trim } from "./admission.ts";
import { Runs } from "./requests.ts";

export default implement(agentModule, async context => {
  const runs = new Runs(context, crypto.randomUUID());
  await runs.open();
  return {
    gives: { "agent.here": { session: runs.session, hold: (request: NewRequest) => runs.hold(request) } },
    operations: {
      createRequest: {
        async look(input, eye) {
          const request = input as NewRequest;
          admit(request, context.me, runs.session, context.now(), eye);
          return { terms: await runs.terms(request, eye.signal), now: context.now() };
        },
        do(tx, input, { terms, now }) {
          const request = input as NewRequest, { ask, until } = request;
          admit(request, context.me, runs.session, now, tx);
          tx.create(requests, {
            state: "working", on: itemsOf(request), digest: ask.digest, until, terms, session: runs.session, run: runs.runOf(request),
          }, { key: ask.request });
          return { device: context.device, pays: context.me, stays: "device" as const, starts: "at-once" as const, change: "suggest" as const, ...terms };
        },
      },
      stopRequest(tx, { request }) {
        if (tx.by.person !== context.me) throw new Refusal("not-trusted", stopRequest.refuses["not-trusted"]);
        const row = tx.get(requests, request);
        if (!row) tx.create(requests, { state: "stopped", on: [], digest: "", until: "", session: runs.session }, { key: request });
        else if (row.state === "working") tx.change(requests, request, { state: "stopped" });
        else if (row.state === "publishing") throw new Refusal("late", stopRequest.refuses.late);
        else return;
        trim(tx);
      },
      moveRequest(tx, input) { runs.move(tx, input); },
    },
  };
});
