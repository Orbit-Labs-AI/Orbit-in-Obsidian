import { applyDecision, type Decision } from "../../contracts/decision.ts";
import type { Send } from "../../contracts/detail.ts";
import { tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Of, Plan, Stay } from "../../kernel/index.ts";
import { closed } from "../../shared/tasks.ts";
import {
  ActionRow, asWritten, Button, Disclosure, h, PlainField, Segmented, sentence, state,
  type Child, type From, type Keep, type Life, type State, type Words,
} from "../../ui/index.ts";
import { pair, why } from "./list.ts";

type Steps = Of<typeof applyDecision.input>;
const actions = [
  { id: "keep", label: ["不变", "Keep"] }, { id: "start", label: ["开始", "Start"] }, { id: "cancel", label: ["取消", "Cancel"] },
] as const;
export function application(
  stay: Stay, send: Send, life: Life, current: () => Decision | undefined, keep: (id: string) => Keep,
  prose: (id: string, label: Words, value: State<string>) => Child, error: State<Words | null>,
) {
  const title = state(""), related = state<readonly Task[]>([]);
  const edits = new Map<TaskKey, { action: State<string>; give: State<string> }>();
  const shown = state<{ plan: Plan; input: Steps; lines: Words[] } | null>(null);
  life.effect(() => {
    const row = current();
    if (!row?.asked) return;
    return stay.live(tasks, { where: task => !task.$.private && !task.archived && !closed(task) &&
      (task.prerequisites.includes(row.key) || row.related.includes(task.key) || task.related.includes(row.key)) }, rows => {
      related.value = rows;
      shown.value = null;
    });
  });
  return (row: Decision) => {
    const preview = shown.value, revision = row.$.revision;
    const save = async ({ event }: From) => {
      error.value = null;
      try {
        if (preview) {
          await send({ by: applyDecision, input: preview.input, expect: [revision] }, event, { plan: preview.plan.seal });
          keep("follow-up").write("text", null);
          title.value = ""; edits.clear(); shown.value = null;
          return;
        }
        const lines: Words[] = [], start: TaskKey[] = [], cancel: TaskKey[] = [];
        const assign = related.peek().flatMap(task => {
          const edit = edits.get(task.key)!, action = edit.action.peek(), person = edit.give.peek().trim();
          if (action === "start") { start.push(task.key); lines.push([`开始：${task.title}`, `Start: ${task.title}`]); }
          if (action === "cancel") { cancel.push(task.key); lines.push([`取消：${task.title}`, `Cancel: ${task.title}`]); }
          if (!person || action === "cancel") return [];
          lines.push([`将“${task.title}”交给 ${person}`, `Give “${task.title}” to ${person}`]);
          return [{ task: task.key, add: [{ to: "person" as const, person }] }];
        });
        const next = title.peek().trim();
        if (next) lines.push([`新建：${next}`, `Create: ${next}`]);
        if (!lines.length) { error.value = ["请先选择要改的任务或写下新任务。", "Choose a task to change or write a new one first."]; return; }
        const input = { decision: row.key, review: revision, start, cancel, assign, create: next ? [next] : [] };
        const { plan } = await send({ by: applyDecision, input, expect: [revision] }, event, { dry: true });
        if (plan) shown.value = { input, lines, plan };
      } catch (failure) { error.value = why(failure); shown.value = null; }
    };
    return h(Disclosure, { label: pair(applyDecision.name), place: "decision.apply", folds: [{ id: "apply", says: pair(applyDecision.name), draw: () => [
      preview ? preview.lines.map(words => sentence(["{step}", "{step}"], { step: words })) : [
        ...related.value.map(({ key, title }) => {
          if (!edits.has(key)) edits.set(key, { action: state("keep"), give: state("") });
          const { action, give } = edits.get(key)!;
          return [
            sentence(["{task}", "{task}"], { task: asWritten(title) }),
            h(Segmented, { key, label: asWritten(title), value: action, options: actions }),
            action.value !== "cancel" && h(PlainField, { key: "assign:" + key, label: ["同时交给（成员 ID）", "Also give to (member ID)"], value: give, keep: keep("assign:" + key) }),
          ];
        }),
        prose("follow-up", ["新建后续任务", "New follow-up task"], title),
      ],
      h(ActionRow, { label: pair(applyDecision.name) },
        h(Button, { tone: "main", label: preview ? ["确认落实", "Confirm changes"] : ["预览改动", "Preview changes"], onPress: save }),
        preview && h(Button, { label: ["返回修改", "Back to edit"], onPress: () => { shown.value = null; } })) ] }] });
  };
}
