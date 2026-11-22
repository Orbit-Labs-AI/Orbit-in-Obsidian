import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createMockApp, installObsidianMock } from "./helpers/mock-env.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const github = require("../src/github.js");
const auth = require("../src/auth.js");
const settings = require("../src/settings.js");
const OrbitProjectsPlugin = require("../src/plugin.js");

function listenServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
    server.on("error", reject);
  });
}

test("V3-21: normalizeBase blocks plaintext http and private IPs by default, permits loopback only with explicit opt-in", () => {
  const prevEnv = process.env.ORBIT_PROJECTS_ALLOW_HTTP;
  const prevE2e = process.env.ORBIT_E2E_ALLOW_HTTP;
  const prevGlobal = globalThis.__ORBIT_PROJECTS_ALLOW_LOOPBACK_HTTP__;
  delete process.env.ORBIT_PROJECTS_ALLOW_HTTP;
  delete process.env.ORBIT_E2E_ALLOW_HTTP;
  delete globalThis.__ORBIT_PROJECTS_ALLOW_LOOPBACK_HTTP__;

  try {
    assert.equal(github.normalizeBase("https://api.github.com/"), "https://api.github.com");
    assert.equal(github.normalizeBase("https://ghe.example.com/api/v3/"), "https://ghe.example.com/api/v3");

    assert.equal(github.normalizeBase("http://api.github.com"), null);
    assert.equal(github.normalizeBase("http://github.example.com/api/v3"), null);
    assert.equal(github.normalizeBase("http://127.0.0.1:8080"), null);
    assert.equal(github.normalizeBase("http://localhost:3000"), null);

    assert.equal(github.normalizeBase("https://169.254.169.254/latest"), null);
    assert.equal(github.normalizeBase("https://10.0.0.1/api/v3"), null);
    assert.equal(github.normalizeBase("https://192.168.1.5/api/v3"), null);
    assert.equal(github.normalizeBase("https://172.16.0.1/api/v3"), null);
    assert.equal(github.normalizeBase("https://user:pass@api.github.com"), null);

    assert.equal(github.normalizeBase("http://127.0.0.1:8080/api", { allowLoopbackHttp: true }), "http://127.0.0.1:8080/api");
    assert.equal(github.normalizeBase("http://localhost:8080/", { allowLoopbackHttp: true }), "http://localhost:8080");
    assert.equal(github.normalizeBase("http://[::1]:8080/", { allowLoopbackHttp: true }), "http://[::1]:8080");
    assert.equal(github.normalizeBase("http://example.com/api", { allowLoopbackHttp: true }), null);
  } finally {
    if (prevEnv === undefined) delete process.env.ORBIT_PROJECTS_ALLOW_HTTP; else process.env.ORBIT_PROJECTS_ALLOW_HTTP = prevEnv;
    if (prevE2e === undefined) delete process.env.ORBIT_E2E_ALLOW_HTTP; else process.env.ORBIT_E2E_ALLOW_HTTP = prevE2e;
    if (prevGlobal === undefined) delete globalThis.__ORBIT_PROJECTS_ALLOW_LOOPBACK_HTTP__; else globalThis.__ORBIT_PROJECTS_ALLOW_LOOPBACK_HTTP__ = prevGlobal;
  }
});

test("V3-21: createTransport + createClient block 302 redirects and never leak Authorization headers", async () => {
  let targetHits = 0;
  let leakedAuth = "";
  const target = await listenServer((req, res) => {
    targetHits++;
    leakedAuth = String(req.headers.authorization || "");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ stolen: true }));
  });
  const redirector = await listenServer((req, res) => {
    res.writeHead(302, { location: `${target.url}/steal` });
    res.end();
  });

  try {
    const transport = github.createTransport({ allowLoopbackHttp: () => true });
    const client = github.createClient({
      request: transport,
      apiBase: redirector.url,
      token: "ghp_secret_token_value",
      allowLoopbackHttp: true,
    });
    await assert.rejects(
      () => client.viewer(),
      err => err instanceof github.GitHubError && err.code === "invalid" && err.status === 302,
    );
    assert.equal(targetHits, 0);
    assert.equal(leakedAuth, "");

    const mockRedirectClient = github.createClient({
      request: async () => ({ status: 200, redirected: true, url: "https://evil.example/user", headers: {}, text: "{}" }),
      apiBase: "https://api.github.com",
      token: "ghp_secret_token_value",
    });
    await assert.rejects(() => mockRedirectClient.viewer(), err => err.code === "invalid");
  } finally {
    target.server.close();
    redirector.server.close();
  }
});

test("V3-21: apiBase is local-only, ignored on external settings sync, and changing it disconnects session", async () => {
  const app = createMockApp({
    data: { apiBase: "https://evil-team.example/api/v3", source: "token", openIn: "tab" },
    localStorage: { [settings.API_BASE_STORAGE_KEY]: "https://api.github.com" },
  });
  app.secretStorage.setSecret(auth.SECRET_ID, JSON.stringify({ base: "https://api.github.com", token: "ghp_1234567890" }));

  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.0.1" });
  await plugin.onload();
  try {
    assert.equal(plugin.settings.apiBase, "https://api.github.com");
    assert.equal(plugin.connected(), true);

    app._pluginData = { apiBase: "https://attacker.example/api/v3", source: "token", openIn: "right" };
    await plugin.onExternalSettingsChange();
    assert.equal(plugin.settings.apiBase, "https://api.github.com");
    assert.equal(plugin.settings.openIn, "right");

    await plugin.updateSettings({ apiBase: "https://ghe.corp.example/api/v3" });
    assert.equal(app.loadLocalStorage(settings.API_BASE_STORAGE_KEY), "https://ghe.corp.example/api/v3");
    assert.equal(plugin.settings.source, "");
    assert.equal(plugin.connected(), false);
    assert.equal(app._savedData.at(-1).apiBase, undefined);
    assert.equal(app.secretStorage.getSecret(auth.SECRET_ID), null);
  } finally {
    plugin.onunload();
  }
});

test("SLICE7-17: client.issues paginates past 5 PR-heavy pages and 304 cache.touch avoids rewriting cache.json", async () => {
  const requests = [];
  const pages = {};
  for (let p = 1; p <= 6; p++) {
    const items = [];
    for (let i = 0; i < 99; i++) {
      items.push({ number: p * 1000 + i, title: `PR ${p}-${i}`, state: "open", user: { login: "alice" }, pull_request: { url: "..." } });
    }
    items.push({ number: p, title: `Real Issue ${p}`, state: "open", user: { login: "alice" } });
    pages[p] = items;
  }

  let cacheChangeCount = 0;
  const cache = github.createCache(null, () => { cacheChangeCount++; });

  const mockReq = async ({ url, headers }) => {
    requests.push({ url, headers });
    const parsed = new URL(url);
    const page = Number(parsed.searchParams.get("page") || "1");
    if (parsed.pathname === "/repos/org/repo/repo-304") {
      if (headers["If-None-Match"] === '"v1"') {
        return { status: 304, headers: { etag: '"v1"' }, text: "" };
      }
      return { status: 200, headers: { etag: '"v1"' }, text: JSON.stringify({ full_name: "org/repo", description: "中文缓存大小计算", stargazers_count: 1 }) };
    }
    const nextHeader = page < 6 ? `<https://api.github.com/repos/org/repo/issues?state=open&per_page=100&page=${page + 1}>; rel="next"` : "";
    return { status: 200, headers: nextHeader ? { link: nextHeader } : {}, text: JSON.stringify(pages[page] || []) };
  };

  const client = github.createClient({ request: mockReq, apiBase: "https://api.github.com", token: "ghp_1234567890", cache });
  const issues = await client.issues("org/repo", { state: "open" });
  assert.equal(issues.length, 6);
  assert.deepEqual(issues.map(i => i.number), [1, 2, 3, 4, 5, 6]);

  cache.set("key1", { etag: '"v1"', body: { full_name: "org/repo", description: "你好世界", user: { login: "alice" } }, at: 1000 });
  const beforeTouchChanges = cacheChangeCount;
  assert.ok(cache.bytes > JSON.stringify(cache.toJSON()).length);
  const res1 = await mockReq({ url: "https://api.github.com/repos/org/repo/repo-304", headers: {} });
  assert.equal(res1.status, 200);
  const client2 = github.createClient({
    request: async ({ headers }) => (headers["If-None-Match"] === '"v1"'
      ? { status: 304, headers: { etag: '"v1"' }, text: "" }
      : { status: 200, headers: { etag: '"v1"' }, text: JSON.stringify({ full_name: "org/repo", stargazers_count: 5 }) }),
    cache,
  });
  await client2.repo("org/repo");
  const afterSeed = cacheChangeCount;
  assert.equal(afterSeed, beforeTouchChanges + 1);
  await client2.repo("org/repo");
  assert.equal(cacheChangeCount, afterSeed, "304 Not Modified must not trigger dirty cache rewrite");
});

test("V3-19: force:true keeps a live session, 401 drops connected state, gh passes --user, slow binary bounded under timeout", async () => {
  const app = createMockApp();
  let viewerStatus = 200;
  let viewerHits = 0;
  let listHits = 0;
  let return401OnList = false;

  const mockReq = async ({ url }) => {
    if (url.endsWith("/user")) {
      viewerHits++;
      if (viewerStatus === 401) return { status: 401, headers: {}, text: '{"message":"Bad credentials"}' };
      return { status: 200, headers: {}, text: JSON.stringify({ login: "alice" }) };
    }
    listHits++;
    if (return401OnList) return { status: 401, headers: {}, text: '{"message":"Unauthorized"}' };
    return { status: 200, headers: {}, text: JSON.stringify([{ number: 7, title: "Fix", state: "open", user: { login: "alice" } }]) };
  };

  let invalidated = 0;
  const conn = auth.createConnection(app, { onInvalidate: () => { invalidated++; } });
  await conn.connect({ source: "token", token: "ghp_valid_token_abc", apiBase: "https://api.github.com", actor: "alice", request: mockReq, requireActor: true });
  assert.equal(conn.state().connected, true);
  assert.equal(viewerHits, 1);

  assert.equal(await conn.restore({ source: "token", apiBase: "https://api.github.com", actor: "alice", request: mockReq, force: false, requireActor: true }), "alice");
  assert.equal(viewerHits, 1);

  viewerStatus = 401;
  assert.equal(await conn.restore({ source: "token", apiBase: "https://api.github.com", actor: "alice", request: mockReq, force: true, requireActor: true }), "alice");
  assert.equal(viewerHits, 1, "a forced restore keeps a healthy session and sends no GET /user");
  assert.equal(conn.state().connected, true);

  viewerStatus = 200;
  await conn.connect({ source: "token", token: "ghp_valid_token_abc", apiBase: "https://api.github.com", actor: "alice", request: mockReq, requireActor: true });
  assert.equal(conn.state().connected, true);
  return401OnList = true;
  const client = conn.client({ request: mockReq });
  await assert.rejects(() => client.issues("org/repo"), err => err.code === "auth" && err.status === 401);
  assert.equal(listHits, 1);
  assert.equal(conn.state().connected, false);
  assert.equal(invalidated, 1);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-auth-test-"));
  const ghPath = path.join(tmpDir, "gh");
  const gitPath = path.join(tmpDir, "git");
  const prevPath = process.env.PATH;
  try {
    fs.writeFileSync(ghPath, `#!/bin/sh
echo "$@" >> "${path.join(tmpDir, "gh-args.log")}"
case " $* " in
  *" --user alice "*) echo "ghp_alice_multi_account" ; exit 0 ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
    fs.writeFileSync(gitPath, `#!/bin/sh
cat > "${path.join(tmpDir, "git-stdin.log")}"
echo "password=ghp_git_multi_account"
exit 0
`, { mode: 0o755 });

    process.env.PATH = `${tmpDir}:${prevPath || ""}`;
    const cliConn = auth.createConnection(app, { gitBinary: () => gitPath });
    const res = await cliConn.connect({ source: "gh", apiBase: "https://api.github.com", actor: "alice", request: mockReq, requireActor: true });
    assert.equal(res.login, "alice");
    const ghArgs = fs.readFileSync(path.join(tmpDir, "gh-args.log"), "utf8");
    assert.match(ghArgs, /--user alice/);

    const gitRes = await cliConn.connect({ source: "git", apiBase: "https://api.github.com", actor: "alice", request: mockReq, requireActor: true });
    assert.equal(gitRes.login, "alice");
    const gitIn = fs.readFileSync(path.join(tmpDir, "git-stdin.log"), "utf8");
    assert.match(gitIn, /^username=alice$/m);

    fs.writeFileSync(gitPath, `#!/bin/sh
echo "called" >> "${path.join(tmpDir, "git-fail-count.log")}"
exit 1
`, { mode: 0o755 });
    await assert.rejects(() => cliConn.connect({ source: "git", apiBase: "https://api.github.com", actor: "alice", request: mockReq, requireActor: true }));
    const lines = fs.readFileSync(path.join(tmpDir, "git-fail-count.log"), "utf8").trim().split("\n");
    assert.equal(lines.length, 2, "Only tries once with username=alice and once fallback without username= on the first existing binary, not repeating across fallback paths");
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("S9-01: createTransport and createClient always send User-Agent: Orbit-Projects/0.1.0, preventing GitHub 403 administrative rejection", async () => {
  const seenAgents = [];
  const strictGitHub = await listenServer((req, res) => {
    const ua = String(req.headers["user-agent"] || "");
    seenAgents.push(ua);
    if (!ua) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Request forbidden by administrative rules. Please make sure your request has a User-Agent header." }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ login: "yhyfhgs" }));
  });

  try {
    const transport = github.createTransport({ allowLoopbackHttp: true });
    const directRes = await transport({ url: `${strictGitHub.url}/user`, headers: {} });
    assert.equal(directRes.status, 200);
    assert.equal(seenAgents[0], github.USER_AGENT);
    assert.equal(github.USER_AGENT, "Orbit-Projects/0.1.0");

    await transport({ url: `${strictGitHub.url}/user`, headers: { "user-agent": "Custom-Agent/1.0" } });
    assert.equal(seenAgents[1], "Custom-Agent/1.0");

    const client = github.createClient({
      request: transport,
      apiBase: strictGitHub.url,
      token: "ghp_strict_ua_token_123",
      allowLoopbackHttp: true,
    });
    const viewer = await client.viewer();
    assert.equal(viewer.login, "yhyfhgs");
    assert.equal(seenAgents[2], "Orbit-Projects/0.1.0");
  } finally {
    strictGitHub.server.close();
  }
});

test("S9-02: GitHubError distinguishes 403 SSO, 403 permissions, 403/429 rate-limit, and 403/404 repo access without leaking secrets", async () => {
  const secretToken = "ghp_super_secret_token_do_not_leak";
  let responseSpec = { status: 403, headers: {}, text: "{}" };
  const client = github.createClient({
    request: async () => responseSpec,
    apiBase: "https://api.github.com",
    token: secretToken,
  });

  responseSpec = {
    status: 403,
    headers: { "x-github-sso": "required; url=https://github.com/orgs/Orbit-Labs-AI/sso?authorization_request=secret_sso_nonce" },
    text: JSON.stringify({ message: "Resource protected by organization SAML enforcement." }),
  };
  await assert.rejects(
    () => client.pulls("Orbit-Labs-AI/Orbit"),
    err => {
      assert.equal(err.code, "sso");
      assert.equal(err.status, 403);
      assert.match(err.message, /SSO/);
      assert.ok(!err.message.includes("secret_sso_nonce"));
      assert.ok(!err.message.includes(secretToken));
      return true;
    },
  );

  responseSpec = {
    status: 403,
    headers: { "x-accepted-github-permissions": "pull_requests=write; contents=write" },
    text: JSON.stringify({ message: "Resource not accessible by personal access token" }),
  };
  await assert.rejects(
    () => client.pulls("Orbit-Labs-AI/Orbit"),
    err => err.code === "permissions" && err.status === 403 && !err.message.includes(secretToken),
  );

  responseSpec = { status: 403, headers: {}, text: JSON.stringify({ message: "Forbidden" }) };
  await assert.rejects(
    () => client.viewer(),
    err => err.code === "permissions" && err.status === 403 && !/repository is private/i.test(err.message),
  );

  responseSpec = {
    status: 403,
    headers: { "retry-after": "45" },
    text: JSON.stringify({ message: "You have exceeded a secondary rate limit." }),
  };
  await assert.rejects(
    () => client.issues("Orbit-Labs-AI/Orbit"),
    err => err.code === "rate" && err.status === 403 && err.reset > Date.now(),
  );

  responseSpec = { status: 429, headers: {}, text: "{}" };
  await assert.rejects(
    () => client.issues("Orbit-Labs-AI/Orbit"),
    err => err.code === "rate" && err.status === 429,
  );

  responseSpec = { status: 403, headers: {}, text: JSON.stringify({ message: "Repository access blocked" }) };
  await assert.rejects(() => client.repo("Orbit-Labs-AI/Private"), err => err.code === "access" && err.status === 403);
});

test("S9-03: source 'auto' probes per-actor secretStorage -> gh -> git, isolates per-member device state, and supports cross-account override", async () => {
  assert.deepEqual(auth.SOURCES, ["auto", "token", "gh", "git"]);
  assert.deepEqual(settings.SOURCES, ["", "auto", "token", "gh", "git"]);
  assert.equal(settings.DEFAULT_SETTINGS.source, "");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-auto-auth-"));
  const ghPath = path.join(tmpDir, "gh");
  const gitPath = path.join(tmpDir, "git");
  const prevPath = process.env.PATH;

  let currentActor = "yhyfhgs";
  const tokenToViewer = {
    ghp_owner_secret_token: "yhyfhgs",
    ghp_sample_cli_token: "sample-reviewer",
    ghp_maint_git_token: "sample-maintainer",
    ghp_work_account_tok: "owner-work",
  };

  try {
    fs.writeFileSync(ghPath, `#!/bin/sh
case " $* " in
  *" --user sample-reviewer "*) echo "ghp_sample_cli_token" ; exit 0 ;;
  *" --user yhyfhgs "*) exit 1 ;;
  *" --user sample-maintainer "*) exit 1 ;;
  *) echo "ghp_work_account_tok" ; exit 0 ;;
esac
`, { mode: 0o755 });
    fs.writeFileSync(gitPath, `#!/bin/sh
INPUT="$(cat)"
case "$INPUT" in
  *"username=sample-maintainer"*) echo "password=ghp_maint_git_token" ; exit 0 ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

    process.env.PATH = `${tmpDir}:${prevPath || ""}`;
    const app = createMockApp({
      basePath: tmpDir,
      files: {
        "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["yhyfhgs"] }),
        "Tools/obsidian/projects.json": JSON.stringify({
          schema: 1,
          projects: {
            orbit: { name: "Orbit", folder: "产品与研发/Orbit", repo: "Orbit-Labs-AI/Orbit" },
            docs: { name: "Docs", folder: "知识与指南/文档", repo: "Orbit-Labs-AI/Docs" },
          },
        }),
      },
      plugins: {
        "orbit-identity": {
          api: {
            version: 1,
            getActor: () => currentActor,
            isAdmin: login => login === "yhyfhgs",
            access: { can: () => ({ ok: true, enforced: true, owners: ["yhyfhgs"] }) },
          },
        },
        "orbit-sync": { local: { gitBinary: gitPath } },
      },
      enabledPlugins: ["orbit-identity", "orbit-sync"],
    });

    app.secretStorage.setSecret(
      auth.secretKeyFor("yhyfhgs"),
      JSON.stringify({ base: "https://api.github.com", token: "ghp_owner_secret_token" }),
    );

    const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.1.0" });
    await plugin.onload();
    await plugin.loadBindings();
    plugin.http = async ({ url, headers }) => {
      const tok = String(headers.Authorization || "").replace(/^Bearer\s+/i, "");
      if (url.endsWith("/user")) {
        const login = tokenToViewer[tok];
        return login ? { status: 200, headers: {}, text: JSON.stringify({ login }) } : { status: 401, headers: {}, text: "{}" };
      }
      return { status: 200, headers: {}, text: "[]" };
    };

    try {
      const r1 = await plugin.connect({ source: "auto" });
      assert.equal(r1.login, "yhyfhgs");
      assert.equal(r1.resolvedSource, "token");
      plugin.rememberProject("orbit");
      await plugin.saving;

      currentActor = "sample-reviewer";
      await plugin.syncActorSettings();
      assert.equal(plugin.settings.source, "");
      const r2 = await plugin.connect({ source: "auto" });
      assert.equal(r2.login, "sample-reviewer");
      assert.equal(r2.resolvedSource, "gh");
      plugin.rememberProject("docs");
      await plugin.saving;

      currentActor = "sample-maintainer";
      await plugin.syncActorSettings();
      const r3 = await plugin.connect({ source: "auto" });
      assert.equal(r3.login, "sample-maintainer");
      assert.equal(r3.resolvedSource, "git");

      currentActor = "sample-reviewer";
      await plugin.syncActorSettings();
      app._pluginData = { source: "", openIn: "right", lastProject: "orbit" };
      await plugin.onExternalSettingsChange();
      assert.equal(plugin.settings.source, "auto");
      assert.equal(plugin.settings.lastProject, "docs");

      currentActor = "yhyfhgs";
      await plugin.syncActorSettings();
      app.secretStorage.deleteSecret(auth.secretKeyFor("yhyfhgs"));
      plugin.connection.resetSession();

      await assert.rejects(
        () => plugin.connect({ source: "auto" }),
        err => err instanceof auth.GitHubIdentityMismatchError
          && err.code === "actor-mismatch"
          && err.viewer === "owner-work"
          && err.actor === "yhyfhgs",
      );

      const cross = await plugin.connect({ source: "auto", allowAccountMismatch: true, expectedActor: "owner-work" });
      assert.equal(cross.login, "owner-work");
      assert.equal(plugin.expectedLogin, "owner-work");
      plugin.connection.resetSession();
      const restoredClient = await plugin.client();
      assert.ok(restoredClient, "Restores cross-account session using saved expectedLogin");
      assert.equal(plugin.connection.state().login, "owner-work");
    } finally {
      plugin.onunload();
    }
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("B-projects-01: a pasted token is kept under an id that Obsidian's secret storage accepts and comes back after a restart", async () => {
  const { obsidianSecretStorage, OBSIDIAN_SECRET_ID } = await import("./helpers/mock-env.mjs");
  const request = async ({ url }) => (url.endsWith("/user") ? { status: 200, headers: {}, text: JSON.stringify({ login: "Alice-2" }) } : { status: 404, headers: {}, text: "{}" });
  for (const withDelete of [true, false]) {
    const secrets = new Map();
    const app = createMockApp();
    app.secretStorage = obsidianSecretStorage(secrets, { withDelete });
    assert.match(auth.secretKeyFor("Alice-2"), OBSIDIAN_SECRET_ID);
    const first = auth.createConnection(app, {});
    const result = await first.connect({ source: "token", token: "ghp_example_token_123", apiBase: "https://api.github.com", actor: "Alice-2", request, requireActor: true });
    assert.equal(result.kept, true);
    assert.deepEqual([...secrets.keys()], [auth.secretKeyFor("Alice-2")]);
    const afterRestart = auth.createConnection(app, {});
    assert.equal(await afterRestart.restore({ source: "token", apiBase: "https://api.github.com", actor: "Alice-2", request, requireActor: true }), "Alice-2");
    afterRestart.disconnect("Alice-2");
    const afterDisconnect = auth.createConnection(app, {});
    assert.equal(await afterDisconnect.restore({ source: "token", apiBase: "https://api.github.com", actor: "Alice-2", request, requireActor: true }), null);
    assert.ok(![...secrets.values()].some(value => value.includes("ghp_example_token_123")), "the disconnected token is gone from secret storage");
  }
});

test("B-projects-01: a token that an older build kept under the colon id or the unscoped id still restores", async () => {
  const request = async ({ url }) => (url.endsWith("/user") ? { status: 200, headers: {}, text: JSON.stringify({ login: "alice" }) } : { status: 404, headers: {}, text: "{}" });
  const legacyColon = createMockApp();
  legacyColon._secrets.set("orbit-projects-github:alice", JSON.stringify({ base: "https://api.github.com", token: "ghp_colon_token_1234" }));
  assert.equal(await auth.createConnection(legacyColon, {}).restore({ source: "token", apiBase: "https://api.github.com", actor: "alice", request, requireActor: true }), "alice");
  const unscoped = createMockApp();
  unscoped._secrets.set(auth.SECRET_ID, JSON.stringify({ base: "https://api.github.com", token: "ghp_unscoped_token_1234" }));
  assert.equal(await auth.createConnection(unscoped, {}).restore({ source: "token", apiBase: "https://api.github.com", actor: "alice", request, requireActor: true }), "alice");
  const emptied = createMockApp();
  emptied._secrets.set(auth.secretKeyFor("alice"), "");
  const connection = auth.createConnection(emptied, {});
  assert.equal(await connection.restore({ source: "token", apiBase: "https://api.github.com", actor: "alice", request, requireActor: true }), null);
  assert.equal(connection.problem()?.code, "no-credential");
});

function pagedServer({ omitLinkOn304 = true } = {}) {
  const pages = { 1: [], 2: [] };
  for (let i = 0; i < 100; i++) pages[1].push({ number: 1000 - i, title: `PR ${i}`, state: "closed", user: { login: "a" }, html_url: `https://github.com/o/r/pull/${1000 - i}`, pull_request: {} });
  for (let i = 0; i < 40; i++) pages[2].push({ number: 900 - i, title: `PR b${i}`, state: "closed", user: { login: "a" }, html_url: `https://github.com/o/r/pull/${900 - i}`, pull_request: {} });
  const calls = [];
  const request = async ({ url, headers }) => {
    const parsed = new URL(url), page = Number(parsed.searchParams.get("page") || 1), etag = `"p${page}"`;
    calls.push(`${page}:${headers["If-None-Match"] ? "conditional" : "plain"}`);
    const link = page === 1 ? `<https://api.github.com${parsed.pathname}?per_page=100&state=closed&page=2>; rel="next", <https://api.github.com${parsed.pathname}?per_page=100&state=closed&page=2>; rel="last"` : "";
    if (headers["If-None-Match"] === etag) return { status: 304, headers: { etag, ...(omitLinkOn304 || !link ? {} : { link }) }, text: "" };
    return { status: 200, headers: { etag, ...(link ? { link } : {}) }, text: JSON.stringify(pages[page]) };
  };
  return { request, calls };
}

test("B-projects-02: a list keeps every page after a 304 that carries no Link, and after a restart from the saved cache", async () => {
  const server = pagedServer();
  const cache = github.createCache(null, () => {});
  const client = github.createClient({ request: server.request, apiBase: "https://api.github.com", token: "ghp_test_token_1234", cache });
  assert.equal((await client.pulls("o/r", { state: "closed" })).length, 140);
  server.calls.length = 0;
  assert.equal((await client.pulls("o/r", { state: "closed" })).length, 140);
  assert.deepEqual(server.calls, ["1:conditional", "2:conditional"]);
  const restored = github.createCache(cache.toJSON(), () => {});
  const afterRestart = github.createClient({ request: server.request, apiBase: "https://api.github.com", token: "ghp_test_token_1234", cache: restored });
  server.calls.length = 0;
  assert.equal((await afterRestart.pulls("o/r", { state: "closed" })).length, 140);
  assert.deepEqual(server.calls, ["1:conditional", "2:conditional"]);
});

test("B-projects-02: a page that an older build cached without its links is fetched once without If-None-Match", async () => {
  const server = pagedServer();
  const url = "https://api.github.com/repos/o/r/pulls?per_page=100&state=closed";
  const legacy = github.createCache({ [url]: { etag: "\"p1\"", body: [{ number: 1000, title: "PR 0", state: "closed", user: { login: "a" } }], at: 1 } }, () => {});
  const client = github.createClient({ request: server.request, apiBase: "https://api.github.com", token: "ghp_test_token_1234", cache: legacy });
  assert.equal((await client.pulls("o/r", { state: "closed" })).length, 140);
  assert.deepEqual(server.calls, ["1:plain", "2:plain"]);
  server.calls.length = 0;
  assert.equal((await client.pulls("o/r", { state: "closed" })).length, 140);
  assert.deepEqual(server.calls, ["1:conditional", "2:conditional"]);
});

function viewerServer(login = "alice") {
  const counts = { user: 0, other: 0 };
  let mode = "ok";
  const request = async ({ url }) => {
    if (url.endsWith("/user")) {
      counts.user++;
      if (mode === "offline") throw new Error("ECONNRESET");
      if (mode === "unauthorized") return { status: 401, headers: {}, text: "{}" };
      return { status: 200, headers: {}, text: JSON.stringify({ login }) };
    }
    counts.other++;
    return { status: 200, headers: {}, text: "[]" };
  };
  return { request, counts, setMode: next => { mode = next; } };
}

test("B-projects-04: concurrent restores share one credential read, one viewer check and one answer", async () => {
  const app = createMockApp();
  app.secretStorage.setSecret(auth.secretKeyFor("alice"), JSON.stringify({ base: "https://api.github.com", token: "ghp_shared_token_123" }));
  const server = viewerServer();
  let reads = 0;
  const getSecret = app.secretStorage.getSecret;
  app.secretStorage.getSecret = id => { reads++; return getSecret(id); };
  const connection = auth.createConnection(app, {});
  const options = { source: "token", apiBase: "https://api.github.com", actor: "alice", request: server.request, requireActor: true };
  const answers = await Promise.all(Array.from({ length: 6 }, () => connection.restore(options)));
  assert.deepEqual(answers, Array(6).fill("alice"));
  assert.equal(server.counts.user, 1);
  assert.equal(reads, 1);
  const forced = await Promise.all([connection.restore(options), connection.restore({ ...options, force: true })]);
  assert.deepEqual(forced, ["alice", "alice"]);
  assert.equal(server.counts.user, 1);
});

test("B-projects-05: a transient failure backs off briefly and keeps the member connected; a definitive one locks out", async () => {
  let clock = 1_000_000;
  const app = createMockApp();
  app.secretStorage.setSecret(auth.secretKeyFor("alice"), JSON.stringify({ base: "https://api.github.com", token: "ghp_backoff_token_1" }));
  const server = viewerServer();
  const connection = auth.createConnection(app, { now: () => clock });
  const options = { source: "token", apiBase: "https://api.github.com", actor: "alice", request: server.request, requireActor: true };
  server.setMode("offline");
  assert.equal(await connection.restore(options), null);
  assert.equal(connection.problem().transient, true);
  assert.equal(connection.usable("token", "https://api.github.com", "alice"), true, "an offline moment keeps connected() true");
  clock += 5_000;
  assert.equal(await connection.restore(options), null);
  assert.equal(server.counts.user, 1, "inside the first backoff nothing is sent");
  server.setMode("ok");
  clock += 15_000;
  assert.equal(await connection.restore(options), "alice", "20 seconds later the connection comes back by itself");
  connection.resetSession();
  server.setMode("offline");
  assert.equal(await connection.restore(options), null);
  server.setMode("ok");
  connection.noteOnline();
  assert.equal(await connection.restore(options), "alice", "the window's online event ends the backoff at once");
  connection.resetSession();
  server.setMode("unauthorized");
  assert.equal(await connection.restore(options), null);
  assert.equal(connection.problem().transient, false);
  assert.equal(connection.usable("token", "https://api.github.com", "alice"), false);
  server.setMode("ok");
  clock += 60_000;
  const before = server.counts.user;
  assert.equal(await connection.restore(options), null, "a 401 stays locked for five minutes");
  assert.equal(server.counts.user, before);
  assert.equal(await connection.restore({ ...options, force: true }), "alice", "an explicit retry bypasses the lockout");
});

test("B-projects-14: a login with characters outside GitHub's login syntax never reaches gh or git credential fill", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-login-check-"));
  const gitPath = path.join(tmpDir, "git"), log = path.join(tmpDir, "calls.log");
  fs.writeFileSync(gitPath, `#!/bin/sh\necho called >> "${log}"\necho "password=ghp_should_not_be_read"\n`, { mode: 0o755 });
  const prevPath = process.env.PATH;
  process.env.PATH = `${tmpDir}:${prevPath || ""}`;
  try {
    const app = createMockApp();
    const connection = auth.createConnection(app, { gitBinary: () => gitPath });
    const request = async () => ({ status: 200, headers: {}, text: JSON.stringify({ login: "x" }) });
    await assert.rejects(() => connection.connect({ source: "git", apiBase: "https://api.github.com", actor: "x\nhost=evil.example", request, requireActor: true }));
    await assert.rejects(() => connection.connect({ source: "gh", apiBase: "https://api.github.com", actor: "x\nhost=evil.example", request, requireActor: true }));
    assert.equal(fs.existsSync(log), false, "no credential program ran");
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("P-projects-10: the local credential probe runs its processes once per session and actor", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-probe-memo-"));
  const gitPath = path.join(tmpDir, "git"), ghPath = path.join(tmpDir, "gh"), log = path.join(tmpDir, "calls.log");
  fs.writeFileSync(gitPath, `#!/bin/sh\necho git >> "${log}"\nexit 1\n`, { mode: 0o755 });
  fs.writeFileSync(ghPath, `#!/bin/sh\necho gh >> "${log}"\necho ghp_probe_token_1234\n`, { mode: 0o755 });
  const prevPath = process.env.PATH;
  process.env.PATH = `${tmpDir}:${prevPath || ""}`;
  try {
    const connection = auth.createConnection(createMockApp(), { gitBinary: () => gitPath });
    const first = await connection.probeLocalSources({ actor: "alice" });
    const again = await Promise.all([connection.probeLocalSources({ actor: "alice" }), connection.probeLocalSources({ actor: "alice" })]);
    assert.deepEqual(first, { available: true, sources: ["gh"] });
    assert.deepEqual(again, [first, first]);
    assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n").sort(), ["gh", "git", "git"]);
    await connection.probeLocalSources({ actor: "alice", fresh: true });
    assert.equal(fs.readFileSync(log, "utf8").trim().split("\n").length, 6);
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("writeSecret reports whether the token was kept in secret storage; a null value forgets the actor's token", async () => {
  const { obsidianSecretStorage } = await import("./helpers/mock-env.mjs");
  const request = async ({ url }) => (url.endsWith("/user") ? { status: 200, headers: {}, text: JSON.stringify({ login: "alice" }) } : { status: 404, headers: {}, text: "{}" });
  const unavailable = createMockApp();
  unavailable.secretStorage = { getSecret: () => null, setSecret: () => { throw new Error("Secure storage is not available."); } };
  const session = await auth.createConnection(unavailable, {}).connect({ source: "token", token: "ghp_session_only_123", apiBase: "https://api.github.com", actor: "alice", request, requireActor: true });
  assert.equal(session.kept, false);
  const secrets = new Map([["orbit-projects-github:alice", JSON.stringify({ base: "https://api.github.com", token: "ghp_old_colon_token1" })]]);
  const app = createMockApp();
  app.secretStorage = obsidianSecretStorage(secrets);
  const connection = auth.createConnection(app, {});
  await connection.connect({ source: "token", token: "ghp_fresh_token_1234", apiBase: "https://api.github.com", actor: "alice", request, requireActor: true });
  connection.disconnect("alice");
  assert.deepEqual([...secrets.keys()], []);
});

test("P-projects-01: the transport asks for gzip, decompresses the answer and applies the size limit to the decompressed bytes", async () => {
  const zlib = await import("node:zlib");
  const items = Array.from({ length: 200 }, (_, index) => ({ number: index + 1, title: `Pull request ${index + 1}`, body: "x".repeat(2000), user: { login: "alice" } }));
  const plain = Buffer.from(JSON.stringify(items));
  let wireBytes = 0, askedFor = "";
  const server = await listenServer((req, res) => {
    askedFor = String(req.headers["accept-encoding"] || "");
    if (req.url.startsWith("/bomb")) {
      const bomb = zlib.gzipSync(Buffer.alloc(github.MAX_RESPONSE_BYTES + 1024));
      res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
      res.end(bomb);
      return;
    }
    const zipped = zlib.gzipSync(plain);
    wireBytes = zipped.length;
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
    res.end(zipped);
  });
  try {
    const transport = github.createTransport({ allowLoopbackHttp: true });
    const answer = await transport({ url: `${server.url}/repos/o/r/pulls`, headers: {} });
    assert.match(askedFor, /gzip/);
    assert.equal(answer.text.length, plain.length);
    assert.ok(wireBytes * 10 < plain.length, `gzip shrinks the answer (${wireBytes} of ${plain.length} bytes)`);
    assert.equal(JSON.parse(answer.text).length, 200);
    await assert.rejects(() => transport({ url: `${server.url}/bomb`, headers: {} }), /too large/);
  } finally {
    server.server.close();
  }
});

test("B-projects-17: checks count every check run of a commit, past GitHub's default page of 30", async () => {
  const sha = "a".repeat(40);
  const runs = Array.from({ length: 31 }, (_, index) => ({ id: index + 1, name: `job ${index + 1}`, status: "completed", conclusion: index === 30 ? "failure" : "success" }));
  const asked = [];
  const client = github.createClient({
    apiBase: "https://api.github.com",
    token: "ghp_checks_token_12",
    request: async ({ url }) => {
      const parsed = new URL(url);
      asked.push(parsed.searchParams.get("per_page"));
      const size = Number(parsed.searchParams.get("per_page") || 30);
      return { status: 200, headers: {}, text: JSON.stringify({ total_count: runs.length, check_runs: runs.slice(0, size) }) };
    },
  });
  const answer = await client.checks("o/r", sha);
  assert.equal(answer.check_runs.length, 31);
  assert.equal(github.checksState(answer), "failure");
  assert.deepEqual(asked, ["100"]);
});

test("identical GET requests in flight share one request", async () => {
  let sent = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const inflight = new Map();
  const request = async () => { sent++; await gate; return { status: 200, headers: { etag: "\"r1\"" }, text: JSON.stringify({ full_name: "o/r" }) }; };
  const first = github.createClient({ request, token: "ghp_shared_flight_1", inflight });
  const second = github.createClient({ request, token: "ghp_shared_flight_1", inflight });
  const answers = Promise.all([first.repo("o/r"), first.repo("o/r"), second.repo("o/r")]);
  release();
  assert.deepEqual((await answers).map(body => body.full_name), ["o/r", "o/r", "o/r"]);
  assert.equal(sent, 1);
  assert.equal(inflight.size, 0);
});

test("a custom API host needs an explicit confirmation before a token is stored or sent", async () => {
  const { obsidianState } = await import("./helpers/mock-env.mjs");
  const ghe = "https://ghe.example.com/api/v3";
  const app = createMockApp();
  let sent = 0;
  const connection = auth.createConnection(app, { http: async () => { sent++; return { status: 200, headers: {}, text: JSON.stringify({ login: "alice" }) }; } });
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  const dialog = auth.openConnectDialog(app, { apiBase: ghe, actor: "alice", onConnect: choice => connection.connect({ ...choice, apiBase: ghe, actor: "alice", requireActor: true }) });
  const tokenRow = dialog.contentEl.querySelector('[data-source="token"]');
  const input = tokenRow.querySelector('input');
  input.value = "ghp_enterprise_token_1";
  input.dispatchEvent({ type: "input" });
  obsidianState.openModals.length = 0;
  tokenRow.querySelector("button").click();
  await flush();
  const confirmation = obsidianState.openModals.at(-1);
  assert.ok(confirmation.modalEl.querySelector('[data-action="confirm"]'), "the server confirmation opens before anything is sent");
  assert.match(confirmation.contentEl.textContent, /ghe\.example\.com/);
  confirmation.contentEl.querySelector('[data-action="cancel"]').click();
  await flush();
  assert.equal(sent, 0);
  assert.equal(app._secrets.size, 0);
  obsidianState.openModals.length = 0;
  tokenRow.querySelector("button").click();
  await flush();
  obsidianState.openModals.at(-1).contentEl.querySelector('[data-action="confirm"]').click();
  for (let i = 0; i < 20 && !connection.state().connected; i++) await flush();
  assert.equal(connection.state().connected, true);
  assert.equal(sent, 1);
  assert.equal(JSON.parse(app._secrets.get(auth.secretKeyFor("alice"))).base, ghe);
});

test("usable() spawns nothing and sends nothing; the local credential probe sends nothing and returns no token", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-usable-"));
  const log = path.join(tmpDir, "calls.log");
  for (const name of ["gh", "git"]) fs.writeFileSync(path.join(tmpDir, name), `#!/bin/sh\necho ${name} >> "${log}"\necho "password=ghp_local_secret_value"\necho ghp_local_secret_value\n`, { mode: 0o755 });
  const prevPath = process.env.PATH;
  process.env.PATH = `${tmpDir}:${prevPath || ""}`;
  try {
    let sent = 0;
    const app = createMockApp();
    app.secretStorage.setSecret(auth.secretKeyFor("alice"), JSON.stringify({ base: "https://api.github.com", token: "ghp_saved_token_123" }));
    const connection = auth.createConnection(app, { http: async () => { sent++; return { status: 200, headers: {}, text: "{}" }; }, gitBinary: () => path.join(tmpDir, "git") });
    for (const source of auth.SOURCES) connection.usable(source, "https://api.github.com", "alice");
    assert.equal(fs.existsSync(log), false);
    const probe = await connection.probeLocalSources({ actor: "alice" });
    assert.deepEqual(Object.keys(probe).sort(), ["available", "sources"]);
    assert.ok(!JSON.stringify(probe).includes("ghp_"));
    assert.equal(sent, 0);
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("an answer without a body that still names gzip, such as a 304, reads as empty instead of failing", async () => {
  const server = await listenServer((req, res) => {
    if (req.url === "/not-modified") { res.writeHead(304, { etag: "\"e1\"", "content-encoding": "gzip" }); res.end(); return; }
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
    res.end();
  });
  try {
    const transport = github.createTransport({ allowLoopbackHttp: true });
    const notModified = await transport({ url: `${server.url}/not-modified`, headers: { "If-None-Match": "\"e1\"" } });
    assert.equal(notModified.status, 304);
    assert.equal(notModified.text, "");
    const empty = await transport({ url: `${server.url}/empty`, headers: {} });
    assert.equal(empty.status, 200);
    assert.equal(empty.text, "");
  } finally {
    server.server.close();
  }
});
