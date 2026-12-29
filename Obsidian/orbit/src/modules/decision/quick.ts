import { quickDecision } from "../../contracts/decision.ts";
import { fields, type FieldHandle, type TriggerCode } from "../../contracts/editor.ts";
import { Refusal, type Context, type Day, type Of } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { DateField, Native, h, openDialog, screens, type Life, type Screens, type State, type Words } from "../../ui/index.ts";
import { insertBlock } from "./placement.ts";
import type { DecisionNotes } from "./places.ts";

const question: Words = ["要决定什么？", "What needs deciding?"];
const options: Words = ["每行一个选项", "One option per line"];
const deadline: Words = ["截止日期", "Deadline"];
export const defaultClose = (context: Context) => addDays(localDay(context.now()), 3);
export const incomplete: Words = ["请写下问题和至少两个选项。", "Enter a question and at least two options."];
const title = (context: Context): Words => context.workspace.kind === "solo" ? ["新建决策", "New decision"] : ["发起投票", "Start a vote"];
const lines = (words: string) => words.split(/\r?\n/).map(value => value.trim()).filter(Boolean);

export function quickForm(context: Context, ui: Screens, target: Of<typeof quickDecision.input>) {
  const team = context.workspace.kind === "team", label = title(context);
  let list: FieldHandle | undefined;
  const editor = (name: Words, state: State<string>, first: boolean) => h(Native, {
    key: first ? "question" : "options",
    mount: (el: HTMLElement, life: Life) => {
      const words = name[ui.host.language.peek() === "zh" ? 0 : 1];
      const config = { label: words, hint: words, text: state.peek(), note: target.path ?? "", onInput: () => { state.value = field.text; } };
      const field = context.use(fields)(life).field(el, first ? { ...config, shape: "line", onSubmit: () => list?.focus() } : { ...config, shape: "short", enter: "line" });
      if (first) life.frame(() => field.focus());
      else list = field;
    },
  });
  const layer = openDialog(ui.here, ui.host.life, {
    key: `decision.quick:${target.path}:${target.at}`, title: label, width: "small",
    start: { question: "", options: "", closes: String(defaultClose(context)) },
    names: { question, options, closes: deadline },
    draw: form => [
      editor(question, form.fields.question, true), editor(options, form.fields.options, false),
      team && h(DateField, { label: deadline, value: form.fields.closes, clearable: false }),
    ],
    save: {
      label, refuse: values => values.question.trim() && lines(values.options).length >= 2 ? null : incomplete,
      run: async values => {
        await ui.stay(context.signal).call(quickDecision, { ...target, question: values.question, options: lines(values.options), ...team && { closes: values.closes as Day } });
      },
    },
  });
  if (!layer) throw new Refusal("off", quickDecision.name);
}

export function slash(context: Context, notes: DecisionNotes): TriggerCode {
  return {
    async find({ query, where, note, signal }) {
      if (where !== "note" || !context.has(screens) || !["vote", "投票", "decision", "决策"].includes(query.trim().toLowerCase())) return [];
      const ui = context.use(screens), at = ui.notes.caret?.(note);
      if (at == null) return [];
      const text = await ui.notes.text(note);
      if (text == null || signal.aborted) return [];
      try {
        const stay = ui.stay(signal);
        notes.writable(note, stay);
        await notes.checkSync(note, stay);
        insertBlock(text, at, "");
      } catch (error) {
        if (error instanceof Refusal) return [];
        throw error;
      }
      return [note];
    },
    show(_, row) {
      const ui = context.use(screens);
      row.textContent = title(context)[ui.host.language.value === "zh" ? 0 : 1];
    },
    text: () => "",
    chosen(_, { asking }) {
      const ui = context.use(screens);
      void Promise.resolve(ui.stay(context.signal).call(quickDecision, { path: asking.note })).catch(error => ui.host.report(error, ui.here));
    },
  };
}
