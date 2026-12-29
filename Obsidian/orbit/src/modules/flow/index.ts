import { isActive, requests, startRequest, type Agreed } from "../../contracts/agent.ts";
import {
  automations, flowModule, PER_DAY, recordRun, requestOf, runs, startOf, turnOn, untilOf, type Automation, type Run, type Skip,
} from "../../contracts/flow.ts";
import { canonical } from "../../contracts/mention.ts";
import { digest, implement, Refusal, same, type Key, type Speaker } from "../../kernel/index.ts";
import { drawAutomation } from "./dialog.ts";
import { drawPage } from "./page.ts";

const KEPT = 200, DAY = 86_400_000;
const isOn = (one: Automation | undefined): one is Automation & { readonly agreed: Agreed } => !!one?.agreed;

/** Null: it waits until the agent has room. */
function skipOf(error: unknown): Skip | "asked" | null {
  if (!(error instanceof Refusal)) throw error;
  const { code } = error;
  if (code === "limit" || code === "stale") return null;
  return code === "reused" ? "asked" : code === "over" ? "late" : code === "not-agreed" ? "terms" : "agent";
}

export default implement(flowModule, context => {
  const { own, work, me } = context;
  const agreedTo = (consent: Key, request: Parameters<typeof canonical>[0]): Agreed => {
    const run = own.get(runs, consent as Run["run"]), one = run && own.get(automations, run.automation);
    if (run?.state !== "due" || !isOn(one) || !same(canonical(requestOf(one, run, me)), canonical(request))) throw new Refusal("not-agreed", startRequest.refuses["not-agreed"]);
    return one.agreed;
  };
  const record = async ({ run, automation, on, at }: Pick<Run, "run" | "automation" | "on" | "at">, state: Run["state"], why: Skip | null = null) => {
    await own.call(recordRun, { run, automation, on, at, state, why });
  };
  const begin = async (run: Run, caller: Speaker): Promise<void> => {
    const one = own.get(automations, run.automation);
    if (!isOn(one)) return record(run, "skipped", "off");
    if (Date.parse(untilOf(run)) <= context.now()) return record(run, "skipped", "late");
    try { await caller.call(startRequest, { consent: run.run, ...requestOf(one, run, me) }); } catch (error) {
      const fate = skipOf(error);
      return fate === "asked" ? record(run, "asked") : fate ? record(run, "skipped", fate) : undefined;
    }
    await record(run, "asked");
  };
  const start = (): void => work.once("start", "now", async caller => {
    const due = [...own.all(runs)].filter(({ state }) => state === "due").toSorted((a, b) => a.at < b.at ? -1 : 1);
    for (const run of due) {
      if ([...own.all(requests)].some(({ state }) => isActive(state))) return;
      await begin(run, caller);
    }
  });
  context.live(requests, { where: ({ state }) => isActive(state) }, active => { if (!active.length) start(); });

  return {
    alarms: start,
    follows: {
      async happened({ act, at, by, via, undoes, record: on, private: isPrivate }) {
        // What an agent or another automatic step did starts nothing, so automations can't set each other off.
        if (by.person !== me || by.agent || via === "automatic" || undoes || isPrivate) return;
        for (const one of own.all(automations)) if (isOn(one) && one.when === flowModule.follows.happened.event.id) {
          await record({ run: `automation-run:${digest(JSON.stringify([one.automation, act.act]))}`, automation: one.automation, on: on as Key, at }, "due");
        }
        start();
      },
    },
    operations: {
      turnOn(tx, { automation, when, ask, agreed }) {
        if (!ask.trim()) throw new Refusal("empty", turnOn.refuses.empty);
        if (!startOf(when)) throw new Refusal("unknown", turnOn.refuses.unknown);
        if (automation === null) return { automation: tx.create(automations, { when, ask, agreed }) };
        tx.change(automations, automation, { when, ask, agreed });
        return { automation };
      },
      turnOff(tx, { automation }) { tx.change(automations, automation, { agreed: null }); },
      deleteAutomation(tx, { automation }) { tx.delete(automations, automation); },
      listAutomations(_, eye) {
        const all = [...eye.all(runs)];
        return { automations: [...eye.all(automations)].map(({ automation, when, ask, agreed }) => {
          const last = all.filter(run => run.automation === automation).toSorted((a, b) => a.at < b.at ? 1 : -1)[0];
          return { automation, when, ask, on: !!agreed, last: last ? { at: last.at, on: last.on, state: last.state, why: last.why ?? null } : null };
        }) };
      },
      recordRun(tx, { run, automation, on, at, state, why }) {
        const had = tx.get(runs, run);
        if (had) { if (had.state === "due" && state !== "due") tx.change(runs, run, { state, why }); return; }
        const all = [...tx.all(runs)].toSorted((a, b) => a.at < b.at ? 1 : -1);
        const often = all.filter(one => one.automation === automation && one.why !== "often" && Date.parse(at) - Date.parse(one.at) < DAY).length >= PER_DAY;
        tx.create(runs, { automation, on, at, ...often ? { state: "skipped", why: "often" } : { state, why } }, { key: run });
        for (const old of all.slice(KEPT - 1)) if (old.state !== "due") tx.delete(runs, old.run);
      },
    },
    gives: { "flow.agreed": agreedTo, "flow.automation-dialog": drawAutomation, "flow.page": drawPage },
  };
});
