import { decisions, standing, vote, wordingOf, type DecisionKey } from "../../contracts/decision.ts";
import { act } from "../../contracts/detail.ts";
import type { Found, WaitingSource } from "../../contracts/inbox.ts";
import type { DecisionNotes } from "./places.ts";
import { digest, type Context } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { beginningOf, nextStage, stageOf } from "../../shared/due.ts";
import { blocked, poll, showPoll } from "./poll.ts";
import { links } from "./read.ts";

/** What a decision waits for from somebody, in the same words in the Inbox and in the list. */
export const reminders = {
  start: { zh: "开始投票", en: "Start the vote" },
  vote: { zh: "请投票", en: "Cast your vote" },
  revote: { zh: "问题变了，请重新投票", en: "The question changed. Vote again" },
  tie: { zh: "平票，请拍板", en: "Break the tie" },
  decide: { zh: "等你决定", en: "Decide" },
  again: { zh: "再看一次这个决定", en: "Look at this decision again" },
};

export const waitingDecisions = (context: Context, notes: DecisionNotes): WaitingSource => ({
  read(eye) {
    const now = context.now(), today = localDay(now), me = eye.by.person, solo = context.workspace.kind === "solo";
    const entries: Found[] = [], rows = [...eye.all(decisions)], after = links(rows);
    let next = Infinity;
    for (const row of rows) {
      if (notes.visible(row, eye).archived || row.$.private || after.has(row.key) || blocked(row)) continue;
      const current = solo ? null : poll(row, eye, now), author = authorOf(row.$.made);
      if (current?.count.nextChangeAt) next = Math.min(next, current.count.nextChangeAt);
      const outcome = current ? current.outcome : standing(row);
      const again = outcome && (!current || current.owner === me) ? row.again : null;
      const change = again && nextStage(again, today);
      if (change) next = Math.min(next, Date.parse(beginningOf(change)));
      const reason = current ? showPoll(row, current, me, true).reminder : again && stageOf(again, today) ? "again"
        : !outcome && (author?.agent || row.closes) ? "decide" : null;
      if (!reason) continue;
      const closes = current?.closes ?? row.closes, due = reason === "again" ? row.again : closes && localDay(closes);
      entries.push({
        entry: `decide/${row.key}`, round: digest(JSON.stringify([reason, wordingOf(row), row.asked, due])),
        kind: "decide", item: row.key, title: row.question, line: context.say(reminders[reason]), where: null,
        since: row.asked ?? writtenAt(row.$.made), due, revision: row.$.revision.length <= 1_600 ? row.$.revision : null,
        from: author && (!solo || author.agent) ? { person: author.person, agent: author.agent?.id ?? null } : null,
        private: row.$.private,
      });
    }
    return { entries, next: Number.isFinite(next) ? new Date(next).toISOString() : null };
  },
  steps(one, stay) {
    if (stay.workspace.kind !== "team" || !one.revision) return [];
    const row = stay.get(decisions, one.item as DecisionKey);
    if (!row || row.$.revision !== one.revision || row.several || notes.visible(row, stay).archived || links(stay.all(decisions)).has(row.key)) return [];
    const shown = showPoll(row, poll(row, stay, context.now()), stay.me, true);
    if (shown.reminder !== "vote" && shown.reminder !== "revote") return [];
    const item = { key: row.key, title: row.question, revision: row.$.revision }, wording = wordingOf(row);
    return row.options.map(({ id, words }) => ({
      id, icon: "vote", name: { zh: words, en: words }, after: { zh: "已投票", en: "Voted" }, item,
      act: () => act(vote, { decision: row.key, wording, options: [id] }, [item.revision]),
    }));
  },
});
