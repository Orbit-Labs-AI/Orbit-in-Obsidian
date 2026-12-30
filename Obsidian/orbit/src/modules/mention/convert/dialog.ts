import { openNote } from "../../../contracts/detail.ts";
import { registeredFiles } from "../../../contracts/document.ts";
import { mentionFailure } from "../../../contracts/inbox.ts";
import { convertMention, openConvert } from "../../../contracts/mention.ts";
import { projects, type Project, type ProjectKey } from "../../../contracts/project.ts";
import { priorities, tasks, type Priority, type Task } from "../../../contracts/task.ts";
import { Refusal, type Context, type Draw, type Of } from "../../../kernel/index.ts";
import { isDay } from "../../../shared/day.ts";
import { closed } from "../../../shared/tasks.ts";
import {
  ActionRow, AlertBar, asWritten, Button, DateField, h, mount, pair, Picker, Segmented, sentence,
  state, WritingField, type Words,
} from "../../../ui/index.ts";

type Source = Of<typeof openConvert.input>;
const create: Words = ["新建任务", "Create task"], attach: Words = ["关联已有任务", "Attach to a task"];
const duePattern = /(?:📅\s*|\bdue\s*:?\s*|截止[：:]?\s*)(\d{4}-\d{2}-\d{2})/iu;

export function suggestion(words: string) {
  const due = duePattern.exec(words)?.[1];
  const title = words.split("\n", 1)[0]!.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s*)?)?/, "")
    .replace(/@(?:\{[^{}]+\}|[\p{L}\p{N}_-]+)/gu, "").replace(duePattern, "")
    .replace(/[⏫🔼🔽]/gu, "").replace(/^\s*[，,：:]+/, "").trim().slice(0, 300);
  const priority: Priority = words.includes("⏫") ? "high" : words.includes("🔼") ? "medium" : words.includes("🔽") ? "low" : "none";
  return { title, priority, due: isDay(due) ? due : "" };
}

export const drawConversion = (context: Context): Draw => (screen, stay) => {
  const from = screen.input as Source, first = suggestion(from.words);
  mount(screen, stay, surface => {
    const kind = state("create"), title = state(first.title), due = state<string>(first.due), priority = state<string>(first.priority);
    const project = state(""), selected = state(""), chosen = state<Task | undefined>(undefined), extra = state(false), trouble = state<Words | null>(null);
    const available = surface.live<Task>(tasks, { where: (row: Task) => !row.archived && !row.$.private && !closed(row) });
    const groups = surface.live<Project>(projects, { where: (row: Project) => !row.archived && !row.$.private });
    const submit = async (event: Event, seen: Task | undefined) => {
      if (kind.peek() === "link" && !seen) return;
      try {
        const mode = kind.peek() === "link" && seen
          ? { kind: "link" as const, task: seen.key, expect: seen.$.revision }
          : { kind: "create" as const, title: title.peek().trim(), priority: priority.peek() as Priority,
            ...due.peek() && { due: due.peek() }, ...project.peek() && { project: project.peek() as ProjectKey },
            assignees: [{ to: "person" as const, person: stay.me }] };
        await stay.call(convertMention, { ...from, mode }, { press: screen.pressed(event) });
        screen.close();
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        trouble.value = pair(error.says);
        if (from.reminder) context.emit(mentionFailure, { ...from.reminder, why: error.says }, stay);
      }
    };
    return () => {
      const creating = kind.value === "create", seen = chosen.value;
      const label = creating ? create : attach;
      const path = from.file ? stay.get(registeredFiles, from.file)?.path : undefined;
      return [
        h(Segmented, { label: pair(openConvert.name), value: kind, options: [{ id: "create", label: create }, { id: "link", label: attach }] }),
        sentence(["{words}", "{words}"], { words: asWritten(from.words) }, "side"),
        from.file && h(Button, { label: ["查看原文", "Open passage"], onPress: () => stay.call(openNote, { file: from.file!, words: from.words, beside: true }) }),
        creating ? h(WritingField, { label: ["任务标题", "Task title"], value: title, lines: "one", first: true, ...(path ? { path } : {}) })
          : h(Picker, { label: ["任务", "Task"], kind: "tasks", options: available.value.map(row => ({ id: row.key, label: asWritten(row.title) })), value: selected, searchable: true, onPick: option => { chosen.value = available.peek().find(row => row.key === option.id); } }),
        creating && extra.value && [
          h(DateField, { label: ["截止日期", "Due date"], value: due }),
          h(Picker, { label: ["优先级", "Priority"], value: priority, options: Object.entries(priorities).map(([id, name]) => ({ id, label: pair(name) })) }),
          groups.value.length > 0 && h(Picker, { label: ["项目", "Project"], value: project, clearable: true, searchable: true, options: groups.value.map(row => ({ id: row.key, label: asWritten(row.name) })) }),
        ],
        trouble.value && h(AlertBar, { tone: "warn", text: trouble.value, exits: [{ label: ["忽略", "Dismiss"], onPress: () => { trouble.value = null; } }] }),
        h(ActionRow, { label, end: h(Button, {
          tone: "main", label, onPress: ({ event }) => submit(event, seen),
          ...creating ? !title.value.trim() && { blocked: ["请填写标题", "Give the task a title"] } : !seen && { blocked: ["请选择任务", "Choose a task"] },
        }) }, creating && h(Button, { label: extra.value ? ["收起", "Less"] : ["日期、优先级和项目", "Date, priority and project"], onPress: () => { extra.value = !extra.value; } })),
      ];
    };
  });
};
