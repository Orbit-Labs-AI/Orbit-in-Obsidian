import { decisions, standing, startVote, vote, wordingOf, type DecisionKey } from "../../contracts/decision.ts";
import { act } from "../../contracts/detail.ts";
import { classifyHold, holdLine, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import type { DecisionNotes } from "./places.ts";
import { digest, type Context } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { beginningOf, nextStage, stageOf } from "../../shared/due.ts";
import { blocked, personOf, poll, showPoll, type Who } from "./poll.ts";
import { links } from "./read.ts";

export const reminders = {
  start: { zh: "开始投票", en: "Start the vote" },
  vote: { zh: "请投票", en: "Cast your vote" },
  revote: { zh: "问题变了，请重新投票", en: "The question changed. Vote again" },
  tie: { zh: "平票，请拍板", en: "Break the tie" },
  decide: { zh: "等你决定", en: "Decide" },
  again: { zh: "再看一次这个决定", en: "Look at this decision again" },
};

const INLINE_MIN_OPTIONS = 2;
const INLINE_MAX_OPTIONS = 6;

export const waitingDecisions = (context: Context, notes?: DecisionNotes, who?: Who): WaitingSource => ({
  read(eye) {
    const now = context.now(), today = localDay(now), me = eye.by.person, solo = context.workspace.kind === "solo";
    const entries: Found[] = [], rows = [...eye.all(decisions)], after = links(rows);
    let next = Infinity;
    for (const row of rows) {
      if ((notes ? notes.visible(row, eye).archived : row.archived) || row.$.private || after.has(row.key)) continue;
      const author = authorOf(row.$.made);
      const person = solo ? author?.person : (personOf(row.$.made, who) || null);
      const from = author && person && (!solo || author.agent)
        ? { person, agent: author.agent?.id ?? null, ...(author.agent?.model ? { model: author.agent.model } : {}) }
        : null;
      if (blocked(row)) {
        const hold = classifyHold(row.$.open) ?? "conflict";
        entries.push({
          entry: `held/${row.key}`,
          round: `${hold}:${row.$.revision}`,
          kind: "settle",
          item: row.key,
          title: row.question || context.say({ zh: "暂不可读的决策", en: "Unavailable decision" }),
          line: context.say(holdLine(hold, solo)),
          where: null,
          since: writtenAt(row.$.last),
          due: row.closes ? localDay(row.closes) : null,
          from,
          revision: row.$.revision.length <= 1_600 ? row.$.revision : null,
          private: row.$.private,
          hold,
        });
        continue;
      }
      const current = solo ? null : poll(row, eye, now, who);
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
        from,
        private: row.$.private,
      });
    }
    return { entries, next: Number.isFinite(next) ? new Date(next).toISOString() : null };
  },
  steps(one, stay) {
    if (stay.workspace.kind !== "team" || !one.revision || one.hold) return [];
    const row = stay.get(decisions, one.item as DecisionKey);
    if (!row || row.$.revision !== one.revision || (notes ? notes.visible(row, stay).archived : row.archived) || links(stay.all(decisions)).has(row.key)) return [];
    const shown = showPoll(row, poll(row, stay, context.now(), who), stay.me, true);
    const item = { key: row.key, title: row.question, revision: row.$.revision };
    if (shown.reminder === "start") {
      return [{
        id: "start-vote",
        icon: "play",
        name: reminders.start,
        after: { zh: "已开始投票", en: "Voting started" },
        item,
        act: () => act(startVote, { decision: row.key, review: item.revision }, [item.revision]),
      }];
    }
    if (shown.reminder !== "vote" && shown.reminder !== "revote") return [];
    if (row.several || row.own || row.options.length < INLINE_MIN_OPTIONS || row.options.length > INLINE_MAX_OPTIONS) return [];
    const wording = wordingOf(row);
    return row.options.map(({ id, words }) => ({
      id, icon: "vote", name: { zh: words, en: words }, after: { zh: "已投票", en: "Voted" }, item,
      act: () => act(vote, { decision: row.key, wording, options: [id] }, [item.revision]),
    }));
  },
});

export const progressDecisions = (context: Context, notes?: DecisionNotes, who?: Who): WaitingSource => ({
  read(eye) {
    const now = context.now(), solo = context.workspace.kind === "solo";
    const entries: Found[] = [], rows = [...eye.all(decisions)], after = links(rows);
    for (const row of rows) {
      if ((notes ? notes.visible(row, eye).archived : row.archived) || row.$.private || after.has(row.key) || blocked(row)) continue;
      const current = solo ? null : poll(row, eye, now, who);
      const outcome = current ? current.outcome : standing(row);
      if (!outcome) continue;
      const chosenLabels = outcome.chosen?.length
        ? outcome.chosen
        : outcome.options.map(id => row.options.find(opt => opt.id === id)?.words ?? id);
      const summary = [...chosenLabels, ...(outcome.words ? [outcome.words] : [])].filter(Boolean).join(" / ");
      const stamp = eye.wrote(decisions, row.key, "outcome") ?? row.$.last;
      const author = authorOf(stamp);
      const person = solo ? author?.person : (personOf(stamp, who) || null);
      entries.push({
        entry: `progress/decide/${row.key}`,
        round: digest(JSON.stringify([outcome.wording, outcome.options, outcome.words ?? ""])),
        kind: "decide",
        item: row.key,
        title: row.question,
        line: summary ? context.say({ zh: `已有结论：${summary}`, en: `Decided: ${summary}` }) : context.say({ zh: "已有结论", en: "Decision concluded" }),
        where: null,
        since: writtenAt(stamp),
        due: row.again ?? null,
        from: author && person && (!solo || author.agent) ? { person, agent: author.agent?.id ?? null, ...(author.agent?.model ? { model: author.agent.model } : {}) } : null,
        revision: row.$.revision.length <= 1_600 ? row.$.revision : null,
        private: row.$.private,
      });
    }
    return { entries };
  },
});
