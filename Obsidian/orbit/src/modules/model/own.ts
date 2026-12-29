import type { SearchModelApi } from "../../contracts/door.ts";
import type { AccountFacts, servers } from "../../contracts/model.ts";
import type { Rec } from "../../kernel/index.ts";
import type { CatalogueSnapshot, PiChatModel, PiModelCost } from "../../shared/model/catalogue.ts";
import { workOf } from "../../shared/model/server.ts";

export type Server = Rec<typeof servers>;
type SearchWork = "vectors" | "ranking";

export const unpriced: PiModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
/** What a model is taken to read at once where its server doesn't say: small enough for the usual ones, and a longer question is refused here instead of being cut there in silence. */
export const USUAL_WINDOW = 8_192;
export const windowOf = ({ window }: Server["models"][number]): number => window ?? USUAL_WINDOW;

/** A server without a key pays for nothing and is its own account, so that a yes, a count and the end of both hold for it as for any other. */
export const ownAccount = ({ key, name, revision }: Server): AccountFacts => ({ account: `account:${key}`, provider: key, label: name, method: "none", state: "ready", revision });

const chatModel = ({ key }: Server, model: Server["models"][number]): PiChatModel => ({
  id: model.id, name: model.id, api: "openai-completions", provider: key, input: ["text"], cost: unpriced, reasoning: false, supportedThinkingLevels: ["off"],
  contextWindow: windowOf(model), maxTokens: Math.max(1, Math.floor(windowOf(model) / 2)),
});
export const withOwn = ({ revision, providers }: CatalogueSnapshot, own: readonly Server[]): CatalogueSnapshot => ({
  revision,
  providers: [...providers, ...own.map(server => ({
    id: server.key, name: server.name, auth: { apiKey: { name: server.name, interactiveLogin: server.keyed } },
    models: server.models.filter(({ work }) => work === "answers").map(one => chatModel(server, one)),
  }))],
});

export const wayFor = (work: SearchWork, model: string): { readonly api: SearchModelApi; readonly path: string } =>
  work === "vectors" ? { api: "openai-embeddings", path: "/embeddings" }
  : /(?:^|\/)jev\b/i.test(model) ? { api: "typesafe-system-one", path: "/systemone" } : { api: "rerank", path: "/rerank" };

const wellKnown: Readonly<Record<string, string>> = { "11434": "Ollama", "1234": "LM Studio" };
export function nameFor(address: string): string {
  const { hostname, port } = new URL(address);
  return (wellKnown[port] ?? hostname.replace(/^(?:www|api)\./, "")).slice(0, 60);
}

const count = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : null;
/** What `/models` said, in the shape of OpenAI. How much a model reads at once stands under another name at each of the servers, or nowhere. */
export function readModels(body: string): Server["models"] | null {
  let list: unknown;
  try { list = (JSON.parse(body) as { readonly data?: unknown } | null)?.data; } catch { return null; }
  if (!Array.isArray(list)) return null;
  const found = new Map<string, Server["models"][number]>();
  for (const one of list as readonly (Readonly<Record<string, unknown>> | null)[]) {
    const id = one?.id;
    if (typeof id !== "string" || !id || id.length > 160 || id !== id.trim() || /[\p{Cc}\p{Cf}\s]/u.test(id) || found.size === 200) continue;
    found.set(id, { id, work: workOf(id), window: count(one!.max_model_len) ?? count(one!.context_length) ?? count(one!.max_context_length) });
  }
  return [...found.values()];
}
