import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect, createServer, type AddressInfo, type Server } from "node:net";
import type { TestContext } from "node:test";
import { serve, type Options } from "../../../server/telemetry/server.ts";
import { lock, type Settings } from "../../../server/telemetry/settings.ts";
import type { Place, Store } from "../../../server/telemetry/store.ts";
import { route, type Message } from "../../../src/shared/usage.ts";
import { good, today } from "../../shared/usage/examples.ts";
import { at, newId, newStore } from "./kit.ts";

export interface Got { readonly status: number; readonly headers: IncomingHttpHeaders; readonly body: string }

/** One request. `body` may be a list of parts, which are sent in chunks without a length. */
export function ask(port: number, method: string, path: string, { body = "", headers = {} }: { body?: string | readonly string[]; headers?: Record<string, string> } = {}): Promise<Got> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port, method, path, headers: { ...typeof body === "string" && body ? { "content-length": String(Buffer.byteLength(body)) } : {}, ...headers }, agent: false, timeout: 20_000 }, response => {
      let text = "";
      response.setEncoding("utf8").on("data", part => { text += part; }).on("end", () => resolve({ status: response.statusCode!, headers: response.headers, body: text })).on("error", reject);
    });
    sent.on("error", reject).on("timeout", () => sent.destroy(new Error("No answer")));
    if (typeof body === "string") sent.end(body);
    else { for (const part of body) sent.write(part); sent.end(); }
  });
}
export const send = (port: number, body: string | readonly string[], headers: Record<string, string> = {}): Promise<Got> => ask(port, "POST", route, { body, headers: { "content-type": "text/plain;charset=UTF-8", ...headers } });

/** Sends the text as it stands and returns what came until the server closed, and after how many milliseconds. */
export async function raw(port: number, text: string, every?: { readonly ms: number; readonly text: string }): Promise<{ text: string; ms: number }> {
  const started = performance.now(), socket = connect(port, "127.0.0.1");
  let got = "";
  socket.setEncoding("utf8").on("data", part => { got += part; }).on("error", () => undefined);
  socket.write(text);
  const timer = every && setInterval(() => socket.write(every.text), every.ms);
  await new Promise(resolve => { socket.once("close", resolve); });
  clearInterval(timer);
  return { text: got, ms: performance.now() - started };
}

export const portOf = (server: Server): number => (server.address() as AddressInfo).port;
export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = portOf(server);
  server.close();
  return port;
}

/** Starts "pulse serve" and waits until it listens. */
export async function start(program: string, settings: string, log: (text: string) => void): Promise<ChildProcess> {
  const child = spawn(process.execPath, [program, "serve", "--settings", settings], { stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  await new Promise<void>((resolve, reject) => {
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (part: string) => { log(part); text += part; if (text.includes("listening")) resolve(); });
    child.once("exit", code => reject(new Error("pulse ended with " + code + ": " + text)));
  });
  return child;
}
export async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = once(child, "exit");
  child.kill("SIGKILL");
  await gone;
}

export const quiet = good["a day on which Orbit was only open"]!, full = good["a day with use and an error"]!;
export const text = (more: Partial<Message> = {}): string => JSON.stringify({ ...quiet, id: newId(), ...more });
export const words = "orbit lantern seven quiet maple river";
const phrase = await lock(words);

interface World { readonly port: number; readonly store: Store; readonly place: Place; readonly log: string[]; readonly set: { phrase: Settings["phrase"]; time: number }; readonly active: () => { readonly receiving: number; readonly unfinished: number } }
export async function world(t: TestContext, more: Partial<Options> = {}): Promise<World> {
  const set: World["set"] = { phrase, time: at(today) }, now = (): number => set.time, { store, place } = await newStore(t, { now }), log: string[] = [];
  const server = serve({ store, phrase: async () => set.phrase, log: line => log.push(line), now, ...more });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port: portOf(server), store, place, log, set, active: server.active };
}
export async function signIn(port: number, given = words): Promise<{ status: number; cookie: string }> {
  const { status, headers } = await ask(port, "POST", "/sign-in?lang=en", { body: new URLSearchParams({ phrase: given }).toString() });
  return { status, cookie: headers["set-cookie"]?.[0] ?? "" };
}
