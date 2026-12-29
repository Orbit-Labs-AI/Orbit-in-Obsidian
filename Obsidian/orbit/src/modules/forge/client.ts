import { repository } from "../../contracts/project.ts";
import type { Net } from "../../contracts/services.ts";
import { copyLimit, type Item, type Message, type Mode, type Problem, type Reading, type Snapshots } from "../../contracts/forge.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import type { Account, Facts } from "../../contracts/forge-act.ts";
import { Failure, Wire } from "./line.ts";
import { defaultBase } from "./connection/host.ts";
import { lifetime } from "./limits.ts";
import { basic, checks, more, object, query, string } from "./facts.ts";

export { lifetime };
type RecordOf = Record<string, unknown>;
type Timing = Pick<Context, "work" | "now" | "signal">;
type Row = { value: Item; id: number; node: string; basic?: Facts };
type Comment = { value?: Message; id: number };
type Page<T> = { url: string; tag: string; rows: T[]; next: string };
type Copy = { size: number; order: number; byNumber: ReadonlyMap<number, Item>; answer: Reading; items: Page<Row>[]; comments: Page<Comment>[]; reviews: Page<Comment>[] };
export const empty = (why?: Problem): Reading => ({
  source: "none", checked: 0, partial: false, items: [], conversation: [], ...(why && { problem: why }),
});
const idOf = (id: unknown): number => {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw new Failure();
  return id;
};
function when(date: unknown) {
  const time = string(date, 40);
  if (!Number.isFinite(Date.parse(time))) throw new Failure();
  return time;
}
const who = (raw: RecordOf) => raw.user === null ? "" : string(object(raw.user).login, 100);
function row(raw: RecordOf, repo: string, number: number, viewer: string, api: string): Row {
  const id = idOf(raw.number), pull = raw.pull_request !== undefined;
  if ((number && number !== id) || string(raw.repository_url, 500).toLowerCase() !== api.toLowerCase() + "/repos/" + repo) throw new Failure("moved");
  if ((raw.state !== "open" && raw.state !== "closed") || !Array.isArray(raw.labels)) throw new Failure();
  const merged = pull ? object(raw.pull_request).merged_at : null;
  if (merged != null && (raw.state !== "closed" || !when(merged))) throw new Failure();
  const title = string(raw.title, 1024);
  if (!title.trim() || raw.labels.length > 100) throw new Failure();
  const author = who(raw);
  let details: Facts | undefined;
  try { details = basic(raw, author, viewer); }
  catch (error) { if (!(error instanceof Failure || error instanceof Refusal)) throw error; }
  return { id, node: pull ? string(raw.node_id, 256) : "", ...(details && { basic: details }), value: {
    number: id, title, kind: pull ? "pull" : "issue", state: merged ? "merged" : raw.state,
    author, updated: when(raw.updated_at), checks: pull ? "unknown" : "none",
    labels: raw.labels.map(label => string(typeof label === "string" ? label : object(label).name, 100)),
    ...(number && { body: raw.body === null ? "" : string(raw.body) }),
  } };
}
function comment(raw: RecordOf, review: boolean): Comment {
  if (review && raw.state === "PENDING") return { id: idOf(raw.id) };
  return { id: idOf(raw.id), value: {
    author: who(raw), body: raw.body === null ? "" : string(raw.body),
    at: when(review ? raw.submitted_at : raw.created_at), ...(review && { review: string(raw.state, 32) }),
  } };
}

function following(link: string, start: string, page: number): string {
  const match = /<([^>]+)>;\s*rel="next"/i.exec(link);
  if (!match) {
    if (/;\s*rel\s*=\s*"?next\b/i.test(link.replace(/<[^>]*>/g, ""))) throw new Failure();
    return "";
  }
  const next = new URL(match[1]!), base = new URL(start);
  const alias = /^\/repositories\/\d+(\/.*)$/.exec(next.pathname)?.[1];
  if (next.origin !== base.origin || next.username || next.password || next.hash || next.href.length > 1024 ||
    (next.pathname !== base.pathname && alias !== base.pathname.replace(/^\/repos\/[^/]+\/[^/]+\//, "/")) ||
    ![...base.searchParams].every(([key, value]) => next.searchParams.get(key) === value) ||
    !(next.searchParams.get("page") === String(page + 1) || (!next.searchParams.has("page") && next.searchParams.has("after")))) throw new Failure();
  return next.href;
}

const bytes = (reading: Reading) => new TextEncoder().encode(JSON.stringify(reading)).length;

export function withoutItem(answer: Reading, number: number): Reading {
  return { ...answer, items: answer.items.filter(item => item.number !== number), partial: true };
}

function withdraw(copy: Copy, number: number) {
  if (!copy.byNumber.has(number)) return;
  copy.answer = withoutItem(copy.answer, number);
  copy.byNumber = new Map(copy.answer.items.map(item => [item.number, item]));
  copy.items = [];
  copy.size = bytes(copy.answer);
}

export class GitHub {
  readonly #ctx: Timing;
  readonly #net: Net;
  readonly #wire: Wire;
  readonly #rejected: () => void | Promise<void>;
  readonly #copies = new Map<string, Copy>();
  readonly #running = new Map<string, { reading: Promise<Reading>; stop: AbortController; withdrawn: Set<number> }>();
  #life = new AbortController();
  #serial = 0;
  #viewer: string;
  #closed = false;

  constructor(ctx: Timing, net: Net, token: string, rejected: () => void | Promise<void>, viewer = "", api = defaultBase, current = () => true) {
    this.#viewer = viewer;
    this.#ctx = ctx;
    this.#net = net;
    this.#wire = new Wire(ctx, net, token, api, current);
    this.#rejected = rejected;
  }

  get copies(): Snapshots {
    return Array.from(this.#copies, ([key, { answer }]) => ({ key, answer }));
  }

  restore(copies: Snapshots) {
    for (const { key, answer } of copies) {
      this.#keep(key, {
        answer, order: ++this.#serial, byNumber: new Map(answer.items.map(item => [item.number, item])),
        size: bytes(answer), items: [], comments: [], reviews: [],
      });
    }
  }

  #keep(key: string, copy: Copy) {
    this.#copies.delete(key);
    this.#copies.set(key, copy);
    let bytes = 0, lists = 0, details = 0, items = 0;
    for (const [name, kept] of [...this.#copies].reverse()) {
      const list = name.endsWith("#0");
      if (bytes + kept.size > copyLimit.bytes || items + kept.byNumber.size > copyLimit.items ||
        (list ? lists >= copyLimit.lists : details >= copyLimit.details)) {
        this.#copies.delete(name);
        continue;
      }
      bytes += kept.size;
      items += kept.byNumber.size;
      if (list) lists++;
      else details++;
    }
  }

  end() {
    this.#closed = true;
    this.clear();
  }
  clear() {
    const old = this.#life;
    this.#life = new AbortController();
    this.#copies.clear();
    this.#running.clear();
    old.abort();
  }

  async verify(): Promise<{ login: string; id: number } | { problem: Problem }> {
    if (this.#closed || this.#ctx.signal.aborted) return { problem: "signed-out" };
    try {
      const { data } = await this.#ctx.work.run({ signal: AbortSignal.any([this.#ctx.signal, this.#life.signal]) }, caller => this.#ask(this.#wire.base + "/user", caller.signal));
      const login = string(object(data).login, 100);
      if (!login || this.#closed) throw new Failure();
      this.#viewer = login;
      return { login, id: idOf(object(data).id) };
    } catch (error) { return { problem: error instanceof Failure ? error.problem : "failed" }; }
  }

  find(repo: string, number: number): Item | undefined {
    if (this.#ctx.signal.aborted) return;
    const prefix = repo.toLowerCase() + "#";
    const detail = this.#copies.get(prefix + number), list = this.#copies.get(prefix + 0);
    const latest = list?.byNumber.get(number);
    return latest && list!.order > (detail?.order ?? 0) ? latest : detail?.byNumber.get(number);
  }

  #current(repo: string, key: string, copy: Copy) {
    const retire: string[] = [];
    for (const [name, kept] of this.#copies) {
      if (name === key || !name.startsWith(repo + "#")) continue;
      const [smaller, larger] = copy.byNumber.size < kept.byNumber.size ? [copy, kept] : [kept, copy];
      for (const [number, item] of smaller.byNumber) {
        const other = larger.byNumber.get(number);
        if (!other || (item.state === other.state && item.updated === other.updated && item.title === other.title &&
          item.kind === other.kind && item.checks === other.checks && item.author === other.author &&
          JSON.stringify(item.labels) === JSON.stringify(other.labels) && JSON.stringify(item.facts) === JSON.stringify(other.facts))) continue;
        if (kept.order > copy.order) return false;
        retire.push(name);
        break;
      }
    }
    for (const name of retire) this.#copies.delete(name);
    return true;
  }

  #withdraw(repo: string, number: number, why: Problem) {
    const prefix = repo + "#";
    if (number) {
      this.#copies.delete(prefix + number);
      const list = this.#copies.get(prefix + 0);
      if (list) withdraw(list, number);
      this.#running.get(prefix + 0)?.withdrawn.add(number);
      return;
    }
    for (const key of this.#copies.keys()) if (key.startsWith(prefix)) this.#copies.delete(key);
    for (const [key, job] of this.#running) if (key.startsWith(prefix) && key !== prefix + 0) {
      this.#running.delete(key);
      job.stop.abort(why);
    }
  }

  read(repo: string, number = 0, mode: Mode = "open"): Promise<Reading> {
    if (this.#closed || this.#ctx.signal.aborted) return Promise.resolve(empty("signed-out"));
    if (!repository(repo) || !Number.isSafeInteger(number) || number < 0) return Promise.resolve(empty("failed"));
    repo = repo.toLowerCase();
    const key = repo + "#" + number, saved = this.#copies.get(key);
    const age = this.#ctx.now() - (saved?.answer.checked ?? 0);
    if (mode === "copy" || (mode === "open" && saved && age >= 0 && age < lifetime)) {
      return Promise.resolve(saved ? { ...saved.answer, source: "copy", ...(!this.#net.online && { problem: "offline" as const }) } : empty());
    }
    const active = this.#running.get(key);
    if (active) return active.reading;
    const stop = new AbortController(), withdrawn = new Set<number>();
    const signal = AbortSignal.any([this.#ctx.signal, this.#life.signal, stop.signal]), order = ++this.#serial;
    const reading = this.#ctx.work.run({ signal }, caller => this.#load(repo, number, caller.signal, order, saved))
      .then((copy): Reading => {
        if (signal.aborted) return empty(stop.signal.reason ?? "signed-out");
        for (const number of withdrawn) withdraw(copy, number);
        if (!this.#current(repo, key, copy)) return empty("failed");
        this.#keep(key, copy);
        return copy.answer;
      }).catch(async (error: unknown): Promise<Reading> => {
        if (signal.aborted) return empty(stop.signal.reason ?? "signed-out");
        const why = error instanceof Failure ? error.problem : "failed";
        if (why === "rejected") await this.#reject();
        else if (["denied", "missing", "gone", "moved"].includes(why)) this.#withdraw(repo, number, why);
        else if (saved && this.#copies.get(key) === saved) return { ...saved.answer, source: "copy", problem: why, ...this.#wait() };
        return { ...empty(why), ...this.#wait() };
      }).finally(() => { if (!signal.aborted) this.#running.delete(key); });
    this.#running.set(key, { reading, stop, withdrawn });
    return reading;
  }

  #reject() {
    this.end();
    return this.#rejected();
  }

  line(account: Account, current: () => boolean) {
    return this.#wire.line(account, AbortSignal.any([this.#ctx.signal, this.#life.signal]), current, () => this.#reject());
  }

  retryUntil(): number | null {
    return this.#wire.limits.wait().until ?? null;
  }

  async consumerGet(path: string, signal: AbortSignal): Promise<{ readonly ok: true; readonly status: number; readonly data: unknown } | { readonly ok: false; readonly problem: Problem }> {
    if (this.#closed || this.#ctx.signal.aborted) return { ok: false, problem: "signed-out" };
    if (!/^\/(?:repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\/(?:issues|pulls|commits)\/[A-Za-z0-9._~/%-]+)?|users\/[A-Za-z0-9-]+)$/.test(path) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(path)) {
      return { ok: false, problem: "denied" };
    }
    try {
      const scope = AbortSignal.any([this.#ctx.signal, this.#life.signal, signal]);
      const reply = await this.#ctx.work.run({ signal: scope }, caller =>
        this.#wire.request(this.#wire.base + path, caller.signal, "GET", undefined, "", undefined, true));
      return { ok: true, status: reply.status, data: reply.data };
    } catch (error) {
      const why = error instanceof Failure ? error.problem : "failed";
      if (why === "rejected") await this.#reject();
      return { ok: false, problem: why };
    }
  }

  async remoteHead(repo: string, branch: string, signal: AbortSignal): Promise<{ readonly sha: string } | { readonly problem: Problem }> {
    const cleanBranch = branch.trim();
    if (!repository(repo) || !cleanBranch || /[\s?#\\]/.test(cleanBranch) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(cleanBranch)) {
      return { problem: "denied" };
    }
    const reply = await this.consumerGet("/repos/" + repo.toLowerCase() + "/commits/" + encodeURIComponent(cleanBranch), signal);
    if (!reply.ok) return { problem: reply.problem };
    try {
      const sha = string(object(reply.data).sha, 64);
      return sha ? { sha } : { problem: "failed" };
    } catch {
      return { problem: "failed" };
    }
  }

  #wait() { return this.#wire.limits.wait(); }
  async #ask(url: string, signal: AbortSignal, tag = "", body?: string) {
    const reply = await this.#wire.request(url, signal, body ? "POST" : "GET", body, tag);
    if (reply.status !== 200 && reply.status !== 304) throw new Failure();
    return reply;
  }

  async #pages<T extends { id: number }>(start: string, parse: (raw: RecordOf) => T, signal: AbortSignal,
    saved: Page<T>[] = [], max = 5, single = false) {
    const pages: Page<T>[] = [], seen = new Set<number>();
    let url = start, changed = false;
    while (url && pages.length < max) {
      const old = saved.find(page => page.url === url);
      const tag = old && (single || old.next || old.rows.length < 100) ? old.tag : "";
      let reply = await this.#ask(url, signal, tag);
      if (reply.status === 304 && (!tag || (reply.tag && reply.tag.replace(/^W\//, "") !== tag.replace(/^W\//, "")))) {
        reply = await this.#ask(url, signal);
        if (reply.status === 304) throw new Failure();
      }
      const same = reply.status === 304;
      changed ||= !same;
      const data = single ? [reply.data] : reply.data;
      if (!same && (!Array.isArray(data) || data.length > 100)) throw new Failure();
      const rows = same ? old!.rows : (data as unknown[]).map(raw => parse(object(raw)));
      const next = same && reply.link === undefined ? old!.next : following(reply.link ?? "", start, pages.length + 1);
      if (next && (!rows.length || single || next === url || pages.some(page => page.url === next))) throw new Failure();
      for (const row of rows) {
        if (seen.has(row.id)) throw new Failure();
        seen.add(row.id);
      }
      pages.push({ url, tag: reply.tag || (same ? tag : ""), rows, next });
      url = next;
    }
    if (changed) for (const page of pages.slice(0, -1)) {
      const check = await this.#ask(page.url, signal, page.tag);
      if (check.status !== 304 || !page.tag) throw new Failure();
    }
    return pages;
  }

  async #load(repo: string, number: number, signal: AbortSignal, order: number, saved?: Copy): Promise<Copy> {
    const checked = Math.floor(this.#ctx.now());
    const base = this.#wire.base + "/repos/" + repo, path = base + "/issues";
    const items = await this.#pages(number ? path + "/" + number : path + "?state=all&sort=updated&direction=desc&per_page=100",
      raw => row(raw, repo, number, this.#viewer, this.#wire.base), signal, saved?.items, 5, !!number);
    const rows = items.flatMap(page => page.rows);
    const values = rows.map(row => ({ ...row.value, ...(!row.node && row.basic && { facts: row.basic }) }));
    let comments: Page<Comment>[] = [], reviews: Page<Comment>[] = [];
    let problem: Problem | undefined = rows.some(row => !row.basic) ? "failed" : undefined, checking = false;
    try {
      if (number) {
        comments = await this.#pages(path + "/" + number + "/comments?per_page=100", raw => comment(raw, false), signal, saved?.comments, 1);
        if (values[0]?.kind === "pull") reviews = await this.#pages(base + "/pulls/" + number + "/reviews?per_page=100",
          raw => comment(raw, true), signal, saved?.reviews, 1);
      }
      checking = true;
      const pulls = rows.flatMap((row, i) => row.node ? [{ id: row.node, item: values[i]!, base: row.basic }] : []);
      for (let offset = 0; offset < pulls.length; offset += 100) {
        const batch = pulls.slice(offset, offset + 100);
        const body = JSON.stringify({ query, variables: { ids: batch.map(row => row.id) } });
        const { data } = await this.#ask(this.#wire.graph, signal, "", body);
        const answer = object(data);
        if (Array.isArray(answer.errors) && answer.errors.length) {
          const failures = answer.errors.map(error => object(error).type);
          if (failures.includes("RATE_LIMITED")) {
            if (!this.#wait().until) this.#wire.limits.block();
            throw new Failure("limited");
          }
          throw new Failure(failures.includes("FORBIDDEN") ? "denied" : "failed");
        }
        const nodes = object(answer.data).nodes;
        if (!Array.isArray(nodes) || nodes.length !== batch.length) throw new Failure();
        batch.forEach(({ id, item, base }, i) => {
          try {
            item.checks = checks(nodes[i], id);
            if (base) item.facts = more(base, nodes[i], this.#viewer);
          } catch (error) {
            if (!(error instanceof Failure || error instanceof Refusal)) throw error;
            problem = "failed";
          }
        });
      }
    } catch (error) {
      if (error instanceof Failure && (error.problem === "rejected" ||
        (!checking && !["limited", "offline", "failed"].includes(error.problem)))) throw error;
      if (saved && number && (!comments.length || (saved.answer.conversation.some(message => message.review) && !reviews.length))) throw error;
      problem = error instanceof Failure ? error.problem : "failed";
    }
    const conversation = [...comments, ...reviews].flatMap(page => page.rows.flatMap(row => row.value ?? []))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const partial = !!(problem || items.at(-1)?.next || comments.at(-1)?.next || reviews.at(-1)?.next);
    const answer: Reading = { source: "live", checked, partial, items: values, conversation,
      ...(problem && { problem }), ...this.#wait() };
    return { answer, order, byNumber: new Map(values.map(item => [item.number, item])), items, comments, reviews, size: bytes(answer) };
  }
}
