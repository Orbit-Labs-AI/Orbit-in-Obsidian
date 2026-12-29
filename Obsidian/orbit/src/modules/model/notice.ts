import type { Terms, Work } from "../../contracts/model.ts";
import type { Words } from "../../kernel/index.ts";
import { runsElsewhere } from "../../shared/model/server.ts";
import { reachAt } from "./address.ts";

/** What agents search for may repeat private things that they have read, so it goes only to a program on this computer (`Chosen.for`). */
export interface Found { readonly here: boolean; readonly local: boolean }
export const disclosureFor: Readonly<Record<Work, (found: Found) => { readonly what: Words; readonly then: Words }>> = {
  answers: () => ({
    what: { zh: "你的问题，以及 AlphainO 为回答而读到的笔记", en: "Your questions, and the notes that AlphainO reads to answer them," },
    then: { zh: "", en: "" },
  }),
  vectors: ({ here }) => ({
    what: {
      zh: `搜索可以读取的笔记、任务、评论、项目和决策里的文字，以及你${here ? "和 Agent " : ""}搜索的内容`,
      en: `The words of all notes, tasks, comments, projects and decisions that search may read, and what you ${here ? "and your agents " : ""}search for,`,
    },
    then: {
      zh: "不搜索的文件夹和私密内容不会发送。它把文字换成表示意思的数字，这些数字只保存在这台设备上；以后只有改动过的文字才会再发送。",
      en: " Folders left out of search and private things are not sent. It turns the words into numbers that stand for their meaning, which are kept on this device only; later, only words that have changed are sent again.",
    },
  }),
  ranking: ({ here, local }) => ({
    what: {
      zh: `你${here ? "和 Agent " : ""}搜索的内容，以及每次最多 20 条结果的标题和片段${local ? "（由这台电脑上的 EmbeddingGemma 2 找出）" : ""}`,
      en: `What you ${here ? "and your agents " : ""}search for, and the titles and excerpts of up to 20 finds each time${local ? " (found by EmbeddingGemma 2 on this computer)" : ""},`,
    },
    then: { zh: "私密内容不会发送。", en: " Private things are not sent." },
  }),
};

/** Who receives what, for a server of the person's own. What such a program does with it is beyond Orbit, so the words promise no more than where Orbit sends it. */
export function ownNotice(work: Work, { server, model, destination }: { readonly server: string; readonly model: string; readonly destination: string }, local = false): Words {
  const place = destination.replace(/^https?:\/\//, ""), reach = reachAt(destination), away = runsElsewhere(model), { what, then } = disclosureFor[work]({ here: reach === "here" && !away, local });
  const to: Words = reach === "here"
    ? { zh: `会交给这台电脑上的“${server}”（${place}），由 ${model} 处理。Orbit 不会把它们发到别处${away ? `；但从名字看，“${server}”会把 ${model} 的请求转到自己的云端` : ""}。`,
        en: ` go to “${server}” on this computer (${place}), for ${model}. Orbit sends them nowhere else${away ? `; but the name says that “${server}” passes ${model} on to its own cloud` : ""}.` }
    : { zh: `会离开这台电脑，发给你填写的“${server}”（${place}），由 ${model} 处理${destination.startsWith("http:") ? "；这个地址没有加密，同一网络里的人可能看到" : ""}。`,
        en: ` leave this computer and go to “${server}”, the address you entered (${place}), for ${model}${destination.startsWith("http:") ? "; this address isn't encrypted, so others in the same network may read them" : ""}.` };
  const cost: Words = reach === "here" && !away
    ? { zh: "这不花钱。", en: " This costs nothing." }
    : { zh: "Orbit 不知道它的价格，所以每月费用上限管不到它。", en: " Orbit knows no price for it, so the limit for a month doesn't cover it." };
  return { zh: `${what.zh}，${to.zh}${then.zh}${cost.zh}`, en: `${what.en}${to.en}${then.en}${cost.en}` };
}

/** Whether a program on this computer does it, as far as Orbit can know. */
export const staysHere = (destination: string, model: string): Terms["here"] => reachAt(destination) === "here" && !runsElsewhere(model);
