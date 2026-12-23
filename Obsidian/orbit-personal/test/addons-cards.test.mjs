import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import Module from "node:module";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { isAscii } from "../../orbit-core/build/ascii.mjs";
import { KIT_STYLES_PATH, bundleCommonJs, kitRulesInStylesheet, readKitStyleRules } from "../../orbit-core/build/bundler.mjs";
import { commentViolations } from "../../orbit-core/build/comments.mjs";
import { PERSONAL_BANNED_WORDING } from "../../orbit-core/test/helpers/personal-wording.mjs";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { BANNED as BUILD_BANNED } from "../build.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const personalRoot = path.resolve(testDir, "..");
const obsidianRoot = path.dirname(personalRoot);
const pluginRoot = path.join(personalRoot, "plugins", "orbit-tweet-card");

const require = requireWithObsidian(import.meta.url);
const cmViewId = "__orbit_test_cm_view__", cmStateId = "__orbit_test_cm_state__", cmLanguageId = "__orbit_test_cm_language__";
const origRes = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) {
  if (req === "@codemirror/view") return cmViewId;
  if (req === "@codemirror/state") return cmStateId;
  if (req === "@codemirror/language") return cmLanguageId;
  return origRes.call(this, req, ...rest);
};
require.cache[cmViewId] = { id: cmViewId, filename: cmViewId, loaded: true, exports: { Decoration: { none: {}, replace: () => ({}), widget: () => ({}) }, ViewPlugin: { fromClass: () => ({}) }, WidgetType: class {} } };
require.cache[cmLanguageId] = { id: cmLanguageId, filename: cmLanguageId, loaded: true, exports: { syntaxTree: () => ({ resolveInner: () => null }) } };
require.cache[cmStateId] = {
  id: cmStateId,
  filename: cmStateId,
  loaded: true,
  exports: {
    RangeSetBuilder: class {
      constructor() { this.items = []; }
      add(from, to, val) { this.items.push({ from, to, val }); }
      finish() { return { items: this.items }; }
    },
    StateEffect: { define: () => ({ of: v => ({ is: () => true, value: v }) }) },
  },
};
const policy = require("../plugins/orbit-tweet-card/src/policy.js");
const links = require("../plugins/orbit-tweet-card/src/links.js");
const fetcher = require("../plugins/orbit-tweet-card/src/fetch.js");
const storeMod = require("../plugins/orbit-tweet-card/src/store.js");
const renderMod = require("../plugins/orbit-tweet-card/src/render.js");
const OrbitCardsPlugin = require("../plugins/orbit-tweet-card/src/plugin.js");

function mockTransport(responder) {
  return (url, opts, cb) => {
    const req = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    req.end = () => {
      setImmediate(() => {
        const spec = responder(String(url), opts, req);
        const res = new PassThrough();
        res.statusCode = spec.status ?? 200;
        res.headers = spec.headers || {};
        cb(res);
        const chunks = Array.isArray(spec.chunks) ? spec.chunks : [Buffer.from(spec.body || "")];
        let idx = 0;
        const pump = () => {
          if (req.destroyed || idx >= chunks.length) { if (!req.destroyed) res.end(); return; }
          res.write(chunks[idx++]);
          setImmediate(pump);
        };
        pump();
      });
    };
    return req;
  };
}

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

describe("Orbit Cards (Personal opt-in network add-on)", () => {
  it("enforces strict SSRF blocking INCLUDING refusing Fake-IP 198.18.0.0/15 by default (OC-09 A)", async () => {
    for (const bad of [
      "http://198.18.0.1/",
      "https://198.19.255.254/article",
      "http://[::ffff:198.18.0.1]/",
      "http://[::ffff:c612:0001]/",
      "http://127.0.0.1/",
      "http://[::1]/",
      "http://localhost/x",
      "http://sub.localhost/x",
      "http://10.0.0.1/",
      "http://172.16.5.4/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/",
      "http://100.64.0.1/",
      "http://[fc00::1]/",
      "http://[fe80::1]/",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "obsidian://open?vault=x",
      "https://user:pass@example.com/",
    ]) {
      assert.throws(() => policy.validateUrl(bad), /SSRF_BLOCKED|Blocked|Invalid/, `Must block ${bad}`);
    }
    await assert.rejects(
      () => policy.assertSafeUrl("https://proxy-target.example/page", { lookup: async () => [{ address: "198.18.12.34" }] }),
      err => err.code === "SSRF_BLOCKED",
    );
    const ok = await policy.assertSafeUrl("https://example.com/ok", { lookup: publicLookup });
    assert.equal(ok.hostname, "example.com");
  });

  it("formats pasted bare URLs (empty line -> card, inline -> short link) and mutates width & mode", () => {
    const url = "https://x.com/orbitlabs/status/123456789012345";
    assert.equal(links.formatPastedUrl(url, { emptyLine: true }), `[@orbitlabs/012345](${url} "card")`);
    assert.equal(links.formatPastedUrl(url, { emptyLine: false }), `[@orbitlabs/012345](${url})`);

    const ghUrl = "https://github.com/Orbit-Labs-AI/Orbit/pull/42";
    const cardLine = `- [${links.shortLabel(ghUrl)}](${ghUrl} "card")`;
    const resized = links.resizeCardLine(cardLine, 480);
    assert.equal(resized.line, `- [Orbit-Labs-AI/Orbit#42|480](${ghUrl} "card")`);
    assert.equal(links.parseCardLine(resized.line).width, 480);

    const asLink = links.switchLineMode(resized.line, "link");
    assert.equal(asLink.line, `- [Orbit-Labs-AI/Orbit#42](${ghUrl})`);
    const backCard = links.switchLineMode(asLink.line, "card");
    assert.equal(backCard.line, `- [Orbit-Labs-AI/Orbit#42](${ghUrl} "card")`);
  });

  it("fetches X (syndication + oEmbed fallback), GitHub (projects delegation + REST), and Web OG (gzip/deflate/br + </head> early abort)", async () => {
    const xUrl = "https://x.com/orbitlabs/status/999000111";
    const synRes = await fetcher.fetchCard(xUrl, {
      lookup: publicLookup,
      requestImpl: mockTransport(u => (u.includes("syndication")
        ? { status: 200, body: JSON.stringify({ id_str: "999000111", text: "Hello &amp; world", user: { name: "Orbit", screen_name: "orbitlabs" }, favorite_count: 10 }) }
        : { status: 500 })),
    });
    assert.equal(synRes.state, "ok");
    assert.equal(synRes.card.text, "Hello & world");
    assert.equal(synRes.card.poster.handle, "orbitlabs");

    const oeRes = await fetcher.fetchCard(xUrl, {
      lookup: publicLookup,
      requestImpl: mockTransport(u => (u.includes("syndication")
        ? { status: 429, body: "{}" }
        : { status: 200, body: JSON.stringify({ author_name: "Orbit", author_url: "https://twitter.com/orbitlabs", html: "<blockquote><p>Fallback post</p></blockquote>" }) })),
    });
    assert.equal(oeRes.state, "ok");
    assert.equal(oeRes.card.text, "Fallback post");

    const delegated = await fetcher.fetchCard("https://github.com/Orbit-Labs-AI/Orbit/pull/7", {
      projectsApi: { connected: () => true, fetchCard: async () => ({ repo: "Orbit-Labs-AI/Orbit", number: 7, title: "From Projects", state: "open", handle: "dev" }) },
    });
    assert.equal(delegated.card.title, "From Projects");

    const htmlHead = "<!doctype html><html><head><title>Doc</title><meta property=\"og:title\" content=\"Orbit OG\"><meta property=\"og:description\" content=\"Fast preview\"></head>";
    const bigTail = "<body>" + "A".repeat(40000) + "</body></html>";
    for (const [enc, comp] of [["gzip", zlib.gzipSync], ["deflate", zlib.deflateSync], ["br", zlib.brotliCompressSync]]) {
      const webRes = await fetcher.fetchCard("https://example.com/post", {
        lookup: publicLookup,
        requestImpl: mockTransport(() => ({
          status: 200,
          headers: { "content-encoding": enc },
          body: comp(Buffer.from(htmlHead + bigTail)),
        })),
      });
      assert.equal(webRes.state, "ok");
      assert.equal(webRes.card.title, "Orbit OG");
      assert.equal(webRes.card.description, "Fast preview");
    }

    let chunksSent = 0;
    const earlyRes = await fetcher.fetchCard("https://example.com/stream", {
      lookup: publicLookup,
      requestImpl: mockTransport(() => ({
        status: 200,
        chunks: [
          Buffer.from("<html><head><meta property=\"og:title\" content=\"EarlyStop\"></head>"),
          Buffer.from("<body>huge-chunk-2</body>"),
          Buffer.from("<body>huge-chunk-3</body>"),
        ].map(buf => ({ toString: () => buf.toString(), [Symbol.for("buf")]: buf, ...buf })).map((_, i) => {
          chunksSent++;
          return Buffer.from(i === 0 ? "<html><head><meta property=\"og:title\" content=\"EarlyStop\"></head>" : "X".repeat(2048));
        }),
      })),
    });
    assert.equal(earlyRes.state, "ok");
    assert.equal(earlyRes.card.title, "EarlyStop");
    assert.equal(earlyRes.abortedEarly, true);
    assert.ok(chunksSent >= 1);
  });

  it("maintains O(1) Map LRU cache, serialized cache.json write queue, and offline-only localStorage switch", async () => {
    const files = new Map();
    let activeWrites = 0, maxConcurrent = 0;
    const adapter = {
      exists: async p => files.has(p),
      read: async p => files.get(p),
      write: async (p, content) => {
        activeWrites++;
        maxConcurrent = Math.max(maxConcurrent, activeWrites);
        await new Promise(r => setTimeout(r, 10));
        files.set(p, content);
        activeWrites--;
      },
    };
    const st = new storeMod.CardStore({ adapter, cachePath: ".obsidian/plugins/orbit-tweet-card/cache.json", limit: 2 });
    await st.loadFromDisk();
    st.set("https://a.example", { kind: "web", title: "A" });
    st.set("https://b.example", { kind: "web", title: "B" });
    st.get("https://a.example");
    st.set("https://c.example", { kind: "web", title: "C" });
    assert.equal(st.get("https://b.example"), null);
    assert.equal(st.get("https://a.example").card.title, "A");

    await Promise.all([st.saveToDisk(), st.saveToDisk(), st.saveToDisk()]);
    assert.equal(maxConcurrent, 1, "cache.json writes must be strictly serialized");

    const st2 = new storeMod.CardStore({ adapter, cachePath: ".obsidian/plugins/orbit-tweet-card/cache.json", limit: 2 });
    assert.equal(await st2.loadFromDisk(), 2);

    const ls = new Map();
    const app = { loadLocalStorage: k => ls.get(k), saveLocalStorage: (k, v) => ls.set(k, v) };
    assert.equal(storeMod.isOffline(app), false);
    storeMod.setOffline(app, true);
    assert.equal(storeMod.isOffline(app), true);

    let netCalls = 0;
    const offRes = await st2.resolve("https://uncached.example", async () => { netCalls++; return { state: "ok", card: { kind: "web" } }; }, { offline: true });
    assert.equal(offRes.state, "offline");
    assert.equal(netCalls, 0);
  });

  it("renders cards, supports drag-resize callback, and handles cards.switch / cards.resize / cards.refresh agent requests", async () => {
    const env = renderEnv();
    const host = env.doc.createElement("div");
    let resizedTo = null;
    renderMod.renderCard(host, { state: "ok", card: { kind: "x", url: "https://x.com/u/status/1", poster: { name: "Ada", handle: "ada" }, text: "Hi" } }, { url: "https://x.com/u/status/1", width: 420, lang: "zh", onResize: w => { resizedTo = w; } });
    assert.equal(host.style.getPropertyValue("--orbit-card-w"), "420px");
    host.getBoundingClientRect = () => ({ width: 420 });
    const handle = host.querySelector(".orbit-card__resize");
    assert.ok(handle);
    handle.dispatchEvent(Object.assign(env.event("pointerdown"), { clientX: 100 }));
    env.doc.dispatchEvent(Object.assign(env.event("pointermove"), { clientX: 160 }));
    env.doc.dispatchEvent(Object.assign(env.event("pointerup"), { clientX: 160 }));
    assert.equal(resizedTo, 480);

    const noteContent = new Map([["note.md", 'Intro\n[Orbit|420](https://example.com/a "card")\n']]);
    const file = { path: "note.md" };
    const app = {
      vault: {
        adapter: { exists: async () => false, read: async () => "", write: async () => {} },
        getAbstractFileByPath: p => (noteContent.has(p) ? file : null),
        cachedRead: async f => noteContent.get(f.path),
        process: async (f, fn) => { const next = fn(noteContent.get(f.path)); noteContent.set(f.path, next); return next; },
      },
      workspace: { on: () => ({}), iterateAllLeaves: () => {} },
      plugins: { plugins: { "orbit-personal": { settings: { language: "zh-CN" } } } },
    };
    const plugin = new OrbitCardsPlugin(app, { id: "orbit-tweet-card", dir: ".obsidian/plugins/orbit-tweet-card" });
    plugin.registerEditorExtension = () => {};
    plugin.registerMarkdownPostProcessor = () => {};
    plugin.addCommand = () => {};
    await plugin.onload();

    const r1 = await plugin.api.request({ operation: "cards.resize", args: { path: "note.md", line: 2, width: 600 } });
    assert.equal(r1.width, 600);
    assert.ok(noteContent.get("note.md").includes('[Orbit|600](https://example.com/a "card")'));

    const r2 = await plugin.api.request({ operation: "cards.switch", args: { path: "note.md", line: 2, mode: "link" } });
    assert.equal(r2.mode, "link");
    assert.ok(noteContent.get("note.md").includes("[Orbit](https://example.com/a)"));

    const r3 = await plugin.api.request({ operation: "cards.refresh", args: { path: "note.md" } });
    assert.equal(r3.refreshed, true);
    await assert.rejects(() => plugin.api.request({ operation: "cards.resize", args: { path: "note.md", width: "bad" } }), err => err.code === "INVALID_ARGUMENT");
    plugin.onunload();
  });

  it("enforces 0 Kit CSS bytes, 0 child_process, strict rule-note-text separation, 0 comments, and 0 banned wording", async () => {
    const suite = JSON.parse(await readFile(path.join(personalRoot, "suite.json"), "utf8"));
    const manifest = JSON.parse(await readFile(path.join(pluginRoot, "manifest.json"), "utf8"));
    assert.equal(manifest.id, "orbit-tweet-card");
    assert.equal(manifest.version, suite.version);
    assert.equal(manifest.isDesktopOnly, false);

    const res = await bundleCommonJs({
      entryFile: path.join(pluginRoot, "src/plugin.js"),
      sourceRoot: obsidianRoot,
      allowedRoots: [personalRoot, path.join(obsidianRoot, "orbit-core")],
      forbidChildProcess: true,
      validateSyntax: true,
    });
    assert.ok(isAscii(res.bundle));
    assert.equal(res.bundle.includes("orbit-core/styles/tokens.css"), false, "orbit-tweet-card must carry 0 Kit CSS bytes");
    assert.equal(res.bundle.includes("orbit-core/ui/kit-styles"), false);
    assert.equal(res.bundle.includes("child_process"), false);

    const fetchSrc = await readFile(path.join(pluginRoot, "src/fetch.js"), "utf8");
    const policySrc = await readFile(path.join(pluginRoot, "src/policy.js"), "utf8");
    const pluginSrc = await readFile(path.join(pluginRoot, "src/plugin.js"), "utf8");
    const linksSrc = await readFile(path.join(pluginRoot, "src/links.js"), "utf8");
    for (const netSrc of [fetchSrc, policySrc]) {
      assert.equal(/\bvault\b|\beditor\b|cachedRead|getViewData|MarkdownView/.test(netSrc), false, "network modules must never touch vault/editor");
    }
    for (const vaultSrc of [pluginSrc, linksSrc]) {
      assert.equal(/require\(["'](?:node:)?https?["']\)|requestUrl|\bfetch\s*\(/.test(vaultSrc), false, "vault/editor modules must never call network APIs directly");
    }

    const kitRules = await readKitStyleRules(path.join(obsidianRoot, ...KIT_STYLES_PATH.split("/")));
    const css = await readFile(path.join(pluginRoot, "styles.css"), "utf8");
    assert.deepEqual(kitRulesInStylesheet(css, kitRules), []);
    assert.deepEqual(commentViolations("styles.css", css), []);
    assert.equal(BUILD_BANNED.test(css), false);
    assert.equal(PERSONAL_BANNED_WORDING.test(css), false);

    for (const file of await readdir(path.join(pluginRoot, "src"))) {
      const code = await readFile(path.join(pluginRoot, "src", file), "utf8");
      assert.deepEqual(commentViolations(file, code), [], `${file} must have zero comments`);
    }
    const renderSrc = await readFile(path.join(pluginRoot, "src/render.js"), "utf8");
    assert.equal(BUILD_BANNED.test(renderSrc), false);
    assert.equal(PERSONAL_BANNED_WORDING.test(renderSrc), false);
  });

  it("blocks non-http URLs in renderCard, handles hex/out-of-range HTML entities and </head> inside scripts, and observes detached hosts", () => {
    const renderMod = require("../plugins/orbit-tweet-card/src/render.js");
    const fetchApi = require("../plugins/orbit-tweet-card/src/fetch.js");
    const env = renderEnv();
    const host = env.doc.createElement("div");
    renderMod.renderCard(host, {
      state: "ok",
      card: { kind: "web", url: "javascript:alert(1)", title: "Bad", image: "data:text/html,<svg>", description: "d", site: "s" },
    }, { url: "javascript:alert(1)", lang: "en" });
    assert.equal(host.querySelectorAll("a[href]").length, 0);
    assert.equal(host.querySelectorAll("img[src]").length, 0);

    const parsed = fetchApi.parseOgHtml("<head><script>var s = '</head>';</script><meta property=\"og:title\" content=\"Hi &#x41; &#99999999;\"></head>", "https://example.com/");
    assert.equal(parsed.title, "Hi A &#99999999;");

    let observed = 0, disconnected = 0;
    const prevIO = env.doc.defaultView.IntersectionObserver;
    env.doc.defaultView.IntersectionObserver = class {
      constructor(cb) { this.cb = cb; }
      observe() { observed++; }
      disconnect() { disconnected++; }
    };
    try {
      const plugin = new OrbitCardsPlugin({ plugins: { plugins: {} }, vault: { adapter: {} } }, { id: "orbit-tweet-card" });
      plugin.store = { peek: () => null, resolve: async () => ({ state: "error" }), saveToDisk: async () => {} };
      const detached = env.doc.createElement("div");
      plugin.mount(detached, "https://example.com/a", null, null);
      assert.equal(observed, 1, "detached CM6/post-processor host must still use IntersectionObserver");
      plugin.onunload();
      assert.equal(disconnected, 1, "observers must disconnect on unload");
    } finally {
      env.doc.defaultView.IntersectionObserver = prevIO;
    }
  });

  it("blocks IPv6 SSRF bypasses, pins resolved IP + SNI against DNS rebinding (P0-8), and handles malformed redirect / aborted gzip (P0-6)", async () => {
    for (const badIp of [
      "::",
      "::0",
      "::1",
      "0::1",
      "0:0:0:0:0:0:0:1",
      "0:0:0:0:0:ffff:7f00:1",
      "0:0:0:0:0:ffff:127.0.0.1",
      "0:0:0:0:0:ffff:c612:1",
      "::7f00:1",
      "::127.0.0.1",
      "64:ff9b::7f00:1",
      "64:ff9b::127.0.0.1",
      "64:ff9b:1::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "2001:db8::1",
      "2001:0000:4136::1",
      "2002:7f00:0001::1",
      "2002:c612:0001::1",
      "not::valid::ipv6",
    ]) {
      assert.equal(policy.isBlockedIp(badIp), true, `Must block IPv6 ${badIp}`);
    }
    assert.equal(policy.isBlockedIp("2606:2800:220:1:248:1893:25c8:1946"), false);
    assert.equal(policy.isBlockedIp("2002:5db8:d822::1"), false);
    assert.equal(policy.isBlockedIp("::ffff:93.184.216.34"), false);

    let capturedOpts = null;
    const pinnedRes = await fetcher.fetchSafeStream("https://example.com/pin", {
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      requestImpl: (_u, opts, cb) => {
        capturedOpts = opts;
        const req = new EventEmitter();
        req.destroy = () => {};
        req.end = () => {
          setImmediate(() => {
            const res = new PassThrough();
            res.statusCode = 200;
            res.headers = {};
            cb(res);
            res.end("ok");
          });
        };
        return req;
      },
    });
    assert.equal(pinnedRes.body, "ok");
    assert.equal(capturedOpts.servername, "example.com");
    assert.equal(typeof capturedOpts.lookup, "function");
    await new Promise((resolve, reject) => {
      capturedOpts.lookup("example.com", { all: true }, (err, list) => {
        if (err) reject(err);
        else {
          assert.deepEqual(list, [{ address: "93.184.216.34", family: 4 }]);
          resolve();
        }
      });
    });
    await new Promise((resolve, reject) => {
      capturedOpts.lookup("example.com", {}, (err, addr, fam) => {
        if (err) reject(err);
        else {
          assert.equal(addr, "93.184.216.34");
          assert.equal(fam, 4);
          resolve();
        }
      });
    });

    await assert.rejects(
      () => fetcher.fetchSafeStream("https://example.com/bad-redir", {
        lookup: publicLookup,
        requestImpl: mockTransport(() => ({ status: 302, headers: { location: "http://[::1" } })),
      }),
      /Invalid redirect URL/,
    );

    const mkGzipAbort = trigger => fetcher.fetchSafeStream("https://example.com/gz", {
      lookup: publicLookup,
      requestImpl: (_u, _o, cb) => {
        const req = new EventEmitter();
        req.destroy = () => {};
        req.end = () => {
          setImmediate(() => {
            const res = new PassThrough();
            res.statusCode = 200;
            res.headers = { "content-encoding": "gzip" };
            cb(res);
            trigger(res);
          });
        };
        return req;
      },
    });
    await assert.rejects(() => mkGzipAbort(res => res.emit("error", new Error("ECONNRESET"))), /ECONNRESET/);
    await assert.rejects(() => mkGzipAbort(res => res.emit("aborted")), /aborted/i);
  });

  it("guards P0-10 cache.json on early unload, P1-3 github kind/JSON/decodeHtml, P1-4 resize/source-mode/fences, and P2-3 relabel/refresh", async () => {
    const existingCache = JSON.stringify({ schema: 1, entries: [["https://saved.example", { card: { kind: "web", title: "Saved" }, fetched: 1 }]] });
    let resolveRead;
    let writes = 0;
    const files = new Map([[".obsidian/plugins/orbit-tweet-card/cache.json", existingCache]]);
    const slowAdapter = {
      exists: async p => files.has(p),
      read: () => new Promise(r => { resolveRead = r; }),
      write: async (p, content) => { writes++; files.set(p, content); },
    };
    const earlyApp = {
      vault: { adapter: slowAdapter },
      workspace: { on: () => ({}), iterateAllLeaves: () => {} },
      plugins: { plugins: {} },
    };
    const earlyPlugin = new OrbitCardsPlugin(earlyApp, { id: "orbit-tweet-card", dir: ".obsidian/plugins/orbit-tweet-card" });
    earlyPlugin.registerEditorExtension = () => {};
    earlyPlugin.registerMarkdownPostProcessor = () => {};
    earlyPlugin.addCommand = c => c;
    const loadJob = earlyPlugin.onload();
    earlyPlugin.onunload();
    await earlyPlugin.store.saveToDisk();
    assert.equal(writes, 0, "unloading before loadFromDisk completes must never overwrite cache.json");
    assert.equal(files.get(".obsidian/plugins/orbit-tweet-card/cache.json"), existingCache);
    resolveRead(existingCache);
    await loadJob;
    assert.equal(writes, 0);

    const ghDelegated = await fetcher.fetchGitHubCard(
      { kind: "github", repo: "acme/app", itemKind: "pr", number: 9, url: "https://github.com/acme/app/pull/9" },
      {
        projectsApi: {
          connected: () => true,
          lookup: () => ({ kind: "pr", repo: "acme/app", number: 9, title: "Fix", body: "Detailed body", state: "open", handle: "dev" }),
        },
      },
    );
    assert.equal(ghDelegated.card.kind, "github");
    assert.equal(ghDelegated.card.description, "Detailed body");

    await assert.rejects(
      () => fetcher.fetchGitHubCard(
        { kind: "github", repo: "acme/app", itemKind: "issue", number: 2, url: "https://github.com/acme/app/issues/2" },
        { lookup: publicLookup, requestImpl: mockTransport(() => ({ status: 200, body: "<html>bad</html>" })) },
      ),
      /invalid JSON/i,
    );
    await assert.rejects(
      () => fetcher.fetchXCard(
        { kind: "x", id: "123", handle: "u", url: "https://x.com/u/status/123" },
        {
          lookup: publicLookup,
          requestImpl: mockTransport(u => (u.includes("syndication")
            ? { status: 429, body: "{}" }
            : { status: 200, body: "<html>gateway</html>" })),
        },
      ),
      /invalid JSON/i,
    );
    assert.equal(fetcher.decodeHtml("&amp;#x41; &amp;lt; &#x41;"), "&#x41; &lt; A");

    const env = renderEnv();
    const host = env.doc.createElement("div");
    let resizeCalls = 0;
    const cardOk = { state: "ok", card: { kind: "web", url: "https://example.com", title: "T", site: "example.com" } };
    renderMod.renderCard(host, cardOk, { url: "https://example.com", width: 400, lang: "en", onResize: () => { resizeCalls++; } });
    host.getBoundingClientRect = () => ({ width: 400 });
    const handle = host.querySelector(".orbit-card__resize");
    handle.dispatchEvent(Object.assign(env.event("pointerdown"), { clientX: 50 }));
    env.doc.defaultView.dispatchEvent(env.event("blur"));
    env.doc.dispatchEvent(Object.assign(env.event("pointerup"), { clientX: 120 }));
    assert.equal(resizeCalls, 0, "win.blur must cancel drag and detach listeners");

    handle.dispatchEvent(Object.assign(env.event("pointerdown"), { clientX: 50 }));
    renderMod.renderCard(host, cardOk, { url: "https://example.com", width: 400, lang: "en", onResize: () => { resizeCalls++; } });
    env.doc.dispatchEvent(Object.assign(env.event("pointerup"), { clientX: 120 }));
    assert.equal(resizeCalls, 0, "re-rendering host mid-drag must clean up old listeners");

    const obs = require("obsidian");
    const fakeField = Symbol("livePreview");
    obs.editorLivePreviewField = fakeField;
    try {
      const textLines = [
        '[Top](https://example.com/1 "card")',
        "```markdown",
        '[InsideBacktick](https://example.com/2 "card")',
        "```",
        "~~~",
        "https://x.com/u/status/12345",
        "~~~",
        '[After](https://example.com/3 "card")',
      ];
      let offset = 0;
      const lineObjs = textLines.map((text, idx) => {
        const from = offset;
        const to = from + text.length;
        offset = to + 1;
        return { number: idx + 1, from, to, text };
      });
      const makeView = live => ({
        visibleRanges: [{ from: 0, to: lineObjs[lineObjs.length - 1].to }],
        state: {
          field: f => (f === fakeField ? live : undefined),
          selection: { ranges: [] },
          doc: {
            lines: lineObjs.length,
            line: n => lineObjs[n - 1],
            toString: () => textLines.join("\n"),
            lineAt: pos => lineObjs.find(l => pos >= l.from && pos <= l.to) || lineObjs[lineObjs.length - 1],
          },
        },
      });
      const sourceDeco = OrbitCardsPlugin.buildDecorations({ epoch: 0 }, makeView(false));
      assert.equal(sourceDeco.items.length, 0, "Source Mode must not render card decorations");
      const liveDeco = OrbitCardsPlugin.buildDecorations({ epoch: 0 }, makeView(true));
      assert.equal(liveDeco.items.length, 4, "Only lines outside ``` and ~~~ fences may decorate (2 cards x 2 decorations)");
    } finally {
      delete obs.editorLivePreviewField;
    }

    obs.notices.length = 0;
    const listeners = new Map();
    let lang = "zh-CN";
    let leafDispatches = 0;
    const cmds = [];
    const noteFiles = new Map([["a.md", '[A](https://example.com/a "card")']]);
    const p2App = {
      vault: {
        adapter: { exists: async () => false, read: async () => "", write: async () => {} },
        getAbstractFileByPath: p => (noteFiles.has(p) ? { path: p } : null),
        cachedRead: async f => noteFiles.get(f.path),
      },
      workspace: {
        on: (evt, cb) => {
          if (!listeners.has(evt)) listeners.set(evt, []);
          listeners.get(evt).push(cb);
          return { evt, cb };
        },
        iterateAllLeaves: fn => fn({ view: { editor: { cm: { dispatch: () => { leafDispatches++; } } } } }),
      },
      plugins: { plugins: { "orbit-personal": { settings: { get language() { return lang; } } } } },
    };
    const p2 = new OrbitCardsPlugin(p2App, { id: "orbit-tweet-card", dir: ".obsidian/plugins/orbit-tweet-card" });
    p2.registerEditorExtension = () => {};
    p2.registerMarkdownPostProcessor = () => {};
    p2.addCommand = cmd => {
      const reg = { ...cmd, name: `Orbit Cards: ${cmd.name}` };
      cmds.push(reg);
      return reg;
    };
    await p2.onload();
    assert.equal(cmds[2].name, "Orbit Cards: 切换卡片离线模式");
    lang = "en";
    for (const cb of listeners.get("orbit-language:changed") || []) cb();
    assert.equal(cmds[2].name, "Orbit Cards: Toggle cards offline mode");
    cmds[2].callback();
    assert.match(obs.notices[obs.notices.length - 1], /^Toggle cards offline mode:/);

    const beforeDispatches = leafDispatches;
    await p2.api.request({ operation: "cards.refresh", args: { url: "https://example.com/a" } });
    assert.ok(leafDispatches > beforeDispatches, "cards.refresh by url must refresh open views");
    const beforePathDispatches = leafDispatches;
    await p2.api.request({ operation: "cards.refresh", args: { path: "a.md" } });
    assert.ok(leafDispatches > beforePathDispatches, "cards.refresh by path must refresh open views");
    p2.onunload();
  });
});
