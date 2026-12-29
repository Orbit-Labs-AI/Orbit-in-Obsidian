import {
  archiveDecision, decisionFields, decisionStates, decisions, deleteDecision, reopenDecision, restoreDecision, standing, turned, updateDecision,
  type Decision, type DecisionKey,
} from "../../contracts/decision.ts";
import { act, type ItemCode, type ItemNow, type Line, type PartCode, type Row, type Seen, type Step } from "../../contracts/detail.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { tasks, updateTask, type Task } from "../../contracts/task.ts";
import { screens } from "../../ui/index.ts";
import type { Context, Stay } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { closed } from "../../shared/tasks.ts";
import { ownerOf, poll, type Poll } from "./poll.ts";
import { options } from "./options.ts";
import { answer, links, stateOf, waiting } from "./read.ts";

const seen = (row: Decision | Task): Seen => ({ key: row.key, title: "question" in row ? row.question : row.title, revision: row.$.revision });
const remove = { zh: "移除关联", en: "Remove link" };
const restore = { zh: "恢复", en: "Restore" };
const restored = { zh: "已恢复", en: "Restored" };

function steps(row: Decision, deleted: boolean, stay: Stay, current: Poll | null): Step[] {
  if (current && current.owner !== stay.me) return [];
  const decided = !!(current ? current.outcome : standing(row));
  const { key, $: { revision } } = row, item = seen(row), which = { decisions: [key] }, steps: Step[] = [];
  if (deleted || row.archived) steps.push({ id: "restore", name: restore, after: restored, item, icon: "archive-restore", act: () => act(restoreDecision, which, [revision]) });
  if (deleted) return steps;
  if (!row.archived) {
    if (decided || current?.state === "tie" || current?.state === "unanswered") steps.push({ id: "reopen", name: reopenDecision.name, item, icon: "rotate-ccw", after: decisionStates.open, act: () => act(reopenDecision, { decision: key, ...current && row.asked && { closes: addDays(localDay(current.now), 3) } }, [revision]) });
    steps.push({ id: "archive", name: { zh: "归档", en: "Archive" }, item, icon: "archive", after: decisionFields.archived, rare: true, act: () => act(archiveDecision, which, [revision]) });
  }
  const frees = row.archived || decided ? [] : waiting(stay, key).filter(one => !one.archived && !closed(one));
  steps.push({
    id: "delete", name: { zh: "删除", en: "Delete" }, item, icon: "trash-2", rare: true, destroys: true,
    after: { zh: "已移到回收站", en: "Moved to the trash" },
    says: [{ words: { zh: "决策和理由可以从回收站恢复。", en: "You can restore the decision and its reason from the trash." } },
      ...frees.map(one => ({ words: { zh: "“{title}”将不必再等这个决定。", en: "“{title}” will no longer wait for this decision." }, with: { title: one.title } }))],
    act: () => act(deleteDecision, which, [revision]),
  });
  return steps;
}

function follow(stay: Stay, tell: () => void) {
  const stop = [stay.live(decisions, {}, tell), stay.live(tasks, {}, tell), stay.rights(tell)];
  if (typeof stay.items === "function") stop.push(stay.items(identityReads, tell));
  if (typeof stay.on === "function") stay.on(identityChanged, tell);
  return () => { for (const end of stop) end(); };
}

export function page(context: Context): ItemCode {
  const team = context.workspace.kind === "team";
  const manages = (row: Decision, stay: Stay) => !row.archived && (!team || ownerOf(row) === stay.me);
  const watchers = new Map<DecisionKey, Set<() => void>>();
  context.hear(turned, ({ decision }) => { for (const tell of watchers.get(decision) ?? []) tell(); });
  let identityNow: IdentityReads | undefined;
  const stopIdentity = context.items(identityReads, items => {
    const item = items[0];
    if (!item) { identityNow = undefined; return; }
    if (item.code) { identityNow = item.code; return; }
    void item.load().then(code => { if (!context.signal.aborted) identityNow = code; }, () => {});
  });
  context.defer(stopIdentity);
  const rows = (make: (row: Decision, stay: Stay) => Row[]): PartCode => ({
    rows: (item, stay, show) => follow(stay, () => {
      const row = stay.get(decisions, item as DecisionKey);
      show(row ? make(row, stay) : []);
    }),
  });
  return {
    watch(item, stay, show) {
      const key = item as DecisionKey;
      let generation = 0;
      const tell = async () => {
        const at = ++generation, fate = stay.fate(decisions, key), gone = fate === "deleted";
        const row = gone ? context.deleted(decisions, key) : stay.get(decisions, key);
        if (!row) { show({ fate: fate === "on-its-way" ? fate : "unknown" }); return; }
        const { question, priority, again, archived, $: { open, revision } } = row;
        const current = team ? poll(row, stay, context.now()) : null;
        const after = links(stay.all(decisions)).get(key) ?? [], state = !after.length && current ? current.state : stateOf(row, !!after.length);
        const outcome = current ? current.outcome : standing(row);
        const words = archived ? decisionFields.archived : current && state === "open" ? { zh: "投票中", en: "Voting" } : decisionStates[state];
        const mark = state === "replaced" ? "canceled" : outcome ? "done" : state === "counting" ? "waiting" : "todo";
        const closes = current?.closes ?? row.closes;
        const values = { question, priority: priority === "none" ? null : priority, closes: closes && localDay(closes), again, options: row.options, reason: row.reason.length, background: row.background.length };
        const read = async (name: "reason" | "background") => row[name].length ? (gone ? context : stay).text(decisions, key, name) : { text: "", revision };
        const [reason, background] = await Promise.all([state === "open" && !gone && !archived ? { text: "", revision } : read("reason"), read("background")]);
        if (at !== generation || stay.signal.aborted || stay.fate(decisions, key) !== fate) return;
        const base = { item: seen(row), texts: { reason, background }, path: [], values, state: { words, mark } } as const;
        const actions = steps(row, gone, stay, current);
        if (gone) { show({ ...base, fate: "deleted", lines: [], steps: actions }); return; }
        if (open.some(one => one.is === "unreadable" || one.is === "incomplete")) {
          show({ ...base, fate: "damaged", lines: [{ tone: "warn", words: { zh: "内容不完整，暂时不能修改。", en: "This decision is incomplete. Wait for the missing parts before editing." } }] });
          return;
        }
        const lines: Line[] = [];
        if (outcome || row.outcome) lines.push({
          words: outcome ? { zh: "决定：{words}", en: "Decision: {words}" } : { zh: "作出决定“{words}”后，问题或选项有了变化。", en: "The question or options have changed since you chose “{words}”." },
          with: { words: answer(row, outcome ?? row.outcome).join(stay.say({ zh: "、", en: ", " })) || stay.say({ zh: "已移除的选项", en: "a removed option" }) },
        });
        for (const one of after) lines.push({ words: { zh: "已被“{title}”取代", en: "Replaced by “{title}”" }, with: { title: { item: one.key, title: one.question } } });
        if (current && outcome && row.outcome && outcome !== row.outcome) lines.push({
          tone: "warn", words: { zh: "后来收到的有效选票改变了原来的决定：{words}", en: "A ballot delivered later changed the previous answer: {words}" },
          with: { words: answer(row, row.outcome).join(", ") },
        });
        const mayNot = !manages(row, stay) ? [...Object.keys(decisionFields), "waiting"] : current && (row.asked || outcome) ? ["question", ...state === "open" ? [] : ["closes"], "reason"] : [];
        const now: ItemNow = { ...base, fate: "here", lines, steps: actions, open, mayNot };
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
      const stop = follow(stay, refresh), listeners = watchers.get(key) ?? new Set<() => void>();
      watchers.set(key, listeners);
      listeners.add(refresh);
      return () => { generation++; stop(); listeners.delete(refresh); if (!listeners.size) watchers.delete(key); };
    },
    parts: {
      options: { draw: options(context) },
      waiting: rows((row, stay) => waiting(stay, row.key).map(task => ({
        key: task.key, title: task.title, item: seen(task), mark: task.status,
        ...manages(row, stay) && { remove: { name: remove, act: act(updateTask, { tasks: [task.key], set: { prerequisites: { remove: [row.key] } } }, [task.$.revision]) } },
      }))),
      ...Object.fromEntries((["related", "follows", "replaces"] as const).map(field => [field, rows((row, stay) => row[field].map(key => ({
        key, title: stay.nameOf(key),
        ...manages(row, stay) && { remove: { name: remove, act: act(updateDecision, { decision: row.key, set: { [field]: { remove: [key] } } }, [row.$.revision]) } },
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
      if (of === "person") {
        const [zh, en] = authorLabel(nameAuthor({ person: String(value) }, {
          me: stay.me,
          workspace: stay.workspace.kind,
          device: context.device,
          identity: identityNow,
          nameOf: id => stay.nameOf(id),
        }));
        return stay.say({ zh, en });
      }
      return stay.nameOf(String(value));
    },
  };
}
