import { agentModule, cannot, requests, requestsOn, stopRequest, type RequestsShown } from "../../contracts/agent.ts";
import { fields } from "../../contracts/editor.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import type { PartCode } from "../../contracts/detail.ts";
import { implement, Refusal, type Key, type Look } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { admit, farthest, isPast, itemsOf, outdated } from "./admission.ts";
import { Answers } from "./answers.ts";
import { Runs } from "./requests.ts";
import { drawRequests } from "./view.ts";

export default implement(agentModule, async context => {
  const runs = new Runs(context, crypto.randomUUID());
  await runs.open();
  const answers = new Answers(context, runs.session);
  const check = (request: NewRequest, now: number, look: Pick<Look, "by" | "get" | "all">): void =>
    admit(request, { me: context.me, by: look.by, now, session: runs.session, had: look.get(requests, request.ask.request), rows: look.all(requests) });
  const draw = drawRequests(answers, () => ({ host: context.use(screens).host, fields: context.use(fields) }));
  const asked: PartCode["rows"] = (item, stay, show) => requestsOn(stay, item, found => { show(found.map(({ request }) => ({ key: request, title: "" }))); });
  return {
    gives: { "agent.on-task": { rows: asked, draw: (screen, stay) => draw({ ...screen, input: { on: (screen.input as { readonly item: Key }).item, done: true } satisfies RequestsShown }, stay) }, "agent.here": { session: runs.session }, "agent.answers-here": answers, "agent.below-comment": { draw }, "agent.requests-here": { draw } },
    operations: {
      ...answers.operations,
      settleRequest(tx, { request, answer }) {
        if (!answers.proves(request, answer)) throw cannot("over");
        const row = tx.get(requests, request);
        if (row?.state === "failed" || row?.state === "publishing") tx.change(requests, request, { state: "answered", why: null, answer });
      },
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
            state: "working", on: itemsOf(request), digest: ask.digest, until, terms, session: runs.session, run: runs.hold(request),
          }, { key: ask.request });
          return { device: context.device, pays: context.me, stays: "device" as const, starts: "at-once" as const, change: "suggest" as const, ...terms };
        },
      },
      stopRequest(tx, { request }) {
        if (tx.by.person !== context.me) throw new Refusal("not-trusted", stopRequest.refuses["not-trusted"]);
        const row = tx.get(requests, request);
        if (!row) tx.create(requests, { state: "stopped", on: [], digest: "", until: farthest(tx.now), session: runs.session }, { key: request });
        else if (row.state === "working") tx.change(requests, request, { state: "stopped" });
        else if (row.state === "publishing") throw new Refusal("late", stopRequest.refuses.late);
      },
      moveRequest(tx, input) { runs.move(tx, input); },
      forgetRequests(tx) {
        const now = Date.parse(tx.now);
        for (const { request, until } of outdated(tx.all(requests), now)) {
          if (isPast(until, now)) tx.delete(requests, request); else tx.change(requests, request, { on: [], terms: null, answer: null });
        }
      },
    },
  };
});
