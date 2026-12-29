import type { Account, ActRefusal } from "../../contracts/forge-act.ts";
import type { Problem } from "../../contracts/forge.ts";
import type { Net } from "../../contracts/services.ts";
import { Refusal, type Context, type Json } from "../../kernel/index.ts";
import { defaultBase, graphOf } from "./connection/host.ts";
import type { Line, Reply } from "./once.ts";
import { Limits } from "./limits.ts";

export class Failure extends Error {
  readonly problem: Problem;
  readonly definite: boolean;
  readonly status: number;
  readonly says: string | undefined;
  constructor(problem: Problem = "failed", definite = false, status = 0, says?: string) {
    super(problem);
    this.problem = problem;
    this.definite = definite;
    this.status = status;
    this.says = says;
  }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type Timing = Pick<Context, "work" | "now" | "signal">;
const no = (why: Exclude<ActRefusal, "unsure">, wait: { readonly says?: string; readonly until?: number } = {}): Reply => ({ is: "refused", why, ...wait });

function scrubMessage(raw: string, secret: string): string | undefined {
  if (!raw || (secret && raw.includes(secret))) return undefined;
  const clean = raw.replace(/[\x00-\x1f\x7f]/g, " ").trim();
  if (!clean || (secret && clean.includes(secret))) return undefined;
  return clean.slice(0, 300);
}

function messageOf(text: string, secret: string): string | undefined {
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    if (typeof parsed?.message === "string") return scrubMessage(parsed.message, secret);
  } catch {}
  return undefined;
}

export function nextPath(link: string, currentPath: string, page: number, apiBase = defaultBase): string {
  return following(link, currentPath, page, apiBase);
}

export function following(link: string, start: string, page: number, apiBase?: string): string {
  const match = /<([^>]+)>;\s*rel="next"/i.exec(link);
  if (!match) {
    if (/;\s*rel\s*=\s*"?next\b/i.test(link.replace(/<[^>]*>/g, ""))) throw new Failure();
    return "";
  }
  const next = new URL(match[1]!), base = new URL(apiBase === undefined ? start : apiBase + start);
  const prefix = apiBase === undefined ? "" : new URL(apiBase).pathname.replace(/\/$/, "");
  const nextRel = prefix && next.pathname.startsWith(prefix + "/") ? next.pathname.slice(prefix.length) : next.pathname;
  const baseRel = prefix && base.pathname.startsWith(prefix + "/") ? base.pathname.slice(prefix.length) : base.pathname;
  const alias = /^\/repositories\/\d+(\/.*)$/.exec(nextRel)?.[1];
  if (next.origin !== base.origin || next.username || next.password || next.hash || next.href.length > 1024 ||
    (nextRel !== baseRel && alias !== baseRel.replace(/^\/repos\/[^/]+\/[^/]+\//, "/")) ||
    ![...base.searchParams].every(([key, value]) => (apiBase !== undefined && key === "page") || next.searchParams.get(key) === value) ||
    !(next.searchParams.get("page") === String(page + 1) || (!next.searchParams.has("page") && next.searchParams.has("after")))) {
    throw new Failure();
  }
  return apiBase === undefined ? next.href : nextRel + next.search;
}

export class Wire {
  readonly limits: Limits;
  readonly #ctx: Timing;
  readonly #net: Net;
  readonly #token: string;
  readonly base: string;
  readonly graph: string;
  readonly #current: () => boolean;
  #serial = 0;

  constructor(ctx: Timing, net: Net, token: string, apiBase = defaultBase, current = () => true) {
    this.base = apiBase;
    this.graph = graphOf(apiBase);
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
    if (limited) throw new Failure("limited", true, status);
    if (status === 401) throw new Failure("rejected", true, status);
    if (status === 403) {
      if (/secondary rate limit|abuse detection/i.test(text)) {
        this.limits.block();
        throw new Failure("limited", true, status);
      }
      throw new Failure("denied", true, status);
    }
    if (status === 404) throw new Failure("missing", true, status);
    if (status === 410) throw new Failure("gone", true, status);
    if (status !== 304 && (status < 200 || status >= 300)) {
      const says = (status === 405 || status === 409) ? messageOf(text, this.#token) : undefined;
      throw new Failure("failed", status >= 400 && status < 500, status, says);
    }
    return { status, tag: h.etag ?? "", link: h.link, data: status === 204 || status === 304 ? null : JSON.parse(text) as unknown };
  }

  line(account: Account, life: AbortSignal, current: () => boolean, reject: () => void | Promise<void>, verify?: () => void): Line {
    const ask = async (method: Method, path: string, signal: AbortSignal, data?: Json, background = false): Promise<Reply> => {
      if (!current() || life.aborted) return no("account");
      verify?.();
      if (!/^\/(?!\/)/.test(path) || /[\\#\s]/.test(path) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(path)) return no("refused");
      const url = path === "/graphql" ? this.graph : this.base + path;
      const clock = new AbortController(), key = "forge-send-" + ++this.#serial;
      const scope = AbortSignal.any([signal, life, clock.signal]);
      let sent = false;
      try {
        const answer = await this.#ctx.work.run({ signal: scope, lane: "now" }, caller =>
          this.request(url, caller.signal, method, data === undefined ? undefined : JSON.stringify(data), "", () => {
            if (!current() || scope.aborted) throw new Failure("signed-out", true);
            verify?.();
            this.#ctx.work.after(20_000, key, async () => { clock.abort(); });
            sent = true;
          }, background));
        if (answer.status === 304) return { is: "unsure" };
        if (path === "/graphql") {
          const result = answer.data as { data?: unknown; errors?: { type?: string; message?: string }[] };
          if (result?.errors?.some(error => error.type === "RATE_LIMITED")) {
            if (!this.limits.wait().until) this.limits.block();
            return no("limited", this.limits.wait());
          }
          if (result?.errors?.length) {
            const types = result.errors.map(error => String(error.type ?? "").toUpperCase());
            const rawSays = result.errors.map(error => error.message).find(Boolean);
            const says = typeof rawSays === "string" ? scrubMessage(rawSays, this.#token) : undefined;
            if (types.includes("FORBIDDEN")) return no("denied", says ? { says } : {});
            if (types.includes("NOT_FOUND")) return no("missing", says ? { says } : {});
            if (types.includes("UNPROCESSABLE")) return no("refused", says ? { says } : {});
            return { is: "unsure" };
          }
          if (!result?.data) return { is: "unsure" };
        }
        return answer.link ? { is: "done", data: answer.data, link: answer.link } : { is: "done", data: answer.data };
      } catch (error) {
        if (error instanceof Refusal && error.code === "stays-here") throw error;
        if (error instanceof Failure && error.definite) {
          const why = error.problem;
          if (why === "rejected") await reject();
          if (why === "signed-out" || why === "rejected") return no("account");
          if (why === "limited") return no("limited", this.limits.wait(background ? path.startsWith("/search/") ? "search" : path === "/graphql" ? "graphql" : "core" : undefined));
          if (error.status === 409) return no("changed", error.says ? { says: error.says } : {});
          const extra = error.says ? { says: error.says } : {};
          return no(why === "offline" || why === "denied" || why === "missing" || why === "gone" ? why : "refused", extra);
        }
        return sent ? { is: "unsure" } : no(current() ? "offline" : "account");
      } finally {
        this.#ctx.work.forget(key);
      }
    };
    return {
      account: Object.freeze({ ...account }),
      base: this.base,
      get: (path, signal, background) => ask("GET", path, signal, undefined, background),
      send: (method, path, body, signal) => ask(method, path, signal, body),
      graph: (query, variables, signal, background) => ask("POST", "/graphql", signal, { query, variables }, background),
    };
  }
}
