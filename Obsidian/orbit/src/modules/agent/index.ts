import { agentModule, cannot, requests, requestsOn, stopRequest, type RequestsShown, type Terms } from "../../contracts/agent.ts";
import { fields } from "../../contracts/editor.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import type { PartCode } from "../../contracts/detail.ts";
import { implement, Refusal, type Eye, type Item, type Key, type Tx } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { admit, itemsOf, trim } from "./admission.ts";
import { Answers } from "./answers.ts";
import { agentCounted, agentHappened, creditActivityHandler, describeAttributionHandler } from "./attribution.ts";
import { drawBounds } from "./bounds.ts";
import { starting } from "./consent.ts";
import { Runs } from "./requests.ts";
import { drawRequests, undoBeside } from "./view.ts";

export default implement(agentModule, async context => {
  const runs = new Runs(context, crypto.randomUUID());
  await runs.open();
  const answers = new Answers(context, runs);
  let identity: IdentityReads | undefined;
  let identityItem: Item<Record<never, never>, IdentityReads> | undefined;
  context.defer(context.items(identityReads, items => {
    identityItem = items[0];
    identity = items[0]?.code;
  }));
  const readIdentity = async (): Promise<IdentityReads | undefined> => {
    if (identity) return identity;
    if (!identityItem) return undefined;
    identity = identityItem.code ?? await identityItem.load().catch(() => undefined);
    return identity;
  };
  const draw = drawRequests(answers, () => ({ host: context.use(screens).host, fields: context.use(fields) }));
  const asked: PartCode["rows"] = (item, stay, show) => requestsOn(stay, item, found => { show(found.map(({ request }) => ({ key: request, title: "" }))); });
  const create = {
    async look(request: NewRequest, eye: Eye) {
      admit(request, context.me, runs.session, context.now(), eye);
      return { terms: await runs.terms(request, eye.signal), now: context.now() };
    },
    do(tx: Tx, request: NewRequest, { terms, now }: { readonly terms: Terms; readonly now: number }, agreed = false) {
      const { ask, until } = request;
      admit(request, context.me, runs.session, now, tx);
      tx.create(requests, {
        state: "working", on: itemsOf(request), digest: ask.digest, until, terms, session: runs.session, run: runs.take(tx, request, terms, agreed),
      }, { key: ask.request });
      return { device: context.device, pays: context.me, stays: "device" as const, starts: "at-once" as const, change: "suggest" as const, ...terms };
    },
  };
  return {
    gives: { "agent.rules": drawBounds, "agent.counted": agentCounted(context), "agent.happened": agentHappened(context), "agent.on-task": { rows: asked, draw: (screen, stay) => draw({ ...screen, input: { on: (screen.input as { readonly item: Key }).item, done: true } satisfies RequestsShown }, stay) }, "agent.here": { session: runs.session }, "agent.answers-here": answers, "agent.below-comment": { draw, acts: undoBeside(answers) }, "agent.requests-here": { draw } },
    operations: {
      ...answers.operations,
      creditActivity: creditActivityHandler(context),
      describeAttribution: describeAttributionHandler(context, readIdentity),
      settleRequest(tx, { request, answer }) {
        if (!answers.proves(request, answer)) throw cannot("over");
        const row = tx.get(requests, request);
        if (row?.state === "failed" || row?.state === "publishing") tx.change(requests, request, { state: "answered", why: null, answer });
      },
      createRequest: { look: (input, eye) => create.look(input as NewRequest, eye), do: (tx, input, seen) => create.do(tx, input as NewRequest, seen) },
      startRequest: starting(context, create),
      stopRequest(tx, { request }) {
        if (tx.by.person !== context.me) throw new Refusal("not-trusted", stopRequest.refuses["not-trusted"]);
        const row = tx.get(requests, request);
        if (!row) tx.create(requests, { state: "stopped", on: [], digest: "", until: "", session: runs.session }, { key: request });
        else if (row.state === "working") tx.change(requests, request, { state: "stopped" });
        else if (row.state === "publishing") throw new Refusal("late", stopRequest.refuses.late);
        else return;
        answers.forget(trim(tx));
      },
      moveRequest(tx, input) { answers.forget(runs.move(tx, input)); },
    },
  };
});
