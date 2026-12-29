import type { Words } from "../../kernel/index.ts";

/** An estimate in millionths of a US dollar. */
export function money(cost: number): Words {
  const dollars = (cost / 1_000_000).toFixed(2);
  return cost === 0 ? { zh: "没有费用", en: "nothing" } : cost < 10_000 ? { zh: "不到 0.01 美元", en: "less than $0.01" } : { zh: `约 ${dollars} 美元`, en: `about $${dollars}` };
}
