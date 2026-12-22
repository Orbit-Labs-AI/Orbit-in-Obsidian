import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { createMockApp, installObsidianMock } from "./helpers/mock-env.mjs";
import { createFakeGitHub, issue, pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv, shownRows, click } from "./helpers/view-env.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const safe = require("../../orbit-core/projects/safe-gfm.js");
const entities = require("../../orbit-core/projects/entities.js");
const { createProjectsData, createRepoStates } = require("../../orbit-core/projects/engine.js");
const { suggestBindings, createLinkIndex } = require("../../orbit-core/projects/smart-bind.js");
const { diffBarWidget, reactionsBar } = require("../../orbit-core/projects/widgets.js");
const auth = require("../src/auth.js");
const github = require("../src/github.js");
const actions = require("../src/actions.js");
const bindings = require("../src/bindings.js");

const BASE = "https://api.github.com";
const PLUGIN_DIR = ".obsidian/plugins/orbit-projects";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const jsonRes = (status, body, headers = {}) => ({ status, headers, text: body === null ? "" : JSON.stringify(body) });

function makeData({ repos = {}, viewer = "alice", app = createMockApp(), request = null, now = undefined } = {}) {
  const fake = createFakeGitHub({ viewer, repos });
  const http = request || fake.request;
  app.secretStorage.setSecret(auth.secretKeyFor(viewer), JSON.stringify({ base: BASE, token: `ghp_token_of_${viewer}` }));
  const connection = auth.createConnection(app, { http, ...(now ? { now } : {}) });
  const cur = { source: "token", apiBase: BASE, actor: viewer, expectedActor: "", requireActor: true };
  const data = createProjectsData({ app, connection, session: () => cur, http, pluginDir: PLUGIN_DIR, githubHelpers: github, ...(now ? { now } : {}) });
  return { app, fake, connection, data };
}

test("R2 P0-1, P1-11 & UX-7: safe-gfm terminates on empty headings, adds orbit-projects-html, and renders safe Markdown fallback", () => {
  const env = renderEnv();
  const host = env.doc.createElement("div");
  safe.renderBody(host, {
    body: "## \n#   \n######\n## Heading\n\n> Quoted *em* ~~del~~ [ok](https://example.com) [bad](javascript:alert(1))\n\n1. First\n2. Second\n\n- [x] Done\n- [ ] Todo",
  });
  assert.equal(host.classList.contains("orbit-projects-html"), true);
  assert.equal(host.classList.contains("orbit-ui-markdown"), true);
  assert.equal(host.querySelector("h2")?.textContent, "Heading");
  assert.ok(host.querySelector("blockquote"));
  assert.equal(host.querySelector("em")?.textContent, "em");
  assert.equal(host.querySelector("del")?.textContent, "del");
  const links = host.querySelectorAll("a");
  assert.equal(links.length, 1);
  assert.equal(links[0].getAttribute("href"), "https://example.com/");
  assert.equal(links[0].textContent, "ok");
  assert.ok(host.textContent.includes("bad"));
  assert.ok(host.querySelector("ol"));
  const checks = host.querySelectorAll("input");
  assert.equal(checks.length, 2);
  assert.equal(checks[0].checked, true);
  assert.equal(checks[0].disabled, true);
  assert.equal(checks[1].checked, false);
});

test("R2 P0-3, P1-6, P1-9, UX-1, UX-4 & UX-5: styles.css fixes 9-track PR grid, narrow breakpoints, modal tokens, sticky offsets and thread chevron", () => {
  const css = fs.readFileSync(path.join(HERE, "..", "styles.css"), "utf8");
  assert.match(css, /\.op-rows\s*\{[^}]*--c1:\s*40px[^}]*--c2:\s*32px 64px[^}]*--c4:\s*68px/);
  assert.match(css, /\.op-lp\s*\{\s*--orbit-ui-cols:\s*var\(--m\)\s+108px\s+var\(--c1\)\s+48px\s+var\(--c2\)\s+var\(--c4\)\s+78px/);
  assert.match(css, /@container\s*\(max-width:\s*640px\)\s*\{[^}]*\.op-rows\s+\.op-r\s*>\s*\.op-hm\s*\{\s*display:\s*none;?\s*\}[\s\S]*--c1:\s*;[\s\S]*--c2:\s*;[\s\S]*--c3:\s*;/);
  assert.match(css, /@container\s*\(max-width:\s*420px\)\s*\{[^}]*\.op-rows\s+\.op-r\s*>\s*\.op-hs\s*\{\s*display:\s*none;?\s*\}[\s\S]*--c4:\s*;[\s\S]*--c5:\s*;/);
  assert.match(css, /\.op-ac\s*\{[^}]*padding-inline/);
  assert.match(css, /\.op-health,\s*\.op-side,\s*\.op-ac\s*\{\s*background:\s*var\(--orbit-ui-well\)/);
  assert.match(css, /\.op-rev\s*\{\s*opacity:\s*0;[^}]*transition:\s*opacity\s+var\(--orbit-ui-fast\)/);
  assert.match(css, /\.op-ibar\s*\{[^}]*z-index:\s*4/);
  assert.match(css, /:is\(\.mod-left-split,\s*\.mod-right-split\)\s*\.op-ibar\s*\{\s*background:\s*var\(--background-secondary\)/);
  assert.match(css, /\.orbit-projects-files-section\s+\.orbit-ui-diff-file-head\s*\{\s*top:\s*37px/);
  assert.match(css, /\.op-health,\s*\.op-th-h\s*\{\s*cursor:\s*pointer/);
  assert.match(css, /\.op-th-h::before\s*\{/);
});

test("R2 P0-4: toggleReaction uses GraphQL addReaction/removeReaction with nodeId and REST rest-token fallback without raw GraphQL enum", async () => {
  const calls = [];
  const gh = {
    async graphql(query, variables) {
      calls.push({ kind: "gql", query, variables });
      return { data: { addReaction: { reaction: { content: variables.c } }, removeReaction: { reaction: { content: variables.c } } } };
    },
    async addReaction(repo, number, rest) {
      calls.push({ kind: "rest", repo, number, rest });
      return { id: 1 };
    },
  };
  const plugin = {
    data: { client: async () => gh, loadExtras: async () => null },
  };
  const project = { id: "p1", repo: "o/r" };
  await actions.toggleReaction(plugin, { project, number: 5, content: "THUMBS_UP", rest: "+1", reacted: false, nodeId: "PR_node_1" });
  assert.equal(calls[0].kind, "gql");
  assert.match(calls[0].query, /addReaction/);
  assert.deepEqual(calls[0].variables, { id: "PR_node_1", c: "THUMBS_UP" });

  await actions.toggleReaction(plugin, { project, number: 5, content: "THUMBS_UP", rest: "+1", reacted: true, nodeId: "PR_node_1" });
  assert.equal(calls[1].kind, "gql");
  assert.match(calls[1].query, /removeReaction/);

  await actions.toggleReaction(plugin, { project, number: 5, content: "THUMBS_UP", rest: "+1", reacted: false, nodeId: "" });
  assert.equal(calls[2].kind, "rest");
  assert.equal(calls[2].rest, "+1");
});

test("R2 P0-5: multi-page list refresh preserves page 2+ and updates ETags when page 1 returns 200 with same IDs", async () => {
  let rev = 1;
  const pulls = Array.from({ length: 140 }, (_, i) => pullRequest("o/r", 300 - i));
  const condHits = [];
  const { data } = makeData({
    repos: { "o/r": { pulls } },
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      const pg = Number(u.searchParams.get("page") || "1");
      const etag = `W/"p${pg}-v${rev}"`;
      if (req.headers?.["If-None-Match"] === etag) {
        condHits.push(`${pg}:304`);
        return jsonRes(304, null, { etag });
      }
      const slice = pg === 1 ? pulls.slice(0, 100) : pulls.slice(100);
      const link = pg === 1
        ? `<${BASE}/repos/o/r/pulls?state=open&per_page=100&page=2>; rel="next", <${BASE}/repos/o/r/pulls?state=open&per_page=100&page=2>; rel="last"`
        : "";
      return jsonRes(200, slice, { etag, ...(link ? { link } : {}) });
    },
  });
  const first = await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  assert.equal(first.items.length, 140);

  rev = 2;
  const second = await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  assert.equal(second.items.length, 140);
  assert.equal(second.complete, true);

  const third = await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  assert.equal(third.items.length, 140);
  assert.deepEqual(condHits, ["1:304", "1:304", "1:304", "2:304"], "each changed result verifies page one; an unchanged result reuses both pages");
  await data.dispose();
});

test("R2 P1-1 & P1-4: fetchPages defers ETag commit until pagination finishes and failed sections transition to error", async () => {
  let page2Fails = true;
  const seenPage1IfNoneMatch = [];
  const { data } = makeData({
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      if (u.pathname === "/repos/o/r/issues/7") return jsonRes(200, issue("o/r", 7), { etag: 'W/"i7"' });
      if (u.pathname === "/repos/o/r/issues/7/comments") {
        const pg = Number(u.searchParams.get("page") || "1");
        if (pg === 1) {
          seenPage1IfNoneMatch.push(req.headers?.["If-None-Match"] || "");
          return jsonRes(
            200,
            [{ id: 1, body: "c1", user: { login: "alice" }, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z" }],
            { etag: 'W/"c1-v2"', link: `<${BASE}/repos/o/r/issues/7/comments?per_page=100&page=2>; rel="next"` }
          );
        }
        if (page2Fails) return jsonRes(500, { message: "boom" });
        return jsonRes(
          200,
          [{ id: 2, body: "c2", user: { login: "bob" }, created_at: "2026-11-01T01:00:00Z", updated_at: "2026-11-01T01:00:00Z" }],
          { etag: 'W/"c2-v2"' }
        );
      }
      return jsonRes(404, {});
    },
  });
  await data.loadDetail({ repo: "o/r", number: 7, kind: "issue" });
  assert.equal(data.detail({ repo: "o/r", number: 7 }).sections.comments, "error");
  page2Fails = false;
  await data.loadDetail({ repo: "o/r", number: 7, kind: "issue" });
  assert.deepEqual(seenPage1IfNoneMatch, ["", "", 'W/"c1-v2"'], "only the completed run can recheck page one with its validator");
  assert.equal(data.detail({ repo: "o/r", number: 7 }).sections.comments, "ready");
  assert.equal(data.detail({ repo: "o/r", number: 7 }).timeline.length, 2);
  await data.dispose();
});

test("R2 P1-2 & P1-3: unknown-kind PR detail loads reviews and checks, and partial-304 checks preserves 304 statuses", async () => {
  let checkRunRev = 1;
  const sha = "a".repeat(40);
  const pr = pullRequest("o/r", 12);
  pr.head.sha = sha;
  const { data } = makeData({
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      if (u.pathname === "/repos/o/r/issues/12") return jsonRes(200, { ...issue("o/r", 12), pull_request: { url: `${BASE}/repos/o/r/pulls/12` } });
      if (u.pathname === "/repos/o/r/pulls/12") return jsonRes(200, pr);
      if (u.pathname === "/repos/o/r/issues/12/comments") return jsonRes(200, []);
      if (u.pathname === "/repos/o/r/pulls/12/reviews") {
        return jsonRes(200, [{ id: 10, state: "APPROVED", body: "LGTM", user: { login: "bob" }, submitted_at: "2026-11-02T00:00:00Z" }]);
      }
      if (u.pathname === `/repos/o/r/commits/${sha}/check-runs`) {
        const etag = `W/"cr-${checkRunRev}"`;
        if (req.headers?.["If-None-Match"] === etag) return jsonRes(304, null, { etag });
        return jsonRes(200, { check_runs: [{ id: 99, name: "ci", status: "completed", conclusion: "success" }] }, { etag });
      }
      if (u.pathname === `/repos/o/r/commits/${sha}/status`) {
        const etag = 'W/"st-1"';
        if (req.headers?.["If-None-Match"] === etag) return jsonRes(304, null, { etag });
        return jsonRes(200, { statuses: [{ id: 1, context: "deploy", state: "success" }] }, { etag });
      }
      return jsonRes(404, {});
    },
  });
  const d1 = await data.loadDetail({ repo: "o/r", number: 12 });
  assert.equal(d1.entity.kind, "pull");
  assert.equal(d1.sections.reviews, "ready");
  assert.equal(d1.sections.checks, "ready");
  assert.equal(d1.checks.runs.length, 2);

  checkRunRev = 2;
  const d2 = await data.loadDetail({ repo: "o/r", number: 12 });
  assert.equal(d2.checks.runs.length, 2);
  assert.ok(d2.checks.runs.some(r => String(r.id).startsWith("status:")));
  await data.dispose();
});

test("R2 P1-7, P1-10 & #144 O(1): smart-bind filters forbidden folders, normalizes Windows paths, does O(1) warm notesFor and forgets subtrees", async () => {
  const app = createMockApp({
    files: {
      "Archive/orbit/note.md": "https://github.com/o/orbit/issues/1",
      "私有/orbit/note.md": "https://github.com/o/orbit/issues/1",
      "Tools/orbit/note.md": "https://github.com/o/orbit/issues/1",
      "Products/Orbit-Alias/spec.md": "See https://github.com/o/orbit/pull/42",
      "Products/Orbit-Alias/sub/deep.md": "Also https://github.com/o/orbit/pull/42",
      "Products/---/empty.md": "x",
      "Products/OldRepo/a.md": "x",
      "Tools/workspace.json": JSON.stringify({
        organization: "o",
        default_repositories: ["orbit", "OldRepo"],
        excluded_repositories: "not-an-array",
        inactive_repositories: ["OldRepo"],
        local_directory_aliases: { orbit: ["Orbit-Alias"] },
      }),
    },
  });
  app.vault.getAllLoadedFiles = () => [
    { path: "Archive/orbit", name: "orbit", children: [] },
    { path: "私有/orbit", name: "orbit", children: [] },
    { path: "Tools/orbit", name: "orbit", children: [] },
    { path: "Products/Orbit-Alias", name: "Orbit-Alias", children: [] },
    { path: "Products/---", name: "---", children: [] },
    { path: "Products/OldRepo", name: "OldRepo", children: [] },
  ];
  const suggestions = await suggestBindings({
    app,
    workspaceFile: "Tools/workspace.json",
    remoteRepos: ["o/---"],
    forbidden: ["Archive", "Collaboration", "Tools", "私有"],
  });
  assert.deepEqual(suggestions.map(s => [s.folder, s.repo]), [["Products/Orbit-Alias", "o/orbit"]]);

  const map = { p1: { id: "p1", name: "Orbit", folder: "Products/Orbit-Alias", repo: "o/orbit" } };
  assert.equal(bindings.projectOf(map, "Products\\Orbit-Alias\\spec.md")?.id, "p1");
  assert.equal(bindings.projectOf(map, "/Products/Orbit-Alias/spec.md")?.id, "p1");
  const renamed = bindings.renameFolder(map, "products\\orbit-alias", "Products/OrbitNew");
  assert.equal(renamed?.p1?.folder, "Products/OrbitNew");

  let walkCount = 0;
  let clock = 1000;
  const origGetFile = app.vault.getAbstractFileByPath.bind(app.vault);
  app.vault.getAbstractFileByPath = p => {
    walkCount++;
    return origGetFile(p);
  };
  const idx = createLinkIndex({ app, now: () => clock, scanTtlMs: 5000 });
  const r1 = await idx.notesFor("Products/Orbit-Alias", "o/orbit", 42);
  assert.equal(r1.length, 2);
  assert.equal(walkCount, 1);

  clock += 500;
  const r2 = await idx.notesFor("Products/Orbit-Alias", "o/orbit", 42);
  assert.equal(r2.length, 2);
  assert.equal(walkCount, 1);

  idx.forget("Products/Orbit-Alias/sub");
  const r3 = await idx.notesFor("Products/Orbit-Alias", "o/orbit", 42);
  assert.equal(r3.length, 2);
  assert.equal(walkCount, 2);
});

test("R2 P1-8: actions strip @ in request-review, distinguish missing label vs user, validate GraphQL resolveThread, and a merge conflict explains the changed head locally", async () => {
  const err409 = github.createClient({
    apiBase: BASE,
    token: "ghp_1234567890",
    request: async () => jsonRes(409, { message: "Head branch was modified. Review and try the merge again." }),
  });
  await assert.rejects(() => err409.mergePull("o/r", 1, { method: "squash", sha: "a".repeat(40) }), e => {
    assert.equal(e.status, 409);
    assert.equal(e.message, require("../../orbit-core/runtime/i18n").t("Head branch was modified. Review and try the merge again."));
    return true;
  });

  const gqlCalls = [];
  const makePlugin = gh => ({
    githubLogin: () => "alice",
    sessionKey: () => "session",
    confirmGitHub: async () => true,
    afterOwnAction: () => {},
    data: {
      item: () => ({ kind: "pull" }),
      client: async () => gh,
      invalidateItem: () => {},
      loadDetail: async () => null,
      loadExtras: async () => null,
    },
  });

  const ghOk = {
    async graphql(query, variables) {
      gqlCalls.push({ query, variables });
      if (query.includes("issueOrPullRequest")) {
        return {
          data: {
            viewer: { id: "U_alice", login: "Alice" },
            u0: variables.u0 === "bob" ? { id: "U_bob" } : null,
            u1: variables.u1 === "carol" ? { id: "U_carol" } : null,
            repository: {
              issueOrPullRequest: { __typename: "PullRequest", id: "PR_9", isDraft: false },
              label: null,
            },
          },
        };
      }
      if (query.includes("requestReviews")) return { data: { requestReviews: { clientMutationId: "1" } } };
      return { data: { resolveReviewThread: null }, errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] };
    },
  };
  await actions.runAction(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, action: "request-review", logins: ["@bob", "carol"], confirmed: true });
  assert.equal(gqlCalls[0].variables.u0, "bob");
  assert.equal(gqlCalls[0].variables.u1, "carol");

  await assert.rejects(
    () => actions.runAction(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, action: "request-review", logins: ["@ghost"], confirmed: true }),
    /GitHub user not found|未找到该 GitHub 用户/
  );
  await assert.rejects(
    () => actions.runAction(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, action: "add-label", label: "missing", confirmed: true }),
    /Label not found|未找到该标签/
  );
  await assert.rejects(
    () => actions.resolveThread(makePlugin(ghOk), { project: { repo: "o/r" }, number: 9, threadId: "PRRT_1", resolved: false }),
    e => e.code === "rate" && e.status === 429
  );
});

test("R2 P2-1, P2-2 & P2-7: issueOrPullRequest extras, >50 pullStates chunking, reopen clears closedAt, GraphQL RATE_LIMITED, and stale commit validator GC", async () => {
  const q = entities.pullThreadsQuery("o/r", 5);
  assert.match(q.query, /issueOrPullRequest/);
  const parsed = entities.parsePullExtras({
    repository: {
      issueOrPullRequest: {
        id: "I_5",
        reactionGroups: [{ content: "THUMBS_UP", viewerHasReacted: true, reactors: { totalCount: 3 } }],
      },
    },
  });
  assert.equal(parsed.nodeId, "I_5");
  assert.equal(parsed.reactions[0].count, 3);

  const pulls = Array.from({ length: 65 }, (_, i) => pullRequest("o/r", i + 1));
  let gqlBatches = 0;
  let rateFail = false;
  const { data } = makeData({
    repos: { "o/r": { pulls } },
    request: async req => {
      const u = new URL(req.url);
      if (u.pathname === "/user") return jsonRes(200, { login: "alice" });
      if (u.pathname === "/repos/o/r/pulls") return jsonRes(200, pulls);
      if (u.pathname === "/graphql") {
        gqlBatches++;
        if (rateFail) return jsonRes(200, { data: { repository: null }, errors: [{ type: "RATE_LIMITED", message: "slow down" }] });
        const body = JSON.parse(req.body);
        const repoObj = {};
        for (const m of body.query.matchAll(/p(\d+):\s*pullRequest\(number:\s*(\d+)\)/g)) {
          repoObj[`p${m[1]}`] = {
            number: Number(m[2]),
            state: "OPEN",
            isDraft: false,
            updatedAt: "2026-11-05T00:00:00Z",
            mergedAt: null,
            closedAt: null,
            mergeable: "MERGEABLE",
            additions: 5,
            deletions: 1,
            changedFiles: 1,
            comments: { totalCount: 0 },
            reviewRequests: { nodes: [] },
            latestOpinionatedReviews: { nodes: [] },
            commits: { nodes: [] },
          };
        }
        return jsonRes(200, { data: { repository: repoObj } });
      }
      return jsonRes(404, {});
    },
  });
  await data.loadList({ repo: "o/r", kind: "pulls", state: "open" });
  const res = await data.pullStates({ repo: "o/r", numbers: pulls.map(p => p.number) });
  assert.equal(gqlBatches, 2);
  assert.equal(res.size, 65);
  assert.equal(data.item({ repo: "o/r", number: 1 }).closedAt, null);

  rateFail = true;
  await assert.rejects(() => data.pullStates({ repo: "o/r", numbers: [1] }), e => e.code === "rate" && e.status === 429);
  await data.dispose();

  const sha1 = "1".repeat(40);
  const sha2 = "2".repeat(40);
  let curSha = sha1;
  const saved = [];
  const ghRepo = {
    repoPath: r => `/repos/${r}`,
    url: (p, qs) => `${BASE}${p}${qs ? `?${new URLSearchParams(qs)}` : ""}`,
    async conditional(u) {
      if (u.endsWith("/repos/o/r")) return { status: 200, etag: 'W/"repo"', body: { default_branch: "main", private: true, pushed_at: "2026-11-01T00:00:00Z" } };
      if (u.includes("/branches/main")) return { status: 200, etag: `W/"br-${curSha}"`, body: { commit: { sha: curSha, commit: { committer: { date: "2026-11-01T00:00:00Z" } } } } };
      if (u.includes("/check-runs")) return { status: 200, etag: `W/"cr-${curSha}"`, body: { check_runs: [] } };
      return { status: 200, etag: `W/"st-${curSha}"`, body: { statuses: [] } };
    },
  };
  const appRepo = createMockApp();
  appRepo.saveLocalStorage = (k, v) => { saved.push([k, v]); };
  const store = createRepoStates({
    plugin: {
      app: appRepo,
      data: { account: () => "alice@api.github.com", status: () => ({ offline: false, rate: { core: { remaining: 5000 } } }), client: async () => ghRepo },
      changed: () => {},
    },
  });
  await store.load("o/r");
  curSha = sha2;
  await store.load("o/r");
  store.dispose();
  const rawSaved = saved.at(-1)[1];
  const last = (typeof rawSaved === "string" ? JSON.parse(rawSaved) : rawSaved).model.validators;
  assert.ok(!Object.keys(last).some(k => k.includes(sha1)));
  assert.ok(Object.keys(last).some(k => k.includes(sha2)));
});

test("R2 P1-5, UX-6, P1-11, P2-3, UX-2, UX-3 & UX-5: view shortcuts, pre copy selection guard, offline more disable, diff bar & overflow chips", async () => {
  const env = renderEnv();
  const host = env.doc.createElement("div");
  assert.equal(diffBarWidget(host, { additions: 0, deletions: 0 }), null);
  assert.equal(host.children.length, 0);
  const bar = diffBarWidget(host, { additions: 10, deletions: 0 });
  assert.ok(bar);
  assert.equal(bar.querySelectorAll(".op-dadd").length, 1);
  assert.equal(bar.querySelectorAll(".op-ddel").length, 0);

  const wrap = env.doc.createElement("div");
  wrap.className = "op-wrap";
  reactionsBar(wrap, [{ content: "THUMBS_UP", rest: "+1", emoji: "👍", count: 2, reacted: false }]);
  assert.equal(wrap.querySelectorAll(".op-wrap").length, 0);

  const pr = pullRequest("o/r", 3, {
    author: "bob",
    requested: ["alice"],
    labels: ["bug", "ui", "ux", "perf", "docs"],
  });
  pr.body = "```js\nconst x = 1;\n```";
  pr.body_html = "";
  pr.assignees = ["alice", "carol", "dave", "erin"].map(login => ({ login }));
  const h = await createViewEnv({ repos: { "o/r": { pulls: [pr] } } });
  try {
    assert.equal(h.view.tabs.el.classList.contains("mod-collapse"), true, "RC-7: tabs enable mod-collapse for narrow viewports");
    assert.equal(h.view.switcher.el.classList.contains("mod-flush"), true, "RC-7: switcher is flush");
    assert.equal(h.view.headerEl.querySelector('[data-action="new-pull"]')?.dataset.fold, "2", "RC-7: primary action folds at narrow width so tabs never collide with search");
    const row = shownRows(h.view)[0];
    assert.ok(row.textContent.includes("+2"), "shows +2 label overflow chip");
    assert.equal(row.querySelector(".orbit-ui-avatars-more")?.textContent, "+2", "shows +2 avatar overflow");

    h.view.openItem(3);
    await h.settle();
    const copied = [];
    h.view.copyText = async (txt, msg) => { copied.push([txt, msg]); return true; };
    const pre = h.env.doc.createElement("pre");
    pre.textContent = "const x = 1;";
    h.view.item.bodyEl.appendChild(pre);
    h.env.win.getSelection = () => ({ toString: () => "selected text" });
    click(h.env, pre);
    assert.equal(copied.length, 0);
    h.env.win.getSelection = () => ({ toString: () => "" });
    click(h.env, pre);
    assert.equal(copied.length, 1);
    assert.equal(copied[0][0], "const x = 1;");

    const ta = h.view.bodyEl.querySelector("textarea");
    const altTyping = h.env.event("keydown", { key: "ArrowLeft", altKey: true });
    ta.dispatchEvent(altTyping);
    assert.equal(h.view.mode(), "item");

    const altOutside = h.env.event("keydown", { key: "ArrowLeft", altKey: true });
    h.view.contentEl.dispatchEvent(altOutside);
    await h.settle();
    assert.equal(h.view.mode(), "list");

    h.view.openItem(3);
    await h.settle();
    let releasePost;
    let postCalls = 0;
    h.plugin.postToGitHub = () => {
      postCalls++;
      return new Promise(r => { releasePost = r; });
    };
    const p1 = h.view.item.post("approve", "");
    const p2 = h.view.item.post("approve", "");
    assert.equal(postCalls, 1);
    assert.equal(await p2, false);
    releasePost();
    assert.equal(await p1, true);

    h.plugin.data.setOnline(false);
    await h.settle();
    assert.equal(h.view.bodyEl.querySelector('[data-action="comment"]')?.disabled, true);
    assert.equal(h.view.bodyEl.querySelector('[data-action="more"]')?.disabled, true);
  } finally {
    await h.close();
  }

  const hConn = await createViewEnv({ repos: { "o/r": { pulls: [pr] } }, connected: false });
  try {
    assert.equal(hConn.view.mode(), "connect");
    const e2 = hConn.env.event("keydown", { key: "2" });
    hConn.view.contentEl.dispatchEvent(e2);
    assert.equal(hConn.view.view.tab, "pulls");
  } finally {
    await hConn.close();
  }
});
