import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import test from "node:test";
import zlib from "node:zlib";
import * as fixtures from "./fixtures.mjs";
import { installGlobals } from "./fake-dom.mjs";
import { fakeWebServer, loadPlugin, network, response } from "./load-plugin.mjs";
import { makeApp, recordingProvider, refOf, settle, startPlugin } from "./plugin-host.mjs";

const FAKE_IP = "198.18.0.37";

function fakeIpNetwork() {
  const counts = { lookups: 0, sockets: 0 };
  const overrides = {
    "node:dns": { lookup: (_host, _options, callback) => { counts.lookups += 1; callback(null, [{ address: FAKE_IP, family: 4 }]); } },
    "node:https": { request: () => { counts.sockets += 1; throw new Error("no socket in tests"); } },
    "node:http": { request: () => { counts.sockets += 1; throw new Error("no socket in tests"); } },
  };
  return { counts, overrides };
}

test("X and GitHub cards ask their fixed API hosts through Obsidian's request function, so a fake-IP resolver never refuses them", async () => {
  const { counts, overrides } = fakeIpNetwork();
  const { fetchPost, githubProvider, resolve } = loadPlugin(["fetchPost", "githubProvider", "resolve"], { overrides });
  const previous = { handler: network.handler };
  const asked = [];
  network.handler = async ({ url }) => {
    asked.push(new URL(url).hostname);
    if (url.includes("syndication")) return response(200, { ...fixtures.reply, id_str: "1001" });
    if (url.startsWith("https://api.github.com/")) return response(200, { full_name: "acme/widgets", description: "Widgets", stargazers_count: 3 });
    return response(500, "");
  };
  try {
    assert.equal((await fetchPost("1001")).state, "ok");
    const repo = await githubProvider.fetch(resolve("https://github.com/acme/widgets", true), { app: { plugins: { plugins: {} } } });
    assert.equal(repo.state, "ok");
    assert.deepEqual(asked, ["cdn.syndication.twimg.com", "api.github.com"]);
    assert.deepEqual(counts, { lookups: 0, sockets: 0 }, "no DNS lookup and no socket of Node's own");
  } finally {
    Object.assign(network, previous);
  }
});

test("the fixed-host request refuses any host but the X and GitHub API hosts", async () => {
  const { fixedHostRequest } = loadPlugin(["fixedHostRequest"]);
  const previous = network.handler;
  let calls = 0;
  network.handler = async () => { calls += 1; return response(200, {}); };
  try {
    await assert.rejects(fixedHostRequest("https://example.com/"), /blocked-url/);
    await assert.rejects(fixedHostRequest("http://api.github.com/repos/a/b"), /blocked-url/);
    assert.equal(calls, 0);
  } finally {
    network.handler = previous;
  }
});

test("a web card whose address resolves into a reserved range is refused without a request, in a state of its own", async () => {
  const { counts, overrides } = fakeIpNetwork();
  const { webProvider, resolve } = loadPlugin(["webProvider", "resolve"], { overrides });
  const result = await webProvider.fetch(resolve("https://example.com/guide", true));
  assert.equal(result.state, "refused");
  assert.equal(counts.lookups, 1);
  assert.equal(counts.sockets, 0, "the refusal comes before any socket");
});

test("a refused web card keeps a cached copy on screen and offers Retry, and the refusal is remembered", async () => {
  const restore = installGlobals();
  try {
    const { OrbitCardsPlugin } = loadPlugin(["OrbitCardsPlugin"]);
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider("fake", { fetch: async () => ({ state: "refused", reason: "blocked-address" }) });
    const ref = refOf(provider, "page");
    const first = await plugin.store.load(ref);
    assert.equal(first.state, "refused");
    assert.equal(plugin.store.peek(ref)?.state, "refused", "the refusal is remembered for a while");
    await plugin.store.load(ref);
    assert.equal(provider.calls.fetch, 2, "a load after the remembered refusal asks again only when the caller loads");
    const host = globalThis.createDiv({ cls: "tweet-card-host" });
    host.attached = true;
    plugin.mount(host, ref, null, { sourcePath: "Note.md" }, null);
    const status = provider.calls.status.at(-1);
    assert.equal(status.state, "refused");
    assert.equal(typeof status.retry, "function", "a refused card offers Retry");
  } finally {
    restore();
  }
});

test("unloading Cards closes web requests, releases waiting callers and ignores late answers", async (t) => {
  const restore = installGlobals();
  const { overrides } = fakeWebServer(() => ({}));
  const requests = [];
  overrides["node:https"].request = ({ signal }) => {
    const req = new EventEmitter();
    requests.push(req);
    return Object.assign(req, { signal, end() {}, destroy() { this.closed = true; } });
  };
  const { OrbitCardsPlugin, resolve, MAX_PARALLEL } = loadPlugin(["OrbitCardsPlugin", "resolve", "MAX_PARALLEL"], { overrides });
  const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
  t.after(() => { for (const req of requests) req.emit("error", new Error("closed")); if (!plugin.unloaded) plugin.onunload(); restore(); });
  const ref = n => resolve(`https://example.com/slow/${n}`, true);
  const pending = Array.from({ length: MAX_PARALLEL + 1 }, (_, i) => plugin.store.load(ref(i)));
  await settle();
  assert.equal(requests.length, MAX_PARALLEL);
  plugin.onunload();
  assert.ok(requests.every(req => req.signal.aborted && req.closed));
  const results = await Promise.all([...pending, plugin.store.load(ref("after"))]);
  assert.ok(results.every(result => result.state === "error"));
  assert.equal(requests.length, MAX_PARALLEL);
  assert.equal(plugin.store.loading.size, 0);
  assert.equal(plugin.store.failures.size, 0);
});

test("a late X response after unload does not start the text fallback", async (t) => {
  const pending = Promise.withResolvers();
  let calls = 0;
  const host = { requestUrl: () => { calls += 1; return pending.promise; } };
  const { CardStore, resolve } = loadPlugin(["CardStore", "resolve"], { host });
  const store = new CardStore(null, () => {});
  t.after(() => store.dispose());
  const loading = store.load(resolve("https://x.com/sample/status/123", false));
  await settle();
  assert.equal(calls, 1);
  store.dispose();
  pending.resolve(response(429, ""));
  await settle();
  assert.equal(calls, 1);
  assert.equal((await loading).state, "error");
  assert.equal(store.failures.size, 0);
});

test("the request deadline covers the DNS lookup", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const overrides = { "node:dns": { lookup: () => {} } };
  const { request, fetchable } = loadPlugin(["request", "fetchable"], { overrides });
  const pending = request("https://example.com/slow-resolver", { timeout: 50, validateUrl: fetchable });
  let outcome = null;
  pending.then(() => { outcome = "resolved"; }, (error) => { outcome = error.message; });
  await settle();
  t.mock.timers.tick(50);
  await settle();
  assert.equal(outcome, "timeout");
});

test("a fetch that never answers frees its slot at the job deadline, so the next card starts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { CardStore, FETCH_JOB_DEADLINE_MS, MAX_PARALLEL } = loadPlugin(["CardStore", "FETCH_JOB_DEADLINE_MS", "MAX_PARALLEL"]);
  const signals = [];
  const provider = recordingProvider("fake", { fetch: (_, { signal }) => { signals.push(signal); return new Promise(() => {}); } });
  const store = new CardStore(null, () => {}, new Map([["fake", provider]]));
  const loads = Array.from({ length: MAX_PARALLEL + 1 }, (_, index) => store.load(refOf(provider, `p${index}`)));
  await settle();
  assert.equal(provider.calls.fetch, MAX_PARALLEL, "the queue holds the fifth card");
  t.mock.timers.tick(FETCH_JOB_DEADLINE_MS);
  await settle();
  assert.equal(provider.calls.fetch, MAX_PARALLEL + 1, "the fifth card starts once the deadline frees a slot");
  assert.ok(signals.slice(0, MAX_PARALLEL).every(signal => signal?.aborted));
  assert.equal(signals.at(-1).aborted, false);
  const results = await Promise.all(loads.slice(0, MAX_PARALLEL));
  assert.ok(results.every((result) => result.state === "error"), "each stalled card ends in its error state");
  store.dispose();
});

test("X's text fallback gets the rest of the post's time budget, not a fresh timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { fetchPost, X_FETCH_BUDGET_MS } = loadPlugin(["fetchPost", "X_FETCH_BUDGET_MS"]);
  const previous = network.handler;
  const urls = [];
  network.handler = ({ url }) => {
    urls.push(url);
    if (url.includes("syndication")) {
      return new Promise((resolve) => setTimeout(() => resolve(response(429, "slow down")), X_FETCH_BUDGET_MS - 10));
    }
    return new Promise(() => {});
  };
  try {
    let outcome = null;
    fetchPost("5").then(() => { outcome = "resolved"; }, (error) => { outcome = error.message; });
    await settle();
    t.mock.timers.tick(X_FETCH_BUDGET_MS - 10);
    await settle();
    assert.equal(urls.length, 2, "the oEmbed fallback was asked");
    t.mock.timers.tick(10);
    await settle();
    assert.notEqual(outcome, null, "the post settles at its budget");
  } finally {
    network.handler = previous;
  }
});

test("a GitHub card that needs a connection is not requested again on every mount", async () => {
  const { CardStore } = loadPlugin(["CardStore"]);
  const provider = recordingProvider("github", { fetch: async () => ({ state: "connect" }) });
  const store = new CardStore(null, () => {}, new Map([["github", provider]]));
  const ref = refOf(provider, "repo:acme/private");
  assert.equal((await store.load(ref)).state, "connect");
  assert.equal(store.peek(ref)?.state, "connect");
  assert.equal(provider.calls.fetch, 1);
});

test("singleHop decompresses gzip, deflate, and br responses from a real HTTP server without stream-closed race, and still rejects truncated streams", async () => {
  const html = "<!doctype html><html><head><title>Compressed Page</title></head><body><p>" + "hello world ".repeat(400) + "</p></body></html>";
  const srv = http.createServer((req, res) => {
    if (req.url === "/gzip") {
      const body = zlib.gzipSync(Buffer.from(html));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Encoding": "gzip", "Content-Length": String(body.length) });
      res.end(body);
      return;
    }
    if (req.url === "/deflate") {
      const body = zlib.deflateSync(Buffer.from(html));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Encoding": "deflate", "Content-Length": String(body.length) });
      res.end(body);
      return;
    }
    if (req.url === "/br") {
      const body = zlib.brotliCompressSync(Buffer.from(html));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Encoding": "br", "Content-Length": String(body.length) });
      res.end(body);
      return;
    }
    if (req.url === "/truncated") {
      const body = zlib.gzipSync(Buffer.from(html));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Encoding": "gzip", "Content-Length": String(body.length) });
      res.flushHeaders();
      res.write(body.subarray(0, 12), () => setTimeout(() => res.socket?.destroy(), 10));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  srv.unref();
  const { port } = srv.address();
  const { request, fetchable } = loadPlugin(["request", "fetchable"], {
    overrides: {
      "node:dns": { lookup: (_host, _opts, cb) => cb(null, [{ address: "93.184.216.34", family: 4 }]) },
      "node:http": {
        request: (opts, cb) => http.request({
          method: opts.method, headers: opts.headers, hostname: "127.0.0.1", port, path: opts.path, signal: opts.signal,
        }, cb),
      },
    },
  });
  const allowHttp = (u) => {
    const parsed = new URL(u);
    return fetchable(`https://${parsed.hostname}${parsed.pathname}${parsed.search}`);
  };
  try {
    for (const path of ["/gzip", "/deflate", "/br"]) {
      const res = await request(`http://public.example${path}`, { validateUrl: allowHttp });
      assert.equal(res.status, 200, path);
      assert.equal(res.text, html, path);
    }
    const headOnly = await request("http://public.example/gzip", { validateUrl: allowHttp, stopAtHead: true, truncate: true });
    assert.equal(headOnly.status, 200);
    assert.match(headOnly.text, /<title>Compressed Page<\/title>/);
    await assert.rejects(() => request("http://public.example/truncated", { validateUrl: allowHttp }), /aborted|stream-closed|unexpected end/i);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((resolve) => srv.close(resolve));
  }
});

function webPage(body, headers = {}, status = 200) {
  const { overrides } = fakeWebServer(() => ({ status, headers: { "content-type": "text/html", ...headers }, body }));
  const { CardStore, resolve } = loadPlugin(["CardStore", "resolve"], { overrides });
  const ref = resolve("https://example.com/report", true);
  return { ref, store: new CardStore(null, () => {}) };
}

test("only real head boundaries stop a web card, even when markup arrives one byte at a time", async (t) => {
  const previous = globalThis.DOMParser;
  t.after(() => { globalThis.DOMParser = previous; });
  let source;
  globalThis.DOMParser = class {
    parseFromString(html) { source = html; return { title: "", querySelectorAll: () => [] }; }
  };
  for (const tag of [
    "<!-- <body> -->", "<title>Why <body> matters</title>", '<base data-tip = "> </head>">',
    "<style>p::after {content: '<body>'}</style>", "<script>let s = '</head>'</script>",
    "<meta name='description' content='It's here'>", '<meta name="description" content="A 27" screen">',
    '<link rel="stylesheet" href="a.css"">', "<meta name=author content=O'Brien>", '<link href=page?a="x>',
    "<!-->", "<!--->", "<!-- x --!>", "<!--!> <body> -->",
  ]) {
    const html = "<head>" + tag + '<meta property="og:title" content="Wanted"></head><body><meta content="Not wanted">';
    for (const body of [html, [...html]]) {
      const { ref, store } = webPage(body, { "content-encoding": "identity" });
      assert.equal((await store.load(ref)).state, "ok", tag);
      assert.match(source, /Wanted/, tag);
      assert.doesNotMatch(source, /Not wanted/, tag);
      store.dispose();
    }
  }
});

function parseWebTitles(t) {
  const previous = globalThis.DOMParser;
  t.after(() => { globalThis.DOMParser = previous; });
  globalThis.DOMParser = class {
    parseFromString(html) { return { title: /<title>(.*?)<\/title>/.exec(html)?.[1], querySelectorAll: () => [] }; }
  };
}

test("UTF-8 and UTF-16 byte order marks override even a conflicting HTTP charset", async (t) => {
  parseWebTitles(t);
  const html = "\uFEFF<head><title>测试</title></head>";
  for (const body of [Buffer.from(html), Buffer.from(html, "utf16le"), Buffer.from(html, "utf16le").swap16()]) {
    const { ref, store } = webPage(body, { "content-type": "text/html; charset=windows-1252" });
    assert.equal((await store.load(ref)).data?.title, "测试");
    store.dispose();
  }
});

test("a Chinese page that names its charset only after a long script is read in that charset", async (t) => {
  parseWebTitles(t);
  const head = "<head><script>" + "x".repeat(2000) + '</script><meta charset="gb2312"><title>';
  const { ref, store } = webPage(Buffer.concat([Buffer.from(head), Buffer.from("b2e2cad4", "hex"), Buffer.from("</title></head>")]));
  t.after(() => store.dispose());
  assert.equal((await store.load(ref)).data.title, "测试");
});

test("plain pages mislabeled with no compression or UTF-8 still show a title or a deletion", async (t) => {
  parseWebTitles(t);
  for (const encoding of ["none", "UTF-8", "utf8"]) {
    for (const status of [200, 404]) {
      const { ref, store } = webPage("<title>Wanted</title>", { "content-encoding": encoding }, status);
      t.after(() => store.dispose());
      const result = await store.load(ref);
      assert.equal(result.state, status === 200 ? "ok" : "gone", encoding);
      if (status === 200) assert.equal(result.data.title, "Wanted");
    }
  }
});

test("an unsupported encoding is a retryable failure and never a week-long empty web card", async (t) => {
  const previous = globalThis.DOMParser;
  t.after(() => { globalThis.DOMParser = previous; });
  globalThis.DOMParser = class {
    parseFromString() { return { title: "", querySelectorAll: () => [] }; }
  };
  for (const encoding of ["zstd", "gzip, zstd", "unknown"]) {
    const { ref, store } = webPage(zlib.zstdCompressSync("<title>Compressed</title>"), { "content-encoding": encoding });
    t.after(() => store.dispose());
    assert.equal((await store.load(ref)).state, "error", encoding);
    assert.equal(store.entries.has(ref.id), false, encoding);
  }
});

test("streaming stops at the real head end, including a split UTF-16 byte order mark", async () => {
  const end = "\uFEFF<head><!-- </head> --><title>More</title></head>";
  const chunks = [...Buffer.from(end + "<body>body</body>", "utf16le")].map(b => Buffer.of(b));
  const { overrides } = fakeWebServer(() => ({ body: chunks }));
  const { request } = loadPlugin(["request"], { overrides });
  const result = await request("https://example.com/page", { stopAtHead: true });
  assert.equal(Buffer.from(result.arrayBuffer).toString("utf16le"), end);
});
