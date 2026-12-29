import type { Words } from "../../kernel/index.ts";

/** Pi's names in plain words. A level that isn't here is shown by the name the model gives it. */
const levels: Readonly<Record<string, Words>> = {
  off: { zh: "不思考", en: "No thinking" }, minimal: { zh: "极低", en: "Minimal" }, low: { zh: "低", en: "Low" }, medium: { zh: "中", en: "Medium" },
  high: { zh: "高", en: "High" }, xhigh: { zh: "很高", en: "Very high" }, max: { zh: "最高", en: "Highest" },
};
export const levelName = (level: string): Words => levels[level] ?? { zh: level, en: level };

/** An estimate in millionths of a US dollar. */
export function money(cost: number): Words {
  const dollars = (cost / 1_000_000).toFixed(2);
  return cost === 0 ? { zh: "没有费用", en: "nothing" } : cost < 10_000 ? { zh: "不到 0.01 美元", en: "less than $0.01" } : { zh: `约 ${dollars} 美元`, en: `about $${dollars}` };
}
