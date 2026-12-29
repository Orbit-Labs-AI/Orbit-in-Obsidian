import { exportReport } from "../../../contracts/logs.ts";
import { clipboard } from "../../../contracts/services.ts";
import type { Of } from "../../../kernel/index.ts";
import { AlertBar, Checkbox, h, LoadingState, openDialog, state, toast, type From, type Words } from "../../../ui/index.ts";
import { why, type Here } from "./here.ts";
import { Excerpt } from "./parts.ts";

const words = {
  title: ["复制报告", "Copy a report"], copy: ["复制", "Copy"], text: ["将要复制的文字", "The text to copy"],
  names: ["带上名字和路径", "Include names and paths"], namesNote: ["成员、文件路径和条目标题", "Members, file paths and titles of items"],
  contents: ["带上内容和提问", "Include contents and prompts"], contentsNote: ["提问摘要和错误详情。密钥始终不会带上", "Question summaries and error details. Keys are never included"],
  copied: ["报告已复制", "The report is copied"], byHand: ["这台设备不让 Orbit 使用剪贴板。请选中下面的文字复制。", "This device doesn't let Orbit use the clipboard. Select the text below and copy it."],
} as const satisfies Record<string, Words>;

/** Nothing that names or quotes anybody is in it before the person ticks it, and he reads exactly what he copies. */
export const reportDialog = (here: Here, ask: Of<typeof exportReport.input>) => ({ ground, life }: From) => {
  const { stay, context } = here, names = state(false), contents = state(false), text = state<string | null>(null), problem = state<Words | null>(null);
  const layer = openDialog(ground, life, {
    key: "logs:report", title: words.title, start: {}, width: "medium",
    draw: () => [
      problem.value && h(AlertBar, { key: "problem", tone: "warn", text: problem.value }),
      h(Checkbox, { key: "names", label: words.names, note: words.namesNote, checked: names }),
      h(Checkbox, { key: "contents", label: words.contents, note: words.contentsNote, checked: contents }),
      text.value === null ? h(LoadingState, { key: "loading", shape: "text", count: 5 }) : h(Excerpt, { key: "text", label: words.text, text: text.value }),
    ],
    save: { label: words.copy, run: async () => {
      if (text.peek() === null) return false;
      try { await context.use(clipboard).write({ text: text.peek()! }); } catch { problem.value = words.byHand; return false; }
      toast(ground, { key: "logs.report", text: words.copied });
    } },
  });
  if (!layer) return;
  layer.life.effect(() => {
    const input = { ...ask, includeState: true, includeNames: names.value, includeContents: contents.value };
    return stay.answer(exportReport, input, answer => { text.value = answer.text; }, error => { problem.value = why(error); });
  });
};
