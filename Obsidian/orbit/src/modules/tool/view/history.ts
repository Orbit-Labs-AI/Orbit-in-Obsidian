import type { Plan } from "../../../contracts/tool.ts";
import type { ModuleState, Screen, Stay } from "../../../kernel/index.ts";
import { derived, state, type Live, type Surface } from "../../../ui/index.ts";
import { originalActs, planInHistory } from "../back.ts";

export function liveReports(
  { ground, life, stay }: Surface<Screen, Stay>,
  saved: Live<readonly Plan[]>,
  modules: Live<readonly ModuleState[]>,
): Live<readonly Plan[]> {
  const reports = state(new Map<Plan, Plan>());
  life.effect(() => {
    const rows = saved.value.filter(plan => plan.state !== "waits" && plan.state !== "working");
    const collections = modules.value.flatMap(({ of }) => of.collections ?? []);
    const scope = life.child();

    const watch = async (plan: Plan) => {
      const originals = await originalActs(stay, plan.steps);
      if (scope.ended) return;
      const targets = new Map<string, Set<string>>();
      for (const act of originals) {
        for (const change of act.do) {
          const ids = targets.get(change.in) ?? new Set<string>();
          ids.add(change.id);
          targets.set(change.in, ids);
        }
      }
      const tables = collections.filter(table => targets.has(table.id));
      const pending = new Set(tables);
      let latest: AbortController | undefined;
      const refresh = () => {
        if (pending.size) return;
        latest?.abort();
        latest = new AbortController();
        const signal = AbortSignal.any([scope.signal, latest.signal]);
        void planInHistory(stay, plan, originals, signal).then(next => {
          if (!signal.aborted) reports.value = new Map(reports.peek()).set(plan, next);
        }).catch(error => { if (!signal.aborted) ground.report(error); });
      };
      if (!tables.length) refresh();
      for (const table of tables) {
        const ids = targets.get(table.id)!;
        const key = Object.keys(table.key)[0]!;
        scope.own(stay.live(table, { where: row => {
          const id = row[key];
          return typeof id === "string" && ids.has(id);
        } }, () => {
          pending.delete(table);
          refresh();
        }));
      }
    };

    reports.value = new Map();
    for (const plan of rows) {
      void watch(plan).catch(error => { if (!scope.ended) ground.report(error); });
    }
    return () => scope.end();
  });
  return derived(() => saved.value.map(row => reports.value.get(row) ?? row));
}
