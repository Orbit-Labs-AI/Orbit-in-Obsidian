import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NetAnswer, NetRequest, NetResponse } from "../../src/contracts/services.ts";

export const hosts = { anthropic: "api.anthropic.com", openai: "api.openai.com", google: "generativelanguage.googleapis.com",
  deepseek: "api.deepseek.com", moonshotai: "api.moonshot.ai", minimax: "api.minimax.io", xai: "api.x.ai",
  openrouter: "openrouter.ai", groq: "api.groq.com", mistral: "api.mistral.ai",
} as const;
export type StandInName = keyof typeof hosts;
export const hosted = [
  ["deepseek", "deepseek-flash", "/chat/completions"],
  ["moonshotai", "kimi-k2.6", "/v1/chat/completions"],
  ["minimax", "MiniMax-M2.7", "/anthropic/v1/messages?beta=true"],
  ["xai", "grok-4.3", "/v1/responses"],
  ["openrouter", "deepseek/deepseek-v4-pro", "/api/v1/chat/completions"],
  ["groq", "openai/gpt-oss-120b", "/openai/v1/chat/completions"],
  ["mistral", "codestral-2508", "/v1/chat/completions"],
] as const;
export type Mood = "answers" | "silent" | "broken" | "busy" | "turns-away" | "portal" | "elsewhere";
export const sampleKeys = { anthropic: "sk-ant-sample-0001-not-a-key", openai: "sk-proj-sample-0001-not-a-key", google: "AIza-sample-0001-not-a-key" } as const;

export const exampleKeys = { ...sampleKeys,
  deepseek: "sample-deepseek-not-a-key",
  moonshotai: "sample-moonshotai-not-a-key",
  minimax: "sample-minimax-not-a-key",
  xai: "xai-sample-xai-not-a-key",
  openrouter: "sk-or-sample-openrouter-not-a-key",
  groq: "gsk_sample-groq-not-a-key",
  mistral: "sample-mistral-not-a-key",
} as const;
const bearer = (headers: Readonly<Record<string, string>>) => headers.authorization?.match(/^Bearer (.+)$/)?.[1];
const heads: Readonly<Record<StandInName, (headers: Readonly<Record<string, string>>) => string | undefined>> = {
  deepseek: bearer, moonshotai: bearer, minimax: headers => headers["x-api-key"], xai: bearer, openrouter: bearer, groq: bearer, mistral: bearer,
  anthropic: headers => headers["anthropic-version"] && headers["x-api-key"],
  openai: bearer,
  google: headers => headers["x-goog-api-key"],
};
const lists: Readonly<Record<StandInName, string>> = { anthropic: "/v1/models", openai: "/v1/models", google: "/v1beta/models",
  deepseek: "/models", moonshotai: "/v1/models", minimax: "/anthropic/v1/models", xai: "/v1/models",
  openrouter: "/api/v1/key", groq: "/openai/v1/models", mistral: "/v1/models",
};

export interface Counted { readonly read?: number; readonly written?: number; readonly thinking?: number }
/** One request for an answer that waits at the stand-in. Its stream stays open until `end` or `cut`; `end(null)` leaves out what was counted. */
export class Asking {
  readonly body: string;
  readonly parsed: Record<string, any>;
  readonly headers: Readonly<Record<string, string>>;
  readonly path: string;
  readonly provider: StandInName;
  left = false;
  readonly #pieces: (Uint8Array | null)[] = [];
  #more = Promise.withResolvers<void>();
  #length = 0;
  #started = false;
  #blockIndex = 0;
  #openBlock: { readonly index: number; readonly kind: "text" | "thinking"; readonly id: string; text: string } | undefined;

  constructor(path: string, headers: Readonly<Record<string, string>>, body: string, signal: AbortSignal, provider: StandInName = "google") {
    this.path = path;
    this.headers = headers;
    this.body = body;
    this.provider = provider === "minimax" ? "anthropic" : provider === "xai" ? "openai" : provider;
    this.parsed = JSON.parse(body) as Record<string, any>;
    signal.addEventListener("abort", () => { this.left = true; this.#more.resolve(); }, { once: true });
  }

  say(text: string): void {
    this.#length += text.length;
    if (this.path.endsWith("/chat/completions")) return this.#send({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] });
    if (this.provider === "google") return this.#part({ text });
    if (this.provider === "anthropic") {
      this.#ensureStarted();
      if (this.#openBlock?.kind !== "text") {
        this.#closeBlock();
        const index = this.#blockIndex++;
        this.#openBlock = { index, kind: "text", id: `blk_${index}`, text: "" };
        this.#event("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
      }
      this.#openBlock.text += text;
      return this.#event("content_block_delta", { type: "content_block_delta", index: this.#openBlock.index, delta: { type: "text_delta", text } });
    }
    this.#ensureStarted();
    if (this.#openBlock?.kind !== "text") {
      this.#closeBlock();
      const index = this.#blockIndex++, id = `msg_${index}`;
      this.#openBlock = { index, kind: "text", id, text: "" };
      this.#send({ type: "response.output_item.added", output_index: index, item: { id, type: "message", role: "assistant", status: "in_progress", content: [] } });
    }
    this.#openBlock.text += text;
    this.#send({ type: "response.output_text.delta", item_id: this.#openBlock.id, output_index: this.#openBlock.index, content_index: 0, delta: text });
  }

  think(text: string): void {
    this.#length += text.length;
    if (this.provider === "google") return this.#part({ text, thought: true });
    if (this.provider === "anthropic") {
      this.#ensureStarted();
      if (this.#openBlock?.kind !== "thinking") {
        this.#closeBlock();
        const index = this.#blockIndex++;
        this.#openBlock = { index, kind: "thinking", id: `blk_${index}`, text: "" };
        this.#event("content_block_start", { type: "content_block_start", index, content_block: { type: "thinking", thinking: "" } });
      }
      this.#openBlock.text += text;
      return this.#event("content_block_delta", { type: "content_block_delta", index: this.#openBlock.index, delta: { type: "thinking_delta", thinking: text } });
    }
    this.#ensureStarted();
    if (this.#openBlock?.kind !== "thinking") {
      this.#closeBlock();
      const index = this.#blockIndex++, id = `rs_${index}`;
      this.#openBlock = { index, kind: "thinking", id, text: "" };
      this.#send({ type: "response.output_item.added", output_index: index, item: { id, type: "reasoning", summary: [] } });
    }
    this.#openBlock.text += text;
    this.#send({ type: "response.reasoning_summary_text.delta", item_id: this.#openBlock.id, output_index: this.#openBlock.index, summary_index: 0, delta: text });
  }

  call(operation: string, input: Readonly<Record<string, unknown>>, tool = "invoke"): void {
    this.#length += 1;
    if (this.provider === "google") return this.#part({ functionCall: { name: tool, args: { operation, input } } });
    this.#ensureStarted();
    this.#closeBlock();
    const index = this.#blockIndex++, args = JSON.stringify({ operation, input });
    if (this.provider === "anthropic") {
      this.#event("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: `toolu_${index}`, name: tool, input: {} } });
      this.#event("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: args } });
      return this.#event("content_block_stop", { type: "content_block_stop", index });
    }
    const id = `fc_${index}`, callId = `call_${index}`;
    this.#send({ type: "response.output_item.added", output_index: index, item: { id, call_id: callId, type: "function_call", name: tool, arguments: "" } });
    this.#send({ type: "response.function_call_arguments.delta", item_id: id, output_index: index, delta: args });
    this.#send({ type: "response.output_item.done", output_index: index, item: { id, call_id: callId, type: "function_call", name: tool, arguments: args } });
  }

  end(counted: Counted | null = {}, why = "STOP"): void {
    const { read = Math.ceil(this.body.length / 4), written = Math.ceil(this.#length / 4), thinking = 0 } = counted ?? {};
    if (this.path.endsWith("/chat/completions")) {
      this.#send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], ...(counted && {
        usage: { prompt_tokens: read, completion_tokens: written, total_tokens: read + written },
      }) });
      this.#push(new TextEncoder().encode("data: [DONE]\n\n"));
      return this.#push(null);
    }
    if (this.provider === "google") {
      this.#send({
        candidates: [{ content: { role: "model", parts: [{ text: "" }] }, finishReason: why, index: 0 }],
        ...(counted && { usageMetadata: { promptTokenCount: read, candidatesTokenCount: written, thoughtsTokenCount: thinking, totalTokenCount: read + written + thinking } }),
      });
      return this.#push(null);
    }
    if (this.provider === "anthropic") {
      this.#ensureStarted(counted ? read : 0, counted ? 1 : 0);
      this.#closeBlock();
      const stopReason = why === "STOP" ? "end_turn" : why === "MAX_TOKENS" ? "max_tokens" : why;
      this.#event("message_delta", {
        type: "message_delta",
        delta: { stop_reason: stopReason, stop_sequence: null },
        ...(counted ? {
          usage: {
            input_tokens: read,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
            output_tokens: written + thinking,
            ...(thinking > 0 ? { output_tokens_details: { thinking_tokens: thinking } } : {}),
          },
        } : {}),
      });
      this.#event("message_stop", { type: "message_stop" });
      return this.#push(null);
    }
    this.#ensureStarted();
    this.#closeBlock();
    const usage = counted ? {
      input_tokens: read,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
      output_tokens: written + thinking,
      output_tokens_details: { reasoning_tokens: thinking },
      total_tokens: read + written + thinking,
    } : undefined;
    if (why === "MAX_TOKENS") {
      this.#send({ type: "response.incomplete", response: { id: "resp_standin", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [], ...(usage ? { usage } : {}) } });
    } else {
      this.#send({ type: "response.completed", response: { id: "resp_standin", status: "completed", output: [], ...(usage ? { usage } : {}) } });
    }
    this.#push(null);
  }
  cut(): void { this.left = true; this.#more.resolve(); }
  raw(bytes: Uint8Array): void { this.#push(bytes); }

  #ensureStarted(read = Math.ceil(this.body.length / 4), output = 1): void {
    if (this.#started) return;
    this.#started = true;
    if (this.provider === "anthropic") {
      this.#event("message_start", {
        type: "message_start",
        message: {
          id: "msg_standin", type: "message", role: "assistant", model: String(this.parsed.model ?? "claude-opus-5-6"),
          content: [], stop_reason: null, stop_sequence: null,
          usage: { input_tokens: read, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: output },
        },
      });
    } else if (this.provider === "openai") {
      this.#send({ type: "response.created", response: { id: "resp_standin", status: "in_progress", output: [] } });
    }
  }
  #closeBlock(): void {
    const block = this.#openBlock;
    if (!block) return;
    this.#openBlock = undefined;
    if (this.provider === "anthropic") {
      this.#event("content_block_stop", { type: "content_block_stop", index: block.index });
    } else if (this.provider === "openai") {
      const item = block.kind === "text"
        ? { id: block.id, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: block.text }] }
        : { id: block.id, type: "reasoning", summary: [{ type: "summary_text", text: block.text }] };
      this.#send({ type: "response.output_item.done", output_index: block.index, item });
    }
  }
  #part(part: object): void { this.#send({ candidates: [{ content: { role: "model", parts: [part] }, index: 0 }] }); }
  #event(event: string, payload: object): void { this.#push(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)); }
  #send(payload: object): void { this.#push(new TextEncoder().encode(`data: ${JSON.stringify(payload)}\r\n\r\n`)); }
  #push(piece: Uint8Array | null): void { this.#pieces.push(piece); this.#more.resolve(); }

  async *out(): AsyncGenerator<Uint8Array> {
    for (;;) {
      while (this.#pieces.length) {
        const piece = this.#pieces.shift();
        if (!piece) return;
        yield piece;
      }
      if (this.left) throw new Error("the connection broke");
      await this.#more.promise;
      this.#more = Promise.withResolvers<void>();
    }
  }
}

export class StandInProviders {
  readonly answers: Asking[] = [];
  readonly #waiting: ((asking: Asking) => void)[] = [];
  #taken = 0;
  #refusal: number | undefined;

  /** The next request for an answer, at once if it is there already. */
  async next(): Promise<Asking> {
    if (this.#taken < this.answers.length) return this.answers[this.#taken++]!;
    return new Promise(resolve => { this.#waiting.push(resolve); });
  }
  refuse(status: number): void { this.#refusal = status; }

  readonly accepted = new Set<string>(Object.values(exampleKeys));
  readonly asked: { readonly provider: StandInName; readonly key: string | undefined }[] = [];
  mood: Mood = "answers";

  async answer({ url, headers = {}, body }: Pick<NetRequest, "url" | "headers" | "body">, signal: AbortSignal): Promise<NetResponse | NetAnswer> {
    const { host, pathname } = new URL(url), provider = (Object.keys(hosts) as StandInName[]).find(one => hosts[one] === host);
    const say = (status: number, body: unknown, more: Readonly<Record<string, string>> = {}): NetResponse => ({
      status, headers: { "content-type": "application/json", ...more }, body: new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body)),
    });
    const answers = (provider === "google" && pathname.endsWith(":streamGenerateContent"))
      || (provider === "anthropic" && pathname === "/v1/messages")
      || (provider === "minimax" && pathname === "/anthropic/v1/messages")
      || ((provider === "openai" || provider === "xai") && pathname === "/v1/responses")
      || pathname.endsWith("/chat/completions");
    if (!provider || !answers && pathname !== lists[provider]) return say(404, { error: "nothing here" });
    const key = heads[provider](headers);
    this.asked.push({ provider, key });
    switch (this.mood) {
      case "silent": return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      case "broken": return say(529, { error: { message: `overloaded, you sent ${key}` } });
      case "busy": return say(429, { error: "slow down" });
      case "turns-away": return say(403, { error: "not for this key" });
      case "portal": return say(200, "<html>Sign in to this network</html>", { "content-type": "text/html" });
      case "elsewhere": return say(302, "", { location: "https://example.org/" });
      case "answers": break;
    }
    if (answers && key && this.accepted.has(key)) {
      const status = this.#refusal;
      this.#refusal = undefined;
      if (status !== undefined) return say(status, { error: { message: `refused, you sent ${key}` } });
      const asking = new Asking(url.slice(url.indexOf(host) + host.length), headers, String(body), signal, provider);
      this.answers.push(asking);
      const waiting = this.#waiting.shift();
      if (waiting) { this.#taken++; waiting(asking); }
      return { status: 200, headers: { "content-type": "text/event-stream" }, out: asking.out() };
    }
    if (key && this.accepted.has(key) && provider === "openrouter") return say(200, { data: { label: "Example", disabled: false } });
    if (key && this.accepted.has(key)) return say(200, provider === "google" ? { models: [{ name: "models/sample" }] } : { data: [{ id: "sample" }] });
    return provider === "google" ? say(400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }], message: `API key not valid: ${key}` } })
      : say(401, { error: { message: `Incorrect API key provided: ${key}` } });
  }

  async serve(): Promise<{ readonly port: number; close(): Promise<void> }> {
    const server = createServer(async (request, response) => {
      const gone = new AbortController(), headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]));
      response.on("close", () => gone.abort());
      response.setHeader("Access-Control-Allow-Origin", "app://obsidian.md");
      if (request.method === "OPTIONS") {
        response.writeHead(204, { "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "content-type, x-stand-in-host, x-goog-api-key, x-api-key, anthropic-version, anthropic-dangerous-direct-browser-access, anthropic-beta, authorization" });
        return void response.end();
      }
      try {
        const sent: Uint8Array[] = [];
        for await (const piece of request) sent.push(piece as Uint8Array);
        const answer = await this.answer({ url: `https://${headers["x-stand-in-host"]}${request.url}`, headers, body: Buffer.concat(sent).toString() }, gone.signal);
        response.writeHead(answer.status, answer.headers);
        if ("body" in answer) return void response.end(answer.body);
        response.flushHeaders();
        for await (const piece of answer.out) response.write(piece);
        response.end();
      } catch { response.destroy(); }
    });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    return { port: (server.address() as AddressInfo).port, close: () => new Promise(done => { server.close(() => done()); server.closeAllConnections(); }) };
  }
}

export function routeWebToStandIn(port: number, known: readonly string[]) {
  const send = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const { protocol, host, pathname, search } = new URL(input instanceof Request ? input.url : input);
    if (protocol !== "https:" || !known.includes(host)) throw new Error(`no route to ${host} in a test`);
    const headers = new Headers(init?.headers);
    headers.set("x-stand-in-host", host);
    return send(new URL(pathname + search, `http://127.0.0.1:${port}`), { ...init, headers });
  };
}

export function routeToStandIn(port: number, known: readonly string[]) {
  const { require } = window as unknown as { require(name: string): { request(...all: unknown[]): unknown } };
  const http = require("http"), https = require("https");
  https.request = (url: unknown, options: unknown, ...more: unknown[]) => {
    const { host, pathname, search } = url as URL, { headers, ...rest } = options as { headers?: Record<string, string> };
    if (!known.includes(host)) throw new Error(`no route to ${host} in a test`);
    return http.request(new URL(pathname + search, `http://127.0.0.1:${port}`), { ...rest, headers: { ...headers, "x-stand-in-host": host } }, ...more);
  };
}
