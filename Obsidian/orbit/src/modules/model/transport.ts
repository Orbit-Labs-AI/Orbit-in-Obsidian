import type { WorkerModelApi, WorkerStreamReply } from "../../contracts/door.ts";
import { STREAM_WINDOW_BYTES } from "../../shared/model/exchange.ts";
import { GOOGLE_ANSWER_ROOM, GOOGLE_LEAST_THINKING } from "./capabilities.ts";

type Part = Readonly<Record<string, unknown>>;
export interface Outgoing { readonly asked: number; readonly least: number; within(longest: number): string }
export interface Format {
  readonly query: string;
  readonly headers: readonly string[];
  read(body: Part): Outgoing | null;
}

const isPart = (value: unknown): value is Part => typeof value === "object" && value !== null && !Array.isArray(value);
const only = (value: unknown, names: readonly string[]): value is Part => isPart(value) && Object.keys(value).every(name => names.includes(name));
const listOf = (value: unknown, fits: (one: unknown) => boolean): boolean => Array.isArray(value) && value.every(fits);

export const formats: Readonly<Partial<Record<WorkerModelApi, Format>>> = {
  "google-generative-ai": {
    query: "?alt=sse",
    headers: [],
    read(body) {
      const { contents, tools = [], generationConfig: how } = body;
      const plain = only(body, ["contents", "systemInstruction", "tools", "toolConfig", "generationConfig"])
        && listOf(contents, one => isPart(one) && listOf(one.parts, part => isPart(part) && !("fileData" in part)))
        && listOf(tools, one => only(one, ["functionDeclarations"]));
      if (!plain || !only(how, ["maxOutputTokens", "thinkingConfig", "temperature"])) return null;
      const { maxOutputTokens: asked, thinkingConfig: thinking = {} } = how;
      if (typeof asked !== "number" || !Number.isSafeInteger(asked) || asked < 1 || !isPart(thinking)) return null;
      const budget = typeof thinking.thinkingBudget === "number" ? thinking.thinkingBudget : 0;
      if (budget <= 0) return { asked, least: 1, within: longest => JSON.stringify({ ...body, generationConfig: { ...how, maxOutputTokens: longest } }) };
      return {
        asked, least: GOOGLE_ANSWER_ROOM + Math.min(budget, GOOGLE_LEAST_THINKING),
        within: longest => JSON.stringify({ ...body, generationConfig: {
          ...how, maxOutputTokens: longest, thinkingConfig: { ...thinking, thinkingBudget: Math.min(budget, longest - GOOGLE_ANSWER_ROOM) },
        } }),
      };
    },
  },
};

export function outgoing(format: Format, body: string): Outgoing | null {
  try {
    const read: unknown = JSON.parse(body);
    return isPart(read) ? format.read(read) : null;
  } catch { return null; }
}

export class Flow {
  readonly stop = new AbortController();
  silent = false;
  whole = false;
  #unread = 0;
  #go: (() => void) | undefined;

  read(bytes: number): void {
    this.#unread = Math.max(0, this.#unread - bytes);
    this.#go?.();
  }

  async carry(exchangeId: string, out: AsyncIterable<Uint8Array>, reply: (message: WorkerStreamReply) => void, signal: AbortSignal): Promise<void> {
    const over = AbortSignal.any([signal]);
    over.onabort = () => this.#go?.();
    try {
      for await (const piece of out) for (let at = 0; at < piece.byteLength; at += STREAM_WINDOW_BYTES) {
        const bytes = piece.slice(at, at + STREAM_WINDOW_BYTES);
        while (this.#unread + bytes.byteLength > STREAM_WINDOW_BYTES && !signal.aborted) await new Promise<void>(go => { this.#go = go; });
        signal.throwIfAborted();
        this.#unread += bytes.byteLength;
        reply({ kind: "bytes", exchangeId, bytes });
      }
    } finally { over.onabort = null; }
    signal.throwIfAborted();
    this.whole = true;
    reply({ kind: "end", exchangeId });
  }
}
