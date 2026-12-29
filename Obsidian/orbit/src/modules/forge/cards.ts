import { changed } from "../../contracts/forge.ts";
import { copiesCleared } from "../../contracts/forge-act.ts";
import type { Context, Point } from "../../kernel/index.ts";
import type { Session } from "./session.ts";

export interface GitHubLookupHit {
  readonly kind?: string; readonly repo?: string; readonly title?: string; readonly text?: string; readonly description?: string;
  readonly body?: string; readonly state?: string; readonly merged?: boolean; readonly draft?: boolean; readonly number?: number;
  readonly sha?: string; readonly author?: string; readonly updated?: string; readonly updatedAt?: string; readonly stars?: number;
  readonly language?: string; readonly fetchedAt?: number; readonly checkedAt?: number; readonly stale?: boolean; readonly status?: number;
}
export interface GitHubSource {
  connected(): boolean;
  lookup(url: string): GitHubLookupHit | null;
  fetchCard(url: string, options?: { readonly force?: boolean; readonly status?: boolean }): Promise<GitHubLookupHit | null>;
}

type CardTarget =
  | { readonly kind: "repo"; readonly repo: string }
  | { readonly kind: "commit"; readonly repo: string; readonly sha: string }
  | { readonly kind: "issue" | "pull"; readonly repo: string; readonly number: number };

const GONE_MS = 600_000, REUSE_MS = 3_600_000, MOST_MEMO = 200;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 4_000): string => typeof v === "string" ? v.slice(0, max) : "";

export function cardTarget(raw: string, host = "github.com"): CardTarget | null {
  let u: URL;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  const target = host.toLowerCase();
  const actual = u.hostname.toLowerCase();
  const hostMatch = target === "github.com" ? actual === "github.com" || actual === "www.github.com" : actual === target;
  if (u.protocol !== "https:" || !target || !hostMatch || u.username || u.password) return null;
  const [owner = "", rawName = "", kind, ref = "", ...rest] = u.pathname.split("/").filter(Boolean);
  const name = rawName.replace(/\.git$/i, "");
  if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(name) || /^\.{1,2}$/.test(name)) return null;
  const repo = `${owner}/${name}`;
  if (!kind && !ref) return { kind: "repo", repo };
  if (kind === "commit" && /^[0-9a-f]{7,40}$/i.test(ref) && !rest.length) return { kind: "commit", repo, sha: ref.toLowerCase() };
  if ((kind === "issues" || kind === "pull") && /^\d{1,9}$/.test(ref) && Number(ref) >= 1 && (kind === "pull" || !rest.length))
    return { kind: kind === "pull" ? "pull" : "issue", repo, number: Number(ref) };
  return null;
}

const cardKey = (at: CardTarget) => {
  const repo = at.repo.toLowerCase();
  return at.kind === "repo" ? `${repo}#repo` : at.kind === "commit" ? `${repo}@${at.sha}` : `${repo}#${at.number}`;
};

function summaryOf(data: unknown, at: CardTarget, fetchedAt: number): GitHubLookupHit | null {
  if (!isObj(data)) return null;
  if (at.kind === "repo" || (typeof data.full_name === "string" && data.stargazers_count !== undefined)) {
    const repo = str(data.full_name, 200) || at.repo;
    const text = str(data.description);
    return { kind: "repo", repo, title: str(data.full_name, 200) || repo, text, description: text, stars: Number(data.stargazers_count) || 0, language: str(data.language, 40), fetchedAt, checkedAt: fetchedAt };
  }
  if (at.kind === "commit" || (typeof data.sha === "string" && isObj(data.commit))) {
    const sha = (str(data.sha, 40) || (at.kind === "commit" ? at.sha : "")).toLowerCase();
    if (!sha || !isObj(data.commit)) return null;
    const author = isObj(data.author) ? str(data.author.login, 100) : "", commit = data.commit;
    const who = isObj(commit.author) ? str(commit.author.name, 100) : "", committer = isObj(commit.committer) ? str(commit.committer.date, 40) : "";
    const date = committer || (isObj(commit.author) ? str(commit.author.date, 40) : "");
    return { repo: at.repo, kind: "commit", sha, title: str(commit.message, 65_536).split(/\r?\n/)[0]!, text: "", description: "", author: author || who, updated: date, updatedAt: date, fetchedAt, checkedAt: fetchedAt };
  }
  if (!Number.isInteger(data.number)) return null;
  const number = Number(data.number);
  const pull = at.kind === "pull" || data.pull_request !== undefined || /\/pull\/\d+/.test(str(data.html_url));
  const mergedAt = str(data.merged_at, 40) || (isObj(data.pull_request) ? str(data.pull_request.merged_at, 40) : "");
  const merged = Boolean(data.merged || mergedAt);
  const state = merged ? "merged" : data.state === "closed" ? "closed" : "open";
  const text = str(data.body), updated = str(data.updated_at, 40);
  return {
    repo: at.repo, number, kind: pull ? "pull" : "issue", title: str(data.title, 1_024), text, description: text, body: text,
    state, merged, draft: Boolean(data.draft), author: isObj(data.user) ? str(data.user.login, 100) : "", updated, updatedAt: updated,
    ...(isObj(data.head) && str(data.head.sha, 40) ? { sha: str(data.head.sha, 40) } : {}), fetchedAt, checkedAt: fetchedAt,
  };
}

export function gitHubCards(context: Context, session: Session): GitHubSource {
  const memo = new Map<string, GitHubLookupHit>();
  const gone = new Map<string, { at: number; status: number }>();
  const running = new Map<string, Promise<GitHubLookupHit | null>>();
  let memoConn = 0;

  const clearForNewConnection = () => {
    const conn = session.account?.connection ?? 0;
    if (conn !== memoConn) { memoConn = conn; memo.clear(); gone.clear(); running.clear(); }
  };
  context.hear(changed, value => { if (value.reset && !value.repository) { memo.clear(); gone.clear(); running.clear(); } });
  context.hear(copiesCleared, () => { memo.clear(); gone.clear(); running.clear(); });

  const goneHit = (at: CardTarget, now: number): GitHubLookupHit | null => {
    const g = gone.get(`${session.account?.connection ?? 0}|${cardKey(at)}`);
    return g && now - g.at >= 0 && now - g.at < GONE_MS ? { state: "gone", status: g.status } : null;
  };

  const fromCopy = (at: CardTarget): GitHubLookupHit | null => {
    if (at.kind !== "issue" && at.kind !== "pull") return null;
    const item = session.find(at.repo, at.number);
    if (!item) return null;
    const repo = at.repo.toLowerCase();
    const copy = (session.copies ?? []).find(s => s.key === `${repo}#${at.number}` || (s.key === `${repo}#0` && s.answer.items.some(one => one.number === at.number)));
    const checked = copy?.answer.checked ?? 0, pull = item.kind === "pull";
    const text = item.body ?? "";
    return {
      kind: pull ? "pull" : "issue", repo: at.repo, number: item.number, title: item.title, text, description: text, body: text,
      state: item.state, merged: item.state === "merged", draft: item.facts?.pull?.draft ?? false, author: item.author,
      updated: item.updated, updatedAt: item.updated, ...(item.facts?.pull?.head ? { sha: item.facts.pull.head } : {}),
      ...(checked > 0 ? { fetchedAt: checked, checkedAt: checked } : {}),
    };
  };

  return {
    connected: () => Boolean(session.account),
    lookup(url) {
      const identity = session.account;
      const at = identity ? cardTarget(url, identity.host) : null;
      if (!at || !identity) return null;
      clearForNewConnection();
      const now = context.now();
      if (goneHit(at, now)) return null;
      const key = `${session.account.connection}|${cardKey(at)}`;
      const stored = memo.get(key) ?? null;
      const copy = fromCopy(at);
      const card = stored ? { ...stored, stale: now - (stored.fetchedAt ?? 0) >= REUSE_MS } : null;
      if (!card) return copy;
      if (!copy) return card;
      return (card.fetchedAt ?? 0) >= (copy.fetchedAt ?? 0) ? card : copy;
    },
    fetchCard(url, options) {
      clearForNewConnection();
      const identity = session.account;
      const at = identity ? cardTarget(url, identity.host) : null;
      if (!at || !identity) return Promise.resolve(null);
      const now = context.now(), g = goneHit(at, now);
      if (g) return Promise.resolve(g);
      const key = `${identity.connection}|${cardKey(at)}`;
      const active = running.get(key);
      if (active) return active;
      const task = (async (): Promise<GitHubLookupHit | null> => {
        const line = await session.lineOf(identity).catch(() => undefined);
        if (!line) return null;
        const repoPath = at.repo.split("/").map(encodeURIComponent).join("/");
        const path = at.kind === "repo" ? `/repos/${repoPath}`
          : at.kind === "commit" ? `/repos/${repoPath}/commits/${at.sha}`
          : at.kind === "pull" ? `/repos/${repoPath}/pulls/${at.number}` : `/repos/${repoPath}/issues/${at.number}`;
        const reply = await line.get(path, context.signal, !options?.force);
        if (session.account?.connection !== identity.connection || session.account?.login !== identity.login) return null;
        if (reply.is === "done") {
          const hit = summaryOf(reply.data, at, context.now());
          if (!hit) return null;
          memo.delete(key);
          memo.set(key, hit);
          while (memo.size > MOST_MEMO) memo.delete(memo.keys().next().value!);
          gone.delete(key);
          context.emit(changed, { repository: hit.repo || at.repo, ...("number" in at ? { number: at.number } : {}), reset: false });
          return hit;
        }
        if (reply.is === "refused" && (reply.why === "missing" || reply.why === "gone")) {
          const status = reply.why === "missing" ? 404 : 410;
          memo.delete(key);
          gone.set(key, { at: context.now(), status });
          context.emit(changed, { repository: at.repo, ...("number" in at ? { number: at.number } : {}), reset: false });
          return { state: "gone", status };
        }
        return null;
      })().finally(() => { if (running.get(key) === task) running.delete(key); });
      running.set(key, task);
      return task;
    },
  };
}

export function offerCards(context: Context, session: Session): GitHubSource {
  const source = gitHubCards(context, session);
  const given = new Set<Point>();
  context.defer(context.modules(parts => {
    const point = parts.find(part => part.of.id === "card")?.of.points?.find(p => p.id === "card.github-sources");
    if (point && !given.has(point)) {
      given.add(point);
      const item = { id: "forge.cards", module: "forge", data: {}, code: source, load: async () => source };
      context.give(point, item);
    }
  }));
  return source;
}
