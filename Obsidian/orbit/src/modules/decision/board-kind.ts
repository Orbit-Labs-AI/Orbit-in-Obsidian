import type { KindCode, KindRow, Value } from "../../contracts/board.ts";
import type { Mark } from "../../contracts/detail.ts";
import { decisions, decisionStates, standing, turned, type Decision, type DecisionState } from "../../contracts/decision.ts";
import { identityChanged } from "../../contracts/identity.ts";
import { priorities } from "../../contracts/task.ts";
import type { Context, Look, Stay } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { poll, showPoll, type Who } from "./poll.ts";
import { answer, links, stateOf } from "./read.ts";

const TEAM_ORDER: readonly DecisionState[] = ["open", "tie", "unanswered", "counting", "draft", "incomplete", "decided", "applied", "replaced"];
const SOLO_ORDER: readonly DecisionState[] = ["open", "decided", "replaced"];
const CLOSED_STATES = new Set<DecisionState>(["decided", "applied", "replaced"]);
const RECENT_DAYS = -30;

function markOf(state: DecisionState, archived: boolean): Mark {
  if (archived || state === "replaced") return "canceled";
  if (state === "decided" || state === "applied") return "done";
  if (state === "tie" || state === "unanswered" || state === "incomplete") return "waiting";
  if (state === "counting") return "in-review";
  return state === "draft" ? "backlog" : "in-progress";
}

function decisionRow(row: Decision, replaced: boolean, look: Look, context: Context, today: string, who?: Who): KindRow {
  const team = context.workspace.kind === "team";
  const now = context.now();
  const cutoff = addDays(today, RECENT_DAYS);
  const current = team ? poll(row, look, now, who) : null;
  const st: DecisionState = current ? current.state : stateOf(row, replaced);
  const out = current ? current.outcome : standing(row);
  const outWords = answer(row, out).join(", ");
  const closes = current ? current.closes : row.closes;
  const closesDay = closes ? localDay(closes) : null;
  const shown = current ? showPoll(row, current, look.by.person, !row.archived && !replaced) : null;
  const cast = shown ? shown.ballots.length : 0;
  const eligible = shown ? (shown.voters.length ? shown.voters.length : Math.max(cast, shown.quorum)) : 0;
  const votesText = team && row.asked ? cast + "/" + eligible : null;
  const due = Boolean(!row.archived && !replaced && out && row.again && row.again <= today);
  const closedAt = out ? look.wrote(decisions, row.key, "outcome")?.at : null;
  const closedDay = closedAt ? localDay(closedAt) : (closesDay ?? localDay(row.$.made.at ?? now));
  const older = Boolean(!row.archived && CLOSED_STATES.has(st) && !due && closedDay < cutoff);
  const ownerName = current?.owner ? (look.nameOf(current.owner as never) || current.owner) : null;
  const values: Record<string, Value> = {
    state: st,
    closes: closesDay,
    outcome: outWords || null,
    priority: row.priority,
    again: row.again,
    due,
    older,
    archived: row.archived,
    ...(team ? { votes: votesText, owner: ownerName, waitingMe: Boolean(shown?.reminder) } : {}),
  };
  const search = [row.background, row.reason, outWords, ...row.options.map(one => one.words)].filter(Boolean).join(" ");
  return {
    key: row.key,
    title: row.question,
    revision: row.$.revision,
    mark: markOf(st, row.archived),
    values,
    ...(search ? { search } : {}),
  };
}

export function decisionBoardCode(context: Context, who?: Who): KindCode {
  const turnedListeners = new WeakMap<Stay, Set<() => void>>();
  return {
    rows(look: Look, today: string): readonly KindRow[] {
      const all = [...look.all(decisions)];
      const next = links(all);
      return all.map(row => decisionRow(row, Boolean(next.get(row.key)?.length), look, context, today, who));
    },
    watch(stay: Stay, again: () => void) {
      let set = turnedListeners.get(stay);
      if (!set) {
        set = new Set();
        turnedListeners.set(stay, set);
        const notify = () => { for (const fn of [...set!]) fn(); };
        stay.on(turned, notify);
        stay.on(identityChanged, notify);
      }
      set.add(again);
      const stopLive = stay.live(decisions, {}, () => again());
      return () => {
        set!.delete(again);
        stopLive();
      };
    },
    values(field: string) {
      if (field === "state") {
        const list = context.workspace.kind === "team" ? TEAM_ORDER : SOLO_ORDER;
        return list.map(id => ({ value: id, label: context.say(decisionStates[id]) }));
      }
      if (field === "priority") {
        return Object.entries(priorities).reverse().map(([id, name]) => ({ value: id, label: context.say(name) }));
      }
      return [];
    },
  };
}
