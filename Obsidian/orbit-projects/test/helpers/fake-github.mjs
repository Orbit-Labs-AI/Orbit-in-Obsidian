import { createHash } from "node:crypto";

const API = "https://api.github.com";
const etagOf = text => `"${createHash("sha1").update(text).digest("hex").slice(0, 16)}"`;
const withoutWeakMark = tag => tag.replace(/^W\//, "");
const sha40 = seed => createHash("sha1").update(String(seed)).digest("hex");

export function pullRequest(repo, number, { title = `Pull ${number}`, author = "bob", state = "open", draft = false, requested = [], head = sha40(`${repo}#${number}`), updated = "2026-11-20T10:00:00Z", labels = [], body = "x".repeat(4000) } = {}) {
  const [owner, name] = repo.split("/");
  const repoObject = { id: 1, name, full_name: repo, owner: { login: owner, id: 9, avatar_url: "https://avatars.example/u/9", url: `${API}/users/${owner}` }, description: "d".repeat(400), html_url: `https://github.com/${repo}` };
  return {
    number, title, state, draft, body, labels: labels.map(label => ({ name: label, color: "0e8a16", id: 5, url: `${API}/labels/${label}` })),
    user: { login: author, id: 7, type: "User", avatar_url: "https://avatars.example/u/7", url: `${API}/users/${author}`, html_url: `https://github.com/${author}` },
    assignees: [], requested_reviewers: requested.map(login => ({ login, id: 8, type: "User" })), requested_teams: [],
    created_at: "2026-11-01T10:00:00Z", updated_at: updated, closed_at: null, merged_at: null,
    html_url: `https://github.com/${repo}/pull/${number}`, url: `${API}/repos/${repo}/pulls/${number}`,
    head: { ref: `feature-${number}`, sha: head, repo: repoObject }, base: { ref: "main", sha: sha40("main"), repo: repoObject },
    _links: { self: { href: `${API}/repos/${repo}/pulls/${number}` } },
  };
}

export function issue(repo, number, { title = `Issue ${number}`, author = "carol", state = "open", comments = 2, updated = "2026-11-19T10:00:00Z" } = {}) {
  return {
    number, title, state, comments, body: "issue body", user: { login: author, type: "User" }, labels: [], assignees: [],
    created_at: "2026-11-01T10:00:00Z", updated_at: updated, closed_at: null, html_url: `https://github.com/${repo}/issues/${number}`,
  };
}

export function createFakeGitHub({ viewer = "alice", repos = {} } = {}) {
  const log = [];
  const state = {
    viewer,
    repos: new Map(),
    graphql: "ok",
    offline: false,
    rate: { core: { limit: 5000, remaining: 4999, reset: 0 }, graphql: { limit: 5000, remaining: 4990, reset: 0 }, search: { limit: 30, remaining: 29, reset: 0 } },
    refs: new Map(),
    failPosts: false,
    inFlight: 0,
    maxInFlight: 0,
    holds: [],
  };
  let repoIds = 0;
  for (const [name, value] of Object.entries(repos)) state.repos.set(name.toLowerCase(), { name, id: ++repoIds, pulls: value.pulls || [], issues: value.issues || [], comments: value.comments || {}, reviews: value.reviews || {}, files: value.files || {}, runs: value.runs || {}, statuses: value.statuses || {} });
  const repoOf = (owner, name) => state.repos.get(`${owner}/${name}`.toLowerCase());
  const repoById = id => [...state.repos.values()].find(entry => entry.id === Number(id));

  function rateHeaders(resource) {
    const rate = state.rate[resource];
    return { "x-ratelimit-resource": resource, "x-ratelimit-limit": String(rate.limit), "x-ratelimit-remaining": String(rate.remaining), "x-ratelimit-reset": String(rate.reset || Math.floor(Date.now() / 1000) + 3600) };
  }

  function json(value, { headers = {}, resource = "core", ifNoneMatch = "", status = 200 } = {}) {
    const text = JSON.stringify(value);
    const etag = etagOf(text);
    if (withoutWeakMark(ifNoneMatch) === etag) return { status: 304, headers: { etag, ...rateHeaders(resource) }, text: "" };
    return { status, headers: { "content-type": "application/json", etag: `W/${etag}`, ...rateHeaders(resource), ...headers }, text };
  }

  function paged(items, url, ifNoneMatch, pathForLinks) {
    const perPage = Number(url.searchParams.get("per_page") || 30), page = Number(url.searchParams.get("page") || 1);
    const last = Math.max(1, Math.ceil(items.length / perPage));
    const slice = items.slice((page - 1) * perPage, page * perPage);
    const links = [];
    const linkFor = n => { const next = new URL(`${API}${pathForLinks}`); for (const [key, value] of url.searchParams) next.searchParams.set(key, value); next.searchParams.set("page", String(n)); return next.toString(); };
    if (page < last) links.push(`<${linkFor(page + 1)}>; rel="next"`, `<${linkFor(last)}>; rel="last"`);
    return json(slice, { ifNoneMatch, headers: links.length ? { link: links.join(", ") } : {} });
  }

  function graphql(body) {
    if (state.graphql === "404") return { status: 404, headers: rateHeaders("graphql"), text: JSON.stringify({ message: "Not Found" }) };
    const query = String(body.query || "");
    if (state.graphql === "no-counts" && query.includes("checkRunCountsByState")) {
      return { status: 200, headers: rateHeaders("graphql"), text: JSON.stringify({ errors: [{ extensions: { code: "undefinedField" }, message: "Field 'checkRunCountsByState' doesn't exist" }] }) };
    }
    const repo = repoOf(body.variables.owner, body.variables.name);
    const data = { rateLimit: { cost: 1, remaining: state.rate.graphql.remaining, resetAt: new Date(Date.now() + 3600e3).toISOString() }, repository: {} };
    for (const match of query.matchAll(/p(\d+): pullRequest\(number: (\d+)\)/g)) {
      const pull = repo?.pulls.find(item => item.number === Number(match[2]));
      if (!pull) { data.repository[`p${match[1]}`] = null; continue; }
      const runs = repo.runs[pull.head.sha] || [];
      const counts = {};
      for (const run of runs) { const key = run.status !== "completed" ? "IN_PROGRESS" : String(run.conclusion).toUpperCase(); counts[key] = (counts[key] || 0) + 1; }
      const reviews = repo.reviews[pull.number] || [];
      const latest = new Map();
      for (const review of reviews) if (["APPROVED", "CHANGES_REQUESTED"].includes(review.state)) latest.set(review.user.login, review.state);
      data.repository[`p${match[1]}`] = {
        number: pull.number, isDraft: pull.draft, state: pull.state.toUpperCase(), merged: false, updatedAt: pull.updated_at,
        reviewDecision: [...latest.values()].includes("CHANGES_REQUESTED") ? "CHANGES_REQUESTED" : [...latest.values()].includes("APPROVED") ? "APPROVED" : pull.requested_reviewers.length ? "REVIEW_REQUIRED" : null,
        mergeable: "MERGEABLE", headRefOid: pull.head.sha, comments: { totalCount: (repo.comments[pull.number] || []).length },
        reviewRequests: { nodes: pull.requested_reviewers.map(user => ({ requestedReviewer: { __typename: "User", login: user.login } })) },
        latestOpinionatedReviews: { nodes: [...latest].map(([login, value]) => ({ state: value, author: { login } })) },
        commits: { nodes: [{ commit: { oid: pull.head.sha, statusCheckRollup: runs.length ? { state: runs.some(run => run.conclusion === "failure") ? "FAILURE" : runs.some(run => run.status !== "completed") ? "PENDING" : "SUCCESS",
          ...(query.includes("checkRunCountsByState") ? { contexts: { checkRunCountsByState: Object.entries(counts).map(([key, count]) => ({ state: key, count })), statusContextCountsByState: [] } } : {}) } : null } }] },
      };
    }
    return { status: 200, headers: rateHeaders("graphql"), text: JSON.stringify({ data }) };
  }

  function route(method, url, headers, body) {
    const ifNoneMatch = headers["If-None-Match"] || "";
    const path = url.pathname;
    if (path === "/user") return json({ login: state.viewer });
    if (path === "/graphql" && method === "POST") return graphql(body);
    if (path === "/search/issues") {
      const q = url.searchParams.get("q") || "";
      const wanted = [...q.matchAll(/repo:(\S+)/g)].map(match => match[1].toLowerCase());
      const items = [];
      for (const repo of state.repos.values()) {
        if (!wanted.includes(repo.name.toLowerCase())) continue;
        for (const pull of repo.pulls) if (pull.state === "open" && pull.requested_reviewers.some(user => user.login === state.viewer)) {
          items.push({ number: pull.number, title: pull.title, html_url: pull.html_url, repository_url: `${API}/repos/${repo.name}`, user: pull.user, draft: pull.draft, created_at: pull.created_at, updated_at: pull.updated_at, pull_request: {} });
        }
      }
      return json({ total_count: items.length, incomplete_results: false, items }, { resource: "search", ifNoneMatch });
    }
    let match = /^\/(?:repos\/([^/]+)\/([^/]+)|repositories\/(\d+))(\/.*)?$/.exec(path);
    if (!match) return { status: 404, headers: {}, text: "{}" };
    const repo = match[3] ? repoById(match[3]) : repoOf(decodeURIComponent(match[1]), decodeURIComponent(match[2]));
    if (!repo) return { status: 404, headers: rateHeaders("core"), text: JSON.stringify({ message: "Not Found" }) };
    const rest = match[4] || "";
    const stateFilter = items => { const wanted = url.searchParams.get("state") || "open"; return wanted === "all" ? items : items.filter(item => item.state === wanted); };
    if (rest === "") return json({ full_name: repo.name, description: "repo", stargazers_count: 3, language: "JavaScript", html_url: `https://github.com/${repo.name}`, default_branch: "main", private: true }, { ifNoneMatch });
    if (rest === "/pulls" && method === "GET") return paged(stateFilter(repo.pulls), url, ifNoneMatch, `/repositories/${repo.id}/pulls`);
    if (rest === "/issues" && method === "GET") return paged(stateFilter([...repo.pulls.map(pull => ({ ...pull, pull_request: { url: pull.url } })), ...repo.issues]), url, ifNoneMatch, `/repositories/${repo.id}/issues`);
    if ((match = /^\/(issues|pulls)\/(\d+)$/.exec(rest))) {
      const number = Number(match[2]);
      const found = repo.pulls.find(item => item.number === number) || repo.issues.find(item => item.number === number);
      if (!found) return { status: 404, headers: rateHeaders("core"), text: JSON.stringify({ message: "Not Found" }) };
      const isPull = repo.pulls.includes(found);
      return json({ ...found, ...(match[1] === "issues" && isPull ? { pull_request: { url: found.url }, head: undefined, base: undefined } : {}), ...(match[1] === "pulls" ? { mergeable: true, mergeable_state: "clean", additions: 10, deletions: 2, changed_files: 1 } : {}), body_html: `<p>${found.title}</p>` }, { ifNoneMatch });
    }
    if ((match = /^\/issues\/(\d+)\/comments$/.exec(rest))) {
      const number = Number(match[1]);
      if (method === "POST") {
        if (state.failPosts) return { status: 422, headers: rateHeaders("core"), text: JSON.stringify({ message: "Validation Failed" }) };
        const created = { id: 900 + (repo.comments[number] || []).length, body: body.body, body_html: `<p>${body.body}</p>`, user: { login: state.viewer, type: "User" }, created_at: "2026-11-22T00:00:00Z", updated_at: "2026-11-22T00:00:00Z", html_url: `https://github.com/${repo.name}/issues/${number}#c` };
        (repo.comments[number] ||= []).push(created);
        return { status: 201, headers: rateHeaders("core"), text: JSON.stringify(created) };
      }
      return paged(repo.comments[number] || [], url, ifNoneMatch, `/repositories/${repo.id}/issues/${number}/comments`);
    }
    if ((match = /^\/pulls\/(\d+)\/reviews$/.exec(rest))) {
      const number = Number(match[1]);
      if (method === "POST") {
        if (state.failPosts) return { status: 422, headers: rateHeaders("core"), text: JSON.stringify({ message: "Validation Failed" }) };
        const stateName = { APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" }[body.event];
        const created = { id: 700 + (repo.reviews[number] || []).length, state: stateName, body: body.body || "", body_html: body.body ? `<p>${body.body}</p>` : "", user: { login: state.viewer }, submitted_at: "2026-11-22T00:00:01Z", html_url: "https://github.com/r" };
        (repo.reviews[number] ||= []).push(created);
        const pull = repo.pulls.find(item => item.number === number);
        if (pull) pull.requested_reviewers = pull.requested_reviewers.filter(user => user.login !== state.viewer);
        return { status: 200, headers: rateHeaders("core"), text: JSON.stringify(created) };
      }
      return paged(repo.reviews[number] || [], url, ifNoneMatch, `/repositories/${repo.id}/pulls/${number}/reviews`);
    }
    if ((match = /^\/pulls\/(\d+)\/files$/.exec(rest))) return paged(repo.files[Number(match[1])] || [], url, ifNoneMatch, `/repositories/${repo.id}/pulls/${match[1]}/files`);
    if ((match = /^\/commits\/([0-9a-f]{40})\/check-runs$/.exec(rest))) { const runs = repo.runs[match[1]] || []; return json({ total_count: runs.length, check_runs: runs }, { ifNoneMatch }); }
    if ((match = /^\/commits\/([0-9a-f]{40})\/status$/.exec(rest))) { const statuses = repo.statuses[match[1]] || []; return json({ state: "success", statuses }, { ifNoneMatch }); }
    if ((match = /^\/commits\/([0-9a-f]{7,40})$/.exec(rest))) return json({ sha: sha40(match[1]), commit: { message: "Commit title\n\nbody", author: { name: "Bob", date: "2026-11-01T00:00:00Z" } }, author: { login: "bob" }, html_url: `https://github.com/${repo.name}/commit/${sha40(match[1])}`, files: [{ filename: "a" }] }, { ifNoneMatch });
    if ((match = /^\/branches\/(.+)$/.exec(rest))) return json({ name: match[1], commit: { sha: state.refs.get(`${repo.name}:${decodeURIComponent(match[1])}`) || sha40(match[1]), commit: { committer: { date: "2026-11-20T00:00:00Z" } } } }, { ifNoneMatch });
    if ((match = /^\/git\/ref\/heads\/(.+)$/.exec(rest))) {
      const sha = state.refs.get(`${repo.name}:${decodeURIComponent(match[1])}`);
      if (!sha) return { status: 404, headers: rateHeaders("core"), text: "{}" };
      return json({ ref: `refs/heads/${match[1]}`, object: { sha, type: "commit" } }, { ifNoneMatch });
    }
    return { status: 404, headers: rateHeaders("core"), text: "{}" };
  }

  const request = async ({ url, method = "GET", headers = {}, body }) => {
    if (state.offline) throw new Error("getaddrinfo ENOTFOUND api.github.com");
    const parsed = new URL(url);
    const entry = { method, path: parsed.pathname, page: Number(parsed.searchParams.get("page") || 1), conditional: Boolean(headers["If-None-Match"]), url, query: parsed.searchParams.get("q") || "" };
    log.push(entry);
    state.inFlight++;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    try {
      await new Promise(resolve => setImmediate(resolve));
      for (const hold of state.holds) if (hold.match(entry)) await hold.gate;
      const answer = route(method, parsed, headers, body ? JSON.parse(body) : null);
      entry.status = answer.status;
      return answer;
    } finally {
      state.inFlight--;
    }
  };

  return {
    state,
    log,
    request,
    sha40,
    count: predicate => log.filter(predicate).length,
    reset() { log.length = 0; state.maxInFlight = 0; },
    hold(match) { let release; const gate = new Promise(resolve => { release = resolve; }); const entry = { match, gate }; state.holds.push(entry); return () => { state.holds.splice(state.holds.indexOf(entry), 1); release(); }; },
  };
}
