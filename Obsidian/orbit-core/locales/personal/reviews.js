"use strict";

module.exports = Object.assign(
  {},
  require("../shared/reviews"),
  {
    "Revised, waiting for review": "已修改待审",
    "Approved": "已批准",
    "Approve": "批准",
    "Now {state}.": "已改为“{state}”。",
    "Enable Orbit in Obsidian Personal first.": "请先启用 Orbit in Obsidian 个人效率版。",
    "{count} approved earlier are not shown.": "另有 {count} 篇更早批准的页面未显示。",
    "Page waits for review": "页面待审阅",
    "Revised page waits for review": "页面已修改，待审阅",
    "Your reminders. Acknowledging one archives it on all your devices after they sync.": "你的提醒。标为已读后，你的所有设备同步后都会归档它。",
    "Resolve the problems shown in Orbit's status before reading reminders.": "请先处理 Orbit 状态中显示的问题，再查看提醒。",
    "Orbit could not read the earlier reminder receipts in {path}; the file is kept as it is.": "Orbit 无法读取 {path} 中旧的提醒已读记录；该文件保持原样。",
    "Orbit cannot open this reminder.": "Orbit 无法打开这条提醒。"
  },
);
