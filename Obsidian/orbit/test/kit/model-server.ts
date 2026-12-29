import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NetAnswer, NetRequest, NetResponse } from "../../src/contracts/services.ts";

/** Words that mean the same share an axis, in both languages; every other word only adds a little of its own. */
const senses: readonly (readonly string[])[] = [
  ["whale", "whales", "鲸", "鲸鱼", "cetacean"], ["sleep", "sleeps", "rest", "resting", "睡", "睡觉", "休息", "nap"], ["money", "cost", "costs", "budget", "价格", "费用", "预算", "花钱"],
  ["borrow", "lend", "loan", "借", "借用", "借出"], ["telescope", "望远镜", "binoculars"], ["meeting", "会议", "例会", "appointment"], ["rain", "storm", "雨", "下雨", "暴雨", "weather", "天气"],
  ["launch", "release", "发布", "上线"], ["bread", "bake", "baking", "面包", "烘焙"], ["password", "secret", "密码", "口令"],
];
const DIMENSIONS = 48;
/** A vector whose direction says which senses a text holds. It is the same for the same text, everywhere. */
export function meaningOf(text: string): number[] {
  const vector = new Array<number>(DIMENSIONS).fill(0), lower = text.toLowerCase();
  senses.forEach((words, axis) => { for (const word of words) if (/^[a-z]+$/.test(word) ? new RegExp(`\\b${word}\\b`).test(lower) : lower.includes(word)) { vector[axis] = 1; } });
  for (const word of lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    let hash = 7;
    for (const c of word) hash = (hash * 31 + c.codePointAt(0)!) >>> 0;
    vector[senses.length + hash % (DIMENSIONS - senses.length)]! += 0.12;
  }
  vector[DIMENSIONS - 1]! += 0.2;
  const length = Math.hypot(...vector);
  return vector.map(value => value / length);
}
export const alike = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);

export class Chat {
  readonly parsed: Record<string, any>;
  left = false;
  #written = 0;
  readonly #pieces: (Uint8Array | null)[] = [];
  #more = Promise.withResolvers<void>();

  constructor(parsed: Record<string, any>, signal: AbortSignal) {
    this.parsed = parsed;
    signal.addEventListener("abort", () => { this.left = true; this.#more.resolve(); }, { once: true });
  }
  #push(piece: Uint8Array | null) { this.#pieces.push(piece); this.#more.resolve(); }
  #send(value: unknown) { this.#push(new TextEncoder().encode(`data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`)); }
  say(content: string) { this.#written += Math.ceil(content.length / 4); this.#send({ id: "chat", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }); }
  end({ read = 40, written = this.#written }: { readonly read?: number; readonly written?: number } | undefined = {}, counts = true) {
    this.#send({ id: "chat", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    if (counts) this.#send({ id: "chat", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: read, completion_tokens: written, total_tokens: read + written } });
    this.#send("[DONE]");
    this.#push(null);
  }
  cut() { this.left = true; this.#more.resolve(); }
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

export type ServerMood = "answers" | "gone" | "silent" | number;
/** A program that runs models at an address, as Ollama, LM Studio or vLLM do. It knows no address but its own, and notes everything that reaches it. */
export class StandInServer {
  readonly origin: string;
  readonly asked: { readonly path: string; readonly headers: Readonly<Record<string, string>>; readonly body: any }[] = [];
  readonly chats: Chat[] = [];
  mood: ServerMood = "answers";
  key: string | undefined;
  models: readonly Readonly<Record<string, unknown>>[] = [{ id: "llama3.3:8b", max_model_len: 32_000 }, { id: "embeddinggemma-2:270m" }, { id: "bge-reranker-v2-m3" }];
  /** Runs before an answer leaves, for what happens meanwhile. */
  before: ((path: string) => unknown) | undefined;
  /** Answers a chat at once with these words instead of waiting for the test. */
  replies: string | undefined;

  constructor(origin = "http://localhost:11434") { this.origin = origin; }
  asks(path: string) { return this.asked.filter(one => one.path === path); }

  async answer({ url, headers = {}, body }: Pick<NetRequest, "url" | "headers" | "body">, signal: AbortSignal): Promise<NetResponse | NetAnswer> {
    if (!url.startsWith(`${this.origin}/`) || this.mood === "gone") throw Object.assign(new Error("connection refused"), { sent: false });
    const path = new URL(url).pathname.replace(/^\/v1/, ""), parsed = body === undefined ? undefined : JSON.parse(String(body)) as Record<string, any>;
    this.asked.push({ path, headers, body: parsed });
    const say = (status: number, value: unknown): NetResponse => ({ status, headers: { "content-type": "application/json; charset=utf-8" }, body: new TextEncoder().encode(JSON.stringify(value)) });
    await this.before?.(path);
    if (this.mood === "silent") return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    if (this.key !== undefined && headers.authorization !== `Bearer ${this.key}`) return say(401, { error: { message: `wrong key ${headers.authorization}` } });
    if (typeof this.mood === "number") return say(this.mood, { error: { message: "not now" } });
    if (path === "/models") return this.models.length ? say(200, { object: "list", data: this.models }) : say(404, { error: "no such path" });
    if (!parsed || !this.models.some(({ id }) => id === parsed.model)) return say(404, { error: { message: `model ${parsed?.model} not found` } });
    const count = (texts: readonly string[]) => texts.reduce((sum, text) => sum + Math.ceil(text.length / 4), 0);
    switch (path) {
      case "/embeddings": {
        const input = parsed.input as readonly string[], tokens = count(input);
        return say(200, { object: "list", model: parsed.model, data: input.map((text, index) => ({ object: "embedding", index, embedding: meaningOf(text) })).reverse(), usage: { prompt_tokens: tokens, total_tokens: tokens } });
      }
      case "/rerank": {
        const documents = parsed.documents as readonly string[], tokens = count([parsed.query, ...documents]);
        return say(200, { model: parsed.model, results: documents.map((text, index) => ({ index, relevance_score: alike(meaningOf(parsed.query), meaningOf(text)) })).sort((a, b) => b.relevance_score - a.relevance_score), usage: { total_tokens: tokens } });
      }
      case "/systemone": {
        const { search, finds } = parsed.state as { readonly search: string; readonly finds: readonly string[] }, sense = meaningOf(search);
        return say(200, {
          id: "one", answers: Object.fromEntries(Object.keys(parsed.questions).map((id, i) => [id, { type: "noul", noul: Math.max(0, alike(sense, meaningOf(finds[i]!))) }])), usage: { input_tokens: count([search, ...finds]), output_tokens: 0 },
        });
      }
      case "/chat/completions": {
        const chat = new Chat(parsed, signal);
        this.chats.push(chat);
        if (this.replies !== undefined) { chat.say(this.replies); chat.end(); }
        return { status: 200, headers: { "content-type": "text/event-stream" }, out: chat.out() };
      }
      default: return say(404, { error: "no such path" });
    }
  }

  /** The same server on a free port of this computer, for a real Obsidian. */
  async serve(): Promise<{ readonly address: string; close(): Promise<void> }> {
    const server = createServer(async (request, response) => {
      const gone = new AbortController();
      response.on("close", () => gone.abort());
      try {
        const sent: Uint8Array[] = [];
        for await (const piece of request) sent.push(piece as Uint8Array);
        const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]));
        const answer = await this.answer({ url: this.origin + request.url, headers, ...(sent.length && { body: Buffer.concat(sent).toString() }) }, gone.signal);
        response.writeHead(answer.status, answer.headers);
        if ("body" in answer) return void response.end(answer.body);
        response.flushHeaders();
        for await (const piece of answer.out) response.write(piece);
        response.end();
      } catch { response.destroy(); }
    });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise(done => { server.close(() => done()); server.closeAllConnections(); }) };
  }
}
