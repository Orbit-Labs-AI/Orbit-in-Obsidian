import type { Blocked, Work } from "../../contracts/model.ts";
import { isClassifierModel } from "../../shared/model/catalogue.ts";
import { unpriced, wayFor, windowOf, type Server } from "./own.ts";
import { blockedBy, onlyOnComputer, payerAtProvider, type Facts, type Plan, type Wanted } from "./selection.ts";

const none: Readonly<Record<Exclude<Work, "answers">, Blocked>> = {
  vectors: blockedBy("no-choice", "还没有为按意思查找选择模型。", "No model has been chosen for finding by meaning yet."),
  ranking: blockedBy("no-choice", "还没有为排列搜索结果选择模型。", "No model has been chosen for ordering what was found yet."),
};
const zero = { read: 0, written: 0 };

/** The models that search may ask are those of the person's own servers. What a provider has for it stands in the list, but nobody has tried it with Orbit. */
export function searchModels(facts: Facts, work: Exclude<Work, "answers">) {
  const { catalogue, choice, form, servers } = facts;
  const all = servers.flatMap(server => server.models.filter(one => one.work === work).map(model => ({ server, model, id: `${server.key}/${model.id}` })));
  const planFor = ({ server, model, id }: { readonly server: Server; readonly model: Server["models"][number]; readonly id: string }): Plan | Blocked => {
    if (form !== "computer") return onlyOnComputer;
    const payer = payerAtProvider(facts, server.key, server.name), { api, path } = wayFor(work, model.id);
    if ("why" in payer) return payer;
    return {
      work, payer, model: id, name: model.id, providerName: server.name, destination: server.address + path, pictures: 0, bytes: 0,
      handle: { providerId: server.key, modelId: model.id, api, accountId: payer.account, accountRevision: payer.revision, accountLabel: payer.label, thinkingLevel: null, answerLimit: null, maxTokens: 0, contextWindow: windowOf(model), cost: unpriced },
    };
  };
  return {
    plan({ model: wanted }: Wanted): Plan | Blocked {
      const id = wanted ?? choice?.model, found = all.find(one => one.id === id);
      if (id === undefined) return none[work];
      if (!found) return blockedBy("model-gone", `你的模型服务里没有 ${choice?.model === id ? choice.name : id} 了。`, `${choice?.model === id ? choice.name : id} is no longer among your model servers.`);
      return planFor(found);
    },
    models(find = "") {
      const parts = find.toLowerCase().split(/\s+/).filter(Boolean), fits = (...words: readonly string[]) => parts.every(part => words.join(" ").toLowerCase().includes(part));
      const same = { levels: [], seesPictures: false, longest: 0 } as const;
      const own = all.filter(({ server, model }) => fits(server.name, model.id)).map(one => {
        const plan = planFor(one);
        return {
          ...same, model: one.id, name: one.model.id, provider: one.server.key, providerName: one.server.name, window: windowOf(one.model), price: zero, dearest: zero,
          chosen: choice?.model === one.id, blocked: "why" in plan ? plan : null,
        };
      });
      const tried = work === "ranking" ? catalogue.providers.flatMap(({ id, name, models }) => models.filter(isClassifierModel).filter(one => fits(name, one.name, one.id)).map(one => ({
        ...same, model: `${id}/${one.id}`, name: one.name, provider: id, providerName: name, window: one.contextWindow, price: { read: one.cost.input, written: one.cost.output }, dearest: { read: one.cost.input, written: one.cost.output },
        chosen: false, blocked: blockedBy("not-checked", `还没有人试过用 ${name} 的 ${one.name} 排列 Orbit 的搜索结果。`, `Nobody has tried ${one.name} of ${name} with Orbit's search yet.`),
      }))) : [];
      return [...own, ...tried];
    },
  };
}
