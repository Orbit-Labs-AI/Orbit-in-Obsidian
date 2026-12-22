import assert from "node:assert/strict";
import { Transform } from "node:stream";
import test from "node:test";
import zlib from "node:zlib";
import * as fixtures from "./fixtures.mjs";
import { cards, startCards, ID } from "./cards.mjs";
import { recordingProvider, refOf } from "./plugin-host.mjs";
import { allowTestHttp, loopback, PUBLIC_IP } from "./http.mjs";

function fakeIpNetwork(t) {
  const hosts = ["example.com", "cdn.syndication.twimg.com", "api.github.com"];
  const host = cards(t, { addresses: Object.fromEntries(hosts.map(name => [name, "198.18.0.37"])) });
  const { dns, http, https } = host.network.builtins;
  const lookup = t.mock.method(dns, "lookup");
  const sockets = [http, https].map(transport => t.mock.method(transport, "request"));
  const counts = () => ({
    lookups: lookup.mock.callCount(),
    sockets: sockets.reduce((total, spy) => total + spy.mock.callCount(), 0),
  });
  return Object.assign(host, { counts });
}

test("X and GitHub cards ask their fixed API hosts through Obsidian's request function, so a fake-IP resolver never refuses them", async (t) => {
  const { source, counts, network, app } = fakeIpNetwork(t);
  const { fetchPost } = source("providers/x");
  const { githubProvider, resolve } = source("registry");
  network.route("GET", url => url.hostname === "cdn.syndication.twimg.com", { json: { ...fixtures.reply, id_str: "1001" } });
  network.route("GET", "https://api.github.com/repos/acme/widgets", { json: { full_name: "acme/widgets", description: "Widgets", stargazers_count: 3 } });
  assert.equal((await fetchPost("1001")).state, "ok");
  const repo = await githubProvider.fetch(resolve("https://github.com/acme/widgets", true), { app });
  assert.equal(repo.state, "ok");
  assert.deepEqual(network.calls.map(call => new URL(call.url).hostname), ["cdn.syndication.twimg.com", "api.github.com"]);
  assert.deepEqual(counts(), { lookups: 0, sockets: 0 }, "no DNS lookup and no socket of Node's own");
});

test("the fixed-host request refuses any host but the X and GitHub API hosts", async (t) => {
  const { source, network } = cards(t);
  const { fixedHostRequest } = source("fetch");
  await assert.rejects(fixedHostRequest("https://example.com/"), /blocked-url/);
  await assert.rejects(fixedHostRequest("http://api.github.com/repos/a/b"), /blocked-url/);
  assert.equal(network.calls.length, 0);
});

test("a web card whose address resolves into a reserved range is refused without a request, in a state of its own", async (t) => {
  const { source, counts } = fakeIpNetwork(t);
  const { webProvider, resolve } = source("registry");
  const result = await webProvider.fetch(resolve("https://example.com/guide", true));
  assert.equal(result.state, "refused");
  assert.equal(counts().lookups, 1);
  assert.equal(counts().sockets, 0, "the refusal comes before any socket");
});

test("a refused web card keeps a cached copy on screen and offers Retry, and the refusal is remembered", async (t) => {
  const { plugin, dom } = await startCards(t);
  const provider = recordingProvider("fake", { fetch: async () => ({ state: "refused", reason: "blocked-address" }) });
  const ref = refOf(provider, "page");
  const first = await plugin.store.load(ref);
  assert.equal(first.state, "refused");
  assert.equal(plugin.store.peek(ref)?.state, "refused", "the refusal is remembered for a while");
  await plugin.store.load(ref);
  assert.equal(provider.calls.fetch, 2, "a load after the remembered refusal asks again only when the caller loads");
  const host = dom.document.body.createDiv("tweet-card-host");
  plugin.mount(host, ref, null, { sourcePath: "Note.md" }, null);
  const status = provider.calls.status.at(-1);
  assert.equal(status.state, "refused");
  assert.equal(typeof status.retry, "function", "a refused card offers Retry");
});

test("unloading Cards closes web requests, releases waiting callers and ignores late answers", async (t) => {
  const { plugin, network, source, clock, unload } = await startCards(t, { addresses: { "example.com": PUBLIC_IP } });
  const { resolve } = source("registry");
  const { MAX_PARALLEL } = source("store");
  const requests = t.mock.method(network.builtins.https, "request");
  network.route("GET", () => true, { latency: 30000, text: "late" });
  const ref = n => resolve(`https://example.com/slow/${n}`, true);
  const pending = Array.from({ length: MAX_PARALLEL + 1 }, (_, i) => plugin.store.load(ref(i)));
  await clock.advance(0);
  assert.equal(requests.mock.callCount(), MAX_PARALLEL);
  await unload(ID);
  assert.ok(requests.mock.calls.every(call => call.arguments[0].signal.aborted && call.result.destroyed));
  const results = await Promise.all([...pending, plugin.store.load(ref("after"))]);
  assert.ok(results.every(result => result.state === "error"));
  assert.equal(requests.mock.callCount(), MAX_PARALLEL);
  assert.equal(plugin.store.loading.size, 0);
  assert.equal(plugin.store.failures.size, 0);
});

test("a late X response after unload does not start the text fallback", async (t) => {
  const pending = Promise.withResolvers();
  const { source, network, clock } = cards(t);
  network.route("GET", () => true, () => pending.promise);
  const { CardStore } = source("store");
  const { resolve } = source("registry");
  const store = new CardStore(null, () => {});
  t.after(() => store.dispose());
  const loading = store.load(resolve("https://x.com/sample/status/123", false));
  await clock.advance(0);
  assert.equal(network.calls.length, 1);
  store.dispose();
  pending.resolve({ status: 429 });
  await clock.advance(0);
  assert.equal(network.calls.length, 1);
  assert.equal((await loading).state, "error");
  assert.equal(store.failures.size, 0);
});

test("the request deadline covers the DNS lookup", async (t) => {
  const { source, clock, network } = cards(t);
  t.mock.method(network.builtins.dns, "lookup", () => {});
  const { request } = source("fetch");
  const { fetchable } = source("links");
  const pending = request("https://example.com/slow-resolver", { timeout: 50, validateUrl: fetchable });
  const result = assert.rejects(pending, { message: "timeout" });
  await clock.advance(50);
  await result;
});

test("a fetch that never answers frees its slot at the job deadline, so the next card starts", async (t) => {
  const { source, clock } = cards(t);
  const { CardStore, FETCH_JOB_DEADLINE_MS, MAX_PARALLEL } = source("store");
  const signals = [];
  const provider = recordingProvider("fake", { fetch: (_, { signal }) => { signals.push(signal); return new Promise(() => {}); } });
  const store = new CardStore(null, () => {}, new Map([["fake", provider]]));
  const loads = Array.from({ length: MAX_PARALLEL + 1 }, (_, index) => store.load(refOf(provider, `p${index}`)));
  await clock.advance(0);
  assert.equal(provider.calls.fetch, MAX_PARALLEL, "the queue holds the fifth card");
  await clock.advance(FETCH_JOB_DEADLINE_MS);
  assert.equal(provider.calls.fetch, MAX_PARALLEL + 1, "the fifth card starts once the deadline frees a slot");
  assert.ok(signals.slice(0, MAX_PARALLEL).every(signal => signal?.aborted));
  assert.equal(signals.at(-1).aborted, false);
  const results = await Promise.all(loads.slice(0, MAX_PARALLEL));
  assert.ok(results.every((result) => result.state === "error"), "each stalled card ends in its error state");
  store.dispose();
});

test("X's text fallback gets the rest of the post's time budget, not a fresh timeout", async (t) => {
  const { source, clock, network } = cards(t);
  const { fetchPost, X_FETCH_BUDGET_MS } = source("providers/x");
  const late = Promise.withResolvers();
  network.route("GET", url => url.hostname.includes("syndication"), { status: 429, text: "slow down", latency: X_FETCH_BUDGET_MS - 10 });
  network.route("GET", url => url.hostname === "publish.x.com", () => late.promise);
  let outcome = null;
  fetchPost("5").then(() => { outcome = "resolved"; }, error => { outcome = error.message; });
  await clock.advance(X_FETCH_BUDGET_MS - 10);
  assert.equal(network.calls.length, 2, "the oEmbed fallback was asked");
  assert.equal(outcome, null);
  await clock.advance(10);
  assert.notEqual(outcome, null, "the post settles at its budget");
  late.resolve({ status: 404 });
  await clock.advance(0);
});

test("a GitHub card that needs a connection is not requested again on every mount", async (t) => {
  const { CardStore } = cards(t).source("store");
  const provider = recordingProvider("github", { fetch: async () => ({ state: "connect" }) });
  const store = new CardStore(null, () => {}, new Map([["github", provider]]));
  const ref = refOf(provider, "repo:acme/private");
  assert.equal((await store.load(ref)).state, "connect");
  assert.equal(store.peek(ref)?.state, "connect");
  assert.equal(provider.calls.fetch, 1);
});

test("singleHop decompresses gzip, deflate, and br responses from a real HTTP server without stream-closed race, and still rejects truncated streams", async (t) => {
  const html = "<!doctype html><html><head><title>Compressed Page</title></head><body><p>" + "hello world ".repeat(400) + "</p></body></html>";
  const partial = Promise.withResolvers();
  const send = await loopback(t, (req, res) => {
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
      res.write(body.subarray(0, 12));
      void partial.promise.then(() => res.socket?.destroy());
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const { source } = cards(t, {
    addresses: { "public.example": PUBLIC_IP },
    builtins: { http: { request: (options, callback) => send(options, response => {
      if (options.path === "/truncated") response.once("data", () => partial.resolve());
      callback(response);
    }) } },
  });
  const { request } = source("fetch");
  const allowHttp = allowTestHttp(source("links").fetchable);
  for (const path of ["/gzip", "/deflate", "/br"]) {
    const res = await request(`http://public.example${path}`, { validateUrl: allowHttp });
    assert.equal(res.status, 200, path);
    assert.equal(res.text, html, path);
  }
  const headOnly = await request("http://public.example/gzip", { validateUrl: allowHttp, stopAtHead: true, truncate: true });
  assert.equal(headOnly.status, 200);
  assert.match(headOnly.text, /<title>Compressed Page<\/title>/);
  await assert.rejects(() => request("http://public.example/truncated", { validateUrl: allowHttp }), /aborted|stream-closed|unexpected end/i);
});

function webPages(t) {
  const { source, dom, network } = cards(t, { addresses: { "example.com": PUBLIC_IP } });
  const { CardStore } = source("store");
  const { resolve } = source("registry");
  const { https } = network.builtins;
  const send = https.request;
  t.mock.method(https, "request", (options, callback) => send(options, res => {
    if (!res.headers["x-bytewise"]) return callback(res);
    const bytes = new Transform({
      transform(chunk, _, done) {
        for (const byte of chunk) this.push(Buffer.of(byte));
        done();
      },
    });
    callback(Object.assign(bytes, { statusCode: res.statusCode, headers: res.headers }));
    res.pipe(bytes);
  }));
  const proto = dom.window.DOMParser.prototype;
  const parse = proto.parseFromString;
  const parser = t.mock.method(proto, "parseFromString", function (html, kind) {
    const doc = parse.call(this, html, kind);
    const title = doc.querySelector("title");
    if (title && !doc.title) doc.head.appendChild(title);
    return doc;
  });
  function webPage(body, headers = {}, status = 200) {
    const ref = resolve("https://example.com/report", true);
    if (Array.isArray(body)) {
      headers["x-bytewise"] = "true";
      body = body.join("");
    }
    network.route("GET", ref.url, { status, headers: { "content-type": "text/html", ...headers }, body });
    return { ref, store: new CardStore(null, () => {}) };
  }
  return { source, network, webPage, parser };
}

test("only real head boundaries stop a web card, even when markup arrives one byte at a time", async (t) => {
  const { webPage, parser } = webPages(t);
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
      const [source] = parser.mock.calls.at(-1).arguments;
      assert.match(source, /Wanted/, tag);
      assert.doesNotMatch(source, /Not wanted/, tag);
      store.dispose();
    }
  }
});

test("UTF-8 and UTF-16 byte order marks override even a conflicting HTTP charset", async (t) => {
  const { webPage } = webPages(t);
  const html = "\uFEFF<head><title>测试</title></head>";
  for (const body of [Buffer.from(html), Buffer.from(html, "utf16le"), Buffer.from(html, "utf16le").swap16()]) {
    const { ref, store } = webPage(body, { "content-type": "text/html; charset=windows-1252" });
    assert.equal((await store.load(ref)).data?.title, "测试");
    store.dispose();
  }
});

test("a Chinese page that names its charset only after a long script is read in that charset", async (t) => {
  const { webPage } = webPages(t);
  const head = "<head><script>" + "x".repeat(2000) + '</script><meta charset="gb2312"><title>';
  const { ref, store } = webPage(Buffer.concat([Buffer.from(head), Buffer.from("b2e2cad4", "hex"), Buffer.from("</title></head>")]));
  t.after(() => store.dispose());
  assert.equal((await store.load(ref)).data.title, "测试");
});

test("plain pages mislabeled with no compression or UTF-8 still show a title or a deletion", async (t) => {
  const { webPage } = webPages(t);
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
  const { webPage } = webPages(t);
  for (const encoding of ["zstd", "gzip, zstd", "unknown"]) {
    const { ref, store } = webPage(zlib.zstdCompressSync("<title>Compressed</title>"), { "content-encoding": encoding });
    t.after(() => store.dispose());
    assert.equal((await store.load(ref)).state, "error", encoding);
    assert.equal(store.entries.has(ref.id), false, encoding);
  }
});

test("streaming stops at the real head end, including a split UTF-16 byte order mark", async (t) => {
  const end = "\uFEFF<head><!-- </head> --><title>More</title></head>";
  const chunks = [...Buffer.from(end + "<body>body</body>", "utf16le")].map(b => Buffer.of(b));
  const { source, network } = webPages(t);
  const { request } = source("fetch");
  network.route("GET", "https://example.com/page", { body: Buffer.concat(chunks), headers: { "x-bytewise": "true" } });
  const result = await request("https://example.com/page", { stopAtHead: true });
  assert.equal(Buffer.from(result.arrayBuffer).toString("utf16le"), end);
});

test("webProvider survives '</head>' inside script tags, matches meta attributes case-insensitively, and skips empty content", async (t) => {
  const { network, source } = cards(t, { addresses: { "example.com": PUBLIC_IP } });
  const { resolve, webProvider } = source("registry");
  const headers = { "content-type": "text/html; charset=utf-8" };
  const html = [
    "<!doctype html><html><head>",
    "<script>const tpl = '</head>';</script>",
    '<meta property="OG:TITLE" content="">',
    '<meta name="TWITTER:TITLE" content="Actual Case-Insensitive Title">',
    '<meta property="og:description" content="Clean metadata summary">',
    "<title>Fallback Title</title>",
    "</head><body><meta property=\"og:title\" content=\"Body Poison\"></body></html>",
  ].join("");
  const ref = resolve("https://example.com/docs/guide", true);
  network.route("GET", ref.url, { headers, body: html });
  const res = await webProvider.fetch(ref);
  assert.equal(res.state, "ok");
  assert.equal(res.data.title, "Actual Case-Insensitive Title");
  assert.equal(res.data.text, "Clean metadata summary");

  const scriptBodyHtml = [
    "<!doctype html><html><head>",
    '<script>var x="<body>";</script>',
    '<meta property="og:title" content="Real OG Title">',
    '<meta property="og:description" content="Real OG Summary">',
    "<title>Fallback Title</title>",
    '</head><body><meta property="og:title" content="Body Poison"></body></html>',
  ].join("");
  const second = resolve("https://example.com/spa", true);
  network.route("GET", second.url, { headers, body: scriptBodyHtml });
  const res2 = await webProvider.fetch(second);
  assert.equal(res2.state, "ok");
  assert.equal(res2.data.title, "Real OG Title");
  assert.equal(res2.data.text, "Real OG Summary");
});
