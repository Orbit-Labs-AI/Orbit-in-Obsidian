import type { Win } from "./life.ts";
import type { Words } from "./words.ts";

/** What our styles cannot do without, with the iOS that brought it (tables of MDN): layers 15.4, widths of containers 16.0, mixed colours 16.2. */
const NEEDED = [["container-type", "inline-size"], ["color", "color-mix(in srgb, red, blue)"]] as const;

export const isSupported = (win: Win) => "CSSLayerBlockRule" in win && NEEDED.every(([property, value]) => win.CSS.supports(property, value));

export const tooOld: Words = [
  "这台设备的系统太旧，无法显示 Orbit 的界面。请更新到 iOS 16.2 或更新的系统；你的笔记和数据没有任何改动。",
  "The system of this device is too old to show Orbit. Please update to iOS 16.2 or later; your notes and data have not been touched.",
];
