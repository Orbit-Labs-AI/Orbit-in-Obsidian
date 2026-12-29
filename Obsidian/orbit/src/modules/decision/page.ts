import {
  archiveDecision, conclude, copyDecision, placeDecision, decisionFields, decisionStates, decisions, deleteDecision, objectToDecision, reopenDecision, restoreDecision, standing, startVote, turned, updateDecision, withdraw, wordingOf,
  type Decision, type DecisionKey, type Outcome,
} from "../../contracts/decision.ts";
import { act, type ItemCode, type ItemNow, type Line, type PartCode, type Row, type Seen, type Step, type Values } from "../../contracts/detail.ts";
import { tasks, updateTask, type Task } from "../../contracts/task.ts";
import type { Context, Day, Stay } from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { closed } from "../../shared/tasks.ts";
import { screens, withoutMarks } from "../../ui/index.ts";
import { cast, nothing } from "./ballots.ts";
import { hourOf } from "./dated.ts";
import { historyPart } from "./history.ts";
import { options } from "./options.ts";
import type { DecisionNotes } from "./places.ts";
import type { ProposalReads } from "./proposal.ts";
import { people } from "./people.ts";
import { managesDecision, ownerOf, personOf, poll, showPoll, type Poll, type Who } from "./poll.ts";
import { answer, links, stateOf, waiting } from "./read.ts";
import { votes, votesSay } from "./votes.ts";

const seen = (row: Decision | Task): Seen => ({ key: row.key, title: "question" in row ? withoutMarks(row.question) : row.title, revision: row.$.revision });
const remove = { zh: "移除关联", en: "Remove link" };
const restore = { zh: "恢复", en: "Restore" };
const restored = { zh: "已恢复", en: "Restored" };

const given = (outcome: Outcome) => outcome.words ? { words: outcome.words } : { outcome: outcome.options };

function steps(row: Decision, deleted: boolean, stay: Stay, current: Poll | null): Step[] {
  if (row.missingPack) return [];
  const { key, $: { revision } } = row, item = seen(row), which = { decisions: [key] }, steps: Step[] = [], owner = !current || managesDecision(current.owner, stay);
  const outcome = current ? current.outcome : standing(row), wording = wordingOf(row);
  if (current && !deleted && !row.archived) {
    const { state } = current, info = showPoll(row, current, stay.me, true), mine = info.ballots.find(one => one.voter === stay.me);
    if (owner && state === "draft" && row.options.length > 1) steps.push({ id: "start", name: startVote.name, after: { zh: "投票已开始", en: "The vote is open" }, item, icon: "vote", act: () => act(startVote, { decision: key, review: revision }, [revision]) });
    if (owner && state === "open" && current.count.tally.quorumMet && info.ballots.length) steps.push({ id: "end", name: { zh: "结束投票", en: "End the vote" }, after: { zh: "投票已结束，正在计票", en: "The vote has ended and is being counted" }, item, icon: "flag", act: () => act(conclude, { decision: key, wording, review: revision }, [revision]) });
    if (mine && info.canVote) steps.push({ id: "withdraw", name: withdraw.name, after: { zh: "已撤回你的选票", en: "Your vote is withdrawn" }, item, icon: "undo-2", act: () => cast(row, nothing), back: () => cast(row, mine) });
    if (outcome) steps.push({ id: "object", name: info.objections.some(one => one.person === stay.me) ? { zh: "修改我的异议", en: "Change my objection" } : objectToDecision.name, after: { zh: "已记下你的异议", en: "Your objection is noted" }, item, icon: "message-square", ...owner && { rare: true }, words: { name: { zh: "异议", en: "Objection" }, needed: true },
      act: ({ words }) => act(objectToDecision, { decision: key, wording, review: revision, words }, [revision]) });
    if (owner && outcome && !row.outcome) steps.push({ id: "reason", name: { zh: "补充理由", en: "Add the reason" }, after: { zh: "已写下理由", en: "The reason is written down" }, item, icon: "pencil", rare: true, words: { name: decisionFields.reason, needed: true },
      act: ({ words }) => act(conclude, { decision: key, wording, review: revision, ...given(outcome), reason: words }, [revision]) });
  }
  if (!owner) return steps;
  if (deleted || row.archived) steps.push({ id: "restore", name: restore, after: restored, item, icon: "archive-restore", act: () => act(restoreDecision, which, [revision]) });
  if (deleted) return steps;
  if (!row.archived) {
    if ((!current || current.owner === stay.me) && (outcome || current?.state === "tie" || current?.state === "unanswered")) steps.push({
      id: "reopen", name: reopenDecision.name, item, icon: "rotate-ccw", ...!outcome && { rare: true }, after: current && row.asked ? { zh: "重新开放投票，三天后截止", en: "The vote is open again, for three days" } : decisionStates.open,
      act: () => act(reopenDecision, { decision: key, ...current && row.asked && { closes: addDays(localDay(current.now), 3) } }, [revision]),
    });
    steps.push({ id: "archive", name: { zh: "归档", en: "Archive" }, item, icon: "archive", after: decisionFields.archived, rare: true, act: () => act(archiveDecision, which, [revision]) });
  }
  const frees = row.archived || outcome ? 0 : waiting(stay, key).filter(one => !one.archived && !closed(one)).length;
  steps.push({
    id: "delete", name: { zh: "删除", en: "Delete" }, item, icon: "trash-2", rare: true, destroys: true,
    after: { zh: "已移到回收站", en: "Moved to the trash" },
    ...frees && { says: [{ words: frees === 1 ? { zh: "1 项任务不再等它", en: "1 task no longer waits for it" } : { zh: "{n} 项任务不再等它", en: "{n} tasks no longer wait for it" }, with: { n: frees } }] },
    act: () => act(deleteDecision, which, [revision]),
  });
  return steps;
}

/** What the one sentence of facts needs at this point of a decision, and nothing else: whatever has a value here is said there. */
function facts(row: Decision, current: Poll | null, stay: Stay, over: boolean, resolve?: Who): Values {
  const wrote = stay.wrote(decisions, row.key, "outcome"), at = writtenAt(wrote), day = (moment: string | null | undefined) => moment ? localDay(moment) : null;
  if (over) return { over: true };
  if (!current) return standing(row) ? { closed: day(at), over: true } : { closes: day(row.closes) };
  const { state, owner, tieBreaker, closes } = current, turn = (person: string) => person === stay.me ? { choosing: true } : { decider: person };
  if (state === "draft") return { closes: day(closes) };
  if (state === "open") return { owner, closes: day(closes), hour: closes && hourOf(closes, localDay(closes) as Day) };
  if (state === "counting") return { counting: true };
  if (state === "tie") return { tie: true, anyway: row.majority, ...turn(tieBreaker) };
  if (state === "unanswered") return turn(owner);
  if (state !== "decided" && state !== "applied") return { over: true };
  return current.count.decidedBy === "votes" ? { voted: current.count.tally.ballots.length, closed: day(closes) } : { decider: personOf(wrote, resolve) || null, closed: day(at), over: true };
}

function follow(stay: Stay, tell: () => void) {
  const stop = [stay.live(decisions, {}, tell), stay.live(tasks, {}, tell), stay.rights(tell)];
  return () => { for (const end of stop) end(); };
}

export function page(context: Context, receipts: ProposalReads, notes: DecisionNotes, resolve?: Who): ItemCode {
  const team = context.workspace.kind === "team";
  const manages = (row: Decision, stay: Stay) => !row.archived && (!team || managesDecision(ownerOf(row, resolve), stay));
  const watchers = new Map<DecisionKey, Set<() => void>>();
  context.hear(turned, ({ decision }) => { for (const tell of watchers.get(decision) ?? []) tell(); });
  const who = people(context, resolve);
  /** Tells at once, and again when the records, the rights, a name or the hour change what the page says. */
  const told = (key: DecisionKey, stay: Stay, tell: () => void) => {
    const stop = [follow(stay, tell), who.follow(stay, tell), notes.watch(tell)], all = watchers.get(key) ?? new Set<() => void>();
    watchers.set(key, all);
    all.add(tell);
    return () => { for (const end of stop) end(); all.delete(tell); if (!all.size) watchers.delete(key); };
  };
  const rows = (make: (row: Decision, stay: Stay) => Row[]): PartCode => ({
    rows: (item, stay, show) => told(item as DecisionKey, stay, () => {
      const row = stay.get(decisions, item as DecisionKey);
      show(row ? make(row, stay) : []);
    }),
  });
  const pollOf = (row: Decision, stay: Stay) => team ? poll(row, stay, context.now(), resolve) : null;
  return {
    watch(item, stay, show) {
      const key = item as DecisionKey;
      let generation = 0;
      const tell = async () => {
        const at = ++generation, fate = stay.fate(decisions, key), gone = fate === "deleted";
        const stored = gone ? context.deleted(decisions, key) : stay.get(decisions, key);
        if (!stored) { show({ fate: fate === "on-its-way" ? fate : "unknown" }); return; }
        const row = notes.visible(stored, stay);
        const { question, priority, again, archived, $: { open, revision } } = row;
        const current = pollOf(row, stay), after = links(stay.all(decisions)).get(key) ?? [], state = !after.length && current ? current.state : stateOf(row, !!after.length);
        const outcome = current ? current.outcome : standing(row), over = archived || state === "replaced";
        const words = archived ? decisionFields.archived : current && state === "open" ? { zh: "投票中", en: "Voting" } : state === "unanswered" ? { zh: "没有得出结果", en: "No answer has won" } : state === "applied" ? { zh: "已决定并落实", en: "Decided and carried out" } : decisionStates[state];
        const mark = state === "replaced" ? "canceled" : outcome ? "done" : state === "counting" ? "waiting" : "todo";
        const decider = outcome?.preparedBy && (personOf(stay.wrote(decisions, key, "outcome"), resolve) || null);
        const preparedBy = decider && stay.say(who.name(decider, stay, outcome!.preparedBy!.agent));
        const values = { question, ...preparedBy && !over && { preparedBy }, priority: priority === "none" ? null : priority, again, options: row.options, reason: row.reason.length, background: row.background.length, ...facts(row, current, stay, over || gone, resolve) };
        const read = async (name: "reason" | "background") => row[name].length ? (gone ? context : stay).text(decisions, key, name) : { text: "", revision };
        const [reason, background] = await Promise.all([state === "open" && !gone && !archived ? { text: "", revision } : read("reason"), read("background")]);
        if (at !== generation || stay.signal.aborted || stay.fate(decisions, key) !== fate) return;
        const base = { item: seen(row), texts: { reason, background }, path: [], values, state: { words, mark } } as const;
        const actions = steps(row, gone, stay, current);
        if (archived && !stored.archived) actions.length = 0;
        if (!gone && !archived && !row.$.private && context.has(screens)) {
          const { note } = context.use(screens);
          if (note.peek() && stay.may(placeDecision).yes) actions.push({
            id: "place", icon: "file-plus", rare: true, name: placeDecision.name, item: base.item,
            after: { zh: "已插入决策", en: "Decision inserted" }, act: () => act(placeDecision, { decision: key }, []),
          });
          if (stay.may(copyDecision).yes) actions.push({
            id: "copy-block", icon: "copy", rare: true, name: copyDecision.name, item: base.item,
            after: { zh: "已复制决策块", en: "Copied decision block" }, act: () => act(copyDecision, { decision: key }, []),
          });
        }
        if (gone) { show({ ...base, fate: "deleted", lines: [], steps: actions }); return; }
        if (row.missingPack || open.some(one => one.is === "unreadable" || one.is === "incomplete")) {
          show({ ...base, fate: "damaged", lines: [{ tone: "warn", words: { zh: "内容不完整，暂时不能修改。", en: "This decision is incomplete. Wait for the missing parts before editing." } }] });
          return;
        }
        const lines: Line[] = [], said = (answers: readonly string[]) => answers.map(withoutMarks).join(stay.say({ zh: "、", en: ", " })) || stay.say({ zh: "已移除的选项", en: "a removed option" });
        for (const one of after) lines.push({ words: { zh: "已被“{title}”取代", en: "Replaced by “{title}”" }, with: { title: { item: one.key, title: withoutMarks(one.question) } } });
        const earlier = current?.state === "open" && current.count.needsRevote.includes(stay.me) && showPoll(row, current, stay.me, true).excluded.find(one => one.voter === stay.me);
        if (earlier) lines.push({ tone: "warn", words: { zh: "你投票后问题已修改。你当时选的是“{answer}”，请重新投票。", en: "The question changed after you voted. You had chosen “{answer}”. Please vote again." }, with: { answer: said([...earlier.labels, ...earlier.words ? [earlier.words] : []]) } });
        if (row.outcome && outcome !== row.outcome) lines.push(current && outcome
          ? { tone: "warn", words: { zh: "后来收到的有效选票改变了原来的决定：{words}", en: "A ballot delivered later changed the previous answer: {words}" }, with: { words: said(answer(row, row.outcome)) } }
          : { words: { zh: "作出决定“{words}”后，问题或选项已修改。", en: "The question or options have changed since you chose “{words}”." }, with: { words: said(answer(row, row.outcome)) } });
        const mayNot = !manages(row, stay) ? [...Object.keys(decisionFields), "waiting"] : current && (row.asked || outcome) ? ["question", "options", ...state === "open" ? [] : ["closes"], "reason"] : [...outcome || row.reason.length ? [] : ["reason"], ...row.options.length ? [] : ["options"]];
        const next = actions.find(one => one.id === "start")?.id;
        const now: ItemNow = { ...base, fate: "here", lines, steps: actions, open, mayNot, settles: manages(row, stay), ...next && { next } };
        show(now);
      };
      const refresh = () => {
        void tell().catch(error => {
          if (stay.signal.aborted) return;
          show({ fate: "unknown" });
          const ui = context.use(screens);
          ui.host.report(error, ui.here);
        });
      };
      const stop = told(key, stay, refresh);
      return () => { generation++; stop(); };
    },
    parts: {
      history: historyPart(context, who),
      options: { draw: options(context, who, receipts, resolve) },
      votes: {
        draw: votes(context, who, resolve),
        says: (item, stay, show) => told(item as DecisionKey, stay, () => {
          const row = stay.get(decisions, item as DecisionKey), current = row && pollOf(row, stay);
          if (!row || !current) { show(null, null); return; }
          const info = showPoll(row, current, stay.me, true);
          const count = current.state === "draft" ? (row.voters.length || null) : row.voters.length ? `${info.ballots.length}/${row.voters.length}` : (info.ballots.length || null);
          show(votesSay(row, current, info, stay.me, one => who.name(one, stay)), count);
        }),
      },
      objections: rows((row, stay) => {
        const current = pollOf(row, stay);
        return current ? showPoll(row, current, stay.me, true).objections.map(({ person, words }) => ({
          key: person, title: words, under: { words: { zh: "{who}", en: "{who}" }, with: { who: { person } } },
          ...person === stay.me && { remove: { name: { zh: "收回", en: "Take it back" }, act: act(objectToDecision, { decision: row.key, wording: wordingOf(row), review: row.$.revision, words: "" }, [row.$.revision]) } },
        })) : [];
      }),
      places: rows((row, stay) => notes.places(row.key, stay).map(({ file, path, state }) => ({
        key: file, title: path ?? stay.nameOf(file),
        under: { words: state === "deleted" ? { zh: "已删除", en: "Deleted" } : state === "archived" ? { zh: "已归档", en: "Archived" }
          : state === "pending" ? { zh: "等待同步", en: "Waiting for sync" } : { zh: "所在笔记", en: "Source note" } },
      }))),
      waiting: rows((row, stay) => waiting(stay, row.key).map(task => ({
        key: task.key, title: task.title, item: seen(task), mark: task.status,
        ...manages(row, stay) && { remove: { name: remove, act: act(updateTask, { tasks: [task.key], set: { prerequisites: { remove: [row.key] } } }, [task.$.revision]) } },
      }))),
      ...Object.fromEntries((["related", "follows", "replaces"] as const).map(field => [field, rows((row, stay) => [...new Set([...row[field], ...field === "related" ? notes.related.from(row.key, stay) : []])].map(key => ({
        key, title: stay.nameOf(key),
        ...manages(row, stay) && (field !== "related" || row.related.includes(key)) && { remove: { name: remove, act: act(updateDecision, { decision: row.key, set: { [field]: { remove: [key] } } }, [row.$.revision]) } },
      })))])),
    },
    choices(name, item, stay) {
      const row = item && stay.get(decisions, item as DecisionKey);
      if (!row) return [];
      const work = [...stay.all(tasks)].filter(one => !one.archived && !one.$.private);
      const others = [...stay.all(decisions)].filter(one => one.key !== item && !one.archived && !one.$.private);
      const choices = name === "waiting" ? work.filter(one => !closed(one) && !one.prerequisites.includes(row.key)) :
        name === "replaces" || name === "follows" ? others.filter(one => !row[name].includes(one.key)) : [...work, ...others].filter(one => !row.related.includes(one.key));
      return choices.map(one => ({ value: seen(one), title: seen(one).title }));
    },
    version(item, path, value, stay) {
      const row = stay.get(decisions, item as DecisionKey);
      if (!row) return;
      if (path === "outcome") {
        const result = decisions.fields.outcome.check(value);
        if (result.ok && result.value) return answer(row, result.value).join(stay.say({ zh: "、", en: ", " }));
      }
      const [field, id] = path.split("/");
      if (id && (field === "points" || field === "options")) {
        const point = value === undefined ? row[field].find(one => one.id === id) : decisions.fields[field].member.check(value);
        if (point && "words" in point) return point.words;
        if (point?.ok) return point.value.words;
      }
      return;
    },
    nameOf: (of, value, stay) => {
      if (of === "hour" || of === "preparedBy") return String(value);
      return of === "person" || of === "owner" || of === "decider" ? stay.say(who.name(String(value), stay)) : stay.nameOf(String(value));
    },
  };
}
