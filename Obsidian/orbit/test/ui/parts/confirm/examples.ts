import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { confirm } from "../../../../src/ui/parts/confirm/confirm.ts";

const nothing = () => {};
const notes = ["鸻鹬类年度计数", "潮沟航拍说明", "志愿者排班（旧）", "观鸟小屋报价", "春季环志记录", "展览文案第一稿", "湿地学校课表", "数据表导出"];

export const examples: readonly Example[] = [
  { name: ["永久删除几条评论", "Comments deleted for good"], shows: ["rest"], press: true, draw: () =>
    createElement(Button, { icon: "trash-2", label: ["删除讨论", "Delete the thread"], onPress: confirm({
      title: ["永久删除这 3 条评论？", "Delete these 3 comments for good?"], says: ["评论不会进回收站，删除后谁也找不回来。", "Comments do not go to the trash. Nobody can bring them back."],
      act: { label: ["删除 3 条评论", "Delete 3 comments"], onPress: nothing },
    }) }) },
  { name: ["请别人的 Agent 做事", "A request to somebody else’s agent"], shows: ["main"], press: true, draw: () =>
    createElement(Button, { icon: "send", label: ["交给沈以宁的 Agent", "Hand over to 沈以宁’s agent"], onPress: confirm({
      tone: "main", title: ["请沈以宁的 Agent 补全图注？", "Ask 沈以宁’s agent to complete the captions?"], says: ["它会在她的电脑上运行，用她的额度，能读到这项任务和里面的评论。", "It runs on her computer and at her expense, and it can read this task and its comments."],
      act: { label: ["发送请求", "Send the request"], onPress: nothing },
    }) }) },
  { name: ["一次涉及八篇笔记", "Eight notes at once"], shows: ["items"], press: true, draw: () =>
    createElement(Button, { icon: "trash-2", label: ["清空选中的笔记", "Remove the chosen notes"], onPress: confirm({
      title: ["将 8 篇笔记移入回收站？", "Move 8 notes to the trash?"], says: ["笔记可以从回收站找回；其中 5 条评论不行。", "The notes can be brought back from the trash; the 5 comments in them cannot."], items: notes,
      act: { label: ["移入回收站", "Move to the trash"], onPress: nothing },
    }) }) },
  { name: ["没有完成", "It did not work"], shows: ["trouble"], press: true, draw: () =>
    createElement(Button, { label: ["用我的版本覆盖", "Overwrite with mine"], onPress: confirm({
      title: ["用你的版本覆盖“鸻鹬类年度计数”？", "Overwrite 鸻鹬类年度计数 with your version?"], says: ["沈以宁昨天写的两段会消失，历史记录里还能看到。", "Two paragraphs that 沈以宁 wrote yesterday disappear from the note. Its history still has them."],
      act: { label: ["覆盖", "Overwrite"], onPress: () => Promise.reject(new Error("offline")) },
    }) }) },
];
