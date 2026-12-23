import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { githubStandIn, projectsApp, settle, startProjects } from "./helpers/projects-app.mjs";

const require = requireWithObsidian(import.meta.url);
const { GitHubClient, githubWords } = require("../plugins/orbit-projects/src/github.js");
const { resolveAuth } = require("../plugins/orbit-projects/src/auth.js");

require("../../orbit-core/runtime/i18n.js").configureI18n(() => "en");

const REPO = "acme/site", ROOT = `/repos/${REPO}`, SHA = "a".repeat(40);
const clientFor = answer => {
  const github = githubStandIn(answer);
  return { github, client: new GitHubClient({ requestImpl: github.requestImpl }) };
};
const pull = (number, more = {}) => ({ number, title: `Pull ${number}`, state: "open", html_url: `https://github.com/${REPO}/pull/${number}`, head: { sha: SHA }, ...more });
const issue = (number, more = {}) => ({ number, title: `Issue ${number}`, state: "open", html_url: `https://github.com/${REPO}/issues/${number}`, ...more });
const pageOf = (request, rows) => {
  const size = Number(request.query.per_page), page = Number(request.query.page || 1), last = Math.ceil(rows.length / size);
  const link = (n, rel) => `<https://api.github.com${request.path}?per_page=${size}&page=${n}>; rel="${rel}"`;
  return { json: rows.slice((page - 1) * size, page * size), headers: page < last ? { link: `${link(page + 1, "next")}, ${link(last, "last")}` } : {} };
};
const detailAnswers = (routes = {}) => request => {
  const route = Object.keys(routes).find(path => request.path === `${ROOT}/${path}`);
  if (route) return routes[route](request);
  if (/\/check-runs$/.test(request.path)) return { json: { total_count: 0, check_runs: [] } };
  if (/\/status$/.test(request.path)) return { json: { total_count: 0, statuses: [] } };
  if (/\/(?:comments|files|commits)$/.test(request.path)) return { json: [] };
  if (/\/pulls\/\d+$/.test(request.path)) return { json: pull(7) };
  return { json: issue(7) };
};

describe("what GitHub answers", () => {
  it("takes the address of a moved repository for no list and for no posted comment", async () => {
    const { client } = clientFor(request => ({ status: request.method === "GET" ? 301 : 307, json: { message: "Moved Permanently" } }));
    await assert.rejects(() => client.fetchRepoItems(REPO), error => /has moved/.test(githubWords(error)));
    await assert.rejects(() => client.postComment(REPO, 1, "text", {}), error => /has moved/.test(githubWords(error)));
    client.dispose();
  });

  it("reads a renamed repository at its new address, and sends the login nowhere else", async () => {
    let location = "https://api.github.com/repositories/42/issues/1";
    const { client, github } = clientFor(request => (request.path === `${ROOT}/issues/1` ? { status: 301, headers: { location }, json: { message: "Moved Permanently" } } : { json: issue(1) }));
    assert.equal((await client.request(`https://api.github.com${ROOT}/issues/1`, { token: "synthetic-login" })).data.number, 1);
    location = "https://elsewhere.example/issues/1";
    await assert.rejects(() => client.request(`https://api.github.com${ROOT}/issues/1`, { token: "synthetic-login" }), { status: 301 });
    assert.deepEqual([...new Set(github.requests.map(r => new URL(r.url).host))], ["api.github.com"]);
    client.dispose();
  });

  it("takes a page of another server for no list and for no published note", async () => {
    const { client } = clientFor(() => ({ status: 200, text: "<html>Sign in to this network</html>" }));
    await assert.rejects(() => client.fetchRepoItems(REPO), { code: "incomplete" });
    await assert.rejects(() => client.publishIssue(REPO, { title: "a", body: "b" }, {}), { code: "incomplete" });
    client.dispose();
  });

  it("lists what was updated last, and issues also when pull requests come first", async () => {
    const issues = [...Array.from({ length: 60 }, (_, i) => issue(200 + i, { pull_request: {} })), ...Array.from({ length: 35 }, (_, i) => issue(100 + i))];
    const { client, github } = clientFor(request => ({ json: request.path.endsWith("/pulls") ? [pull(1)] : issues }));
    const list = await client.fetchRepoItems(REPO);
    assert.equal(list.issues.length, 30);
    assert.deepEqual(list.more, { pulls: false, issues: true });
    for (const { query } of github.requests) assert.deepEqual([query.sort, query.direction], ["updated", "desc"]);
    client.dispose();
  });

  it("asks again when a kept connection was closed while the computer slept, but never sends a comment twice", async () => {
    const sent = [];
    const client = new GitHubClient({
      requestImpl: (_url, options, respond) => {
        const request = new EventEmitter();
        request.reusedSocket = sent.push({ method: options.method, kept: options.agent !== false }) === 1 || options.method === "POST";
        request.write = request.destroy = () => {};
        request.end = () => setImmediate(() => {
          if (request.reusedSocket) { request.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })); return; }
          const response = new EventEmitter();
          Object.assign(response, { statusCode: 200, headers: {} });
          respond(response);
          response.emit("data", Buffer.from("[]"));
          response.emit("end");
        });
        return request;
      },
    });
    assert.deepEqual((await client.request("https://api.github.com/x")).data, []);
    await assert.rejects(() => client.postComment(REPO, 1, "text", {}), { code: "ECONNRESET" });
    assert.deepEqual(sent, [{ method: "GET", kept: true }, { method: "GET", kept: true }, { method: "POST", kept: false }]);
    client.dispose();
  });

  it("puts each failure into one plain sentence", () => {
    const said = more => githubWords(Object.assign(new Error("raw"), { fromGitHub: true, ...more }));
    assert.match(said({ code: "ENOTFOUND" }), /could not be reached/);
    assert.match(said({ status: 401 }), /gh auth login/);
    assert.match(said({ status: 403, isRate: true }), /Try again later/);
    assert.match(said({ status: 404 }), /private, was deleted/);
    assert.match(said({ status: 422, reason: "Can not approve your own pull request" }), /Can not approve your own pull request/);
    assert.match(said({ status: 502 }), /has a problem/);
    assert.equal(githubWords(new Error("raw")), "");
  });
});

describe("an open issue or pull request", () => {
  it("shows every comment, also the ones after the first hundred", async () => {
    const comments = Array.from({ length: 130 }, (_, i) => ({ id: i + 1, body: `Comment ${i + 1}`, user: { login: "dev" } }));
    const { client } = clientFor(detailAnswers({ "issues/7/comments": request => pageOf(request, comments) }));
    const detail = await client.fetchItemDetail(REPO, 7, "issue");
    assert.equal(detail.comments.length, 130);
    assert.equal(detail.comments.at(-1).body, "Comment 130");
    client.dispose();
  });

  it("shows the checks of the newest commit, with statuses, failures and skipped runs told apart", async () => {
    const commits = Array.from({ length: 120 }, (_, i) => ({ sha: `${i}`.padStart(40, "0"), commit: { message: `Step ${i}` } }));
    const run = (id, conclusion, status = "completed") => ({ id, name: `run ${id}`, status, conclusion });
    const { client, github } = clientFor(detailAnswers({
      "pulls/7/commits": request => pageOf(request, commits),
      [`commits/${SHA}/check-runs`]: () => ({ json: { total_count: 4, check_runs: [run(1, "success"), run(2, "timed_out"), run(3, "skipped"), run(4, null, "in_progress")] } }),
      [`commits/${SHA}/status`]: () => ({ json: { total_count: 1, statuses: [{ context: "deploy", state: "failure" }] } }),
    }));
    const detail = await client.fetchItemDetail(REPO, 7, "pr");
    assert.equal(detail.headSha, SHA);
    assert.equal(detail.commits.length, 120);
    assert.deepEqual(detail.checks.map(c => [c.name, c.status]), [["run 1", "success"], ["run 2", "failure"], ["run 3", "skipped"], ["run 4", "pending"], ["deploy", "failure"]]);
    assert.equal(github.requests.filter(r => /check-runs/.test(r.path) && !r.path.includes(SHA)).length, 0);
    client.dispose();
  });

  it("names the part that could not be read instead of showing it as empty", async () => {
    const { client } = clientFor(detailAnswers({ "pulls/7/files": () => ({ status: 502, text: "<html>Bad Gateway</html>" }) }));
    const detail = await client.fetchItemDetail(REPO, 7, "pr");
    assert.equal(detail.failed.files.status, 502);
    assert.equal(detail.failed.comments, undefined);
    client.dispose();
  });
});

describe("the lists of a connected repository", () => {
  const bound = async (answer, options) => {
    const app = projectsApp(), github = githubStandIn(answer);
    app.put("Site/a.md", "a");
    app.put("Orbit/projects.json", JSON.stringify({ schema: 1, projects: [{ repo: REPO, folder: "Site" }] }));
    return { app, github, plugin: await startProjects(app, { github, ...options }) };
  };
  const lists = request => ({ json: request.path.endsWith("/pulls") ? [pull(1)] : [issue(2)] });

  it("says once more that a login was refused only after asking for a new one", async () => {
    const logins = ["old-login", "new-login"];
    const { github, plugin } = await bound(request => (request.token === "old-login" ? { status: 401, json: { message: "Bad credentials" } } : lists(request)), {
      signIn: async () => ({ token: logins.shift() || "", source: "gh", host: "github.com" }),
    });
    await plugin.refreshRepo(REPO);
    assert.equal(plugin.itemsOf(REPO).pulls.length, 1);
    assert.equal(github.requests.at(-1).token, "new-login");
    plugin.onunload();
  });

  it("keeps a new login when an answer to the old one comes late", async () => {
    const logins = ["old-login", "new-login", "third-login"], late = [];
    const { plugin } = await bound(request => (request.token === "old-login" ? new Promise(resolve => late.push(() => resolve({ status: 401, json: {} }))) : { json: issue(2) }), {
      signIn: async () => ({ token: logins.shift(), source: "gh", host: "github.com" }),
    });
    const first = plugin.fetchCard(`https://github.com/${REPO}/issues/2`), second = plugin.fetchCard(`https://github.com/${REPO}/issues/2`);
    await settle();
    late[0]();
    await first;
    late[1]();
    assert.equal((await second).number, 2);
    assert.equal(plugin.auth.token, "new-login");
    plugin.onunload();
  });

  it("starts without waiting for the login", async () => {
    let answer;
    const app = projectsApp();
    const plugin = await startProjects(app, { signIn: () => new Promise(resolve => { answer = resolve; }) });
    assert.equal(plugin.connected(), false);
    assert.ok(plugin.commands.has("publish-note"));
    answer({ token: "late-login", source: "gh", host: "github.com" });
    await settle();
    assert.equal(plugin.connected(), true);
    plugin.onunload();
  });

  it("keeps the list when a read fails, and an earlier read never replaces a later one", async () => {
    const waiting = [];
    let mode = "hold";
    const { plugin } = await bound(request => {
      if (mode === "fail") return { status: 502, text: "Bad Gateway" };
      if (request.path === "/graphql") return { status: 500, json: {} };
      return new Promise(resolve => waiting.push({ request, resolve }));
    });
    const first = plugin.refreshRepo(REPO);
    await settle();
    const early = waiting.splice(0);
    const second = plugin.refreshRepo(REPO);
    await settle();
    for (const { request, resolve } of waiting.splice(0)) resolve({ json: request.path.endsWith("/pulls") ? [pull(1), pull(2)] : [] });
    await second;
    for (const { resolve } of early) resolve({ json: [] });
    await first;
    assert.deepEqual(plugin.itemsOf(REPO).pulls.map(p => p.number), [1, 2]);
    mode = "fail";
    await assert.rejects(() => plugin.refreshRepo(REPO), { status: 502 });
    assert.equal(plugin.itemsOf(REPO).pulls.length, 2);
    assert.equal(plugin.listState(REPO).error.status, 502);
    plugin.onunload();
  });

  it("shows the saved list of the last session until GitHub answers", async () => {
    const { app, plugin } = await bound(() => { throw Object.assign(new Error("offline"), { code: "ENOTFOUND" }); });
    app.put(".obsidian/plugins/orbit-projects/snapshots/acme_site.json", JSON.stringify({ pulls: [{ kind: "pr", repo: REPO, number: 9, title: "Saved" }], issues: [] }));
    await plugin.showList(REPO);
    assert.equal(plugin.itemsOf(REPO).pulls[0].title, "Saved");
    assert.equal(plugin.listState(REPO).error.code, "ENOTFOUND");
    plugin.onunload();
  });

  it("offers Notify only the rows of folders that are still connected", async () => {
    const { plugin } = await bound(lists);
    const offered = new Map();
    plugin.app.plugins.plugins["orbit-notify"] = { api: { provide: (id, spec) => { offered.set(id, spec); return () => offered.delete(id); } } };
    plugin.registerNotifyProviders();
    await plugin.refreshRepo(REPO);
    const news = () => offered.get("orbit-projects:news").list();
    assert.deepEqual(news().map(row => row.reason), ["Still open", "Still open"]);
    await plugin.bindProject({ repo: REPO, remove: true });
    assert.deepEqual(news(), []);
    await assert.rejects(() => plugin.open({ repo: REPO, number: 1 }), { code: "NOT_FOUND" });
    plugin.onunload();
  });

  it("reads a card from GitHub each time, and says of a deleted issue that it is gone", async () => {
    let title = "First";
    const { plugin } = await bound(request => {
      if (request.path === `${ROOT}/issues/2`) return title ? { json: issue(2, { title }) } : { status: 404, json: { message: "Not Found" } };
      return lists(request);
    });
    await plugin.refreshRepo(REPO);
    title = "Second";
    assert.equal((await plugin.api.fetchCard(`https://github.com/${REPO}/issues/2`)).title, "Second");
    title = "";
    assert.equal(await plugin.api.fetchCard(`https://github.com/${REPO}/issues/2`), null);
    plugin.onunload();
  });

  it("counts a posted comment as posted when only the list cannot be read afterwards", async () => {
    let posted = 0;
    const { plugin } = await bound(request => {
      if (request.method === "POST" && request.path !== "/graphql") { posted++; return { status: 201, json: { id: 1 } }; }
      return { status: 502, text: "Bad Gateway" };
    });
    await plugin.act("comment", { repo: REPO, number: 2 }, { body: "Done" });
    assert.equal(posted, 1);
    plugin.onunload();
  });

  it("approves only the commits that were shown", async () => {
    const { github, plugin } = await bound(request => (request.path === "/graphql" || request.path === `${ROOT}/pulls/7/reviews` ? { json: {} } : { json: pull(7, { head: { sha: SHA } }) }));
    const approve = headSha => plugin.act("review", { repo: REPO, number: 7 }, { event: "APPROVE", body: "", headSha });
    for (const seen of ["b".repeat(40), undefined]) await assert.rejects(() => approve(seen), { code: "CONFLICT" });
    assert.equal(github.writes().length, 0);
    await approve(SHA);
    assert.equal(github.writes()[0].body.commit_id, SHA);
    plugin.onunload();
  });

  it("adds labels and keeps the ones the issue has", async () => {
    const { github, plugin } = await bound(lists);
    await plugin.act("labels", { repo: REPO, number: 2 }, { labels: ["bug"] });
    assert.deepEqual(github.writes().map(r => [r.method, r.path, r.body]), [["POST", `${ROOT}/issues/2/labels`, { labels: ["bug"] }]]);
    plugin.onunload();
  });
});

describe("the login of the GitHub CLI", () => {
  it("is found where Homebrew installs gh, although Obsidian's own path does not hold it", { skip: process.platform === "win32" }, async () => {
    const asked = [];
    const found = await resolveAuth({}, {
      execImpl: (program, _args, _options, done) => {
        asked.push(program);
        if (program === "/opt/homebrew/bin/gh") done(null, "synthetic-login\n");
        else done(Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" }));
      },
    });
    assert.equal(asked[0], "gh");
    assert.equal(found.token, "synthetic-login");
    assert.equal(found.source, "gh");
  });
});
