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

    // Plaintext HTTP must be blocked in production (even for loopback unless explicitly enabled).
    assert.equal(github.normalizeBase("http://api.github.com"), null);
    assert.equal(github.normalizeBase("http://github.example.com/api/v3"), null);
    assert.equal(github.normalizeBase("http://127.0.0.1:8080"), null);
    assert.equal(github.normalizeBase("http://localhost:3000"), null);

    // Private/link-local/carrier-grade IPs blocked even on HTTPS.
    assert.equal(github.normalizeBase("https://169.254.169.254/latest"), null);
    assert.equal(github.normalizeBase("https://10.0.0.1/api/v3"), null);
    assert.equal(github.normalizeBase("https://192.168.1.5/api/v3"), null);
    assert.equal(github.normalizeBase("https://172.16.0.1/api/v3"), null);
    assert.equal(github.normalizeBase("https://user:pass@api.github.com"), null);

    // Explicit test opt-in unlocks loopback http ONLY, never non-loopback http.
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

    // Mocked fetch/redirected flag is also rejected cleanly.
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
    // Ignores injected data.apiBase on startup.
    assert.equal(plugin.settings.apiBase, "https://api.github.com");
    assert.equal(plugin.connected(), true);

    // External data.json rewrite carrying evil apiBase must be ignored while openIn syncs.
    app._pluginData = { apiBase: "https://attacker.example/api/v3", source: "token", openIn: "right" };
    await plugin.onExternalSettingsChange();
    assert.equal(plugin.settings.apiBase, "https://api.github.com");
    assert.equal(plugin.settings.openIn, "right");

    // Local apiBase update saves strictly to localStorage, omits apiBase from saveData, and disconnects session.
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

  // Verify cache.set writes once and UTF-8 bytes exceed JS character length for multi-byte CJK, then 304 touch skips onChange.
  cache.set("key1", { etag: '"v1"', body: { full_name: "org/repo", description: "你好世界", user: { login: "alice" } }, at: 1000 });
  const beforeTouchChanges = cacheChangeCount;
  assert.ok(cache.bytes > JSON.stringify(cache.toJSON()).length);
  const res1 = await mockReq({ url: "https://api.github.com/repos/org/repo/repo-304", headers: {} });
  assert.equal(res1.status, 200);
  // Seed ETag via send through repo-like endpoint using cached entry:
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

test("V3-19: force:true busts live token cache, 401 drops connected state, gh passes --user, slow binary bounded under timeout", async () => {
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

  // Without force, restore reuses live token without hitting /user again.
  assert.equal(await conn.restore({ source: "token", apiBase: "https://api.github.com", actor: "alice", request: mockReq, force: false, requireActor: true }), "alice");
  assert.equal(viewerHits, 1);

  // With force:true, restore busts the live token cache and re-verifies GET /user.
  viewerStatus = 401;
  assert.equal(await conn.restore({ source: "token", apiBase: "https://api.github.com", actor: "alice", request: mockReq, force: true, requireActor: true }), null);
  assert.equal(viewerHits, 2);
  assert.equal(conn.state().connected, false);

  // Reconnect, then simulate HTTP 401 during an API call via client(): connected() drops immediately.
  viewerStatus = 200;
  await conn.connect({ source: "token", token: "ghp_valid_token_abc", apiBase: "https://api.github.com", actor: "alice", request: mockReq, requireActor: true });
  assert.equal(conn.state().connected, true);
  return401OnList = true;
  const client = conn.client({ request: mockReq });
  await assert.rejects(() => client.issues("org/repo"), err => err.code === "auth" && err.status === 401);
  assert.equal(listHits, 1);
  assert.equal(conn.state().connected, false);
  assert.equal(invalidated, 1);

  // Temporary executable scripts verify --user <actor> for gh and bounded failure (no 50s retry loop).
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

    // Slow/failing binary stops after 1 execution instead of cascading 50s across candidate fallbacks.
    fs.writeFileSync(gitPath, `#!/bin/sh
echo "called" >> "${path.join(tmpDir, "git-fail-count.log")}"
exit 1
`, { mode: 0o755 });
    const started = Date.now();
    await assert.rejects(() => cliConn.connect({ source: "git", apiBase: "https://api.github.com", actor: "alice", request: mockReq, requireActor: true }));
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 4000, `Expected quick abort on git non-ENOENT failure, got ${elapsed}ms`);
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
    // Direct transport call with empty headers still injects default User-Agent.
    const directRes = await transport({ url: `${strictGitHub.url}/user`, headers: {} });
    assert.equal(directRes.status, 200);
    assert.equal(seenAgents[0], github.USER_AGENT);
    assert.equal(github.USER_AGENT, "Orbit-Projects/0.1.0");

    // Explicit User-Agent (case-insensitive) is preserved without duplicate header keys.
    await transport({ url: `${strictGitHub.url}/user`, headers: { "user-agent": "Custom-Agent/1.0" } });
    assert.equal(seenAgents[1], "Custom-Agent/1.0");

    // createClient through transport sends User-Agent and authenticates viewer cleanly.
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

  // 1) 403 SAML SSO required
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

  // 2) 403 insufficient fine-grained token permissions via header or /user 403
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

  // 3) 403 secondary rate limit with retry-after + 429 rate limit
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

  // 4) Plain 403/404 on repository endpoint remains "access"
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

    // Seed scoped secret for yhyfhgs only; sample-reviewer uses gh; sample-maintainer uses git credential.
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
      // 1) yhyfhgs connects via auto -> resolves scoped secretStorage token.
      const r1 = await plugin.connect({ source: "auto" });
      assert.equal(r1.login, "yhyfhgs");
      assert.equal(r1.resolvedSource, "token");
      plugin.rememberProject("orbit");
      await plugin.saving;

      // 2) Switch actor to sample-reviewer -> does NOT inherit yhyfhgs's token; auto resolves via `gh --user sample-reviewer`.
      currentActor = "sample-reviewer";
      await plugin.syncActorSettings();
      assert.equal(plugin.settings.source, "");
      const r2 = await plugin.connect({ source: "auto" });
      assert.equal(r2.login, "sample-reviewer");
      assert.equal(r2.resolvedSource, "gh");
      plugin.rememberProject("docs");
      await plugin.saving;

      // 3) Switch actor to sample-maintainer -> auto resolves via `git credential fill` (`username=sample-maintainer`).
      currentActor = "sample-maintainer";
      await plugin.syncActorSettings();
      const r3 = await plugin.connect({ source: "auto" });
      assert.equal(r3.login, "sample-maintainer");
      assert.equal(r3.resolvedSource, "git");

      // 4) External data.json overwrite does NOT clobber sample-reviewer's device-local preferences!
      currentActor = "sample-reviewer";
      await plugin.syncActorSettings();
      app._pluginData = { source: "", openIn: "right", lastProject: "orbit" };
      await plugin.onExternalSettingsChange();
      assert.equal(plugin.settings.source, "auto");
      assert.equal(plugin.settings.lastProject, "docs");

      // 5) Cross-account mismatch: remove yhyfhgs's scoped secret so `gh` fallback returns `@owner-work`.
      currentActor = "yhyfhgs";
      await plugin.syncActorSettings();
      app.secretStorage.deleteSecret(auth.secretKeyFor("yhyfhgs"));
      plugin.connection.resetSession();

      // Default connect strictly rejects mismatched login with `code === "actor-mismatch"`.
      await assert.rejects(
        () => plugin.connect({ source: "auto" }),
        err => err instanceof auth.GitHubIdentityMismatchError
          && err.code === "actor-mismatch"
          && err.viewer === "owner-work"
          && err.actor === "yhyfhgs",
      );

      // Explicit per-device cross-account authorization succeeds and persists expectedLogin on this device.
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
