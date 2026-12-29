import type { Words } from "../../../../ui/index.ts";

export const W = {
  join: ["加入团队", "Join the team"],
  name: ["我在团队里的名字", "My name in this team"],
  change: ["修改我的名字", "Change my name"],
  save: ["保存名字", "Save name"],
  back: ["返回身份与设备", "Back to identity and devices"],
  use: ["这是我", "This is me"],
  first: ["输入名字，或者在已有的名字里选自己。", "Enter your name or choose it from the list."],
  empty: ["请输入名字。", "Enter your name."],
  earlier: ["以前用过 {name}", "Previously {name}"],
  known: ["这个名字已在另一台设备上使用。请先确认那台设备。", "This name is in use on another device. Confirm that device first."],
  given: ["如果这是你的 GitHub 用户名，可以用它作为名字。", "If this is your GitHub username, you can use it as your name."],
} as const satisfies Record<string, Words>;
