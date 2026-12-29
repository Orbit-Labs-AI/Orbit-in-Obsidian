import { act } from "../../../contracts/detail.ts";
import { limits as inboxLimits, type Found, type WaitingSource } from "../../../contracts/inbox.ts";
import { openPlan, plans, type Plan } from "../../../contracts/tool.ts";
import type { AnyOperation, Context, Eye } from "../../../kernel/index.ts";
import { agentDisplayName, agentLabel, clipText, collectReasons, reasonsLine, summarizeSteps } from "./words.ts";

export function waitingPlans(context: Context, operations: () => ReadonlyMap<string, AnyOperation>): WaitingSource {
  return {
    read(look: Eye) {
      const now = context.now();
      const ops = operations();
      const entries: Found[] = [];
      let next: string | null = null;
      for (const row of look.all(plans)) {
        if (row.state !== "waits") continue;
        const untilMs = Date.parse(row.until);
        if (Number.isFinite(untilMs)) {
          if (untilMs <= now) continue;
          if (!next || row.until < next) next = row.until;
        }
        const pending = row.steps.filter(step => step.state === "next");
        const active = row.chosen.length
          ? row.chosen.map(n => row.steps[n - 1]).filter((step): step is Plan["steps"][number] => !!step && step.state === "next")
          : pending;
        const summary = summarizeSteps(agentLabel(row.agent.id), active.length ? active : pending, ops);
        const reason = reasonsLine(collectReasons(active.length ? active : pending));
        const line = reason
          ? clipText(context.say({ zh: reason[0], en: reason[1] }), inboxLimits.line)
          : row.why ? clipText(row.why, inboxLimits.line) : null;
        entries.push({
          entry: `decide/${row.plan}`,
          round: `${row.question ?? ""}:${row.asked.join(",")}:${row.steps.map(step => step.shown).join(",")}`,
          kind: "decide",
          item: row.plan,
          title: clipText(context.say({ zh: summary[0], en: summary[1] }), inboxLimits.title),
          line,
          where: null,
          since: row.$.last.at ?? row.$.made.at ?? null,
          due: null,
          from: { person: context.me, agent: agentDisplayName(row.agent.id) },
          revision: row.$.revision,
          private: true,
        });
      }
      return { entries, next };
    },
    opens: ({ item }) => act(openPlan, { plan: item as Plan["plan"] }, []),
  };
}
