import type { Words } from "../../kernel/index.ts";

/** Who pays: the account's name in quotation marks, or nothing where it only repeats the provider's. */
export const pays = (provider: string, account: string): Words => account
  ? { zh: `费用由你在 ${provider} 的账号 ${account} 支付。`, en: `Your account ${account} at ${provider} pays.` }
  : { zh: `费用由你的 ${provider} 账号支付。`, en: `Your ${provider} account pays.` };

/** An estimate in millionths of a US dollar. */
export function money(cost: number): Words {
  const dollars = (cost / 1_000_000).toFixed(2);
  return cost === 0 ? { zh: "没有费用", en: "nothing" } : cost < 10_000 ? { zh: "不到 0.01 美元", en: "less than $0.01" } : { zh: `约 ${dollars} 美元`, en: `about $${dollars}` };
}
