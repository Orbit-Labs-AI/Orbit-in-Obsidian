import { act, openItem } from "../../contracts/detail.ts";
import { changed, connection, type Problem } from "../../contracts/forge.ts";
import { checkRequests, copiesCleared, news, newsKinds, pulls, rememberCheck, requests, watchByItself } from "../../contracts/forge-act.ts";
import { projects } from "../../contracts/project.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import type { Ask, Happened, HappenedSource } from "../../contracts/activity.ts";
import { screens } from "../../ui/index.ts";
import { digest, Refusal, type Context, type Eye, type KeyOf, type Of, type Patch, type Values, type Rec, type Revision, type Speaker, type Tx } from "../../kernel/index.ts";
import { itemKey } from "./display.ts";
import { isObj, textOf, toProblem } from "./facts.ts";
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

const validRepo = (raw: string) => /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(raw) && !/\/(?:\.{1,2})$/.test(raw);
const pairId = (repo: string, num: number) => `${repo.toLowerCase()}#${num}`;
const clip = (raw: string, max: number) => {
  const chars = Array.from(raw.replace(/\s+/g, " ").trim());
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : chars.join("");
};
const isoMoment = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));

const rowId = (row: { repository: string; number: number }) => pairId(row.repository, row.number);
const newsKey = (row: NewsFields) => `${rowId(row)}|${row.kind}|${row.at}`;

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
    const number = Number(raw.number), author = isObj(raw.user) ? textOf(raw.user.login).slice(0, 100) : "";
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
    const author = isObj(raw.author) ? textOf(raw.author.login).toLowerCase() : "";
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
    const head = textOf(raw.headRefOid).slice(0, 64);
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
  for (const row of existingPulls) prevById.set(rowId(row), row);
  const seen = new Set<string>(), pullOut: PullFields[] = [], newsOut: NewsFields[] = [];
  for (const c of candidates) {
    const id = rowId(c);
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
    }
    const same = prevRow && prevRow.state === c.state && prevRow.decision === (decision ?? "") && prevRow.checks === (checks ?? "") && prevRow.head === head;
    pullOut.push({ repository: c.repository, number: c.number, state: c.state, decision: decision ?? "", checks: checks ?? "", head, looked: same && prevRow.looked ? prevRow.looked : nowIso });
  }
  for (const row of existingPulls) {
    if (seen.has(rowId(row))) continue;
    pullOut.push({ repository: row.repository, number: row.number, state: row.state, decision: row.decision, checks: row.checks, head: row.head, looked: row.looked ?? nowIso });
  }
  pullOut.sort((a, b) => b.looked.localeCompare(a.looked) || rowId(a).localeCompare(rowId(b)));
  const keptPulls = pullOut.slice(0, MAX_NEWS_BASELINE);

  const keptNews = new Map<string, NewsFields>();
  const putNews = (fields: NewsFields) => keptNews.set(newsKey(fields), fields);
  for (const row of existingNews) {
    if (!row.at || !isoMoment(row.at) || Date.parse(row.at) < cutoff) continue;
    putNews({ repository: row.repository, number: row.number, title: row.title, kind: row.kind as NewsKind, at: row.at });
  }
  for (const fields of newsOut) putNews(fields);
  const sortedNews = [...keptNews.values()].sort((a, b) => b.at.localeCompare(a.at) || rowId(a).localeCompare(rowId(b)) || a.kind.localeCompare(b.kind)).slice(0, MAX_NEWS_ROWS);
  return { pulls: keptPulls, news: sortedNews };
}

function rememberDo(tx: Tx, input: RememberInput, active: number) {
  let changed = false;
  const { connection } = input;
  function sync<C extends typeof requests | typeof news | typeof pulls, R>(
    collection: C, rows: readonly R[] | undefined, key: (row: R) => KeyOf<C>, stored: (row: Rec<C>) => KeyOf<C>,
    values: (row: R) => Values<C>, update?: (current: Rec<C>, row: R) => Patch<C> | undefined,
  ) {
    const obsolete = connection !== active;
    if (!rows || (obsolete && rows.length)) return;
    const wanted = new Map<KeyOf<C>, R>();
    for (const row of rows) wanted.set(key(row), row);
    for (const row of [...tx.all(collection)]) {
      const id = stored(row);
      if (obsolete ? row.connection === connection : row.connection !== connection || !wanted.has(id)) {
        tx.delete(collection, id);
        changed = true;
      }
    }
    for (const [id, row] of wanted) {
      const current = tx.get(collection, id);
      if (!current) {
        tx.create(collection, values(row), { key: id });
        changed = true;
      } else {
        const patch = update?.(current, row);
        if (patch) {
          tx.change(collection, id, patch);
          changed = true;
        }
      }
    }
  }

  sync(requests, input.requests, row => `request:${connection}:${digest(rowId(row))}`, row => row.request,
    row => ({ ...row, connection }), (cur, { title, author, at }) =>
      cur.title !== title || cur.author !== author || cur.at !== at ? { title, author, at } : undefined);
  sync(news, input.news, row => `news:${connection}:${digest(newsKey(row))}`, row => row.news,
    row => ({ ...row, connection }));
  sync(pulls, input.pulls, row => `pull:${connection}:${digest(rowId(row))}`, row => row.pull,
    row => ({ ...row, connection }), (cur, { state, decision, checks, head, looked }) =>
      cur.state !== state || cur.decision !== decision || cur.checks !== checks || cur.head !== head || cur.looked !== looked
        ? { state, decision, checks, head, looked } : undefined);
  return { changed };
}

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

  const reviewCopies = "review-copies";
  let observed: number | undefined;
  const connectionChanged = () => {
    const active = context.own.get(connection, session.key)?.revision ?? 0;
    if (observed !== active) {
      observed = active;
      lastDone = undefined;
      partial = undefined;
      context.work.once(reviewCopies, "idle", async ({ signal }) => {
        const current = context.own.get(connection, session.key)?.revision ?? 0;
        const obsolete = new Set<number>();
        for (const collection of [requests, news, pulls]) {
          for (const row of context.own.all(collection)) if (row.connection !== current) obsolete.add(row.connection);
        }
        for (const revision of obsolete) await emptyRemember(revision, signal);
      }, context.own);
    }
    schedule();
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
      const scope = groups[i]!.map(repo => `repo:${repo}`).join(" ");
      const q = `is:open is:pr review-requested:@me archived:false ${scope}`;
      let groupOk = true;
      for (let page = 1; page <= SEARCH_PAGES; page++) {
        askedAny = true;
        const path = `/search/issues?q=${encodeURIComponent(q)}&per_page=${SEARCH_PAGE}&sort=updated&order=desc&page=${page}`;
        const reply = await line.get(path, signal, true);
        if (session.account?.connection !== conn || signal.aborted) { aborted = true; break; }
        if (reply.is !== "done") {
          problem = toProblem(reply).problem;
          if (problem === "signed-out") { aborted = true; break; }
          if (reply.is === "refused" && reply.until) p.limitedUntil = reply.until;
          else if (problem === "limited") p.limitedUntil = context.now() + 60_000;
          groupOk = false;
          break;
        }
        const parsed = parseSearchItems(reply.data, wanted, context.now());
        if (!parsed.ok) { problem = "failed"; groupOk = false; break; }
        for (const row of parsed.rows) p.found.set(rowId(row), row);
        if (parsed.rows.length < SEARCH_PAGE) break;
      }
      if (groupOk && !aborted && !problem) {
        const myQ = `is:pr author:@me ${scope}`;
        const mineReply = await line.graph(MY_PULLS_QUERY, { q: myQ }, signal, true);
        if (session.account?.connection !== conn || signal.aborted) { aborted = true; break; }
        if (mineReply.is === "done") {
          for (const c of parseMyPulls(mineReply.data, wanted, loginLower)) p.mine.set(rowId(c), c);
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
    for (const c of copiesCandidates(session, wanted, loginLower)) mineById.set(rowId(c), c);
    for (const [id, c] of p.mine) mineById.set(id, mergeCandidate(mineById.get(id), c));
    const existingPulls = [...context.all(pulls)].filter(row => row.connection === conn);
    const existingNews = [...context.all(news)].filter(row => row.connection === conn);
    const planned = planPulls(existingPulls, existingNews, [...mineById.values()], context.now());

    await context.work.run({ keys: [reviewCopies], lane: "now", from: context.own, signal }, turn =>
      persist({ connection: conn, requests: finalRequests, news: planned.news, pulls: planned.pulls }, turn.signal));
    if (session.account?.connection !== conn) return { asked: false };
    if (p.nextGroup >= groups.length && !problem) { lastDone = { key, at: context.now() }; partial = undefined; }
    else partial = p;
    return { asked: askedAny, ...(problem ? { problem } : {}) };
  };

  const checkRun = async (signal: AbortSignal): Promise<{ asked: boolean; problem?: Problem }> => {
    const conn = context.get(connection, session.key)?.revision ?? 0;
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
      context.defer(context.live(connection, {}, connectionChanged));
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

  const forAccount = (look: Eye) => {
    const conn = look.get(connection, session.key)?.revision ?? 0;
    const wanted = new Set(wantedRepos(look.all(projects)));
    return (row: { connection: number; repository: string }) => row.connection === conn && wanted.has(row.repository.toLowerCase());
  };
  const titleOf = (row: { repository: string; number: number; title: string }, limit: number) =>
    clip(`${row.repository}#${row.number}${row.title ? " " + row.title : ""}`, limit);

  const waitingSource: WaitingSource = {
    read(look: Eye) {
      const includes = forAccount(look), entries: Found[] = [];
      for (const row of look.all(requests)) {
        if (!includes(row)) continue;
        entries.push({
          entry: `github-review:${rowId(row)}`,
          round: row.at || String(row.number), kind: "review",
          item: itemKey(row.repository, row.number),
          title: titleOf(row, limits.title),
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
      const includes = forAccount(look), cutoff = context.now() - NEWS_KEEP_MS, lines: Happened[] = [];
      for (const row of look.all(news)) {
        if (!includes(row) || !row.at || !isoMoment(row.at) || Date.parse(row.at) < cutoff) continue;
        const at = row.at, item = itemKey(row.repository, row.number);
        if (ask.record && ask.record !== item) continue;
        if (ask.until && at < ask.until) continue;
        if (ask.before && (at > ask.before.at || (at === ask.before.at && row.news >= ask.before.line))) continue;
        lines.push({
          line: row.news, at, by: null, from: "outside", event: `forge.${row.kind}`, says: newsKinds[row.kind],
          item, part: null, place: null, path: null, title: titleOf(row, 300),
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
      rememberCheck: (tx: Tx, input: RememberInput) => rememberDo(tx, input, tx.get(connection, session.key)?.revision ?? 0),
    },
    alarms: () => schedule(),
    gives: { "forge.happened": happenedSource, "forge.waiting": waitingSource },
  };
}
