import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NetRequest, NetResponse } from "../../src/contracts/services.ts";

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

export class StandInProviders {
  readonly accepted = new Set<string>(Object.values(sampleKeys));
  readonly asked: { readonly provider: StandInName; readonly key: string | undefined }[] = [];
  mood: Mood = "answers";

  async answer({ url, headers = {} }: Pick<NetRequest, "url" | "headers">, signal: AbortSignal): Promise<NetResponse> {
    const { host, pathname } = new URL(url), provider = (Object.keys(hosts) as StandInName[]).find(one => hosts[one] === host);
    const say = (status: number, body: unknown, more: Readonly<Record<string, string>> = {}): NetResponse => ({
      status, headers: { "content-type": "application/json", ...more }, body: new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body)),
    });
    if (!provider || pathname !== lists[provider]) return say(404, { error: "nothing here" });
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
    if (key && this.accepted.has(key)) return say(200, provider === "google" ? { models: [{ name: "models/sample" }] } : { data: [{ id: "sample" }] });
    return provider === "google" ? say(400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }], message: `API key not valid: ${key}` } })
      : say(401, { error: { message: `Incorrect API key provided: ${key}` } });
  }

  async serve(): Promise<{ readonly port: number; close(): Promise<void> }> {
    const server = createServer((request, response) => {
      const gone = new AbortController(), headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]));
      response.on("close", () => gone.abort());
      this.answer({ url: `https://${headers["x-stand-in-host"]}${request.url}`, headers }, gone.signal)
        .then(({ status, headers, body }) => response.writeHead(status, headers).end(body), () => response.destroy());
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
