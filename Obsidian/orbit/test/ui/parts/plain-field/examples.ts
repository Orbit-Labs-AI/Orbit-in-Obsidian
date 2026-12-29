import { createElement } from "preact";
import { state, type Example } from "../../../../src/ui/component.ts";
import { asWritten } from "../../../../src/ui/words.ts";
import { PlainField } from "../../../../src/ui/parts/plain-field/plain-field.ts";

const folder = state("团队项目/鸟类手册");
const endpoint = state("https://a.orbit");
const secret = state("orb_984210");
const interval = state("30");
const width = state("900");
const css = state(".orbit-card { max-width: 68ch; }\n.orbit-note { line-height: 1.65; }");
const badNum = state("三天");
const locked = state("Attachments/orbit");
const emptied = state("");
const conflicted = state("60");
const resolved = state(false);
const settingsVal = state("24");
const cellVal = state("45");
const searched = state("");
export const examples: readonly Example[] = [
  {
    name: ["路径输入", "Path literal"],
    shows: ["literal"],
    draw: () => createElement(PlainField, {
      label: ["附件保存目录", "Attachment folder"],
      kind: "path",
      icon: "folder",
      value: folder,
      note: ["相对于仓库根目录，不需要开头斜杠。", "Relative to the vault root without a leading slash."],
      placeholder: ["例如 Attachments/Orbit", "e.g. Attachments/Orbit"],
      clearable: true,
    }),
  },
  {
    name: ["网址输入", "URL literal"],
    shows: ["url"],
    draw: () => createElement(PlainField, {
      label: ["同步接口地址", "Sync endpoint URL"],
      kind: "url",
      icon: "globe",
      value: endpoint,
      clearable: true,
    }),
  },
  {
    name: ["掩码密钥", "Masked secret"],
    shows: ["secret"],
    draw: () => createElement(PlainField, {
      label: ["GitHub 个人令牌", "GitHub personal token"],
      kind: "secret",
      value: secret,
      keychain: ["仅保存在本机系统钥匙串，不会写入草稿或数据文件。", "Stored only in the OS keychain; never written to drafts or data files."],
      scope: "device",
    }),
  },
  {
    name: ["带单位的数字", "Number with unit"],
    shows: ["number"],
    draw: () => createElement(PlainField, {
      label: ["同步检查间隔", "Sync check interval"],
      kind: "number",
      value: interval,
      min: 5,
      max: 600,
      step: 5,
      unit: ["秒", "s"],
      scope: "person",
      onReset: () => { interval.value = "30"; },
    }),
  },
  {
    name: ["正文宽度滑块", "Line-width slider"],
    shows: ["slider"],
    draw: () => createElement(PlainField, {
      label: ["阅读正文宽度", "Reading line width"],
      kind: "slider",
      value: width,
      min: 700,
      max: 1400,
      step: 20,
      unit: asWritten("px"),
      note: ["拖动滑块或直接输入像素值，上下方向键微调。", "Drag the slider or enter pixels directly; use arrow keys to step."],
    }),
  },
  {
    name: ["代码片段", "Code literal"],
    shows: ["code"],
    draw: () => createElement(PlainField, {
      label: ["自定义样式片段", "Custom CSS literal"],
      kind: "code",
      value: css,
      note: ["仅作用于本机外观。", "Applied to this device appearance only."],
    }),
  },
  {
    name: ["输入有误", "Invalid value"],
    shows: ["wrong"],
    draw: () => createElement(PlainField, {
      label: ["预估用时", "Estimate"],
      kind: "number",
      value: badNum,
      min: 1,
      max: 240,
      unit: ["小时", "h"],
    }),
  },
  {
    name: ["锁定只读", "Locked read-only"],
    shows: ["locked"],
    draw: () => createElement(PlainField, {
      label: ["团队附件目录", "Team attachment folder"],
      kind: "path",
      icon: "folder",
      value: locked,
      scope: "team",
      locked: ["林澈已为团队锁定此路径，可选中复制但不能在此修改。", "Locked for the team by Lin Che; selectable to copy, not editable here."],
    }),
  },
  {
    name: ["他人同时改动", "Foreign edit conflict"],
    shows: ["changed"],
    draw: () => createElement(PlainField, {
      label: ["超时秒数", "Timeout"],
      kind: "number",
      value: conflicted,
      unit: ["秒", "s"],
      changed: resolved.value ? undefined : {
        who: ["沈以宁", "Shen Yining"],
        value: "90",
        keep: () => { resolved.value = true; },
        take: () => { conflicted.value = "90"; resolved.value = true; },
      },
    }),
  },
  {
    name: ["设置行布局", "Settings alignment"],
    shows: ["settings"],
    draw: () => createElement(PlainField, {
      label: ["每次拉取条数", "Items per sync"],
      note: ["网络较慢时可适当调小。", "Lower this on slow connections."],
      kind: "number",
      place: "settings",
      value: settingsVal,
      min: 10,
      max: 200,
    }),
  },
  {
    name: ["表格单元格", "Table cell"],
    shows: ["cell"],
    draw: () => createElement(PlainField, {
      label: ["估时", "Estimate"],
      kind: "number",
      place: "cell",
      value: cellVal,
      unit: ["分", "min"],
    }),
  },
  {
    name: ["浮卡里", "In a slip"],
    shows: ["slip"],
    draw: () => createElement(PlainField, {
      label: ["归档文件夹", "Archive folder"],
      kind: "path",
      place: "slip",
      value: emptied,
      validate: raw => raw.trim() ? undefined : ["不能留空，所以没有保存。", "This can't be empty, so it wasn't saved."],
      onReset: () => { emptied.value = "Archive"; },
    }),
  },
  {
    name: ["搜索", "A search"],
    shows: ["words"],
    draw: () => createElement(PlainField, { label: ["搜索任务", "Search tasks"], placeholder: ["搜索任务", "Search tasks"], kind: "words", place: "cell", icon: "search", value: searched }),
  },
];
