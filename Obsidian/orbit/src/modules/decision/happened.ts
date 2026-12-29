import type { Happened, HappenedSource } from "../../contracts/activity.ts";
import { decisions } from "../../contracts/decision.ts";
import { digest, type Context } from "../../kernel/index.ts";
import { eligible, poll, type Who } from "./poll.ts";
import { links } from "./read.ts";

export const finishedVotes = (context: Context, who?: Who): HappenedSource => ({
  read(eye, { before, record, until, visit, most }) {
    const lines: Happened[] = [];
    if (context.workspace.kind === "team") {
      const rows = [...eye.all(decisions)], replaced = links(rows), now = context.now();
      for (const row of rows) {
        if (!row.asked || !row.closes || row.archived || row.$.private || replaced.has(row.key) ||
          (record && record !== row.key) || !eligible(row, eye.by.person)) continue;
        const { closes: at, outcome } = poll(row, eye, now, who);
        if (!at || !outcome || Date.parse(at) > now || (until && at < until)) continue;
        const line = "vote:" + digest(JSON.stringify([row.key, row.asked, at]));
        if (before && (at > before.at || at === before.at && line >= before.line)) continue;
        const result = {
          line, at, by: null, from: "here", event: "decision.vote-ended",
          says: { zh: "投票有了结果", en: "The vote has a result" }, title: row.question,
          item: row.key, part: null, under: null, place: null, path: null, times: 1, first: null,
          concerns: true, fresh: !!visit && at > visit.at, private: false,
        } as const;
        lines.push(result);
      }
    }
    lines.sort((a, b) => a.at === b.at ? a.line > b.line ? -1 : 1 : a.at > b.at ? -1 : 1);
    return { lines: lines.slice(0, most), end: lines.length <= most, since: null };
  },
});
