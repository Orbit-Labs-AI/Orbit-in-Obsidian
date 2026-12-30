import type { ChatModel, SearchModelApi } from "../../contracts/door.ts";
import type { Blocked, Work } from "../../contracts/model.ts";
import { searchRoutes } from "../../shared/model/own-routes.ts";
import { google, isPart, only, type Part, type ProviderRoute } from "../../shared/model/routes.ts";
import { searchModel } from "./own.ts";
import { blockedBy, dearestOf, idOf, payerAtProvider, type Facts, type Plan, type Wanted } from "./selection.ts";

export type SearchWork = Exclude<Work, "answers">;
const none: Readonly<Record<SearchWork, Blocked>> = {
  vectors: blockedBy("no-choice", "还没有为按意思查找选择模型。", "No model has been chosen for finding by meaning yet."),
  ranking: blockedBy("no-choice", "还没有为排列搜索结果选择模型。", "No model has been chosen for ordering what was found yet."),
};
interface Option {
  readonly providerName: string;
  readonly serverRevision?: number;
  readonly model: ChatModel;
  readonly route: ProviderRoute<SearchModelApi>;
}

const hosted = {
  vectors: { id: "gemini-embedding-2", name: "Gemini Embedding 2", api: "google-embeddings", contextWindow: 8_192, input: 0.20 },
  ranking: { id: "gemini-decision-1", name: "Gemini Decision 1", api: "google-decisions", contextWindow: 262_144, input: 0.10 },
} as const;

const bytes = new TextEncoder();
function matchesBatch(body: Part, id: string): boolean {
  return only(body, ["requests"]) && Array.isArray(body.requests) && body.requests.length > 0 && body.requests.length <= 100
    && body.requests.every(row => only(row, ["model", "content", "outputDimensionality"]) && row.model === "models/" + id
      && row.outputDimensionality === 768 && only(row.content, ["parts"]) && Array.isArray(row.content.parts)
      && row.content.parts.length === 1 && only(row.content.parts[0], ["text"]) && typeof row.content.parts[0].text === "string"
      && bytes.encode(row.content.parts[0].text).length <= hosted.vectors.contextWindow);
}

function matchesDecision(body: Part, id: string): boolean {
  if (!only(body, ["model", "input", "questions"]) || body.model !== id || typeof body.input !== "string" || !isPart(body.questions)) return false;
  if (bytes.encode(body.input).length > hosted.ranking.contextWindow) return false;
  const questions = Object.entries(body.questions);
  return questions.length > 0 && questions.length <= 20 && questions.every(([key, value], index) => key === "find" + index
    && only(value, ["type", "instructions"]) && value.type === "noul" && typeof value.instructions === "string");
}

function googleOption(work: SearchWork): Option {
  const { id, name, api, contextWindow, input } = hosted[work];
  const path = work === "vectors" ? "models/" + id + ":batchEmbedContents" : "decisions";
  const fits = work === "vectors" ? matchesBatch : matchesDecision;
  return {
    providerName: google.name,
    model: { provider: google.provider, id, name, api, input: ["text"], reasoning: false, supportedThinkingLevels: [],
      maxTokens: 0, contextWindow, cost: { input, output: 0, cacheRead: 0, cacheWrite: 0 } },
    route: {
      provider: google.provider, name: google.name, api, whole: true, methods: ["api-key"], headers: [], query: "",
      address: () => new URL("/v1beta/" + path, google.address(id)).href, least: () => 0,
      read: (body, model) => model === id && fits(body, id) ? { asked: 0, least: 0 } : null,
      cut: body => body,
    },
  };
}

const ownApi = (work: SearchWork, name: string): keyof typeof searchRoutes =>
  work === "vectors" ? "openai-embeddings" : /(?:^|\/)jev\b/i.test(name) ? "typesafe-system-one" : "rerank";

export function searchTerms(work: SearchWork, model: string) {
  const name = model.slice(model.indexOf("/") + 1);
  const { id, input, api } = hosted[work];
  return model === google.provider + "/" + id ? { name, api, input } : { name, api: ownApi(work, name), input: 0 };
}

export function searchModels(facts: Facts, work: SearchWork) {
  const { accounts, choice, form, servers } = facts;
  if (form !== "computer") return {
    plan: () => blockedBy("not-on-phone", "语义搜索和结果排序模型只能在电脑上使用。", "Models for semantic search and ranking are only available on a computer."),
    models: () => [],
  };
  const all: Option[] = servers.flatMap(server => server.models.filter(one => one.work === work).map(listed => {
    const api = ownApi(work, listed.id);
    return { providerName: server.name, serverRevision: server.revision, model: searchModel(server, listed, api), route: searchRoutes[api](server.address) };
  }));
  if (choice?.model === google.provider + "/" + hosted[work].id ||
    accounts && !("why" in accounts) && accounts.some(one => one.provider === google.provider && one.method === "api-key")) {
    all.push(googleOption(work));
  }
  const planFor = ({ model, route, providerName, serverRevision }: Option): Plan | Blocked => {
    const payer = payerAtProvider(facts, model.provider, providerName);
    if ("why" in payer) return payer;
    if (!route.methods.includes(payer.method)) return blockedBy("no-key", "请先选择 API 密钥。", "Select an API key first.");
    return { work, model, route, level: null, answer: null, payer, providerName, ...(serverRevision !== undefined && { serverRevision }), destination: route.address(model.id), pictures: 0, bytes: 0 };
  };
  return {
    plan({ model: wanted }: Wanted): Plan | Blocked {
      const id = wanted ?? choice?.model;
      if (id === undefined) return none[work];
      const found = all.find(one => idOf(one.model) === id), name = choice?.model === id ? choice.name : id;
      return found ? planFor(found) : blockedBy("model-gone", `当前无法使用 ${name}，请检查账号和模型设置。`, `${name} is unavailable. Check the account and model settings.`);
    },
    models(find = "") {
      const parts = find.toLowerCase().split(/\s+/).filter(Boolean);
      return all.filter(({ providerName, model }) => parts.every(part => `${providerName} ${model.name} ${model.id}`.toLowerCase().includes(part))).map(one => {
        const plan = planFor(one), { providerName, model } = one;
        return {
          model: idOf(model), name: model.name, provider: model.provider, providerName, levels: model.supportedThinkingLevels, seesPictures: false, window: model.contextWindow, longest: 0,
          price: { read: model.cost.input, written: 0 }, dearest: dearestOf(model.cost), chosen: choice?.model === idOf(model), blocked: "why" in plan ? plan : null,
        };
      });
    },
  };
}
