import { agentModule, askBacks, cannot, createRequest, isActive, isResumable, permission, proposals, requests, requestsOn, resumeAsk, resumePlace, resumeRequest, stopRequest, targetOf, type Permit, type RequestsShown, type Terms, type VerifiedPlace } from "../../contracts/agent.ts";
import { limits } from "../../contracts/alphaino.ts";
import { answers as kept } from "../../contracts/answer.ts";
import { crewRefusals, dailyRemote } from "../../contracts/crew.ts";
import { fields } from "../../contracts/editor.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { isWhole, type Ask, type NewRequest } from "../../contracts/mention.ts";
import type { PartCode } from "../../contracts/detail.ts";
import { implement, Refusal, type Eye, type Item, type Key, type Of, type Tx } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { acp } from "./acp.ts";
import { admit, checked, isPast, itemsOf, trim } from "./admission.ts";
import { Answers } from "./answers.ts";
import { drawPrograms } from "./programs-view.ts";
import { Starts } from "./starts.ts";
import { drawSwarm } from "./swarm-view.ts";
import { agentCounted, agentHappened, creditActivityHandler, describeAttributionHandler } from "./attribution.ts";
import { drawBounds } from "./bounds.ts";
import { starting } from "./consent.ts";
import { createAgentEraseCopy } from "./erase-copy.ts";
import { passageAt, wordsOf } from "./note.ts";
import { once } from "./once.ts";
import { ownPiOf } from "./own-pi.ts";
import { drawProposals } from "./proposals.ts";
import { ProgramDriver } from "./program-driver.ts";
import { Programs } from "./programs.ts";
import { Runs } from "./requests.ts";
import { rpc } from "./rpc.ts";
import { drawRequests, undoBeside } from "./view.ts";

export default implement(agentModule, async context => {
  const runs: Runs = new Runs(context, crypto.randomUUID(), request => answers.resumePlacement(request));
  const answers = new Answers(context, runs);
  await runs.open();
  let allowed: ((request: NewRequest) => Permit | undefined) | undefined;
  context.defer(context.items(permission, items => { allowed = items.find(item => item.module === "delivery")?.code; }));
  type Input = Of<typeof createRequest.input>;
  const accept = (remote: boolean) => ({
    async look(input: Input, eye: Eye) {
      const request = checked(input);
      const permit = remote ? allowed?.(request) : undefined;
      if (remote && !permit) throw cannot("not-trusted");
      admit(request, context.me, runs.session, context.now(), eye, permit, agent => runs.hasAgent(agent), context.setting(dailyRemote));
      return { terms: await runs.terms(request, eye.signal, permit), permit, request };
    },
    do(tx: Tx, _input: Input, { terms, permit, request }: { terms: Terms; permit?: Permit | undefined; request: NewRequest }, agreed = false) {
      const { ask, until } = request;
      admit(request, context.me, runs.session, Date.parse(tx.now), tx, permit, agent => runs.hasAgent(agent), context.setting(dailyRemote));
      tx.create(requests, {
        agent: ask.to.agent, state: "waiting", on: itemsOf(request), to: targetOf(ask), digest: ask.digest, until, terms, session: runs.session, run: runs.take(tx, request, terms, permit, agreed),
        ...permit && { from: permit.from },
      }, { key: ask.request });
      return { device: context.device, pays: context.me, stays: "device" as const, starts: "at-once" as const, change: "suggest" as const, ...terms };
    },
  });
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
  const draw = drawRequests(answers, () => {
    const ui = context.use(screens);
    return { host: ui.host, screens: ui, fields: context.use(fields) };
  });
  const asked: PartCode["rows"] = (item, stay, show) => requestsOn(stay, item, found => { show(found.map(({ request }) => ({ key: request, title: "" }))); });
  const known = new Programs(context), starts = new Starts(), parts = { programs: known, answers, starts };
  return {
    gives: {
      "agent.programs": drawPrograms(known),
      "agent.erase-copies": createAgentEraseCopy(context),
      "agent.rules": drawBounds,
      "agent.swarm": drawSwarm(() => context.use(screens).host),
      "agent.counted": agentCounted(context),
      "agent.happened": agentHappened(context),
      "agent.on-message": { rows: asked, draw: (screen, stay) => draw({ ...screen, input: { on: (screen.input as { readonly item: Key }).item, done: true } satisfies RequestsShown }, stay) },
      "agent.on-task": { rows: asked, draw: (screen, stay) => draw({ ...screen, input: { on: (screen.input as { readonly item: Key }).item, done: true } satisfies RequestsShown }, stay) },
      "agent.here": { session: runs.session, askedByOwner: by => runs.askedByOwner(by) },
      "agent.answers-here": answers,
      "agent.below-comment": { draw, acts: undoBeside(answers) },
      "agent.proposals-below": { draw: drawProposals(() => ({ host: context.use(screens).host })) },
      "agent.requests-here": { draw },
      "agent.own-pi-here": ownPiOf(context, known, starts, rpc),
      "agent.programs-now": known,
      "agent.program-agy": new ProgramDriver(context, "agy", { ...parts, harness: acp }),
      "agent.program-claude": new ProgramDriver(context, "claude", { ...parts, harness: once }),
      "agent.program-codex": new ProgramDriver(context, "codex", { ...parts, harness: once }),
      "agent.program-pi": new ProgramDriver(context, "pi", { ...parts, harness: rpc }),
    },
    operations: {
      ...answers.operations,
      ...runs.askBacks.operations,
      ...runs.proposals.operations,
      ...runs.swarm.operations,
      creditActivity: creditActivityHandler(context),
      describeAttribution: describeAttributionHandler(context, readIdentity),
      settleRequest(tx, { request, answer }) {
        if (!answers.proves(request, answer)) throw cannot("over");
        const row = tx.get(requests, request);
        if (row && (row.state === "stopped" || row.state === "failed" && !tx.get(kept, request)?.whole)) tx.change(requests, request, { answer });
        else if (row?.state === "failed" || row?.state === "publishing") tx.change(requests, request, { state: "answered", why: null, answer });
      },
      listPrograms: (_input, eye) => ({ canRunHere: known.canRunHere, note: known.canRunHere ? null : crewRefusals["desktop-only"], programs: [...known.list(eye)] }),
      scanPrograms: { look: ({ kinds, pi }, eye) => known.check(kinds, eye, pi), do: (tx, _input, found) => ({ programs: [...known.keep(tx, found)] }) },
      connectProgram(tx, input) { known.connect(tx, input); },
      disconnectProgram(tx, { kind }) { known.disconnect(tx, kind); },
      askProgram: { run: ({ run }) => starts.begin(run) },
      noteModels(tx, { run, kind, models }) {
        if (!starts.isRunning(run)) throw cannot("over");
        known.note(tx, kind, models);
      },
      createRequest: accept(false),
      receiveRequest: accept(true),
      resumeRequest: (() => {
        const check = (eye: Pick<Eye, "by" | "get" | "all">, id: Key<"request">, now: number, agent?: string) => {
          if (eye.by.agent || eye.by.person !== context.me) throw cannot("not-trusted");
          const row = eye.get(requests, id);
          if (!row) throw cannot("over");
          if (row.from) throw cannot("not-trusted");
          if (!isResumable(row, runs.session, now) || isPast(row.until, now)) throw cannot("over");
          if (agent && !runs.hasAgent(agent)) throw cannot("no-home");
          let active = 0;
          for (const one of eye.all(requests)) if (one.session === runs.session && isActive(one.state) && ++active > limits.waiting) throw cannot("limit");
          return row;
        };
        return {
          async look({ request: id, ask: given, question }: Of<typeof resumeRequest.input>, eye: Eye) {
            const row = check(eye, id, context.now());
            const raw = given ?? runs.savedAsk(id);
            let ask: Ask;
            if (raw) {
              if (!isWhole(raw) || raw.request !== id || raw.digest !== row.digest) throw cannot("over");
              ask = raw;
            } else if (typeof question === "string" && question.trim()) {
              const place = resumePlace(row);
              let verified: VerifiedPlace | undefined;
              if (place) try {
                const found = await context.work.run({ lane: "now", signal: eye.signal }, caller =>
                  passageAt(caller, { how: row.to!.answer === "reply" ? "below" : row.to!.answer, place, since: row.to!.seen ?? null, was: null, version: null, parts: [] }),
                );
                if (typeof found !== "string" && found.over === null) verified = { version: found.version, words: wordsOf(found) };
              } catch (error) {
                if (!(error instanceof Refusal)) throw error;
              }
              ask = resumeAsk(row, context.me, question, eye, verified);
            } else {
              throw new Refusal("need-question", resumeRequest.refuses["need-question"]);
            }
            if (ask.asker !== context.me || ask.to.person !== context.me) throw cannot("not-trusted");
            if (!runs.hasAgent(ask.to.agent)) throw cannot("no-home");
            const request: NewRequest = { ask, until: row.until };
            return { terms: await runs.terms(request, eye.signal), request };
          },
          do(tx: Tx, { request: id }: Of<typeof resumeRequest.input>, { terms, request }: { terms: Terms; request: NewRequest }) {
            const row = check(tx, id, Date.parse(tx.now), request.ask.to.agent);
            const attempt = (row.attempt ?? 1) + 1;
            const run = runs.takeResume(tx, request, terms, attempt);
            tx.change(requests, id, { digest: request.ask.digest, state: "waiting", why: null, terms, session: runs.session, run, attempt, hadStep: false });
            return { request: id, attempt, run };
          },
        };
      })(),
      startRequest: starting(context, accept(false)),
      stopRequest(tx, { request, next }) {
        if (tx.by.person !== context.me) throw new Refusal("not-trusted", stopRequest.refuses["not-trusted"]);
        const row = tx.get(requests, request);
        if (!row) tx.create(requests, { state: "stopped", on: [], digest: "", until: "", session: runs.session }, { key: request });
        else if (row.state === "waiting" || row.state === "working") tx.change(requests, request, { state: "stopped" });
        else if (row.state === "publishing") throw new Refusal("late", stopRequest.refuses.late);
        else return;
        if (next) {
          const queued = tx.get(requests, next);
          if (queued && queued.session === runs.session && queued.state === "waiting") {
            tx.onSaved(() => runs.prioritize(next));
          }
        }
        runs.forgetAsk(request);
        const retired = trim(tx);
        for (const gone of retired) runs.forgetAsk(gone);
        runs.swarm.ended(tx, request, retired);
        answers.forget(retired);
      },
      moveRequest(tx, input) {
        const retired = runs.move(tx, input);
        for (const gone of retired) runs.forgetAsk(gone);
        if (input.to !== "publishing") runs.swarm.ended(tx, input.request, retired, input.to === "failed" ? input.why ?? null : null);
        answers.forget(retired);
      },
      purgeAnswers(tx, input) {
        if (tx.by.agent || tx.by.person !== context.me) throw cannot("not-trusted");
        let removed = 0;
        const forgotten: (typeof input.answers)[number][] = [];
        for (const req of input.answers) {
          if (tx.get(kept, req)) {
            tx.delete(kept, req);
            forgotten.push(req);
            removed++;
          }
        }
        if (forgotten.length) answers.forget(forgotten);
        return { removed };
      },
      purgeAskBack(tx, { askBack }) {
        if (tx.via !== "module" || tx.by.agent || tx.by.person !== context.me) throw cannot("not-trusted");
        tx.delete(askBacks, askBack);
      },
      purgeProposal(tx, { proposal }) {
        if (tx.via !== "module" || tx.by.agent || tx.by.person !== context.me) throw cannot("not-trusted");
        tx.delete(proposals, proposal);
      },
      purgeRequests(tx, input) {
        if (tx.by.agent || tx.by.person !== context.me) throw cannot("not-trusted");
        let removed = 0;
        const forgotten: (typeof input.requests)[number][] = [];
        for (const req of input.requests) {
          if (tx.get(requests, req)) {
            tx.delete(requests, req);
            forgotten.push(req);
            removed++;
          }
        }
        if (forgotten.length) { answers.forget(forgotten); runs.swarm.erased(tx, forgotten); }
        return { removed };
      },
    },
  };
});
