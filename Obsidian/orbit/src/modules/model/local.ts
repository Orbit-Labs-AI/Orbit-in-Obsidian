import { choiceFor, choices, choose, type listModels, type modelModule, type status, type Terms } from "../../contracts/model.ts";
import { localEmbeddings, surroundings, type LocalInventory } from "../../contracts/services.ts";
import { Refusal, type Context, type Implementation, type Look, type Of } from "../../kernel/index.ts";
import { blockedBy } from "./selection.ts";

export const localId = "local/embeddinggemma-2";
const choice = { model: localId, name: "EmbeddingGemma 2", level: null };
const price = { read: 0, written: 0 };
const model = { ...choice, provider: "local", providerName: "llama.cpp", window: 8_192, price, dearest: price };
const disclosure = {
  zh: "EmbeddingGemma 2 在这台电脑上处理搜索词和允许查找的非私密段落，不会发送给模型服务商。",
  en: "EmbeddingGemma 2 processes queries and permitted, non-private passages on this computer. They are not sent to a model provider.",
};
const unready = blockedBy("local-download", "按意思查找需要先下载 EmbeddingGemma 2。请到“模型和账号”查看许可和大小。目前只按文字查找。", "Download EmbeddingGemma 2 for search by meaning. Review the licence and size in Model and accounts. Until then, search uses words.");
export const storageBlocked = {
  zh: "无法在库外安全存放本地模型。请检查本机缓存文件夹。仍然可以按文字查找。",
  en: "Orbit cannot store the local model safely outside the vault. Check the cache folder on this computer. Search by words still works.",
};
const off = blockedBy("local-off", "本机已有 EmbeddingGemma 2。请在“模型和账号”中启用。", "EmbeddingGemma 2 is installed. Enable it in Model and accounts.");
export const localOnly = blockedBy("local-only", "本地按意思查找不会把结果交给其他模型排序。", "Local search by meaning does not send results to another model for ranking.");
const key = choiceFor("vectors");
export const usingLocal = (look: Look) => look.get(choices, key)?.model === localId;
export const available = (context: Context) => context.has(localEmbeddings) && context.use(surroundings).form === "computer";
export const inventory = (context: Context) => available(context) ? context.use(localEmbeddings).inspect() : undefined;

export function localStatus(info: LocalInventory | undefined, active: boolean, expected?: string | null): Of<typeof status.output> {
  if (!info?.supported) return {
    choice: active ? choice : null, terms: null,
    blocked: { why: "local-unavailable", says: info?.storageBlocked ? storageBlocked : localEmbeddings.missing },
  };
  if (!info.sha || !active) return { choice, terms: null, blocked: info.sha ? off : unready };
  const seal = "local:" + info.sha;
  const terms: Terms = {
    ...model, work: "vectors", account: "account:local", accountLabel: "llama.cpp", destination: seal,
    here: true, answer: null, month: { limit: 0, used: 0 }, disclosure, notice: seal, seal,
  };
  return { choice, terms, blocked: expected && expected !== seal ? blockedBy("changed", "本地模型已变。", "The local model changed.") : null };
}

export function localOption(info: LocalInventory, selected: boolean): Of<typeof listModels.output>["models"][number] {
  return { ...model, levels: [], seesPictures: false, longest: 0, chosen: selected, blocked: info.sha ? null : unready };
}

type LocalOperations = Pick<NonNullable<Implementation<typeof modelModule>["operations"]>, "manageLocal" | "localInfo">;
export function localOperations(context: Context, changed: (now: LocalInventory) => void, stopFor: (ticket: string) => AbortSignal | undefined): LocalOperations {
  return {
    localInfo: () => context.use(localEmbeddings).inspect(),
    manageLocal: { async *run({ action, ticket }, turn) {
      const here = context.use(localEmbeddings, turn);
      if (action === "review") return await here.review();
      if (!ticket) throw new Refusal("changed", unready.says);
      if (action === "install") {
        const was = turn.get(choices, key)?.model;
        yield* here.install(ticket, stopFor(ticket));
        if (context.get(choices, key)?.model === was) await turn.call(choose, { work: "vectors", model: localId });
      } else {
        await here.remove(ticket);
        if (usingLocal(context)) await turn.call(choose, { work: "vectors", model: null });
      }
      changed(await here.inspect());
      return null;
    } },
  };
}
