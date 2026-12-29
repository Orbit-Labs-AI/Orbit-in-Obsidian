import type { Name } from "../registry.ts";

/** Pi's names in plain words. A level that isn't here is shown by the name the model gives it. */
const levels: Readonly<Record<string, Name>> = {
  off: { zh: "不思考", en: "No thinking" }, minimal: { zh: "极低", en: "Minimal" }, low: { zh: "低", en: "Low" }, medium: { zh: "中", en: "Medium" },
  high: { zh: "高", en: "High" }, xhigh: { zh: "很高", en: "Very high" }, max: { zh: "最高", en: "Highest" },
};
export const levelName = (level: string): Name => levels[level] ?? { zh: level, en: level };
