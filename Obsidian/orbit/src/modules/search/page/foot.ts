import { leftOut, type Answer } from "../../../contracts/search.ts";
import { Button, fill, FootLine, h, pair, popover, sentence, UnfoldingAction, type Words } from "../../../ui/index.ts";

export const nothing = (answer: Answer): Words => answer.complete
  ? ["没有找到匹配的内容", "No matches"]
  : ["暂时没有找到匹配的内容", "No matches yet"];

export function coverage({ looked, left }: Answer): Words {
  const read = fill(["已查找 {notes}/{of} 篇笔记", looked.of === 1 ? "Searched {notes} of 1 note" : "Searched {notes} of {of} notes"], looked);
  const omitted = left.map(({ what, count, why }) => {
    const subject = [count, what].filter(value => value != null).join(" ");
    const reason = pair(leftOut[why]);
    return subject ? fill(["{subject}：{why}", "{subject}: {why}"], { subject, why: reason }) : reason;
  });
  const line = (at: 0 | 1) => [read, ...omitted].map(one => one[at]).join(" · ");
  return [line(0), line(1)];
}

export const exitLabel: Words = ["用 Obsidian 搜索", "Search in Obsidian"];

export function foot(answer: Answer, exit: () => void, next: () => void, back?: () => void) {
  const details = popover({
    title: ["搜索范围", "What was searched"],
    draw: () => sentence(["{coverage}", "{coverage}"], { coverage: coverage(answer) }),
  });
  const label = fill(answer.left.length
    ? ["{notes}/{of} 篇 · 有遗漏", "{notes}/{of} · Left out"]
    : ["已查找 {notes}/{of} 篇", answer.looked.of === 1 ? "{notes}/{of} note" : "{notes}/{of} notes"], answer.looked);
  return h(FootLine, {}, [
    h(Button, { label, onPress: details }),
    back && h(UnfoldingAction, { label: ["上一页", "Previous page"], icon: "chevron-left", words: "icon", onPress: back }),
    answer.next && h(UnfoldingAction, { label: ["下一页", "Next page"], icon: "chevron-right", words: "icon", onPress: next }),
    h(UnfoldingAction, { label: exitLabel, icon: "search", words: "icon", onPress: exit }),
  ]);
}
