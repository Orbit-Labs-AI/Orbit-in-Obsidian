import { leftOut, type Answer, type LeftOut, type searchStatus } from "../../../contracts/search.ts";
import type { Of } from "../../../kernel/index.ts";
import { asWritten, Button, counted, fill, FootLine, h, pair, popover, sentence, UnfoldingAction, type Exit, type Host, type Words } from "../../../ui/index.ts";

export type Meaning = NonNullable<Of<typeof searchStatus.output>["meaning"]>;
type Form = Host["hands"]["value"]["form"];
export type Status = { readonly form: Form; readonly meaning: Meaning | null };

export const nothing = (answer: Answer): Words => answer.complete
  ? ["没有找到匹配的内容", "No matches"]
  : ["暂时没有找到匹配的内容", "No matches yet"];

const privateItems: Words = ["没有查找私密条目（任务、评论、项目和决策）", "Private items (tasks, comments, projects and decisions) were not searched"];

const unnamedCount = (why: LeftOut, count: number): Words => why === "names-only"
  ? counted(count, "个附件", "attachment", "attachments")
  : counted(count, "篇笔记", "note", "notes");

export function coverage({ looked, left }: Answer): Words {
  const read = fill(["已查找 {notes}/{of} 篇笔记", looked.of === 1 ? "Searched {notes} of 1 note" : "Searched {notes} of {of} notes"], looked);
  const omitted = left.map(({ what, count, why }) => {
    const subject = what == null && count != null ? unnamedCount(why, count) : [count, what].filter(value => value != null).join(" ");
    const reason = why === "private" ? privateItems : pair(leftOut[why]);
    return subject ? fill(["{subject}：{why}", "{subject}: {why}"], { subject, why: reason }) : reason;
  });
  const line = (at: 0 | 1) => [read, ...omitted].map(one => one[at]).join(" · ");
  return [line(0), line(1)];
}

export const exitLabel: Words = ["用 Obsidian 搜索", "Search in Obsidian"];

export function meaningLabel(form: Form, meaning: Meaning | null): Words {
  if (form !== "computer") return ["仅字词", "Words only"];
  if (meaning === null) return ["字词检索", "Words only"];
  const { here, ready, all, waits } = meaning;
  if (waits) return ["仅字词 · 语义暂停", "Words only · meaning paused"];
  if (ready < all) return fill(["语义索引 {pct}%", "Meaning {pct}%"], { pct: Math.floor(ready / all * 100) });
  return here ? ["字词 + 语义 · 本机", "Words + meaning · Local"] : ["字词 + 语义 · 远程", "Words + meaning · Remote"];
}

export function meaningNote({ model, ready, all, waits }: Meaning): Words {
  const base = fill(["{model}：语义 {ready}/{all} 篇", "{model}: meaning {ready}/{all} notes"], { model: asWritten(model), ready, all });
  return waits ? fill(["{base} · {why}", "{base} · {why}"], { base, why: pair(waits) }) : base;
}

export function foot(answer: Answer, next: () => void, back?: () => void, status?: Status, setup?: Exit) {
  const known = status ? meaningLabel(status.form, status.meaning) : null;
  const details = popover({
    title: ["搜索范围", "What was searched"],
    draw: () => [
      sentence(["{coverage}", "{coverage}"], { coverage: coverage(answer) }),
      ...status && status.meaning ? [sentence(["{note}", "{note}"], { note: meaningNote(status.meaning) })] : [],
    ],
  });
  const { notes, of } = answer.looked, whole = notes >= of;
  const read = fill(whole ? ["已查找全部 {of} 篇笔记", of === 1 ? "Searched 1 note" : "Searched all {of} notes"] : ["已查找 {notes}/{of} 篇笔记", "Searched {notes} of {of} notes"], { notes, of });
  const label = answer.left.some(one => one.why !== "private") ? fill(["{read}，有内容没有查找", "{read}, some content was left out"], { read }) : read;
  return h(FootLine, {}, [
    h(Button, { label: known ? fill(["{label} · {known}", "{label} · {known}"], { label, known }) : label, onPress: details }),
    setup && h(Button, { ...setup, tone: "quiet" }),
    back && h(UnfoldingAction, { label: ["上一页", "Previous page"], icon: "chevron-left", words: "icon", onPress: back }),
    answer.next && h(UnfoldingAction, { label: ["下一页", "Next page"], icon: "chevron-right", words: "icon", onPress: next }),
  ]);
}
