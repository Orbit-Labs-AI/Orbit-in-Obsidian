import type { Words } from "../../kernel/index.ts";

/** Who pays. An account that is called like its provider needs no name. */
export const pays = (provider: string, label: string): Words => label === provider
  ? { zh: `费用由你的 ${provider} 账号支付。`, en: `Your ${provider} account pays.` }
  : { zh: `费用由你在 ${provider} 的账号“${label}”支付。`, en: `Your account “${label}” at ${provider} pays.` };

/** An estimate in millionths of a US dollar. */
export function money(cost: number): Words {
  const dollars = (cost / 1_000_000).toFixed(2);
  return cost === 0 ? { zh: "没有费用", en: "nothing" } : cost < 10_000 ? { zh: "不到 0.01 美元", en: "less than $0.01" } : { zh: `约 ${dollars} 美元`, en: `about $${dollars}` };
}
