import type { Blocked, consents, Terms } from "../../contracts/model.ts";
import { digest, type Of, type Revision, type Words } from "../../kernel/index.ts";
import { isOwn } from "../../shared/model/server.ts";
import { disclosureFor, ownNotice, staysHere } from "./notice.ts";
import { blockedBy, dearestOf, idOf, type Plan } from "./selection.ts";

type Read = NonNullable<Of<typeof consents.fields.read>>;
export interface Consent { readonly account: Terms["account"] | null; readonly work?: Terms["work"] | null; readonly model: string; readonly notice: string; readonly read?: Read | null }

export const readOf = ({ destination, accountLabel: label, price, dearest, disclosure }: Terms): Read => ({ destination, label, price, dearest, disclosure });

const cares: Readonly<Record<string, Words>> = {
  minimax: {
    zh: "\n如果用的是 M Plan 密钥，会消耗套餐额度和积分。上面的估算按用量计费，不代表套餐余量。",
    en: "\nAn M Plan key uses plan quota and credits. The estimate uses pay-as-you-go prices, not your remaining allowance.",
  },
  openrouter: {
    zh: "\nOpenRouter 会把内容转交给它为这个模型选择的服务商。Orbit 不指定这家服务商，也不允许失败后改用另一家。",
    en: "\nOpenRouter forwards the content to a provider it selects for this model. Orbit doesn't choose that provider and disables fallback to another.",
  },
  google: { zh: "\n用免费额度时，Google 可能用这些内容改进产品；Orbit 看不出你的密钥属于哪一种。", en: "\nOn the free tier Google may use them to improve its products; Orbit can't see which kind your key is." },
};

function disclosureOf({ work, model: { name, provider }, payer: { label }, providerName, destination }: Plan, price: Terms["price"], dearest: Terms["price"], local: boolean): Words {
  const place = destination.replace("https://", ""), care = cares[provider];
  const dearer = dearest.read > price.read || dearest.written > price.written, known = dearest.read > 0 || dearest.written > 0;
  const zh = known
    ? `每个 Token 是一小段文字。每 100 万个 Token，读约 ${price.read} 美元，写约 ${price.written} 美元${dearer ? `，最高 ${dearest.read} 和 ${dearest.written} 美元` : ""}。`
    : "这个模型的价格未知，费用不计入每月估算。估算金额达到每月限额后，Orbit 也会停止向这个模型发送请求。";
  const en = known
    ? `Each token is a small piece of text. A million tokens cost about $${price.read} to read and $${price.written} to write${dearer ? `, at most $${dearest.read} and $${dearest.written}` : ""}.`
    : "This model’s price is unknown, so its cost is not included in the monthly estimate. Once the estimate reaches your limit, Orbit stops sending requests to this model too.";
  if (work !== "answers") {
    const { what, then } = disclosureFor[work]({ here: false, local });
    return {
      zh: `${what.zh}会发送到 ${providerName} 的 ${name}（${place}）。${then.zh}由“${label}”付费，每 100 万个输入 Token 约 ${price.read} 美元。${care?.zh ?? ""}`,
      en: `${what.en} go to ${providerName} for ${name} (${place}).${then.en} “${label}” pays about $${price.read} per million input tokens.${care?.en ?? ""}`,
    };
  }
  return {
    zh: `你的问题，以及 AlphainO 为回答而读到的笔记和图片，会发给 ${providerName} 的 ${name}。\n由“${label}”付费。${zh}${care?.zh ?? ""}\n地址是 ${place}。`,
    en: `Your questions, and the notes and pictures that AlphainO reads to answer them, go to ${providerName}, for ${name}.\n“${label}” pays. ${en}${care?.en ?? ""}\nThe address is ${place}.`,
  };
}

/** What a search model stands on: the choice it was chosen by, and the choice of the model that finds what it works on. */
export interface Standing {
  readonly choice?: Revision | undefined;
  readonly finds?: { readonly revision: Revision; readonly local: boolean } | undefined;
}
export function termsOf(plan: Plan, month: Terms["month"], standing: Standing = {}): Terms {
  const { work, model: { name, provider, api, cost, contextWindow: reads }, level, answer, payer, providerName, destination, pictures, bytes } = plan, model = idOf(plan.model), local = !!standing.finds?.local;
  const price = { read: cost.input, written: cost.output }, dearest = dearestOf(cost);
  const disclosure = isOwn(provider) ? ownNotice(work, { server: providerName, model: name, destination }, local) : disclosureOf(plan, price, dearest, local);
  const server = plan.serverRevision !== undefined && payer.method !== "none" ? [plan.serverRevision] : [];
  const notice = digest(JSON.stringify([model, api, destination, payer.account, payer.method, payer.revision, cost, disclosure, ...work === "answers" ? [] : [work, standing.choice, ...standing.finds ? [standing.finds.revision] : []], ...server]));
  return {
    work, model, name, level, provider, providerName, account: payer.account, accountLabel: payer.label, destination, here: isOwn(provider) && staysHere(destination, name), window: reads, price, dearest, answer, month, disclosure, notice,
    seal: digest(JSON.stringify([notice, level, answer, pictures, bytes])),
  };
}

/** A server of one's own costs nothing, so the limit of the month never covers it. */
export const monthLimitApplies = ({ month: { limit }, provider }: Terms): boolean => limit > 0 && !isOwn(provider);

/** A yes that was given for other terms: what has changed since. */
function askedAgain(terms: Terms, read: Read | null | undefined): Words {
  const now = readOf(terms), same = (part: keyof Read) => JSON.stringify(now[part]) === JSON.stringify(read?.[part]);
  const [zh, en] = !read ? ["地址、价格、密钥或说明的文字变了", "the address, price, key, or wording has changed"]
    : !same("destination") ? [`内容改为发到 ${terms.destination.replace("https://", "")}`, `text now goes to ${terms.destination.replace("https://", "")}`]
    : !same("price") || !same("dearest") ? ["价格变了", "the price has changed"]
    : !same("label") ? [`付费的账号改名为“${terms.accountLabel}”`, `the account that pays is now called “${terms.accountLabel}”`]
    : !same("disclosure") ? ["说明的文字变了，内容会怎样处理写得更清楚", "the wording has changed and says more clearly what happens to your text"]
    : [`“${terms.accountLabel}”换了密钥、计价的细节变了，或者找出结果的模型变了`, `“${terms.accountLabel}” uses a different key, a detail of its price has changed, or the model that finds the results has changed`];
  return { zh: `你以前同意过，但在那之后${zh}，所以需要你再看一遍。`, en: `You agreed before, but since then ${en}, so please read it again.` };
}

export function withheld(terms: Terms, consents: readonly Consent[], seal?: string, usageProblem: "failed" | "absent" = "failed"): Blocked | null {
  if (seal !== undefined && seal !== terms.seal) return blockedBy("changed",
    "模型、账号、密钥、价格或限额在你查看后已变化，因此没有发送。请先查看新的条件，再重新开始。",
    "Model, account, key, price, or limit changed since you checked, so nothing was sent. Check the new terms and start again.");
  const given = consents.filter(({ account, work, model, notice }) => account === terms.account && (work ?? "answers") === terms.work && model === terms.model && notice);
  if (!given.some(({ notice }) => notice === terms.notice)) return given[0] ? { why: "consent", says: askedAgain(terms, given[0].read) } : blockedBy("consent",
    terms.here ? `请先同意由本机的 ${terms.providerName} 处理内容。` : `内容会发给 ${terms.providerName}，需要你先同意。`,
    terms.here ? `Approve processing by ${terms.providerName} on this device first.` : `Content would go to ${terms.providerName}. You have to agree first.`);
  const { limit, used } = terms.month;
  if (!monthLimitApplies(terms)) return null;
  if (used === null || !Number.isFinite(used) || used < 0) {
    return usageProblem === "absent"
      ? blockedBy("usage-off",
        "这个版本还不能统计本月用量，Orbit 守不住每月费用限额，所以不会发送。请更新版本，或将每月费用限额设为 0（不限制）。",
        "This version can't track monthly usage yet, so Orbit can't keep to the monthly limit and nothing is sent. Update Orbit, or set the monthly limit to 0 to remove the limit.")
      : blockedBy("usage-off",
        "现在读不到本月用量，Orbit 守不住每月费用限额，所以不会发送。请等本月用量可读后再试。",
        "This month's usage can't be read right now, so Orbit can't keep to the monthly limit and nothing is sent. Try again once monthly usage can be read.");
  }
  return used >= limit * 1_000_000 ? blockedBy("month-limit", `这台设备已达到每月 ${limit} 美元的费用限额。`, `This device has reached its limit of $${limit} for the month.`) : null;
}
