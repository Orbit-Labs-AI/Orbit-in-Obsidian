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
const cmViewId = "__orbit_test_cm_view__", cmStateId = "__orbit_test_cm_state__";
const origRes = Module._resolveFilename;
Module._resolveFilename = function (req, ...rest) {
  if (req === "@codemirror/view") return cmViewId;
  if (req === "@codemirror/state") return cmStateId;
  return origRes.call(this, req, ...rest);
};
require.cache[cmViewId] = { id: cmViewId, filename: cmViewId, loaded: true, exports: { Decoration: { none: {}, replace: () => ({}), widget: () => ({}) }, ViewPlugin: { fromClass: () => ({}) }, WidgetType: class {} } };
require.cache[cmStateId] = { id: cmStateId, filename: cmStateId, loaded: true, exports: { RangeSetBuilder: class { add() {} finish() { return {}; } }, StateEffect: { define: () => ({ of: v => ({ is: () => true, value: v }) }) } } };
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
});
