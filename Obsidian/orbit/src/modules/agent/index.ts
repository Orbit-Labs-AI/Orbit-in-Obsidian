import { agentModule, cannot, requests, requestsOn, stopRequest, type RequestsShown } from "../../contracts/agent.ts";
import { crewCannot, crewRefusals, programPaths, programs, type ProgramSummary } from "../../contracts/crew.ts";
import { processes } from "../../contracts/services.ts";
import { fields } from "../../contracts/editor.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import type { PartCode } from "../../contracts/detail.ts";
import { implement, Refusal, type Key } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { admit, itemsOf, trim } from "./admission.ts";
import { Answers } from "./answers.ts";
import { drawBounds } from "./bounds.ts";
import { Runs } from "./requests.ts";
import { createOnceAdapter } from "./once.ts";
import { choicesFor, ExternalProgramDriver, resolveAnswering } from "./program-driver.ts";
import { scanInstalledPrograms } from "./programs.ts";
import { drawRequests, undoBeside } from "./view.ts";

export default implement(agentModule, async context => {
  const runs = new Runs(context, crypto.randomUUID());
  await runs.open();
  const answers = new Answers(context, runs);
  const draw = drawRequests(answers, () => ({ host: context.use(screens).host, fields: context.use(fields) }));
  const asked: PartCode["rows"] = (item, stay, show) => requestsOn(stay, item, found => { show(found.map(({ request }) => ({ key: request, title: "" }))); });
  const answeringOf = resolveAnswering(context, answers);
  const onceAdapter = {
    protocol: "once" as const,
    kinds: ["claude", "codex", "agy", "pi"] as const,
    open: (launch: Parameters<ReturnType<typeof createOnceAdapter>["open"]>[0], signal: AbortSignal) => {
      if (!context.has(processes)) throw crewCannot("desktop-only");
      return createOnceAdapter(context.use(processes)).open(launch, signal);
    },
  };
  const toSummary = (row: NonNullable<ReturnType<typeof context.get<typeof programs>>>): ProgramSummary => ({
    kind: row.kind, agent: row.agent, name: row.name, status: row.status,
    executable: row.executable ?? null, version: row.version ?? null,
    protocol: row.protocol, bounds: row.bounds, bounded: row.bounded,
    models: row.models, why: row.why ?? null, checkedAt: row.checkedAt || null,
  });
  return {
    gives: {
      "agent.rules": drawBounds,
      "agent.on-task": { rows: asked, draw: (screen, stay) => draw({ ...screen, input: { on: (screen.input as { readonly item: Key }).item, done: true } satisfies RequestsShown }, stay) },
      "agent.here": { session: runs.session },
      "agent.answers-here": answers,
      "agent.below-comment": { draw, acts: undoBeside(answers) },
      "agent.requests-here": { draw },
      "agent.program-choices-here": {
        choices: async agent => choicesFor(context, agent),
        watch: changed => context.live(programs, {}, () => changed()),
      },
      "agent.harness-once": onceAdapter,
      "agent.program-claude": new ExternalProgramDriver(context, "claude", answeringOf),
      "agent.program-codex": new ExternalProgramDriver(context, "codex", answeringOf),
      "agent.program-agy": new ExternalProgramDriver(context, "agy", answeringOf),
      "agent.program-pi": new ExternalProgramDriver(context, "pi", answeringOf),
    },
    operations: {
      ...answers.operations,
      settleRequest(tx, { request, answer }) {
        if (!answers.proves(request, answer)) throw cannot("over");
        const row = tx.get(requests, request);
        if (row?.state === "failed" || row?.state === "publishing") tx.change(requests, request, { state: "answered", why: null, answer });
      },
      listPrograms(_input, eye) {
        if (!context.has(processes)) return { canRunHere: false, note: crewRefusals["desktop-only"], programs: [] };
        return { canRunHere: true, note: null, programs: [...eye.all(programs)].map(toSummary) };
      },
      scanPrograms: {
        async look(input, eye) {
          if (eye.by.person !== context.me) throw crewCannot("not-trusted");
          if (!context.has(processes)) throw crewCannot("desktop-only");
          const found = await scanInstalledPrograms(context.use(processes), context.setting(programPaths), input.kinds, eye.signal, new Date(context.now()).toISOString());
          return { found };
        },
        do(tx, _input, { found }) {
          if (tx.by.person !== context.me) throw crewCannot("not-trusted");
          for (const item of found) {
            const key = `program:${item.kind}` as `program:${string}`;
            const data = {
              kind: item.kind, agent: item.agent, name: item.name, status: item.status,
              executable: item.executable ?? null, version: item.version ?? null,
              protocol: item.protocol, bounds: item.bounds, bounded: item.bounded,
              models: [...item.models], why: item.why ?? null, checkedAt: item.checkedAt ?? "",
            };
            if (tx.get(programs, key)) tx.change(programs, key, data);
            else tx.create(programs, data, { key });
          }
          return { programs: [...found] };
        },
      },
      createRequest: {
        async look(input, eye) {
          const request = input as NewRequest;
          admit(request, context.me, runs.session, context.now(), eye, agent => runs.hasAgent(agent));
          return { terms: await runs.terms(request, eye.signal), now: context.now() };
        },
        do(tx, input, { terms, now }) {
          const request = input as NewRequest, { ask, until } = request;
          admit(request, context.me, runs.session, now, tx, agent => runs.hasAgent(agent));
          tx.create(requests, {
            state: "working", on: itemsOf(request), digest: ask.digest, until, terms, session: runs.session, run: runs.take(tx, request),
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
        answers.forget(trim(tx));
      },
      moveRequest(tx, input) { answers.forget(runs.move(tx, input)); },
    },
  };
});
