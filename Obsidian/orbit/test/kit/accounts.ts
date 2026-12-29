import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NetAnswer, NetRequest, NetResponse } from "../../src/contracts/services.ts";

export const hosts = { anthropic: "api.anthropic.com", openai: "api.openai.com", google: "generativelanguage.googleapis.com" } as const;
export type StandInName = keyof typeof hosts;
export type Mood = "answers" | "silent" | "broken" | "busy" | "turns-away" | "portal" | "elsewhere";
export const sampleKeys = { anthropic: "sk-ant-sample-0001-not-a-key", openai: "sk-proj-sample-0001-not-a-key", google: "AIza-sample-0001-not-a-key" } as const;

const heads: Readonly<Record<StandInName, (headers: Readonly<Record<string, string>>) => string | undefined>> = {
  anthropic: headers => headers["anthropic-version"] && headers["x-api-key"],
  openai: headers => headers.authorization?.replace("Bearer ", ""),
  google: headers => headers["x-goog-api-key"],
};
const lists: Readonly<Record<StandInName, string>> = { anthropic: "/v1/models", openai: "/v1/models", google: "/v1beta/models" };

export interface Counted { readonly read?: number; readonly written?: number; readonly thinking?: number }
/** One request for an answer that waits at the stand-in. Its stream stays open until `end` or `cut`; `end(null)` leaves out what was counted. */
export class Asking {
  readonly body: string;
  readonly parsed: Record<string, any>;
  readonly headers: Readonly<Record<string, string>>;
  readonly path: string;
  left = false;
  readonly #pieces: (Uint8Array | null)[] = [];
  #more = Promise.withResolvers<void>();
  #length = 0;

  constructor(path: string, headers: Readonly<Record<string, string>>, body: string, signal: AbortSignal) {
    this.path = path;
    this.headers = headers;
    this.body = body;
    this.parsed = JSON.parse(body) as Record<string, any>;
    signal.addEventListener("abort", () => { this.left = true; this.#more.resolve(); }, { once: true });
  }

  say(text: string): void { this.#length += text.length; this.#part({ text }); }
  think(text: string): void { this.#length += text.length; this.#part({ text, thought: true }); }
  call(operation: string, input: Readonly<Record<string, unknown>>): void { this.#length += 1; this.#part({ functionCall: { name: "invoke", args: { operation, input } } }); }
  end(counted: Counted | null = {}, why = "STOP"): void {
    const { read = Math.ceil(this.body.length / 4), written = Math.ceil(this.#length / 4), thinking = 0 } = counted ?? {};
    this.#send({
      candidates: [{ content: { role: "model", parts: [{ text: "" }] }, finishReason: why, index: 0 }],
      ...(counted && { usageMetadata: { promptTokenCount: read, candidatesTokenCount: written, thoughtsTokenCount: thinking, totalTokenCount: read + written + thinking } }),
    });
    this.#push(null);
  }
  cut(): void { this.left = true; this.#more.resolve(); }
  raw(bytes: Uint8Array): void { this.#push(bytes); }

  #part(part: object): void { this.#send({ candidates: [{ content: { role: "model", parts: [part] }, index: 0 }] }); }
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
    return this.answers[this.#taken++] ?? new Promise(resolve => { this.#waiting.push(resolve); });
  }
  refuse(status: number): void { this.#refusal = status; }

  readonly accepted = new Set<string>(Object.values(sampleKeys));
  readonly asked: { readonly provider: StandInName; readonly key: string | undefined }[] = [];
  mood: Mood = "answers";

  async answer({ url, headers = {}, body }: Pick<NetRequest, "url" | "headers" | "body">, signal: AbortSignal): Promise<NetResponse | NetAnswer> {
    const { host, pathname } = new URL(url), provider = (Object.keys(hosts) as StandInName[]).find(one => hosts[one] === host);
    const say = (status: number, body: unknown, more: Readonly<Record<string, string>> = {}): NetResponse => ({
      status, headers: { "content-type": "application/json", ...more }, body: new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body)),
    });
    const answers = provider === "google" && pathname.endsWith(":streamGenerateContent");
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
      const asking = new Asking(url.slice(url.indexOf(host) + host.length), headers, String(body), signal);
      this.answers.push(asking);
      const waiting = this.#waiting.shift();
      if (waiting) { this.#taken++; waiting(asking); }
      return { status: 200, headers: { "content-type": "text/event-stream" }, out: asking.out() };
    }
    if (key && this.accepted.has(key)) return say(200, provider === "google" ? { models: [{ name: "models/sample" }] } : { data: [{ id: "sample" }] });
    return provider === "google" ? say(400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }], message: `API key not valid: ${key}` } })
      : say(401, { error: { message: `Incorrect API key provided: ${key}` } });
  }

  async serve(): Promise<{ readonly port: number; close(): Promise<void> }> {
    const server = createServer(async (request, response) => {
      const gone = new AbortController(), headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]));
      response.on("close", () => gone.abort());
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

/** Runs in the window of an isolated Obsidian: requests of its own HTTPS to the three hosts go to `serve()` on this machine, all others are refused. */
export function routeToStandIn(port: number, known: readonly string[]) {
  const { require } = window as unknown as { require(name: string): { request(...all: unknown[]): unknown } };
  const http = require("http"), https = require("https");
  https.request = (url: unknown, options: unknown, ...more: unknown[]) => {
    const { host, pathname, search } = url as URL, { headers, ...rest } = options as { headers?: Record<string, string> };
    if (!known.includes(host)) throw new Error(`no route to ${host} in a test`);
    return http.request(new URL(pathname + search, `http://127.0.0.1:${port}`), { ...rest, headers: { ...headers, "x-stand-in-host": host } }, ...more);
  };
}
