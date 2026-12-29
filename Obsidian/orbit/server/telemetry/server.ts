import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { daysBetween, isDay } from "../../src/shared/day.ts";
import { limits, route, type Why } from "../../src/shared/usage.ts";
import { Attempts } from "./attempts.ts";
import { languages, page, signIn, style, type Language } from "./page.ts";
import { reportOf } from "./report.ts";
import type { Settings } from "./settings.ts";
import { Unavailable, type Store, type Trouble } from "./store.ts";

/**
 * Of 100 connections messages hold at most 90 and other requests that don't come to their end 5, so the maintainer always finds a free one.
 * `idle`: a tunnel keeps a connection for 90 seconds. If the server closed it earlier, a message could run into the closing.
 */
export const caps = { perSecond: 10, burst: 100, receiving: 90, unfinished: 5, connections: 100, headers: 8_192, seconds: 10, idle: 95, session: 12 * 3_600_000, unannounced: 20 } as const;

/** Since the server started: counts, reasons of our own and names of releases. Only `unannounced` holds what somebody sent, numbers in the form of a version. */
export interface Counts {
  taken: number;
  repeated: number;
  tooMany: number;
  /** By release, or "" if it named none that is known. */
  readonly refused: Map<string, Map<Why, number>>;
  readonly unavailable: Map<Trouble, number>;
  /** By day, then by version: requests with a version that "pulse build" never brought. "" stands for all beyond the first 20 of a day. */
  readonly unannounced: Map<string, Map<string, number>>;
}

export interface Options {
  readonly store: Store;
  /** Read at each attempt, so a new pass phrase holds at once. */
  readonly phrase: () => Promise<Settings["phrase"]>;
  readonly log: (line: string) => void;
  readonly now?: () => number;
  /** How long a request may take to arrive. */
  readonly seconds?: number;
}

class Bucket {
  #left: number = caps.burst;
  #at: number;
  readonly #now: () => number;
  constructor(now: () => number) { this.#now = now; this.#at = now(); }
  take(): boolean {
    const now = this.#now();
    this.#left = Math.min(caps.burst, this.#left + Math.max(0, now - this.#at) / 1000 * caps.perSecond);
    this.#at = now;
    if (this.#left < 1) return false;
    this.#left--;
    return true;
  }
}

/** The body, or undefined if it is longer than allowed. Nothing after the limit is read. */
async function bodyOf(request: IncomingMessage, most: number): Promise<string | undefined> {
  if (Number(request.headers["content-length"]) > most) return undefined;
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > most) return undefined;
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** One owner for one place: a request holds it until both request and answer end, or its connection closes. */
class Hold {
  readonly #open = new Map<IncomingMessage, () => void>();
  readonly #sockets = new Map<IncomingMessage["socket"], { readonly drops: Set<() => void>; readonly close: () => void }>();
  readonly #most: number;
  readonly #evict: boolean;
  constructor(most: number, evict = false) { this.#most = most; this.#evict = evict; }
  get size(): number { return this.#open.size; }
  take(request: IncomingMessage, response?: ServerResponse): boolean {
    const socket = request.socket, done = (): boolean => socket.destroyed || (request.complete && (!response || response.closed));
    if (done()) return true;
    if (!this.#evict && this.#open.size >= this.#most) return false;
    let watch = this.#sockets.get(socket);
    if (!watch) {
      const drops = new Set<() => void>(), close = (): void => { for (const drop of [...drops]) drop(); };
      this.#sockets.set(socket, watch = { drops, close });
      socket.once("close", close);
    }
    const check = (): void => { if (done()) drop(); }, drop = (): void => {
      if (!this.#open.delete(request)) return;
      request.off("end", check).off("close", check);
      response?.off("close", check);
      watch.drops.delete(drop);
      if (!watch.drops.size) { this.#sockets.delete(socket); socket.off("close", watch.close); }
    };
    this.#open.set(request, drop);
    watch.drops.add(drop);
    request.on("end", check).on("close", check);
    response?.on("close", check);
    if (this.#evict) {
      for (const [one, free] of this.#open) if (one.complete || one.socket.destroyed) free();
      for (const [one, free] of this.#open) { if (this.#open.size <= this.#most) break; free(); one.socket.destroy(); }
    }
    return true;
  }
}

export function serve({ store, phrase, log, now = Date.now, seconds = caps.seconds }: Options): Server & { readonly active: () => { readonly receiving: number; readonly unfinished: number } } {
  const counts: Counts = { taken: 0, repeated: 0, tooMany: 0, refused: new Map(), unavailable: new Map(), unannounced: new Map() };
  const bucket = new Bucket(now), sessions = new Map<string, { until: number; hash: string }>();
  const receiving = new Hold(caps.receiving), unfinished = new Hold(caps.unfinished, true), attempts = new Attempts();
  let disk: Trouble | "ready" | undefined, failed = false;

  function say(request: IncomingMessage, response: ServerResponse, status: number, body = "", headers: Record<string, string | number> = {}, crowded = false): void {
    if (response.headersSent || response.destroyed) return;
    const all = { "cache-control": "no-store", "x-content-type-options": "nosniff", ...status === 204 ? {} : { "content-length": Buffer.byteLength(body) }, ...headers };
    const short = !crowded && (request.complete || Number(request.headers["content-length"]) <= limits.bytes);
    if (short) response.writeHead(status, all).end(body);
    else {
      response.writeHead(status, { ...all, connection: "close" });
      if (body) response.write(body); else response.flushHeaders();
    }
    // Closing at once can reset the connection, and the sender loses the answer with it. In a crowd the place counts more: no answer means "later" too.
    if (crowded) request.socket.destroySoon();
    else if (!request.complete) setTimeout(() => { if (!short || !request.complete) request.socket.destroy(); }, 1_000).unref();
  }
  function seen(next: Trouble | "ready"): void {
    if (next !== disk) log("disk " + next);
    disk = next;
  }

  function announce(version: string): void {
    const today = store.today, versions = counts.unannounced.get(today) ?? new Map<string, number>(), name = versions.has(version) || versions.size < caps.unannounced ? version : "";
    counts.unannounced.set(today, versions.set(name, (versions.get(name) ?? 0) + 1));
    for (const day of counts.unannounced.keys()) if (daysBetween(day, today) > limits.keeps) counts.unannounced.delete(day);
  }

  async function receive(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const answer = (status: number, body?: object, crowded?: boolean): void =>
      say(request, response, status, body && JSON.stringify(body), { "access-control-allow-origin": "*", ...body && { "content-type": "application/json" } }, crowded);
    const refuse = (status: number, why: Why, at: string, version = ""): void => {
      const reasons = counts.refused.get(version) ?? new Map<Why, number>();
      counts.refused.set(version, reasons.set(why, (reasons.get(why) ?? 0) + 1));
      answer(status, { why, at });
    };
    if (!receiving.take(request, response)) { counts.tooMany++; answer(429, undefined, true); return; }
    try {
      if (!bucket.take()) { counts.tooMany++; answer(429); return; }
      const body = await bodyOf(request, limits.bytes);
      if (body === undefined) { refuse(413, "size", ""); return; }
      const taken = await store.take(body);
      seen("ready");
      if ("why" in taken) {
        if (taken.unannounced !== undefined) announce(taken.unannounced);
        refuse(taken.status, taken.why, taken.at, taken.version);
      } else {
        if (taken.status === 429) counts.tooMany++;
        else if ("repeated" in taken) counts[taken.repeated ? "repeated" : "taken"]++;
        answer(taken.status);
      }
    } catch (error) {
      if (request.destroyed && !request.complete) return;
      report(error);
      const why = error instanceof Unavailable ? error.why : "broken";
      counts.unavailable.set(why, (counts.unavailable.get(why) ?? 0) + 1);
      answer(503);
    }
  }

  async function signedIn(request: IncomingMessage): Promise<string | undefined> {
    for (const [key, { until }] of sessions) if (until <= now()) sessions.delete(key);
    const key = /(?:^|; )__Host-pulse=([0-9a-f]{64})(?:;|$)/.exec(request.headers.cookie ?? "")?.[1], session = key === undefined ? undefined : sessions.get(key);
    return session && session.hash === (await phrase())?.hash ? key : undefined;
  }
  const cookie = (key: string, seconds: number): Record<string, string> => ({ "set-cookie": "__Host-pulse=" + key + "; Path=/; Max-Age=" + seconds + "; HttpOnly; Secure; SameSite=Strict" });

  async function renew(): Promise<void> {
    try { await store.refresh(); failed = false; } catch (error) { failed = true; report(error); }
  }

  async function visit(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const language: Language = languages.find((one: Language) => one === url.searchParams.get("lang")) ?? "zh";
    const html = (status: number, body: string, headers = {}): void => say(request, response, status, body, {
      "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; style-src " + style.source + "; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", ...headers,
    });
    const back = (headers = {}): void => say(request, response, 303, "", { location: "/?lang=" + language, ...headers });

    if (request.method === "POST") {
      const body = await bodyOf(request, 1_000);
      if (url.pathname === "/sign-out") {
        const key = await signedIn(request);
        if (key) sessions.delete(key);
        back(key ? cookie("", 0) : undefined);
        return;
      }
      if (body === undefined) { html(413, signIn(language, "wrong")); return; }
      const wanted = await phrase();
      if (!wanted) { html(403, signIn(language, "unset")); return; }
      const came = await attempts.judge(new URLSearchParams(body).get("phrase") ?? "", wanted, () => !request.socket.writable);
      if (came !== "right") { html(came === "busy" ? 429 : 403, signIn(language, came)); return; }
      const key = randomBytes(32).toString("hex");
      sessions.set(key, { until: now() + caps.session, hash: wanted.hash });
      back(cookie(key, caps.session / 1000));
      return;
    }
    if (!await signedIn(request)) { html(url.pathname === "/" ? 200 : 403, signIn(language)); return; }
    if (url.pathname === "/export") {
      const [from, to] = ["from", "to"].map(name => /^\d{4}-\d{2}-\d{2}$/.exec(url.searchParams.get(name) ?? "")?.[0]), days = [];
      for await (const sums of store.sums(from, to)) days.push(sums);
      say(request, response, 200, JSON.stringify(days), { "content-type": "application/json", "content-disposition": "attachment; filename=\"orbit-usage.json\"" });
      return;
    }
    const making = await Promise.race([renew().then(() => false), pause(250, true, { ref: false })]), trouble = await store.trouble() ?? (failed ? "broken" : undefined);
    if (trouble === "missing") { html(503, page(language, { trouble, counts })); return; }
    const wanted = url.searchParams.get("month"), asked = isDay(wanted + "-01") ? wanted! : store.today.slice(0, 7);
    html(200, page(language, { report: await reportOf(asked, store.sums(), await store.builds()), today: store.today, from: await store.sumsFrom(), making, trouble, counts, broken: store.broken }));
  }

  /** Never an error's message: it can quote what was sent. */
  function report(error: unknown): void {
    if (error instanceof Unavailable) { seen(error.why); return; }
    const { name, code, stack = "" } = error as NodeJS.ErrnoException;
    log("failed " + (code ?? name) + (/\(?file:[^\s)]*\/([\w.]+:\d+:\d+)\)?/.exec(stack)?.[1]?.replace(/^/, " ") ?? ""));
  }

  const pages = new Set(["GET /", "GET /export", "POST /sign-in", "POST /sign-out"]);
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.socket.destroyed) return;
    const url = URL.parse(request.url ?? "", "http://pulse"), asked = request.method + " " + url?.pathname;
    if (asked === "POST " + route) { await receive(request, response); return; }
    unfinished.take(request);
    if (asked === "GET /health") say(request, response, await store.trouble() ? 503 : 204);
    else if (url && pages.has(asked)) await visit(request, response, url);
    else say(request, response, 404);
  }

  const server = createServer({ maxHeaderSize: caps.headers, headersTimeout: seconds * 1000, requestTimeout: seconds * 1000, connectionsCheckingInterval: seconds * 100, keepAliveTimeout: caps.idle * 1000 }, (request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (request.destroyed && !request.complete) return;
      report(error);
      say(request, response, 503);
    });
  });
  server.maxConnections = caps.connections;

  /** At one o'clock UTC every day: the sums, and one line of counts. */
  let night: NodeJS.Timeout;
  const wait = (): void => {
    const hour = 3_600_000, day = 24 * hour;
    night = setTimeout(() => {
      wait();
      const refused = [...counts.refused].map(([version, reasons]) => (version || "unknown") + " " + [...reasons].map(([why, n]) => why + " " + n).join(" "));
      log([store.today, "taken", counts.taken, "repeated", counts.repeated, "too many", counts.tooMany, "refused", refused.join(", ") || 0, "unavailable", [...counts.unavailable.values()].reduce((sum, n) => sum + n, 0)].join(" "));
      void renew();
    }, day - (now() - hour) % day);
  };
  server.once("listening", wait);
  server.once("close", () => clearTimeout(night));
  return Object.assign(server, { active: () => ({ receiving: receiving.size, unfinished: unfinished.size }) });
}
