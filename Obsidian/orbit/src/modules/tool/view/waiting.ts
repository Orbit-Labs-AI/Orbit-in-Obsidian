import { act } from "../../../contracts/detail.ts";
import { limits as inboxLimits, type Found, type WaitingSource } from "../../../contracts/inbox.ts";
import { openPlan, plans, type Plan } from "../../../contracts/tool.ts";
import type { Context, Eye } from "../../../kernel/index.ts";
import type { Words } from "../../../ui/index.ts";
import { questionTitle, readChange, type Operations, type Reader } from "./fields.ts";
import { agentDisplayName, agentLabel, clipText, collectReasons, isForGood, reasonsLine } from "./words.ts";

/** So many changes tell an inbox what it is about. */
const LISTED = 8;

export function waitingPlans(context: Context, operations: () => Operations): WaitingSource {
  const say = ([zh, en]: Words) => context.say({ zh, en });
  return {
    read(look: Eye) {
      const now = context.now();
      const ops = operations(), reader: Reader = { nameOf: key => look.nameOf(key), team: context.workspace.kind === "team" };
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
        const asks = questionTitle(agentLabel(row.agent.id), pending, ops, reader), reasons = collectReasons(pending);
        const grave = reasonsLine(reasons.filter(isForGood)), mild = reasonsLine(reasons.filter(reason => !isForGood(reason)));
        const what = pending.length > 1 ? pending.slice(0, LISTED).map(step => say(readChange(step, ops, reader).head)).join(context.say({ zh: "；", en: "; " })) : row.why ?? (mild && say(mild));
        const line = [grave && say(grave), what].filter(Boolean).join(" ");
        entries.push({
          entry: `decide/${row.plan}`,
          round: `${row.question ?? ""}:${row.asked.join(",")}:${row.steps.map(step => step.shown).join(",")}`,
          kind: "decide",
          item: row.plan,
          title: clipText(say(asks), inboxLimits.title),
          line: line ? clipText(line, inboxLimits.line) : null,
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
