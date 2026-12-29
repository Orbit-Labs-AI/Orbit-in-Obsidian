import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";

interface Message { readonly role: "user" | "assistant" | "toolResult"; readonly content: unknown; readonly isError?: boolean }
/** What a test says in place of the model. */
export type Said =
  | { kind: "delta"; exchangeId: string; text: string }
  | { kind: "finish"; exchangeId: string; inputTokens: number; outputTokens: number; tool?: { operation: string; input: object } }
  | { kind: "failed"; exchangeId: string };
type Submit = Extract<Command, { kind: "submit" }>;
export type Order = Exclude<Command, { kind: "submit" }> | Said | Omit<Submit, "route">;
export type Told = Exclude<WorkerEvent, { kind: "send" | "read" | "used" }>
  | { kind: "model"; callId: string; exchangeId: string; model: string; messages: readonly Message[] };

const real: Readonly<Record<string, string>> = { local: "google/gemini-2.5-flash", other: "google/gemini-2.5-flash-lite" };
const enc = new TextEncoder();
const line = (parts: readonly object[], more: object = {}) => enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts }, ...more }] })}\n\n`);

function messagesIn(body: string): Message[] {
  const { contents } = JSON.parse(body) as { contents: { role: string; parts: Record<string, any>[] }[] };
  return contents.flatMap(({ role, parts }) => parts.map((part): Message => part.functionResponse
    ? { role: "toolResult", content: part.functionResponse.response, isError: "error" in part.functionResponse.response }
    : { role: role === "user" ? "user" : "assistant", content: part.text ?? part.functionCall }));
}

/** Lets a test speak for the model in words and proposals. The worker hears the stream of a real provider. */
export function withModel(start: (send: (event: WorkerEvent) => void) => (command: Command) => void, tell: (event: Told) => void): (order: Order) => void {
  const answers = new Map<string, "asked" | "begun" | "over">();
  const command = start(event => {
    if (event.kind === "read" || event.kind === "used") return;
    if (event.kind === "abort") answers.set(event.exchangeId, "over");
    if (event.kind !== "send") return tell(event);
    const { callId, exchangeId, model, body } = event;
    answers.set(exchangeId, "asked");
    tell({ kind: "model", callId, exchangeId, model: Object.keys(real).find(name => real[name] === model)!, messages: messagesIn(body) });
  });
  return order => {
    if (order?.kind === "submit") {
      const model = real[order.model] ?? order.model;
      return command({ ...order, model, route: { handle: "handle:stand-in", model, level: "off", longest: 2_000, method: "api-key" } });
    }
    if (order?.kind !== "delta" && order?.kind !== "finish" && order?.kind !== "failed") return command(order as Command);
    const { exchangeId } = order, state = answers.get(exchangeId);
    if (order.kind === "failed") return command(state ? { kind: "no", exchangeId, reason: "broken" } : order);
    if (state !== "asked" && state !== "begun") return command({ kind: "end", exchangeId });
    if (state === "asked") command({ kind: "status", exchangeId, status: 200 });
    answers.set(exchangeId, order.kind === "finish" ? "over" : "begun");
    if (order.kind === "delta") return command({ kind: "bytes", exchangeId, bytes: line([{ text: order.text }]) });
    const { tool, inputTokens, outputTokens } = order;
    command({ kind: "bytes", exchangeId, bytes: line(tool ? [{ functionCall: { id: exchangeId, name: "invoke", args: { operation: tool.operation, input: tool.input } } }] : [{ text: "" }], { finishReason: "STOP" }) });
    command({ kind: "bytes", exchangeId, bytes: enc.encode(`data: ${JSON.stringify({ usageMetadata: { promptTokenCount: inputTokens, candidatesTokenCount: outputTokens, totalTokenCount: inputTokens + outputTokens } })}\n\n`) });
    command({ kind: "end", exchangeId });
  };
}
