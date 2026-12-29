import { leftOut, type Answer } from "../../../contracts/search.ts";
import { Button, fill, FootLine, h, pair, sentence, type Words } from "../../../ui/index.ts";

export const nothing = (answer: Answer): Words => answer.complete
  ? ["没有找到匹配的内容", "No matches"]
  : ["暂时没有找到匹配的内容", "No matches yet"];

export function coverage({ looked, left }: Answer): Words {
  const read = fill(["已查找 {notes}/{of} 篇笔记", "Searched {notes} of {of} notes"], looked);
  const omitted = left.map(({ what, count, why }) => {
    const subject = [count, what].filter(value => value != null).join(" ");
    const reason = pair(leftOut[why]);
    return subject ? fill(["{subject}：{why}", "{subject}: {why}"], { subject, why: reason }) : reason;
  });
  const line = (at: 0 | 1) => [read, ...omitted].map(one => one[at]).join(" · ");
  return [line(0), line(1)];
}

export const exitLabel: Words = ["用 Obsidian 搜索", "Search in Obsidian"];

export function foot(answer: Answer, exit: () => void, next: () => void) {
  return h(FootLine, {}, [
    sentence(["{coverage}", "{coverage}"], { coverage: coverage(answer) }, "side"),
    answer.next && h(Button, { label: ["下一页", "Next page"], onPress: next }),
    h(Button, { label: exitLabel, onPress: exit }),
  ]);
}
