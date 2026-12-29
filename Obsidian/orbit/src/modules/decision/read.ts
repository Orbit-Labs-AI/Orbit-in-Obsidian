import {
  conclude, decisionModule, decisions, getDecision, reopenDecision, standing, wordingOf, startVote, vote, turned,
  type Decision, type DecisionKey, type DecisionState, type Outcome,
} from "../../contracts/decision.ts";
import { identityChanged } from "../../contracts/identity.ts";
import { tasks, type Task, type TieSource } from "../../contracts/task.ts";
import { Refusal, type Context, type Implementation, type Key, type Look } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { addDays, localDay } from "../../shared/day.ts";

import type { DecisionNotes } from "./places.ts";
import type { ProposalReads } from "./proposal.ts";
import { personOf, poll, settled, showPoll, type Who } from "./poll.ts";

export const answer = (row: Decision, result: Outcome | null = standing(row)): string[] =>
  result?.words ? [result.words] : result?.options.flatMap((id, at) => row.options.find(one => one.id === id)?.words ?? result.chosen?.[at] ?? []) ?? [];
export const stateOf = (row: Decision, replaced: boolean): DecisionState => replaced ? "replaced" : row.missingPack ? "incomplete" : standing(row) ? "decided" : "open";
const fold = (words: string) => words.normalize("NFKC").toLowerCase();
const rank = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };

export function links(rows: Iterable<Decision>) {
  const next = new Map<DecisionKey, Decision[]>();
  for (const row of rows) for (const key of row.replaces) {
    const list = next.get(key);
    if (list) list.push(row); else next.set(key, [row]);
  }
  return next;
}

function forIndex(look: Look, context: Context, notes: DecisionNotes, who?: Who): (key: string) => ReturnType<TieSource["read"]> {
  let next: ReturnType<typeof links> | undefined;
  const done = (row: Decision) => settled(row, look, context.now(), context.workspace.kind === "team", who);
  return key => {
    const first = key as DecisionKey, row = look.get(decisions, first);
    if (!row) return look.fate(decisions, first) === "deleted" ? { title: "", state: "canceled" } : undefined;
    if (notes.visible(row, look).archived) return { title: row.question, state: "canceled" };
    if (done(row)) return { title: row.question, state: "finished" };
    next ??= links(look.all(decisions));
    const seen = new Set([row]);
    for (const one of seen) {
      if (one.archived || done(one)) continue;
      const after = next.get(one.key);
      if (!after?.length) return { title: one.question, state: "open" };
      for (const other of after) seen.add(other);
    }
    return { title: row.question, state: [...seen].some(one => one.archived || done(one)) ? "finished" : "open" };
  };
}

export function source(context: Context, notes: DecisionNotes, who?: Who): TieSource {
  const listeners = new Set<() => void>();
  const notify = () => { for (const refresh of listeners) refresh(); };
  context.hear(turned, notify);
  context.hear(identityChanged, notify);
  return {
    watch: (stay, refresh) => {
      const stop = stay.live(decisions, {}, refresh), end = notes.watch(refresh);
      listeners.add(refresh);
      return () => { stop(); end(); listeners.delete(refresh); };
    },
    read: (key, look) => forIndex(look, context, notes, who)(key),
    related: (key, look) => notes.related.from(key, look),
    forIndex: look => forIndex(look, context, notes, who),
  };
}

export const waiting = (look: Look, key: DecisionKey) => [...look.all(tasks)].filter(one => one.prerequisites.includes(key));

export function reads(context: Context, receipts: ProposalReads, notes: DecisionNotes, who?: Who): Pick<Implementation<typeof decisionModule>["operations"], "getDecision" | "listDecisions"> {
  const team = context.workspace.kind === "team";
  const due = (row: Decision) => !row.archived && !!row.again && row.again <= addDays(localDay(context.now()), 3);
  return {
    async getDecision({ decision }, eye) {
      const stored = eye.get(decisions, decision);
      if (!stored) throw new Refusal("missing", getDecision.refuses!.missing!);
      const row = notes.visible(stored, eye);
      const { question, options, points, closes, again, priority, archived, replaces, follows } = row;
      const named = (key: Key) => ({ key, title: eye.nameOf(key).slice(0, 300) });
      const replacedBy = links(eye.all(decisions)).get(decision) ?? [], current = team ? poll(row, eye, context.now(), who) : null;
      const state = replacedBy.length ? "replaced" : current?.state ?? stateOf(row, false);
      const pollData = current && showPoll(row, current, eye.by.person, !archived && !replacedBy.length);
      const outcome = current ? current.outcome : standing(row);
      const stamp = eye.wrote(decisions, decision, "outcome") ?? row.$.last;
      const author = authorOf(stamp), person = team ? (personOf(stamp, who) || null) : (author?.person ?? null);
      const by = { person, agent: author?.agent?.id ?? null, at: writtenAt(stamp) };
      const [background, reason] = await Promise.all([eye.text(decisions, decision, "background"), eye.text(decisions, decision, "reason")]);
      const proposal = !replacedBy.length && receipts.suggestion(row, current, eye);
      const related = new Set([...row.related, ...notes.related.from(decision, eye)]);
      for (const { file } of notes.places(decision, eye)) related.add(file);
      for (const task of eye.all(tasks)) if (task.related.includes(decision)) related.add(task.key);
      return {
        decision, revision: row.$.revision, wording: wordingOf(row), question, closes: current?.closes ?? closes, again, priority, archived, state,
        ...pollData && { poll: pollData }, ...proposal && { proposal },
        background: background.text, reason: reason.text, due: (state === "decided" || state === "applied") && due(row),
        options: options.map(one => {
          const side = (side: "for" | "against") => points.filter(p => p.option === one.id && p.side === side).map(({ id, words }) => ({ id, words }));
          return { ...one, for: side("for"), against: side("against") };
        }),
        outcome: outcome && { ...outcome.preparedBy && { preparedBy: outcome.preparedBy }, by: current && outcome !== row.outcome ? { person: null, agent: null, at: current.closes } : by, options: outcome.options, words: outcome.words ?? null },
        earlier: row.outcome && outcome !== row.outcome ? { by, words: answer(row, row.outcome) } : null,
        waiting: waiting(eye, decision).slice(0, 100).map(task => named(task.key)), related: [...related].slice(0, 200).map(named),
        follows: follows.map(named), replaces: replaces.map(named), replacedBy: replacedBy.slice(0, 100).map(one => named(one.key)),
        step: archived || state === "replaced" || state === "incomplete" || state === "counting" ? null
          : !pollData ? outcome ? reopenDecision.id : conclude.id
          : pollData.canVote ? vote.id : pollData.reminder === "tie" ? conclude.id : pollData.owner !== eye.by.person || state === "tie" ? null
          : state === "draft" ? startVote.id : outcome ? reopenDecision.id : conclude.id,
      };
    },
    async listDecisions({ search, states, archived, due: onlyDue, about, limit = 100, after, trash, archiveOnly }, eye) {
      const all = [...eye.all(decisions)].map(row => notes.visible(row, eye)), next = links(all), counts = new Map<string, number>();
      let task: Task | undefined;
      for (const one of eye.all(tasks)) {
        if (one.key === about) task = one;
        for (const key of one.prerequisites) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const rows = (trash ? [...eye.deletedOf(decisions)] : all).filter(row => (archiveOnly ? row.archived : trash || archived || !row.archived) &&
        (!about || row.related.includes(about) || notes.places(row.key, eye).some(place => place.file === about) || task?.prerequisites.includes(row.key) || task?.related.includes(row.key) ||
          [...row.follows, ...row.replaces, ...next.get(row.key)?.map(one => one.key) ?? []].some(key => key === about)));
      const query = fold(search?.trim() ?? ""), keys = rows.map(row => row.key);
      const [background, reason] = query ? await Promise.all([eye.texts(decisions, keys, "background"), eye.texts(decisions, keys, "reason")]) : [];
      const found = rows.flatMap(row => {
        const { key, question, priority, again, archived } = row, current = team ? poll(row, eye, context.now(), who) : null;
        const state = next.has(key) ? "replaced" : current?.state ?? stateOf(row, false), reminder = current && !trash ? showPoll(row, current, eye.by.person, !archived && state !== "replaced").reminder : null, soon = !trash && (state === "decided" || state === "applied") && due(row);
        const closes = current?.closes ?? row.closes, outcome = answer(row, current ? current.outcome : standing(row));
        if (states && !states.includes(state) || onlyDue && !soon || query && ![question, ...row.options.map(o => o.words), ...outcome, background?.get(key), reason?.get(key)].some(s => s && fold(s).includes(query))) return [];
        const group = state === "replaced" ? 3 : soon ? 1 : state === "decided" || state === "applied" ? 2 : 0;
        const date = group === 0 ? closes : group === 1 ? again : writtenAt(eye.wrote(decisions, key, "outcome") ?? row.$.last);
        const at = date ? Date.parse(date) * (group < 2 ? 1 : -1) : Infinity;
        return [{ group, at, row: { key, revision: row.$.revision, state, question, outcome, priority, closes, again, archived, due: soon, waiting: counts.get(key) ?? 0, ...reminder && { reminder } } }];
      }).sort((a, b) => a.group - b.group || a.at - b.at || rank[a.row.priority] - rank[b.row.priority] || a.row.key.localeCompare(b.row.key));
      const start = after ? found.findIndex(one => one.row.key === after) + 1 : 0;
      const page = found.slice(start, start + limit).map(one => one.row);
      return { decisions: page, more: start + limit < found.length ? page.at(-1)!.key : null };
    },
  };
}
