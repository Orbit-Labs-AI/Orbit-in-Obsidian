import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { asWritten, fill } from "../../../../src/ui/words.ts";
import { Button } from "../../../../src/ui/parts/button/button.ts";
import { toast } from "../../../../src/ui/parts/toast/toast.ts";

const undo = { label: ["撤销", "Undo"], onPress: () => {} } as const;
const done = ["写环志站的排班表", "整理春季照片", "核对 2025 年计数", "给志愿者手册配图"];

export const examples: readonly Example[] = [
  { name: ["说一声就好", "Only to say it"], shows: ["rest"], press: true, draw: ground =>
    createElement(Button, { icon: "link", label: ["复制链接", "Copy link"], onPress: () => { toast(ground, { text: ["已复制任务链接。", "The link to the task is copied."] }); } }) },
  { name: ["可以撤销", "With a way to undo it"], shows: ["action"], press: true, draw: ground =>
    createElement(Button, { icon: "archive", label: ["归档这项任务", "Archive this task"], onPress: () => { toast(ground, { text: ["已归档“重画崇明东滩的潮沟地图”。", "Archived 重画崇明东滩的潮沟地图."], action: undo }); } }) },
  { name: ["没有成功", "Something did not work"], shows: ["trouble"], press: true, draw: ground =>
    createElement(Button, { icon: "send", label: ["发送评论", "Send the comment"], onPress: () => { toast(ground, { tone: "crit", text: ["评论没有发出去，因为没有网络。内容还在输入框里。", "The comment was not sent, because there is no network. It is still in its field."], action: { label: ["再试一次", "Try again"], onPress: () => {} } }); } }) },
  { name: ["不处理就会丢的内容", "What would be lost otherwise"], shows: ["lasting"], press: true, draw: ground =>
    createElement(Button, { label: ["关掉没有保存的弹窗", "Close a dialog that is not saved"], onPress: () => { toast(ground, { lasting: true, tone: "warn", text: ["这台设备存不下输入的内容，关闭程序后它就没有了。", "This device has no room for what you typed; it is gone when the program closes."], action: { label: ["重新打开", "Open again"], onPress: () => {} } }); } }) },
  { name: ["一下子归档四项任务，每一项都能撤销", "Four tasks archived at once, and each can be undone"], shows: ["many"], press: true, draw: ground =>
    createElement(Button, { icon: "archive", label: ["归档完成的", "Archive what is done"], onPress: () => { for (const title of done) toast(ground, { text: fill(["已归档“{title}”。", "Archived {title}."], { title: asWritten(title) }), action: undo }); } }) },
];
