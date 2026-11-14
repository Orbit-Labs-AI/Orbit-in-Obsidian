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
