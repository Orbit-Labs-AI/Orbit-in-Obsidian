import type { Account, ActRefusal } from "../../contracts/forge-act.ts";
import type { Problem } from "../../contracts/forge.ts";
import type { Net } from "../../contracts/services.ts";
import { Refusal, type Context, type Json } from "../../kernel/index.ts";
import type { Line, Reply } from "./once.ts";
import { Limits } from "./limits.ts";

import { graphOf } from "./connection/host.ts";
export class Failure extends Error {
  readonly problem: Problem;
  readonly definite: boolean;
  constructor(problem: Problem = "failed", definite = false) { super(problem); this.problem = problem; this.definite = definite; }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type Timing = Pick<Context, "work" | "now" | "signal">;
const no = (why: Exclude<ActRefusal, "unsure">, wait = {}): Reply => ({ is: "refused", why, ...wait });
let serial = 0;

export class Wire {
  readonly limits: Limits;
  readonly #ctx: Timing;
  readonly #net: Net;
  readonly #token: string;
  readonly base: string;
  readonly graph: string;
  readonly #current: () => boolean;

  constructor(ctx: Timing, net: Net, token: string, api: string, current: () => boolean) {
    this.base = api;
    this.graph = graphOf(api);
    this.#current = current;
    this.#ctx = ctx;
    this.#net = net;
    this.#token = token;
    this.limits = new Limits(() => ctx.now());
  }

  async request(url: string, signal: AbortSignal, method: Method, body?: string, tag = "", before?: () => void, background = false) {
    const bucket = url === this.graph ? "graphql" : url.startsWith(this.base + "/search/") ? "search" : "core";
    const guard = () => {
      signal.throwIfAborted();
      if (!this.#current()) throw new Failure("signed-out", true);
      if (this.limits.wait(background ? bucket : undefined).until) throw new Failure("limited", true);
      if (!this.#net.online) throw new Failure("offline", true);
    };
    guard();
    let stopped: unknown;
    const headers: Record<string, string> = {
      "user-agent": "Orbit-in-Obsidian", authorization: "Bearer " + this.#token, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28",
      ...(tag && { "if-none-match": tag }), ...(body && { "content-type": "application/json" }),
    };
    const answer = await this.#net.open({ url, headers, method, why: "GitHub", most: 8 * 1024 * 1024,
      body: () => {
        try { guard(); before?.(); return body; }
        catch (error) { stopped = error; throw error; }
      },
    }, signal).catch((error: unknown) => {
      if (stopped) throw stopped;
      if (error instanceof Refusal && error.detail && typeof error.detail === "object" && "redirect" in error.detail) throw new Failure("moved", true);
      throw new Failure(this.#net.online ? "failed" : "offline");
    });
    signal.throwIfAborted();
    const { status, headers: h } = answer;
    const limited = this.limits.heard(answer, bucket);
    const decoder = new TextDecoder("utf-8", { fatal: status < 400 });
    let text = "";
    for await (const chunk of answer.out) text += decoder.decode(chunk, { stream: true });
    text += decoder.decode();
    signal.throwIfAborted();
    if (limited) throw new Failure("limited", true);
    if (status === 401) throw new Failure("rejected", true);
    if (status === 403) {
      if (/secondary rate limit|abuse detection/i.test(text)) {
        this.limits.block();
        throw new Failure("limited", true);
      }
      throw new Failure("denied", true);
    }
    if (status === 404) throw new Failure("missing", true);
    if (status === 410) throw new Failure("gone", true);
    if (status !== 304 && (status < 200 || status >= 300)) throw new Failure("failed", status >= 400 && status < 500);
    return { status, tag: h.etag ?? "", link: h.link, data: status === 204 || status === 304 ? null : JSON.parse(text) as unknown };
  }

  line(account: Account, life: AbortSignal, current: () => boolean, reject: () => void | Promise<void>): Line {
    const ask = async (method: Method, path: string, signal: AbortSignal, data?: Json, background = false): Promise<Reply> => {
      if (!current() || life.aborted) return no("account");
      if (!/^\/(?!\/)/.test(path) || /[\\#\s]/.test(path) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(path)) return no("refused");
      const url = path === "/graphql" ? this.graph : this.base + path;
      const clock = new AbortController(), key = "forge-send-" + ++serial;
      const scope = AbortSignal.any([signal, life, clock.signal]);
      let sent = false;
      try {
        const answer = await this.#ctx.work.run({ signal: scope, lane: "now" }, caller =>
          this.request(url, caller.signal, method, data === undefined ? undefined : JSON.stringify(data), "", () => {
            if (!current() || scope.aborted) throw new Failure("signed-out", true);
            this.#ctx.work.after(20_000, key, async () => { clock.abort(); });
            sent = true;
          }, background));
        if (answer.status === 304) return { is: "unsure" };
        if (path === "/graphql") {
          const result = answer.data as { data?: unknown; errors?: { type?: string }[] };
          if (result?.errors?.some(error => error.type === "RATE_LIMITED")) {
            if (!this.limits.wait().until) this.limits.block();
            return no("limited", this.limits.wait());
          }
          if (!result?.data || result.errors?.length) return { is: "unsure" };
        }
        return { is: "done", data: answer.data };
      } catch (error) {
        if (error instanceof Failure && error.definite) {
          const why = error.problem;
          if (why === "rejected") await reject();
          if (why === "signed-out" || why === "rejected") return no("account");
          if (why === "limited") return no("limited", this.limits.wait(background ? path.startsWith("/search/") ? "search" : path === "/graphql" ? "graphql" : "core" : undefined));
          return no(why === "offline" || why === "denied" || why === "missing" || why === "gone" ? why : "refused");
        }
        return sent ? { is: "unsure" } : no(current() ? "offline" : "account");
      } finally {
        this.#ctx.work.forget(key);
      }
    };
    return {
      account,
      get: (path, signal, background) => ask("GET", path, signal, undefined, background),
      send: (method, path, body, signal) => ask(method, path, signal, body),
      graph: (query, variables, signal, background) => ask("POST", "/graphql", signal, { query, variables }, background),
    };
  }
}
