import { act, openItem } from "../../contracts/detail.ts";
import { changed, connection, type Problem } from "../../contracts/forge.ts";
import { checkRequests, copiesCleared, news, newsKinds, pulls, rememberCheck, requests, watchByItself } from "../../contracts/forge-act.ts";
import { projects } from "../../contracts/project.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import type { Ask, Happened, HappenedSource } from "../../contracts/activity.ts";
import { screens } from "../../ui/index.ts";
import { digest, Refusal, type Context, type Eye, type Key, type Of, type Rec, type Revision, type Speaker, type Tx } from "../../kernel/index.ts";
import { itemKey } from "./display.ts";
import { readHead } from "./head.ts";
import type { Session } from "./session.ts";
import { offerCards } from "./cards.ts";

export const FIVE_MINUTES = 300_000;
export const NEWS_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_NEWS_ROWS = 50;
export const MAX_NEWS_BASELINE = 500;
const INBOX_GROUP = 6, INBOX_LIMIT = 200, SEARCH_PAGE = 50, SEARCH_PAGES = 4;
type NewsKind = keyof typeof newsKinds;

const MY_PULLS_QUERY = `query($q:String!){search(query:$q,type:ISSUE,first:50){nodes{... on PullRequest{number title state headRefOid reviewDecision author{login} repository{nameWithOwner} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}`;

export interface PullStanding { readonly state: string; readonly decision?: string; readonly checks?: string; readonly sha: string }
export interface SeenStanding extends PullStanding { readonly decisionSeen: boolean; readonly checksSeen: boolean }

export function pullTransitions(prev: SeenStanding, cur: PullStanding): NewsKind[] {
  if (cur.state === "merged") return prev.state === "merged" ? [] : ["merged"];
  const out: NewsKind[] = [];
  if (prev.decisionSeen && cur.decision !== undefined && cur.decision !== prev.decision) {
    if (cur.decision === "approved") out.push("approved");
    if (cur.decision === "changes") out.push("changes");
  }
  if (prev.checksSeen && cur.checks === "failure" && !(prev.checks === "failure" && prev.sha === cur.sha)) out.push("failed");
  return out;
}

interface RequestFields { readonly repository: string; readonly number: number; readonly title: string; readonly author: string; readonly at: string }
interface NewsFields { readonly repository: string; readonly number: number; readonly title: string; readonly kind: NewsKind; readonly at: string }
interface PullFields { readonly repository: string; readonly number: number; readonly state: string; readonly decision: string; readonly checks: string; readonly head: string; readonly looked: string }
interface Candidate { readonly repository: string; readonly number: number; readonly title: string; readonly state: string; readonly decision?: string | undefined; readonly checks?: string | undefined; readonly head: string }

type RememberInput = Of<typeof rememberCheck.input>;
type FullRemember = { connection: number; requests: NonNullable<RememberInput["requests"]>; news: NonNullable<RememberInput["news"]>; pulls: NonNullable<RememberInput["pulls"]> };
type PassState = { key: string; nextGroup: number; found: Map<string, RequestFields>; mine: Map<string, Candidate>; limitedUntil: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const validRepo = (raw: string) => /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(raw) && !/\/(?:\.{1,2})$/.test(raw);
const pairId = (repo: string, num: number) => `${repo.toLowerCase()}#${num}`;
const clip = (raw: string, max: number) => {
  const chars = Array.from(raw.replace(/\s+/g, " ").trim());
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : chars.join("");
};
const isoMoment = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));

const requestId = (conn: number, repo: string, num: number): Key<"request"> => `request:${conn}:${digest(pairId(repo, num))}`;
const pullId = (conn: number, repo: string, num: number): Key<"pull"> => `pull:${conn}:${digest(pairId(repo, num))}`;
const newsId = (conn: number, repo: string, num: number, kind: NewsKind, at: string): Key<"news"> =>
  `news:${conn}:${digest(`${pairId(repo, num)}|${kind}|${at}`)}`;

export function wantedRepos(rows: Iterable<{ repositories: readonly string[]; archived: boolean }>): string[] {
  const set = new Set<string>();
  for (const row of rows) {
    if (row.archived) continue;
    for (const name of row.repositories) {
      const repo = name.toLowerCase();
      if (validRepo(repo)) set.add(repo);
    }
  }
  return [...set].sort();
}

function parseSearchItems(data: unknown, wanted: ReadonlySet<string>, now: number): { ok: boolean; rows: RequestFields[] } {
  const items = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.items) ? data.items : null;
  if (!items) return { ok: false, rows: [] };
  const rows = new Map<string, RequestFields>();
  for (const raw of items) {
    if (!isObj(raw) || !Number.isInteger(raw.number) || Number(raw.number) < 1 || typeof raw.title !== "string" || !raw.title.trim()) continue;
    const m = /\/repos\/([^/]+)\/([^/]+)\/?$/.exec(String(raw.repository_url ?? ""));
    if (!m) continue;
    let repo: string;
    try { repo = `${decodeURIComponent(m[1]!)}/${decodeURIComponent(m[2]!)}`.toLowerCase(); } catch { continue; }
    if (!wanted.has(repo)) continue;
    const number = Number(raw.number), author = isObj(raw.user) && typeof raw.user.login === "string" ? raw.user.login.slice(0, 100) : "";
    const at = typeof raw.updated_at === "string" && raw.updated_at.length > 0 && raw.updated_at.length <= 40 ? raw.updated_at : new Date(now).toISOString();
    const fields = { repository: repo, number, title: raw.title.slice(0, 1_024), author, at };
    rows.set(pairId(repo, number), fields);
  }
  return { ok: true, rows: [...rows.values()] };
}

const rollupChecks = (raw: unknown): string | undefined => {
  if (raw === null) return "none";
  if (!isObj(raw)) return undefined;
  switch (raw.state) {
    case "SUCCESS": return "success";
    case "FAILURE": case "ERROR": return "failure";
    case "PENDING": case "EXPECTED": return "pending";
    default: return "unknown";
  }
};

function parseMyPulls(data: unknown, wanted: ReadonlySet<string>, login: string): Candidate[] {
  const body = isObj(data) && isObj(data.data) ? data.data : data;
  const search = isObj(body) && isObj(body.search) ? body.search : null;
  if (!search || !Array.isArray(search.nodes)) return [];
  const out: Candidate[] = [];
  for (const raw of search.nodes) {
    if (!isObj(raw) || !isObj(raw.repository) || typeof raw.repository.nameWithOwner !== "string") continue;
    const repo = raw.repository.nameWithOwner.toLowerCase();
    if (!wanted.has(repo) || !Number.isInteger(raw.number) || Number(raw.number) < 1 || typeof raw.title !== "string" || !raw.title.trim()) continue;
    const author = isObj(raw.author) && typeof raw.author.login === "string" ? raw.author.login.toLowerCase() : "";
    if (!author || author !== login) continue;
    if (raw.state !== "OPEN" && raw.state !== "CLOSED" && raw.state !== "MERGED") continue;
    const state = raw.state === "MERGED" ? "merged" : raw.state === "CLOSED" ? "closed" : "open";
    const decision = raw.reviewDecision === undefined ? undefined
      : raw.reviewDecision === "APPROVED" ? "approved"
      : raw.reviewDecision === "CHANGES_REQUESTED" ? "changes"
      : raw.reviewDecision === "REVIEW_REQUIRED" ? "waiting"
      : raw.reviewDecision === null ? "none" : "unknown";
    let checks: string | undefined;
    if (isObj(raw.commits) && Array.isArray(raw.commits.nodes) && isObj(raw.commits.nodes[0]) && isObj(raw.commits.nodes[0].commit))
      checks = rollupChecks(raw.commits.nodes[0].commit.statusCheckRollup);
    const head = typeof raw.headRefOid === "string" ? raw.headRefOid.slice(0, 64) : "";
    out.push({ repository: repo, number: Number(raw.number), title: raw.title.slice(0, 1_024), state, ...(decision !== undefined ? { decision } : {}), ...(checks !== undefined ? { checks } : {}), head });
  }
  return out;
}

function copiesCandidates(session: Session, wanted: ReadonlySet<string>, login: string): Candidate[] {
  const byId = new Map<string, { row: Candidate; checked: number }>();
  for (const snap of session.copies ?? []) {
    const at = snap.key.lastIndexOf("#");
    if (at <= 0) continue;
    const repo = snap.key.slice(0, at).toLowerCase();
    if (!wanted.has(repo)) continue;
    for (const item of snap.answer.items) {
      if (item.kind !== "pull" || item.author.toLowerCase() !== login || !item.title.trim()) continue;
      const id = pairId(repo, item.number), prev = byId.get(id);
      if (prev && prev.checked > snap.answer.checked) continue;
      const facts = item.facts?.pull;
      byId.set(id, {
        checked: snap.answer.checked,
        row: {
          repository: repo, number: item.number, title: item.title.slice(0, 1_024), state: item.state,
          ...(facts ? { decision: facts.decision } : {}), ...(item.checks !== "unknown" ? { checks: item.checks } : {}),
          head: (facts?.head || "").slice(0, 64),
        },
      });
    }
  }
  return [...byId.values()].map(entry => entry.row);
}

function mergeCandidate(prev: Candidate | undefined, next: Candidate): Candidate {
  return {
    repository: next.repository, number: next.number, title: next.title || prev?.title || "", state: next.state,
    decision: next.decision !== undefined ? next.decision : prev?.decision,
    checks: next.checks !== undefined ? next.checks : prev?.checks,
    head: next.head || prev?.head || "",
  };
}

function planPulls(existingPulls: readonly Rec<typeof pulls>[], existingNews: readonly Rec<typeof news>[], candidates: readonly Candidate[], now: number) {
  const nowIso = new Date(now).toISOString(), cutoff = now - NEWS_KEEP_MS;
  const prevById = new Map<string, Rec<typeof pulls>>();
  for (const row of existingPulls) prevById.set(pairId(row.repository, row.number), row);
  const seen = new Set<string>(), pullOut: PullFields[] = [], newsOut: NewsFields[] = [];
  for (const c of candidates) {
    const id = pairId(c.repository, c.number);
    if (seen.has(id)) continue;
    seen.add(id);
    const prevRow = prevById.get(id);
    const decision = c.decision !== undefined ? c.decision : (prevRow?.decision || undefined);
    const checks = c.checks !== undefined ? c.checks : (prevRow?.checks || undefined);
    const head = (c.checks !== undefined ? c.head : (prevRow?.head || c.head)).slice(0, 64);
    if (prevRow) {
      const prev: SeenStanding = {
        state: prevRow.state, ...(prevRow.decision ? { decision: prevRow.decision } : {}),
        ...(prevRow.checks ? { checks: prevRow.checks } : {}), sha: prevRow.head,
        decisionSeen: prevRow.decision !== "", checksSeen: prevRow.checks !== "",
      };
      const cur: PullStanding = { state: c.state, ...(c.decision !== undefined ? { decision: c.decision } : {}), ...(c.checks !== undefined ? { checks: c.checks } : {}), sha: c.head };
      for (const kind of pullTransitions(prev, cur)) newsOut.push({ repository: c.repository, number: c.number, title: c.title.slice(0, 1_024), kind, at: nowIso });
      const same = prevRow.state === c.state && prevRow.decision === (decision ?? "") && prevRow.checks === (checks ?? "") && prevRow.head === head;
      pullOut.push({ repository: c.repository, number: c.number, state: c.state, decision: decision ?? "", checks: checks ?? "", head, looked: same && prevRow.looked ? prevRow.looked : nowIso });
    } else {
      pullOut.push({ repository: c.repository, number: c.number, state: c.state, decision: decision ?? "", checks: checks ?? "", head, looked: nowIso });
    }
  }
  for (const row of existingPulls) {
    if (seen.has(pairId(row.repository, row.number))) continue;
    pullOut.push({ repository: row.repository, number: row.number, state: row.state, decision: row.decision, checks: row.checks, head: row.head, looked: row.looked ?? nowIso });
  }
  pullOut.sort((a, b) => b.looked.localeCompare(a.looked) || pairId(a.repository, a.number).localeCompare(pairId(b.repository, b.number)));
  const keptPulls = pullOut.slice(0, MAX_NEWS_BASELINE);

  const keptNews = new Map<string, NewsFields>();
  const putNews = (fields: NewsFields) => keptNews.set(`${pairId(fields.repository, fields.number)}|${fields.kind}|${fields.at}`, fields);
  for (const row of existingNews) {
    if (!row.at || !isoMoment(row.at) || Date.parse(row.at) < cutoff) continue;
    putNews({ repository: row.repository, number: row.number, title: row.title, kind: row.kind as NewsKind, at: row.at });
  }
  for (const fields of newsOut) putNews(fields);
  const sortedNews = [...keptNews.values()].sort((a, b) => b.at.localeCompare(a.at) || pairId(a.repository, a.number).localeCompare(pairId(b.repository, b.number)) || a.kind.localeCompare(b.kind)).slice(0, MAX_NEWS_ROWS);
  return { pulls: keptPulls, news: sortedNews };
}

function rememberDo(tx: Tx, input: RememberInput) {
  let changedAny = false;
  const reqList = input.requests, newsList = input.news, pullList = input.pulls;
  if (reqList) {
    const want = new Map<Key<"request">, (typeof reqList)[number]>();
    for (const row of reqList) want.set(requestId(input.connection, row.repository, row.number), row);
    for (const row of [...tx.all(requests)]) if (row.connection !== input.connection || !want.has(row.request)) { tx.delete(requests, row.request); changedAny = true; }
    for (const [id, row] of want) {
      const cur = tx.get(requests, id);
      if (!cur) { tx.create(requests, { ...row, connection: input.connection }, { key: id }); changedAny = true; }
      else if (cur.title !== row.title || cur.author !== row.author || cur.at !== row.at) { tx.change(requests, id, { title: row.title, author: row.author, at: row.at }); changedAny = true; }
    }
  }
  if (newsList) {
    const want = new Map<Key<"news">, (typeof newsList)[number]>();
    for (const row of newsList) want.set(newsId(input.connection, row.repository, row.number, row.kind, row.at), row);
    for (const row of [...tx.all(news)]) if (row.connection !== input.connection || !want.has(row.news)) { tx.delete(news, row.news); changedAny = true; }
    for (const [id, row] of want) if (!tx.get(news, id)) { tx.create(news, { ...row, connection: input.connection }, { key: id }); changedAny = true; }
  }
  if (pullList) {
    const want = new Map<Key<"pull">, (typeof pullList)[number]>();
    for (const row of pullList) want.set(pullId(input.connection, row.repository, row.number), row);
    for (const row of [...tx.all(pulls)]) if (row.connection !== input.connection || !want.has(row.pull)) { tx.delete(pulls, row.pull); changedAny = true; }
    for (const [id, row] of want) {
      const cur = tx.get(pulls, id);
      if (!cur) { tx.create(pulls, { ...row, connection: input.connection }, { key: id }); changedAny = true; }
      else if (cur.state !== row.state || cur.decision !== row.decision || cur.checks !== row.checks || cur.head !== row.head || cur.looked !== row.looked) {
        tx.change(pulls, id, { state: row.state, decision: row.decision, checks: row.checks, head: row.head, looked: row.looked });
        changedAny = true;
      }
    }
  }
  return { changed: changedAny };
}

const problemOf = (why: string): Problem => {
  switch (why) {
    case "offline": return "offline";
    case "limited": return "limited";
    case "denied": return "denied";
    case "missing": return "missing";
    case "gone": return "gone";
    case "account": return "signed-out";
    default: return "failed";
  }
};

export function others(context: Context, session: Session) {
  offerCards(context, session);
  let lastDone: { key: string; at: number } | undefined;
  let partial: PassState | undefined;
  let running: { key: string; promise: Promise<{ asked: boolean; problem?: Problem }> } | undefined;
  let listening = false, armedAt: number | undefined;

  const persistOne = async (input: RememberInput, signal: AbortSignal) => {
    for (let attempt = 0; ; attempt++) {
      const expect: Revision[] = [];
      for (const row of context.all(requests)) expect.push(row.$.revision);
      for (const row of context.all(news)) expect.push(row.$.revision);
      for (const row of context.all(pulls)) expect.push(row.$.revision);
      for (const col of [requests, news, pulls]) expect.push(JSON.stringify([col.id, "", {}, ""]) as Revision);
      try {
        await context.own.call(rememberCheck, input, { expect, signal });
        return;
      } catch (error) {
        if (attempt >= 1 || !(error instanceof Refusal) || error.code !== "changed" || signal.aborted) throw error;
      }
    }
  };

  const persist = async (input: FullRemember, signal: AbortSignal) => {
    await persistOne({ connection: input.connection, news: input.news }, signal);
    await persistOne({ connection: input.connection, pulls: input.pulls }, signal);
    await persistOne({ connection: input.connection, requests: input.requests }, signal);
  };

  const emptyRemember = async (conn: number, signal: AbortSignal) => {
    await persist({ connection: conn, requests: [], news: [], pulls: [] }, signal);
  };

  const execute = async (conn: number, loginLower: string, key: string, repos: readonly string[], seed: PassState, signal: AbortSignal): Promise<{ asked: boolean; problem?: Problem }> => {
    const identity = session.account;
    if (!identity || identity.connection !== conn || identity.login.toLowerCase() !== loginLower || !session.login) return { asked: false };
    const line = await session.lineOf(identity).catch(() => undefined);
    if (!line || session.account?.connection !== conn || signal.aborted) return { asked: false };
    const wanted = new Set(repos), groups: string[][] = [];
    for (let i = 0; i < repos.length; i += INBOX_GROUP) groups.push(repos.slice(i, i + INBOX_GROUP));
    const p: PassState = { key, nextGroup: seed.nextGroup, found: new Map(seed.found), mine: new Map(seed.mine), limitedUntil: seed.limitedUntil };
    let problem: Problem | undefined, askedAny = false, aborted = false;

    for (let i = p.nextGroup; i < groups.length && !aborted && !problem; i++) {
      const group = groups[i]!, q = ["is:open", "is:pr", "review-requested:@me", "archived:false", ...group.map(repo => `repo:${repo}`)].join(" ");
      let groupOk = true;
      for (let page = 1; page <= SEARCH_PAGES; page++) {
        askedAny = true;
        const path = `/search/issues?q=${encodeURIComponent(q)}&per_page=${SEARCH_PAGE}&sort=updated&order=desc&page=${page}`;
        const reply = await line.get(path, signal, true);
        if (session.account?.connection !== conn || signal.aborted) { aborted = true; break; }
        if (reply.is !== "done") {
          problem = reply.is === "refused" ? problemOf(reply.why) : "failed";
          if (problem === "signed-out") { aborted = true; break; }
          if (reply.is === "refused" && reply.until) p.limitedUntil = reply.until;
          else if (problem === "limited") p.limitedUntil = context.now() + 60_000;
          groupOk = false;
          break;
        }
        const parsed = parseSearchItems(reply.data, wanted, context.now());
        if (!parsed.ok) { problem = "failed"; groupOk = false; break; }
        for (const row of parsed.rows) p.found.set(pairId(row.repository, row.number), row);
        if (parsed.rows.length < SEARCH_PAGE) break;
      }
      if (groupOk && !aborted && !problem) {
        const myQ = `is:pr author:@me ${group.map(repo => `repo:${repo}`).join(" ")}`;
        const mineReply = await line.graph(MY_PULLS_QUERY, { q: myQ }, signal, true);
        if (session.account?.connection !== conn || signal.aborted) { aborted = true; break; }
        if (mineReply.is === "done") {
          for (const c of parseMyPulls(mineReply.data, wanted, loginLower)) p.mine.set(pairId(c.repository, c.number), c);
        } else if (mineReply.is === "refused" && mineReply.why === "account") { aborted = true; break; }
        p.nextGroup = i + 1;
      }
    }

    if (aborted || session.account?.connection !== conn || session.account?.login.toLowerCase() !== loginLower) return { asked: false };

    const groupIndex = new Map<string, number>();
    groups.forEach((group, idx) => { for (const repo of group) groupIndex.set(repo, idx); });
    const desiredReq = new Map<string, RequestFields>();
    for (const row of context.all(requests)) {
      if (row.connection !== conn) continue;
      const repo = row.repository.toLowerCase(), gi = groupIndex.get(repo);
      if (gi === undefined || gi < p.nextGroup || !wanted.has(repo)) continue;
      desiredReq.set(pairId(repo, row.number), { repository: repo, number: row.number, title: row.title, author: row.author, at: row.at });
    }
    for (const [id, row] of p.found) desiredReq.set(id, row);
    const finalRequests = [...desiredReq.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, INBOX_LIMIT);

    const mineById = new Map<string, Candidate>();
    for (const c of copiesCandidates(session, wanted, loginLower)) mineById.set(pairId(c.repository, c.number), c);
    for (const [id, c] of p.mine) mineById.set(id, mergeCandidate(mineById.get(id), c));
    const existingPulls = [...context.all(pulls)].filter(row => row.connection === conn);
    const existingNews = [...context.all(news)].filter(row => row.connection === conn);
    const planned = planPulls(existingPulls, existingNews, [...mineById.values()], context.now());

    await persist({ connection: conn, requests: finalRequests, news: planned.news, pulls: planned.pulls }, signal);
    if (session.account?.connection !== conn) return { asked: false };
    if (p.nextGroup >= groups.length && !problem) { lastDone = { key, at: context.now() }; partial = undefined; }
    else partial = p;
    return { asked: askedAny, ...(problem ? { problem } : {}) };
  };

  const checkRun = async (signal: AbortSignal): Promise<{ asked: boolean; problem?: Problem }> => {
    const connRow = context.get(connection, session.key), conn = connRow?.revision ?? 0;
    const identity = session.account;
    if (!identity || !session.login || identity.connection !== conn) {
      const hasRows = [...context.all(requests)].some(row => row.connection === conn) || [...context.all(news)].some(row => row.connection === conn);
      if (hasRows && !signal.aborted) await emptyRemember(conn, signal);
      return { asked: false };
    }
    const repos = wantedRepos(context.all(projects));
    if (!repos.length) return { asked: false };
    const key = JSON.stringify([conn, identity.login.toLowerCase(), repos]), now = context.now();
    const resuming = !!(partial && partial.key === key && partial.nextGroup > 0);
    if (resuming && partial!.limitedUntil > now) return { asked: false, problem: "limited" };
    if (!resuming && lastDone && lastDone.key === key && now - lastDone.at >= 0 && now - lastDone.at < FIVE_MINUTES) return { asked: false };
    if (running && running.key === key) return running.promise;
    const seed: PassState = resuming ? partial! : { key, nextGroup: 0, found: new Map(), mine: new Map(), limitedUntil: 0 };
    const task = execute(conn, identity.login.toLowerCase(), key, repos, seed, signal);
    running = { key, promise: task };
    try { return await task; }
    finally { if (running?.promise === task) running = undefined; }
  };

  const windowInFront = () => {
    if (!context.has(screens)) return false;
    const ground = context.use(screens).here, win = ground?.win.peek();
    if (!win) return false;
    return win.document.visibilityState !== "hidden" && win.document.hasFocus();
  };

  const canRing = () => {
    if (context.signal.aborted || !context.setting(watchByItself)) return false;
    if (!windowInFront() || !session.account) return false;
    return wantedRepos(context.all(projects)).length > 0;
  };

  const schedule = (floor = 0) => {
    if (!listening) {
      listening = true;
      context.defer(context.settings([watchByItself], () => schedule()));
      context.defer(context.live(projects, {}, () => schedule()));
      context.defer(context.live(connection, {}, () => schedule()));
      context.hear(changed, () => schedule());
      context.hear(copiesCleared, () => {
        lastDone = undefined;
        partial = undefined;
        const conn = context.get(connection, session.key)?.revision ?? 0;
        if (!context.signal.aborted) void emptyRemember(conn, context.signal).catch(() => {});
      });
      if (context.has(screens)) context.work.minute(() => schedule(), context.signal);
    }
    if (!canRing()) {
      if (armedAt !== undefined) { context.work.forget("review-watch"); armedAt = undefined; }
      return;
    }
    const id = session.account!;
    const repos = wantedRepos(context.all(projects)), key = JSON.stringify([id.connection, id.login.toLowerCase(), repos]), now = context.now();
    let nextAt = now;
    if (lastDone && lastDone.key === key) nextAt = Math.max(nextAt, lastDone.at + FIVE_MINUTES);
    if (partial && partial.key === key && partial.limitedUntil > nextAt) nextAt = partial.limitedUntil;
    nextAt = Math.max(nextAt, floor);
    if (armedAt !== nextAt) {
      armedAt = nextAt;
      context.work.at(new Date(nextAt).toISOString(), "review-watch", async (caller: Speaker) => {
        armedAt = undefined;
        try { await caller.call(checkRequests, {}); }
        finally { schedule(context.now() + FIVE_MINUTES); }
      });
    }
  };

  const waitingSource: WaitingSource = {
    read(look: Eye) {
      const conn = look.get(connection, session.key)?.revision ?? 0;
      const wanted = new Set(wantedRepos(look.all(projects))), entries: Found[] = [];
      for (const row of look.all(requests)) {
        if (row.connection !== conn || !wanted.has(row.repository.toLowerCase())) continue;
        entries.push({
          entry: `github-review:${row.repository.toLowerCase()}#${row.number}`,
          round: row.at || String(row.number), kind: "review",
          item: itemKey(row.repository, row.number),
          title: clip(`${row.repository}#${row.number}${row.title ? " " + row.title : ""}`, limits.title),
          line: null, where: clip(row.repository, limits.title),
          since: isoMoment(row.at) ? row.at : null, due: null, from: null, revision: row.$.revision, private: true,
        });
      }
      return { entries };
    },
    opens(one) { return act(openItem, { item: one.item }, []); },
  };

  const happenedSource: HappenedSource = {
    read(look: Eye, ask: Ask) {
      const conn = look.get(connection, session.key)?.revision ?? 0;
      const wanted = new Set(wantedRepos(look.all(projects))), cutoff = context.now() - NEWS_KEEP_MS, lines: Happened[] = [];
      for (const row of look.all(news)) {
        if (row.connection !== conn || !wanted.has(row.repository.toLowerCase()) || !row.at || !isoMoment(row.at) || Date.parse(row.at) < cutoff) continue;
        const at = row.at, item = itemKey(row.repository, row.number);
        if (ask.record && ask.record !== item) continue;
        if (ask.until && at < ask.until) continue;
        if (ask.before && (at > ask.before.at || (at === ask.before.at && row.news >= ask.before.line))) continue;
        lines.push({
          line: row.news, at, by: null, from: "outside", event: `forge.${row.kind}`, says: newsKinds[row.kind],
          item, part: null, place: null, path: null, title: clip(`${row.repository}#${row.number}${row.title ? " " + row.title : ""}`, 300),
          under: row.repository, times: 1, first: null, concerns: true,
          fresh: Boolean(ask.visit && at > ask.visit.at), private: true,
        });
      }
      lines.sort((a, b) => a.at === b.at ? (a.line > b.line ? -1 : 1) : (a.at > b.at ? -1 : 1));
      return { lines: lines.slice(0, ask.most), end: lines.length <= ask.most, since: null };
    },
    opens(one: Happened) { return one.item ? act(openItem, { item: one.item }, []) : null; },
  };

  return {
    operations: {
      checkRequests: { run: (_input: Of<typeof checkRequests.input>, turn: Eye & Speaker & { readonly key: string }) => checkRun(turn.signal) },
      getHead: (input: { repository: string; branch: string }, eye: Eye) => readHead(context, session, input, eye),
      rememberCheck: rememberDo,
    },
    alarms: () => schedule(),
    gives: { "forge.happened": happenedSource, "forge.waiting": waitingSource },
  };
}
