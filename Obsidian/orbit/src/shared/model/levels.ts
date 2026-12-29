import type { Name } from "../registry.ts";

/** Pi's names in plain words. A level that isn't here is shown by the name the model gives it. */
const levels: Readonly<Record<string, Name>> = {
  off: { zh: "不思考", en: "No thinking" }, minimal: { zh: "极低", en: "Minimal" }, low: { zh: "低", en: "Low" }, medium: { zh: "中", en: "Medium" },
  high: { zh: "高", en: "High" }, xhigh: { zh: "很高", en: "Very high" }, max: { zh: "最高", en: "Highest" },
};
export const levelName = (level: string): Name => levels[level] ?? { zh: level, en: level };

/** "google/gemini-4-neon" as its maker writes it, Gemini 4 Neon, where only the identifier was kept. */
export const modelTitle = (id: string): string => id.slice(id.lastIndexOf("/") + 1)
  .replace(/-(20\d{6}|20\d\d-\d\d-\d\d)$/, "").replace(/(\d)-(?=\d(?:-|$))/g, "$1.")
  .split("-").map(word => word === "gpt" ? "GPT" : /^o?\d/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)).join(" ").replace(/^GPT /, "GPT-");
