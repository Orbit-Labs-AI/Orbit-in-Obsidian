import type { Asking } from "../../contracts/search.ts";
import type { SearchModelApi } from "../../contracts/door.ts";
import { Refusal } from "../../kernel/index.ts";
import type { OwnDoor } from "./door.ts";
import { searchTerms, type SearchWork } from "./search-models.ts";

const utf8 = new TextEncoder();
export const unusable = () => new Refusal("broken", { zh: "模型给出的回应无法使用。", en: "What the model answered can't be used." });

/** One question to a model that answers in one piece, through the same door, consent and count as every answer of AlphainO. */
export async function askOnce<T>(
  door: OwnDoor, work: SearchWork, { seal, signal, leaves }: Asking,
  ask: (model: string, api: SearchModelApi) => object,
  read: (said: unknown, model: string, api: SearchModelApi) => { readonly value: T; readonly tokens: number | null },
): Promise<T> {
  const exchangeId = crypto.randomUUID(), end = Promise.withResolvers<void>(), decoder = new TextDecoder();
  let text = "";
  end.promise.catch(() => undefined);
  const answer = await door.open({
    work, request: `request:${work}-${exchangeId}`, seal, signal,
    reply(message) {
      if (message.kind === "bytes") {
        text += decoder.decode(message.bytes, { stream: true });
        answer.take({ kind: "read", callId: exchangeId, exchangeId, bytes: message.bytes.byteLength });
      } else if (message.kind === "end") end.resolve();
      else if (message.kind === "no") end.reject(new Refusal(message.reason, { zh: "模型没有处理这次请求。", en: "The model didn't take this request." }));
    },
  });
  try {
    const { handle, model } = answer.route, { name, api, input } = searchTerms(work, model), body = JSON.stringify(ask(name, api));
    answer.take({ kind: "send", callId: exchangeId, exchangeId, handle, model, api, headers: {}, body, bytes: utf8.encode(body).byteLength }, async () => () => leaves() ? body : null);
    await end.promise;
    let said: unknown;
    try { said = JSON.parse(text + decoder.decode()); } catch { throw unusable(); }
    const { value, tokens } = read(said, name, api);
    if (tokens) answer.take({
      kind: "used", callId: exchangeId, exchangeId, usage: { status: "known", read: tokens, reread: 0, cacheWrite: 0, written: 0, thinking: 0, costMicrodollars: input ? Math.ceil(input * tokens) : null },
      evidence: { streamComplete: true, producedText: false, producedThinking: false, producedToolCall: false, stopReason: "stop" },
    });
    return value;
  } finally { await answer.close(); }
}

/** How many tokens the server counted, under any of the names in use. */
export function tokensIn(usage: unknown): number | null {
  if (typeof usage !== "object" || usage === null) return null;
  const all = usage as Readonly<Record<string, unknown>>;
  return [all.total_tokens, all.total_input_tokens, all.input_tokens, all.prompt_tokens, all.promptTokenCount].find((one): one is number => typeof one === "number" && Number.isSafeInteger(one) && one > 0) ?? null;
}
