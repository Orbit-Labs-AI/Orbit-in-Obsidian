import type { SearchModelApi } from "../../contracts/door.ts";
import type { Blocked, Work } from "../../contracts/model.ts";
import { searchRoutes } from "../../shared/model/own-routes.ts";
import { searchModel, type Server } from "./own.ts";
import { blockedBy, onlyOnComputer, payerAtProvider, type Facts, type Plan, type Wanted } from "./selection.ts";

export type SearchWork = Exclude<Work, "answers">;
const none: Readonly<Record<SearchWork, Blocked>> = {
  vectors: blockedBy("no-choice", "还没有为按意思查找选择模型。", "No model has been chosen for finding by meaning yet."),
  ranking: blockedBy("no-choice", "还没有为排列搜索结果选择模型。", "No model has been chosen for ordering what was found yet."),
};
const zero = { read: 0, written: 0 };
export const apiFor = (work: SearchWork, model: string): SearchModelApi => work === "vectors" ? "openai-embeddings" : /(?:^|\/)jev\b/i.test(model) ? "typesafe-system-one" : "rerank";

/** The models that search may ask: only those of the person's own servers, because nobody has tried a provider's own with Orbit. */
export function searchModels(facts: Facts, work: SearchWork) {
  const { choice, form, servers } = facts;
  const all = servers.flatMap(server => server.models.filter(one => one.work === work).map(listed => ({ server, model: searchModel(server, listed, apiFor(work, listed.id)) })));
  const planFor = ({ server, model }: { readonly server: Server; readonly model: Plan["model"] }): Plan | Blocked => {
    if (form !== "computer") return onlyOnComputer;
    const payer = payerAtProvider(facts, server.key, server.name), route = searchRoutes[apiFor(work, model.id)](server.address);
    return "why" in payer ? payer : { work, model, route, level: null, answer: null, payer, providerName: server.name, serverRevision: server.revision, destination: route.address(model.id), pictures: 0, bytes: 0 };
  };
  const idOf = ({ server, model }: typeof all[number]) => `${server.key}/${model.id}`;
  return {
    plan({ model: wanted }: Wanted): Plan | Blocked {
      const id = wanted ?? choice?.model, found = all.find(one => idOf(one) === id), name = choice?.model === id ? choice?.name : id;
      if (id === undefined) return none[work];
      return found ? planFor(found) : blockedBy("model-gone", `你的模型服务里没有 ${name} 了。`, `${name} is no longer among your model servers.`);
    },
    models(find = "") {
      const parts = find.toLowerCase().split(/\s+/).filter(Boolean);
      return all.filter(({ server, model }) => parts.every(part => `${server.name} ${model.id}`.toLowerCase().includes(part))).map(one => {
        const plan = planFor(one), { server, model } = one;
        return {
          model: idOf(one), name: model.name, provider: server.key, providerName: server.name, levels: model.supportedThinkingLevels, seesPictures: false, window: model.contextWindow, longest: 0,
          price: zero, dearest: zero, chosen: choice?.model === idOf(one), blocked: "why" in plan ? plan : null,
        };
      });
    },
  };
}
