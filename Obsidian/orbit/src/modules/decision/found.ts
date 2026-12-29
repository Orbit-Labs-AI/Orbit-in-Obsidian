import { decisions, decisionStates, standing } from "../../contracts/decision.ts";
import { itemSource, itemTimes } from "../../contracts/search.ts";
import type { Context } from "../../kernel/index.ts";
import { batches } from "../../shared/search/types.ts";
import { links, stateOf } from "./read.ts";

export function foundDecisions(context: Context) {
  return itemSource(context, [decisions], async function* (eye, scope) {
    const visible = [...eye.all(decisions, scope === "shared" ? scope : undefined)], next = links(visible);
    for (const rows of batches(visible)) {
      const keys = rows.map(row => row.key);
      const [backgrounds, reasons] = await Promise.all([eye.texts(decisions, keys, "background"), eye.texts(decisions, keys, "reason")]);
      for (const row of rows) {
        const background = backgrounds.get(row.key), reason = reasons.get(row.key);
        if (row.background.length && background === undefined || row.reason.length && reason === undefined) continue;
        const state = stateOf(row, next.has(row.key)), outcome = standing(row)?.words;
        yield {
          item: row.key, title: row.question, state: row.archived ? { zh: "已归档", en: "Archived" } : decisionStates[state], ...itemTimes(row.$),
          texts: [
            ...(background ? [{ at: "background", text: background }] : []),
            ...row.options.map(option => ({ at: "options", text: option.words })),
            ...row.points.map(point => ({ at: "points", text: point.words })),
            ...(outcome ? [{ at: "outcome", text: outcome }] : []),
            ...(reason ? [{ at: "reason", text: reason }] : []),
          ],
          properties: { status: [state], priority: [row.priority], archived: [String(row.archived)] },
        };
      }
    }
  });
}
