import { digest } from "../../../src/kernel/index.ts";
import { createNetController, elsewhereRefusal, requestNow } from "../../../src/platform/services/net.ts";
import type { NetAnswer } from "../../../src/contracts/services.ts";

export const repo = "Orbit/Tools";
export const issue = (number = 1, pull = false) => ({
  number, node_id: "N" + number, title: "Item " + number, body: "Some text",
  state: "open", user: { login: "alice" }, updated_at: "2026-11-27T12:00:00Z",
  repository_url: "https://api.github.com/repos/" + repo, labels: [{ name: "docs", color: "0e8a16" }],
  created_at: "2026-11-27T11:00:00Z", locked: false, assignees: [] as { login: string }[], reactions: { total_count: 0 },
  ...(pull ? { pull_request: { merged_at: null as string | null } } : {}),
});
export const comment = (id: number) => ({
  id, user: { login: "bob" }, body: "Message " + id, created_at: "2026-11-28T10:00:00Z",
});

export function response(status: number, payload: unknown = {}, headers: Record<string, string> = {}): NetAnswer {
  return { status, headers, out: (async function* () {
    if (status !== 304) yield new TextEncoder().encode(JSON.stringify(payload));
  })() };
}

export type Intercept = (url: URL, signal: AbortSignal, result: NetAnswer) => NetAnswer | Promise<NetAnswer> | undefined;

export interface FakeReviewThread {
  id: string;
  path: string;
  line: number | null;
  isOutdated: boolean;
  isResolved: boolean;
  comments: { databaseId: number; author: { login: string }; body: string; createdAt: string }[];
}

export class FakeGitHub {
  items = [issue()];
  comments = [comment(1)];
  reviews: (ReturnType<typeof comment> & { state: string; submitted_at?: string; commit_id?: string })[] = [];
  #base = "https://api.github.com";
  set base(value: string) {
    this.#base = value;
    for (const item of this.items) item.repository_url = value + "/repos/" + repo;
  }
  requests: { origin: string; path: string; method: string; validator: string; user: string; follow: boolean }[] = [];
  next: "answer" | "refuse" | "drop" | "lose" | "hang" = "answer";
  readonly reactions = new Map<string, { id: number; user: { login: string }; content: string }[]>();
  readonly threads = new Map<string, boolean>();
  readonly threadDetails = new Map<string, { number: number; path: string; line: number | null; isOutdated?: boolean }>();
  readonly reviewThreads = new Map<number, FakeReviewThread[]>();
  readonly git = new Map<string, Record<string, unknown>>();
  readonly refs = new Map<string, string>([["heads/main", "base"]]);
  readonly pulls = new Map<number, Record<string, unknown>>();
  readonly files = new Map<number, Record<string, unknown>[]>();
  readonly commits = new Map<number, Record<string, unknown>[]>();
  readonly checkRuns = new Map<string, Record<string, unknown>[]>();
  readonly statuses = new Map<string, Record<string, unknown>[]>();
  readonly branches = new Map<string, { sha: string }>([["main", { sha: "base" }]]);
  readonly contents = new Map<string, { sha: string; content: string }>();
  readonly repoLabels = new Set<string>(["docs", "bug", "enhancement"]);
  readonly users = new Set<string>(["alice", "bob", "ben", "cleo", "sam"]);
  repoInfo: Record<string, unknown> = { default_branch: "main", private: false, permissions: { push: true } };
  readonly #conversations = new Map<number, typeof this.comments>();
  readonly #reviews = new Map<number, typeof this.reviews>();
  #id = 100;
  #seed?: number;

  #thread<T>(number: number, first: T[], others: Map<number, T[]>) {
    if (number === this.#seed) return first;
    if (!others.has(number)) others.set(number, []);
    return others.get(number)!;
  }

  #pull(number: number) {
    const item = this.items.find(row => row.number === number);
    if (!item?.pull_request) return;
    return { ...item, merged: !!item.pull_request.merged_at, merged_at: item.pull_request.merged_at,
      draft: false, head: { sha: "abc", ref: "story" }, base: { ref: "main" }, ...this.pulls.get(number) };
  }

  #resource(path: string, url: URL): unknown {
    if (path === "/issues") return this.items;
    if (path === "/pulls") return this.items.flatMap(({ number }) => this.#pull(number) ?? []).filter(row =>
      !url.searchParams.has("head") || row.head.ref === url.searchParams.get("head")?.split(":").at(-1));
    if (path.endsWith("/reactions")) return this.reactions.get(path) ?? [];
    if (path === "/labels") return [...this.repoLabels].map(name => ({ name, color: "0e8a16" }));
    if (path.startsWith("/labels/")) {
      const wanted = decodeURIComponent(path.slice("/labels/".length)).toLowerCase();
      const matched = [...this.repoLabels].find(name => name.toLowerCase() === wanted);
      return matched ? { name: matched, color: "0e8a16" } : undefined;
    }
    if (path.startsWith("/contents/")) {
      const target = decodeURIComponent(path.slice("/contents/".length));
      const ref = url.searchParams.get("ref"), commitSha = ref ? this.refs.get("heads/" + ref) : undefined;
      const commit = commitSha ? this.git.get("/git/commits/" + commitSha) : undefined;
      const tree = commit && typeof commit.tree === "string" ? this.git.get("/git/trees/" + commit.tree) : undefined;
      const entries: { path?: string; sha?: string }[] = tree && Array.isArray(tree.tree) ? tree.tree as { path?: string; sha?: string }[] : [];
      const entry = entries.find(one => one.path === target), blob = entry?.sha ? this.git.get("/git/blobs/" + entry.sha) : undefined;
      if (entry?.sha && blob && typeof blob.content === "string") return { path: target, sha: entry.sha, encoding: "base64", content: blob.content };
      const found = this.contents.get(target);
      return found ? { path: target, sha: found.sha, encoding: "base64", content: found.content } : undefined;
    }
    if (path.startsWith("/branches/")) {
      const name = decodeURIComponent(path.slice("/branches/".length));
      const b = this.branches.get(name);
      return b ? { name, commit: { sha: b.sha } } : undefined;
    }
    const commitMatch = /^\/commits\/([^/]+)\/(check-runs|status)$/.exec(path);
    if (commitMatch) {
      const sha = commitMatch[1]!, kind = commitMatch[2]!;
      const size = Number(url.searchParams.get("per_page") ?? 30), page = Number(url.searchParams.get("page") ?? 1);
      if (kind === "check-runs") {
        const all = this.checkRuns.get(sha) ?? [];
        return { total_count: all.length, check_runs: all.slice((page - 1) * size, page * size) };
      }
      const all = this.statuses.get(sha) ?? [];
      return { state: all.length ? "success" : "pending", statuses: all.slice((page - 1) * size, page * size) };
    }
    const [, kind, id, resource] = path.split("/"), number = Number(id);
    if (resource === "comments") return this.#thread(number, this.comments, this.#conversations);
    if (resource === "reviews") return this.#thread(number, this.reviews, this.#reviews);
    if (resource === "files" && kind === "pulls") return this.files.get(number) ?? [];
    if (resource === "commits" && kind === "pulls") return this.commits.get(number) ?? [];
    if (kind === "pulls") return this.#pull(number);
    if (kind === "issues") return this.items.find(item => item.number === number);
    const ref = /^\/git\/refs?\/(.+)$/.exec(path)?.[1];
    if (ref) return this.refs.has(ref) ? { ref: "refs/" + ref, object: { sha: this.refs.get(ref) } } : undefined;
    if (path.startsWith("/git/")) return this.git.get(path);
    if (!path) return this.repoInfo;
    return undefined;
  }

  #write(path: string, method: string, data: Record<string, unknown>, login: string): NetAnswer {
    const id = ++this.#id, user = { login }, now = "2026-11-29T12:00:00Z";
    const [, kind, key, action, value] = path.split("/"), number = Number(key);
    const words = (list: unknown) => Array.isArray(list) ? list.map(String) : [];
    const item = this.items.find(row => row.number === number);
    if (path === "/graphql") {
      const query = String(data.query), vars = (data.variables ?? {}) as Record<string, unknown>;
      if (query.includes("reviewThreads")) {
        const prNumber = Number(vars.number);
        const pull = this.#pull(prNumber);
        if (!pull) return response(200, { data: { repository: { pullRequest: null } } });
        const all = this.reviewThreads.get(prNumber) ?? [];
        const start = typeof vars.after === "string" ? Number(vars.after) : 0;
        const page = all.slice(start, start + 100);
        const hasNextPage = start + 100 < all.length;
        return response(200, {
          data: {
            repository: {
              pullRequest: {
                headRefOid: pull.head.sha,
                reviewThreads: {
                  pageInfo: { hasNextPage, endCursor: hasNextPage ? String(start + 100) : null },
                  nodes: page.map(row => ({
                    ...row,
                    isResolved: this.threads.has(row.id) ? this.threads.get(row.id)! : row.isResolved,
                    comments: { pageInfo: { hasNextPage: false }, nodes: row.comments },
                  })),
                },
              },
            },
          },
        });
      }
      const thread = String(vars.id ?? vars.threadId), isResolved = !query.includes("unresolveReviewThread");
      if (query.includes("mutation")) {
        if (query.includes("markPullRequestReadyForReview")) {
          const n = Number(String(vars.id ?? vars.pullRequestId).slice(1));
          this.pulls.set(n, { ...this.pulls.get(n), draft: false });
          return response(200, { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } });
        }
        if (!/resolveReviewThread/i.test(query)) return response(400);
        this.threads.set(thread, isResolved);
        const name = isResolved ? "resolveReviewThread" : "unresolveReviewThread";
        return response(200, { data: { [name]: { thread: { id: thread, isResolved } } } });
      }
      const meta = this.threadDetails.get(thread);
      const pr = meta ? this.items.find(row => row.number === meta.number) : undefined;
      return response(200, {
        data: {
          node: {
            id: thread,
            isResolved: this.threads.get(thread) ?? false,
            ...(meta ? { path: meta.path, line: meta.line } : {}),
            ...(pr ? { pullRequest: { number: pr.number, title: pr.title, repository: { nameWithOwner: repo } } } : {}),
          },
        },
      });
    }
    if ((path === "/issues" || path === "/pulls") && method === "POST") {
      const n = Math.max(0, ...this.items.map(row => row.number)) + 1, pull = kind === "pulls";
      const made = { ...issue(n, pull), user, title: String(data.title), body: String(data.body ?? ""), created_at: now };
      this.items.unshift(made);
      if (pull) this.pulls.set(n, { head: { ref: data.head, sha: this.refs.get("heads/" + data.head) }, base: { ref: data.base } });
      return response(201, pull ? this.#pull(n) : made);
    }
    if (path.startsWith("/git/")) {
      if (key === "refs") {
        const ref = method === "POST" ? String(data.ref).replace(/^refs\//, "") : path.slice("/git/refs/".length);
        if (method === "POST" && this.refs.has(ref)) return response(422);
        if (method !== "POST" && !this.refs.has(ref)) return response(404);
        if (method === "DELETE") { this.refs.delete(ref); return response(204); }
        const sha = String(data.sha), parent = this.refs.get(ref);
        if (parent && !data.force && !words(this.git.get("/git/commits/" + sha)?.parents).includes(parent)) return response(422);
        this.refs.set(ref, sha);
        if (ref.startsWith("heads/")) {
          const branchName = ref.slice("heads/".length);
          for (const [num, pull] of this.pulls) {
            const head = pull.head as { ref?: unknown; sha?: unknown } | undefined;
            if (head?.ref === branchName) this.pulls.set(num, { ...pull, head: { ...head, ref: branchName, sha } });
          }
        }
        return response(method === "POST" ? 201 : 200, { ref: "refs/" + ref, object: { sha } });
      }
      if (method !== "POST" || !["blobs", "trees", "commits"].includes(key ?? "")) return response(405);
      const sha = id.toString(16).padStart(40, "0"), stored = { ...data, sha };
      this.git.set(path + "/" + sha, stored);
      return response(201, stored);
    }
    const reactions = /^(.+\/reactions)(?:\/(\d+))?$/.exec(path);
    if (reactions) {
      const target = reactions[1]!, rows = this.reactions.get(target) ?? [];
      if (method === "DELETE") {
        const i = rows.findIndex(row => row.id === Number(reactions[2]) && row.user.login === login);
        if (i === -1) return response(404);
        rows.splice(i, 1);
        return response(204);
      }
      const row = { id, user, content: String(data.content) }, had = rows.find(r => r.content === row.content && r.user.login === login);
      if (had) return response(200, had);
      this.reactions.set(target, [...rows, row]);
      return response(201, row);
    }
    if (!item) return response(404);
    if (kind === "issues" && action === "comments" && method === "POST") {
      const row = { id, user, body: String(data.body), created_at: now };
      this.#thread(number, this.comments, this.#conversations).push(row);
      return response(201, row);
    }
    if (kind === "pulls" && item.pull_request) {
      if (action === "reviews" && method === "POST") {
        const event = String(data.event), state = event === "APPROVE" ? "APPROVED" : event === "REQUEST_CHANGES" ? "CHANGES_REQUESTED" : "COMMENTED";
        const row = { id, user, body: String(data.body ?? ""), created_at: now, submitted_at: now, state, commit_id: String(data.commit_id ?? "") };
        this.#thread(number, this.reviews, this.#reviews).push(row);
        return response(200, row);
      }
      if (action === "merge" && method === "PUT") {
        const currentPull = this.#pull(number);
        if (data.sha && data.sha !== currentPull?.head.sha) return response(409, { message: "Head branch was modified. Review and try the merge again." });
        if (item.state === "closed" || currentPull?.draft) return response(405, { message: currentPull?.draft ? "Pull Request is still a draft" : "Pull Request is not mergeable" });
        item.state = "closed";
        item.pull_request.merged_at = now;
        const mergeSha = String(id).padStart(40, "a");
        this.pulls.set(number, { ...this.pulls.get(number), merged_by: user, merge_commit_sha: mergeSha });
        return response(200, { merged: true, sha: mergeSha });
      }
      if (action === "requested_reviewers") {
        const prev = Array.isArray(this.pulls.get(number)?.requested_reviewers)
          ? (this.pulls.get(number)!.requested_reviewers as { login: string }[]).map(u => u.login) : [];
        const merged = [...new Set([...prev, ...words(data.reviewers)])];
        this.pulls.set(number, { ...this.pulls.get(number), requested_reviewers: merged.map(login => ({ login })) });
        return response(201, this.#pull(number));
      }
    }
    if (action === "labels") {
      const names = new Set(method === "PUT" ? [] : item.labels.map(label => label.name));
      if (method === "DELETE") {
        const del = decodeURIComponent(value ?? "").toLowerCase();
        for (const existing of [...names]) if (existing.toLowerCase() === del) names.delete(existing);
      } else for (const name of words(data.labels)) names.add(name);
      item.labels = [...names].map(name => ({ name, color: "0e8a16" }));
      return response(200, item.labels);
    }
    if (action === "assignees") {
      const people = new Set(item.assignees.map(user => user.login));
      for (const login of words(data.assignees)) if (method === "DELETE") people.delete(login); else people.add(login);
      item.assignees = [...people].map(login => ({ login }));
      return response(method === "DELETE" ? 200 : 201, item);
    }
    if (!action && method === "PATCH") {
      for (const key of ["state", "body", "title"] as const) if (typeof data[key] === "string") item[key] = data[key];
      return response(200, item);
    }
    return response(405);
  }

  online = true;
  remaining = 5000;
  linked304 = false;
  intercept?: Intercept;
  readonly controller = createNetController({
    signal: new AbortController().signal,
    isOnline: () => this.online,
    transport: async (opening, signal, follow) => {
      const request = requestNow(opening);
      const url = new URL(request.url), base = new URL(this.#base);
      const path = url.pathname === "/api/graphql" ? "/graphql" : url.pathname.slice(base.pathname.replace(/\/$/, "").length);
      const headers = new Headers(request.headers), validator = headers.get("if-none-match") ?? "";
      const user = headers.get("authorization") === "Bearer synthetic-first-entry" ? "alice" : headers.get("authorization") === "Bearer synthetic-second-entry" ? "bob" : "";
      this.requests.push({ origin: url.origin, path: path + url.search, method: request.method ?? "GET", validator, user, follow });
      if (url.origin !== base.origin || !user) return response(401);
      const method = request.method ?? "GET", data = request.body ? JSON.parse(String(request.body)) : {};
      this.#seed ??= this.items[0]?.number ?? 1;
      const route = path.replace(/^\/repos\/[^/]+\/[^/]+/, "");
      let value: unknown;
      if (path === "/user") value = { login: user, id: user === "alice" ? 101 : 102 };
      else if (path.startsWith("/users/") && method === "GET") {
        const wanted = decodeURIComponent(path.slice("/users/".length)).toLowerCase();
        const found = [...this.users].find(name => name.toLowerCase() === wanted);
        value = found ? { login: found } : undefined;
      } else if (path === "/graphql" && method === "POST" && data.query?.includes("statusCheckRollup")) {
        value = { data: { nodes: data.variables.ids.map((id: string) => {
          const pull = this.#pull(Number(id.slice(1)));
          if (!pull) return null;
          return {
            id, commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
            isDraft: pull.draft, headRefOid: pull.head.sha, headRefName: pull.head.ref, baseRefName: pull.base.ref,
            isCrossRepository: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "APPROVED",
            additions: 4, deletions: 1, changedFiles: 2,
            reviewRequests: { totalCount: 1, nodes: [{ requestedReviewer: { login: "sam" } }] },
            latestReviews: { totalCount: 1, nodes: [{ state: "APPROVED", author: { login: "ALICE" } }] },
            reactionGroups: [{ content: "HEART", viewerHasReacted: true, reactors: { totalCount: 2 } }],
          };
        }) } };
      } else if (method !== "GET") {
        const next = this.next;
        this.next = "answer";
        if (next === "refuse") return response(403);
        if (next === "hang") return new Promise<NetAnswer>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
        if (next === "lose") throw new Error("delivery failed");
        if (this.remaining <= 0) return response(403, {}, { "x-ratelimit-remaining": "0" });
        this.remaining--;
        const result = this.#write(route, method, data, user);
        if (next === "drop") throw new Error("reply lost");
        return await this.intercept?.(url, signal, result) ?? result;
      } else value = this.#resource(route, url);
      const links: string[] = [];
      if (Array.isArray(value)) {
        const size = Number(url.searchParams.get("per_page") ?? 30), page = Number(url.searchParams.get("page") ?? 1);
        const last = Math.ceil(value.length / size);
        const link = (n: number, rel: string) => {
          const next = new URL(url);
          next.searchParams.set("page", String(n));
          links.push('<' + next.href + '>; rel="' + rel + '"');
        };
        if (page > 1) { link(1, "first"); link(page - 1, "prev"); }
        if (page < last) { link(page + 1, "next"); link(last, "last"); }
        value = value.slice((page - 1) * size, page * size);
      }
      const etag = 'W/"' + digest(JSON.stringify(value ?? null)) + '"';
      const unchanged = value !== undefined && validator.replace(/^W\//, "") === etag.slice(2);
      const status = unchanged ? 304 : this.remaining <= 0 ? 403 : value === undefined ? 404 : 200;
      if (!unchanged && this.remaining > 0) this.remaining--;
      const result = response(status, value, {
        etag, "x-ratelimit-remaining": String(this.remaining),
        ...(links.length && (!unchanged || this.linked304) ? { link: links.join(", ") } : {}),
      });
      const answer = await this.intercept?.(url, signal, result) ?? result;
      if (answer.status >= 300 && answer.status < 400 && answer.status !== 304 && !follow) throw elsewhereRefusal();
      return answer;
    },
  });
}
