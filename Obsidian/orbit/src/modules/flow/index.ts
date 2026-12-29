import { isActive, requests, startRequest, type Agreed } from "../../contracts/agent.ts";
import {
  automations, changeAutomation, flowModule, forgetRun, isOn, PER_DAY, recordRun, requestOf, runs, startOf, turnOn, untilOf, type Run, type Skip,
} from "../../contracts/flow.ts";
import { canonical, type NewRequest } from "../../contracts/mention.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { digest, implement, Refusal, same, type Act, type Key, type Look, type Speaker, type Tx } from "../../kernel/index.ts";
import { drawAutomation } from "./dialog.ts";
import { drawPage } from "./page.ts";

const KEPT = 200, DAY = 86_400_000;

/** Null: it waits until the agent has room. The request that is there already, or was stopped, is the one of this run. */
function skipOf(error: unknown): Skip | "asked" | null {
  if (!(error instanceof Refusal)) throw error;
  const { code } = error;
  if (code === "limit" || code === "stale") return null;
  return code === "reused" || code === "over" ? "asked" : code === "not-agreed" ? "terms" : code === "gone" ? "gone" : "agent";
}

/** Taken over from an old Orbit, or a list of tasks: more than one that doesn't belong to another of the same act. */
function isBroughtIn({ do: changes }: Act): boolean {
  const made = changes.filter(change => change.in === tasks.id && change.made), keys = new Set(made.map(({ id }) => id));
  return changes.some(({ old }) => old) || made.filter(({ set }) => !keys.has(String(set["parent"]))).length > 1;
}

function revoke(tx: Tx, automation: Run["automation"]): void {
  for (const run of tx.all(runs)) if (run.automation === automation && run.state === "due") tx.change(runs, run.run, { state: "skipped", why: "off" });
}

function proper(when: string, ask: string): void {
  if (!ask.trim()) throw new Refusal("empty", turnOn.refuses.empty);
  if (!startOf(when)) throw new Refusal("unknown", turnOn.refuses.unknown);
}

export default implement(flowModule, context => {
  const { own, work, me } = context;
  let isBusy = false;
  const agreedTo = (consent: Key, request: NewRequest, look: Pick<Look, "get">): Agreed => {
    const run = own.get(runs, consent as Run["run"]), one = run && own.get(automations, run.automation);
    if (run?.state !== "due" || !isOn(one, me) || !same(canonical(requestOf(one, run, me)), canonical(request))) throw new Refusal("not-agreed", startRequest.refuses["not-agreed"]);
    const task = look.get(tasks, run.on as TaskKey);
    if (!task || task.archived || task.$.private) throw new Refusal("gone", startRequest.refuses.gone);
    return one.agreed;
  };
  const record = async ({ run, automation, on, at }: Pick<Run, "run" | "automation" | "on" | "at">, state: Run["state"], why: Skip | null = null) => {
    await own.call(recordRun, { run, automation, on, at, state, why });
  };
  const begin = async (run: Run, caller: Speaker): Promise<void> => {
    const one = own.get(automations, run.automation);
    const isLate = () => Date.parse(untilOf(run)) <= context.now();
    if (!isOn(one, me)) return record(run, "skipped", "off");
    if (isLate()) return record(run, "skipped", "late");
    try { await caller.call(startRequest, { consent: run.run, ...requestOf(one, run, me) }); } catch (error) {
      const fate = isLate() ? "late" : own.get(automations, run.automation)?.$.revision !== one.$.revision ? "off" : skipOf(error);
      return fate === "asked" ? record(run, "asked") : fate ? record(run, "skipped", fate) : undefined;
    }
    await record(run, "asked");
  };
  const start = (): void => work.once("start", "now", async caller => {
    const all = [...own.all(runs)].toSorted((a, b) => a.at < b.at ? -1 : 1);
    for (const run of all.slice(0, -KEPT)) if (run.state !== "due") await own.call(forgetRun, { run: run.run }, { expect: run.$.revision });
    for (const run of all.filter(({ state }) => state === "due")) {
      if (isBusy) return;
      await begin(run, caller);
    }
  });
  context.live(requests, { where: ({ state }) => isActive(state) }, active => {
    isBusy = active.length > 0;
    if (!isBusy) start();
  });

  return {
    alarms: start,
    follows: {
      async happened({ act, at, by, via, undoes, record: on, private: isPrivate }) {
        // What an agent or another automatic step did starts nothing, so automations can't set each other off.
        if (by.person !== me || by.agent || via === "automatic" || undoes || isPrivate || isBroughtIn(act)) return;
        for (const one of own.all(automations)) if (isOn(one, me) && one.when === flowModule.follows.happened.event.id) {
          await record({ run: `automation-run:${digest(JSON.stringify([one.automation, act.act]))}`, automation: one.automation, on: on as Key, at }, "due");
        }
        start();
      },
    },
    operations: {
      createAutomation(tx, { when, ask }) {
        proper(when, ask);
        return { automation: tx.create(automations, { when, ask }) };
      },
      changeAutomation(tx, { automation, when, ask, agreed }) {
        revoke(tx, automation);
        tx.change(automations, automation, { when, ask, agreed });
      },
      turnOn(tx, { automation, when, ask, agreed }) {
        proper(when, ask);
        if (automation === null) return { automation: tx.create(automations, { when, ask, agreed }) };
        tx.do(changeAutomation, { automation, when, ask, agreed });
        return { automation };
      },
      turnOff(tx, { automation }) {
        revoke(tx, automation);
        tx.change(automations, automation, { agreed: null });
      },
      deleteAutomation(tx, { automation }) {
        revoke(tx, automation);
        tx.delete(automations, automation);
      },
      listAutomations(_, eye) {
        const all = [...eye.all(runs)];
        return { automations: [...eye.all(automations)].map(one => {
          const { automation, when, ask } = one;
          const last = all.filter(run => run.automation === automation).toSorted((a, b) => a.at < b.at ? 1 : -1)[0];
          return { automation, when, ask, on: isOn(one, me), last: last ? { at: last.at, on: last.on, state: last.state, why: last.why ?? null } : null };
        }) };
      },
      recordRun(tx, { run, automation, on, at, state, why }) {
        const had = tx.get(runs, run);
        if (had) { if (had.state === "due" && state !== "due") tx.change(runs, run, { state, why }); return; }
        const often = [...tx.all(runs)].filter(one => one.automation === automation && one.why !== "often" && Date.parse(at) - Date.parse(one.at) < DAY).length >= PER_DAY;
        tx.create(runs, { automation, on, at, ...often ? { state: "skipped", why: "often" } : { state, why } }, { key: run });
      },
      forgetRun(tx, { run }) { tx.delete(runs, run); },
    },
    gives: { "flow.agreed": agreedTo, "flow.automation-dialog": drawAutomation(context), "flow.page": drawPage },
  };
});
