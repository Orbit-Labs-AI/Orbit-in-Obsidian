import type { Catalogue, ChatModel, SearchModelApi } from "../../contracts/door.ts";
import type { AccountFacts, servers } from "../../contracts/model.ts";
import type { Rec } from "../../kernel/index.ts";
import { workOf } from "../../shared/model/server.ts";

export type Server = Rec<typeof servers>;
type Listed = Server["models"][number];

/** What a model is taken to read at once where its server doesn't say: small enough for the usual ones, and a longer question is refused here instead of being cut there in silence. */
const USUAL_WINDOW = 8_192;
const windowOf = ({ window }: Listed): number => window ?? USUAL_WINDOW;

/** A server without a key pays for nothing and is its own account, so that a yes, a count and the end of both hold for it as for any other. */
export const ownAccount = ({ key, name, revision }: Server): AccountFacts => ({ account: `account:${key}`, provider: key, label: name, method: "none", state: "ready", revision });

const modelOf = ({ key: provider }: Server, model: Listed): Omit<ChatModel, "api" | "supportedThinkingLevels" | "maxTokens"> => ({
  id: model.id, name: model.id, provider, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, reasoning: false, contextWindow: windowOf(model),
});
/** An answer may take half of what the model reads at once; the other half is for the question. */
const chatModel = (server: Server, model: Listed): ChatModel => ({
  ...modelOf(server, model), api: "openai-completions", supportedThinkingLevels: ["off"], maxTokens: Math.max(1, Math.floor(windowOf(model) / 2)),
});
export const searchModel = (server: Server, model: Listed, api: SearchModelApi): ChatModel => ({ ...modelOf(server, model), api, supportedThinkingLevels: [], maxTokens: 0 });

export const withOwn = ({ revision, providers }: Catalogue, own: readonly Server[]): Catalogue => ({
  revision,
  providers: [...providers, ...own.map(server => ({
    id: server.key, name: server.name, models: server.models.filter(({ work }) => work === "answers").map(one => chatModel(server, one)),
  }))],
});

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
  const found = new Map<string, Listed>();
  for (const one of list as readonly (Readonly<Record<string, unknown>> | null)[]) {
    const id = one?.id;
    if (typeof id !== "string" || !id || id.length > 160 || id !== id.trim() || /[\p{Cc}\p{Cf}\s]/u.test(id) || found.size === 200) continue;
    found.set(id, { id, work: workOf(id), window: count(one!.max_model_len) ?? count(one!.context_length) ?? count(one!.max_context_length) });
  }
  return [...found.values()];
}
