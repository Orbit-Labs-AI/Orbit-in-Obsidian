import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { Switch } from "../../../../src/ui/parts/switch/switch.ts";

const off = state(false);
const on = state(true);
const scoped = state(true);
const moduleOn = state(true);
const locked = state(true);
const long = state(false);

export const examples: readonly Example[] = [
  {
    name: ["关闭", "Off"],
    shows: ["off"],
    draw: () => createElement(Switch, {
      label: ["在状态栏显示正文宽度滑块", "Show line-width slider in status bar"],
      note: ["仅影响当前窗口的阅读列宽，不会修改笔记文件。", "Affects only reading width in this window without editing notes."],
      on: off,
    }),
  },
  {
    name: ["开启", "On"],
    shows: ["on"],
    draw: () => createElement(Switch, {
      label: ["自动生成链接卡片", "Generate link cards automatically"],
      note: ["粘贴网页链接后自动读取标题与摘要。", "Fetches title and summary when a web link is pasted."],
      on,
    }),
  },
  {
    name: ["范围与恢复默认", "Scope and reset"],
    shows: ["scoped"],
    draw: () => createElement(Switch, {
      label: ["评论后立即发送桌面通知", "Send desktop alerts for new comments"],
      note: ["只在这台设备上生效，不影响其他成员。", "Applies on this device only and does not affect teammates."],
      scope: "device",
      on: scoped,
      onReset: () => { scoped.value = false; },
    }),
  },
  {
    name: ["异步切换模块", "Async module toggle"],
    shows: ["busy"],
    draw: (_, life) => createElement(Switch, {
      label: ["启用决策模块", "Enable Decisions module"],
      note: ["关闭后将隐藏投票入口，但保留已有记录。", "Hides vote entry points while keeping existing records."],
      impact: ["停用后，任务看板中的决策关联将改为只读。", "Disabling turns task decision links read-only."],
      on: moduleOn,
      onChange: () => new Promise<void>(done => { life.after(240, done); }),
    }),
  },
  {
    name: ["已锁定", "Locked"],
    shows: ["locked"],
    draw: () => createElement(Switch, {
      label: ["允许访客查看团队决策记录", "Allow guests to view team decisions"],
      scope: "team",
      on: locked,
      locked: ["林澈已为整个团队锁定此项，可联系他修改。", "Locked for the team by Lin Che; ask him to change it."],
    }),
  },
  {
    name: ["长说明与换行", "Long text wrapping"],
    shows: ["long"],
    draw: () => createElement(Switch, {
      label: ["在离开已完成的段落后自动唤醒我的 Agent 处理提及", "Automatically wake my agent for mentions after leaving a finished paragraph"],
      note: ["默认关闭；开启后只有本人所属的已配置 Agent 会响应，且绝不会在粘贴、同步或恢复草稿时触发。", "Off by default; only your own resolved agents respond, never on paste, sync, or draft restore."],
      scope: "person",
      on: long,
    }),
  },
];
