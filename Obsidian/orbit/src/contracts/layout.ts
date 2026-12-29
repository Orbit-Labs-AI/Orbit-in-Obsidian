import {
  contract, give, list, operation, service, setting, shape, text, whole,
  type Given, type Json, type Service,
} from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";

export const TEXT_WIDTH_MIN = 0;
export const TEXT_WIDTH_MAX = 100;
export const TEXT_WIDTH_STEP = 5;
export const TEXT_WIDTH_BASE_PX = 700;
export const TEXT_WIDTH_STEP_PX = 10;
export const TEXT_WIDTH_MAX_PX = TEXT_WIDTH_BASE_PX + TEXT_WIDTH_MAX * TEXT_WIDTH_STEP_PX;
export const DEFAULT_STATUS_MAX_VISIBLE = 4;

export interface RenderedStatusEntry {
  readonly id: string;
  readonly name: { readonly zh: string; readonly en: string };
  readonly icon: string;
  readonly words: string;
  readonly tone: "quiet" | "attention";
  readonly clickable: boolean;
}

export interface StatusBarHandlers {
  readonly language: "zh" | "en";
  onPress(id: string, event: Event): void;
  onMore(anchor: HTMLElement, event: Event): void;
}

export interface LayoutHost {
  readonly desktop: boolean;
  statusBarCapacity(): number;
  renderStatusBar(
    visible: readonly RenderedStatusEntry[],
    overflow: readonly RenderedStatusEntry[],
    handlers: StatusBarHandlers,
  ): void;
  clearStatusBar(): void;
}

export const layoutHost: Service<LayoutHost> = service<LayoutHost>(
  "layout.host",
  { zh: "当前环境无法访问窗口布局宿主。", en: "Window layout host is not available here." },
  ["layout"],
);

const legacyWidthToPx = (old: Json): number | undefined => {
  if (typeof old !== "number" || !Number.isFinite(old)) return undefined;
  const clamped = Math.min(TEXT_WIDTH_MAX, Math.max(TEXT_WIDTH_MIN, Math.round(old)));
  return TEXT_WIDTH_BASE_PX + clamped * TEXT_WIDTH_STEP_PX;
};

const legacySliderToHidden = (old: Json): readonly string[] | undefined =>
  old === false ? ["Text width"] : old === true ? [] : undefined;

export const settingStatusBarEntries = setting({
  id: "layout.status-bar-entries",
  feature: "layout.status-bar",
  type: list(text(120), 64),
  normal: [],
  for: "device",
  level: "advanced",
  when: { device: "computer" },
  at: "general/window",
  order: 20,
  name: { zh: "状态栏里不显示的条目", en: "Left out of the status bar" },
  what: { zh: "列在这里的条目不出现在窗口底部的状态栏里，请照条目的名称填写，例如“正文宽度”。", en: "Entries named here, such as Text width, don't show in the status bar at the bottom." },
  says: {
    none: { zh: "这台设备的状态栏{显示 Orbit 的全部条目}。", en: "The status bar of this device {shows everything from Orbit}." },
    one: { zh: "这台设备的状态栏{不显示“<first>”}。", en: "The status bar of this device {leaves out “<first>”}." },
    some: { zh: "这台设备的状态栏{不显示“<first>”等 <n> 项}。", en: "The status bar of this device {leaves out <n> entries}." },
  },
  words: [
    { zh: "状态栏 滑块 正文宽度 同步状态 隐藏 底部", en: "status bar slider text width sync state hide bottom" },
    { zh: "状态栏太挤 正文宽度滑块不见了", en: "status bar too crowded text width slider missing" },
  ],
  replaces: [
    { key: "team/orbit-identity/setting/textWidthSlider", read: legacySliderToHidden },
    { key: "personal/orbit-personal/setting/textWidthSlider", read: legacySliderToHidden },
  ],
});

export const settingTextWidthDefault = setting({
  id: "layout.text-width-default",
  feature: "layout.text-width",
  type: { ...whole(TEXT_WIDTH_BASE_PX, TEXT_WIDTH_MAX_PX), step: TEXT_WIDTH_STEP_PX, unit: { zh: "像素", en: "px" } },
  normal: TEXT_WIDTH_BASE_PX,
  for: "device",
  level: "main",
  at: "general/basics",
  order: 40,
  name: { zh: "正文默认宽度", en: "Default text width" },
  what: { zh: "单篇笔记可以另设宽度，那一篇以它自己的为准。", en: "A single note can have a width of its own, which then counts for it." },
  says: {
    some: { zh: "这台设备上，笔记正文最宽 {<n> 像素}，窗口变窄时跟着变窄。", en: "On this device, note text is at most {<n> px} wide and narrows with the window." },
  },
  words: [
    { zh: "行宽 版心 宽屏 排版 正文太窄 正文太宽", en: "line length readable width column too narrow too wide" },
    { zh: "笔记两边留白太多", en: "too much margin on sides of note" },
  ],
  replaces: [
    { key: "team/orbit-identity/setting/textWidthDefault", read: legacyWidthToPx },
    { key: "personal/orbit-personal/setting/textWidthDefault", read: legacyWidthToPx },
  ],
});

export const status = operation({
  id: "layout.status",
  feature: "layout.status-bar",
  does: "read",
  agent: "may",
  name: { zh: "查看窗口布局状态", en: "Get window layout status" },
  what: { zh: "返回状态栏当前可见、折叠与隐藏的条目数量及列表。", en: "Returns counts and IDs of visible, overflow, and hidden status bar entries." },
  input: shape({}),
  output: shape({
    statusVisibleCount: whole(0, 16),
    statusOverflowCount: whole(0, 64),
    statusHiddenCount: whole(0, 64),
    visibleIds: list(text(120), 16),
    overflowIds: list(text(120), 64),
  }),
});

export const layoutModule = contract({
  id: "layout",
  name: { zh: "窗口布局", en: "Window layout" },
  what: { zh: "设置正文宽度、默认标签页、团队推荐布置，并统一托管右键菜单、功能区与状态栏。", en: "Manages text width, default and cross-device tabs, non-destructive team sidebar offers, and unified menu, ribbon, and status bar hosts." },
  operations: { status },
  settings: [settingStatusBarEntries, settingTextWidthDefault],
  gives: [give(startsWithOrbit, { id: "layout.boot", feature: "layout.status-bar", data: null })],
});

export type StatusItemOpens = Given;
