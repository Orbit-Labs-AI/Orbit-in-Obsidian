import { agentModule, cannot, requests, requestsOn, stopRequest, type RequestsShown } from "../../contracts/agent.ts";
import { answers as kept } from "../../contracts/answer.ts";
import { fields } from "../../contracts/editor.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import type { PartCode } from "../../contracts/detail.ts";
import { implement, Refusal, type Key } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { admit, itemsOf, trim } from "./admission.ts";
import { Answers } from "./answers.ts";
import { drawBounds } from "./bounds.ts";
import { Runs } from "./requests.ts";
import { drawRequests, undoBeside } from "./view.ts";

export default implement(agentModule, async context => {
  const runs = new Runs(context, crypto.randomUUID());
  await runs.open();
  const answers = new Answers(context, runs);
  const draw = drawRequests(answers, () => {
    const ui = context.use(screens);
    return { host: ui.host, screens: ui, fields: context.use(fields) };
  });
  const asked: PartCode["rows"] = (item, stay, show) => requestsOn(stay, item, found => { show(found.map(({ request }) => ({ key: request, title: "" }))); });
  return {
    gives: { "agent.rules": drawBounds, "agent.on-task": { rows: asked, draw: (screen, stay) => draw({ ...screen, input: { on: (screen.input as { readonly item: Key }).item, done: true } satisfies RequestsShown }, stay) }, "agent.here": { session: runs.session }, "agent.answers-here": answers, "agent.below-comment": { draw, acts: undoBeside(answers) }, "agent.requests-here": { draw } },
    operations: {
      ...answers.operations,
      settleRequest(tx, { request, answer }) {
        if (!answers.proves(request, answer)) throw cannot("over");
        const row = tx.get(requests, request);
        if (row && (row.state === "stopped" || row.state === "failed" && !tx.get(kept, request)?.whole)) tx.change(requests, request, { answer });
        else if (row?.state === "failed" || row?.state === "publishing") tx.change(requests, request, { state: "answered", why: null, answer });
      },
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
            state: "waiting", on: itemsOf(request), digest: ask.digest, until, terms, session: runs.session, run: runs.take(request, Date.parse(tx.now), now),
          }, { key: ask.request });
          return { device: context.device, pays: context.me, stays: "device" as const, starts: "at-once" as const, change: "suggest" as const, ...terms };
        },
      },
      stopRequest(tx, { request }) {
        if (tx.by.person !== context.me) throw new Refusal("not-trusted", stopRequest.refuses["not-trusted"]);
        const row = tx.get(requests, request);
        if (!row) tx.create(requests, { state: "stopped", on: [], digest: "", until: "", session: runs.session }, { key: request });
        else if (row.state === "waiting" || row.state === "working") tx.change(requests, request, { state: "stopped" });
        else if (row.state === "publishing") throw new Refusal("late", stopRequest.refuses.late);
        else return;
        answers.forget(trim(tx));
      },
      moveRequest(tx, input) { answers.forget(runs.move(tx, input)); },
    },
  };
});
