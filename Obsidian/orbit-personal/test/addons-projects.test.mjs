import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { isAscii } from "../../orbit-core/build/ascii.mjs";
import { KIT_STYLES_PATH, bundleCommonJs, evaluateBundleTranslators, extractTranslationKeys, kitRulesInStylesheet, readKitStyleRules } from "../../orbit-core/build/bundler.mjs";
import { commentViolations } from "../../orbit-core/build/comments.mjs";
import { PERSONAL_BANNED_WORDING, bannedWordingIn } from "../../orbit-core/test/helpers/personal-wording.mjs";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { BANNED as BUILD_BANNED } from "../build.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const personalRoot = path.resolve(testDir, "..");
const obsidianRoot = path.dirname(personalRoot);
const pluginRoot = path.join(personalRoot, "plugins", "orbit-projects");

const require = requireWithObsidian(import.meta.url);
const { KIT_STYLE_ATTRIBUTE } = require("../../orbit-core/ui/kit-styles.js");
const { place } = require("../core/store-layout.js");
const catalog = require("../plugins/orbit-projects/src/catalog.js");
const bindings = require("../plugins/orbit-projects/src/bindings.js");
const auth = require("../plugins/orbit-projects/src/auth.js");
const github = require("../plugins/orbit-projects/src/github.js");
const publish = require("../plugins/orbit-projects/src/publish.js");
const viewMod = require("../plugins/orbit-projects/src/view.js");
const OrbitProjectsPlugin = require("../plugins/orbit-projects/src/plugin.js");

function makeMemoryVault() {
  const files = new Map();
  let writes = [];
  return {
    files,
    writes,
    adapter: {
      exists: async p => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
      read: async p => { if (!files.has(p)) throw new Error(`Missing ${p}`); return files.get(p); },
      write: async (p, content) => { writes.push(p); files.set(p, content); },
      mkdir: async () => {},
      list: async dir => {
        const prefix = dir ? `${dir}/` : "";
        return { files: [...files.keys()].filter(k => k.startsWith(prefix) && !k.slice(prefix.length).includes("/")), folders: [] };
      },
    },
    getAbstractFileByPath: () => null,
    createFolder: async () => {},
    cachedRead: async f => files.get(f.path) || "",
  };
}

function offline(plugin) {
  plugin.signIn = async () => ({ token: "", source: "none", host: "github.com" });
  plugin.github = new github.GitHubClient({
    requestImpl: () => {
      const req = new EventEmitter();
      req.write = req.destroy = () => {};
      req.end = () => setImmediate(() => req.emit("error", Object.assign(new Error("getaddrinfo ENOTFOUND api.github.com"), { code: "ENOTFOUND" })));
      return req;
    },
  });
}

function mockHttps(responder) {
  return (url, opts, cb) => {
    const req = new EventEmitter();
    let reqBody = "";
    req.write = chunk => { reqBody += String(chunk); };
    req.destroy = () => {};
    req.end = () => {
      setImmediate(() => {
        const spec = responder(String(url), opts, reqBody);
        const res = new PassThrough();
        res.statusCode = spec.status ?? 200;
        res.headers = spec.headers || {};
        cb(res);
        if (spec.body !== undefined) res.end(Buffer.isBuffer(spec.body) ? spec.body : Buffer.from(spec.body));
        else res.end();
      });
    };
    return req;
  };
}

describe("Orbit Projects (Personal opt-in network add-on)", () => {
  it("stores bindings in Orbit/projects.json, publications in Orbit/data/publications/, snapshots in plugin dir, with 4-tier nested longest-prefix match (OC-94)", async () => {
    const vault = makeMemoryVault();
    const saved = await bindings.changeBindings(vault, () => [
      { repo: "acme/root-repo", folder: "" },
      { repo: "acme/app", folder: "Projects/App" },
      { repo: "acme/app-docs", folder: "Projects/App/Docs" },
      { repo: "acme/fallback", folder: "Other", isDefault: true },
    ]);
    assert.ok(vault.files.has(place("projects")));
    assert.equal([...vault.files.keys()].some(k => k.includes(".orbit-projects")), false);

    const loaded = await bindings.loadBindings(vault);
    assert.equal(loaded.length, 4);
    assert.deepEqual(bindings.matchProjectWithTier(loaded, "Projects/App/Docs"), { project: loaded[2], tier: 1 });
    assert.deepEqual(bindings.matchProjectWithTier(loaded, "Projects/App/Docs/guide.md"), { project: loaded[2], tier: 2 });
    assert.deepEqual(bindings.matchProjectWithTier(loaded, "Projects/App/src.md"), { project: loaded[1], tier: 2 });
    assert.deepEqual(bindings.matchProjectWithTier(loaded, "Unbound/note.md"), { project: loaded[0], tier: 3 });

    const noRoot = saved.filter(p => p.folder !== "");
    assert.equal(bindings.matchProjectWithTier(noRoot, "Unbound/note.md").tier, 4);
    assert.equal(bindings.matchProject(noRoot, "Unbound/note.md").repo, "acme/fallback");

    const pub = await bindings.savePublication(vault, { path: "Projects/App/spec.md", repo: "acme/app", number: 12, url: "https://github.com/acme/app/issues/12", title: "Spec" });
    assert.ok(vault.files.has(`${place("publications")}/${pub.id}.json`));
    const pubs = await bindings.readPublications(vault);
    assert.equal(pubs.records.length, 1);

    const snapP = bindings.snapshotPath(".obsidian/plugins/orbit-projects", "acme/app");
    assert.equal(snapP, ".obsidian/plugins/orbit-projects/snapshots/acme_app.json");
  });

  it("resolves auth in gh -> git credential fill (GIT_TERMINAL_PROMPT=0) -> SecretStorage order", async () => {
    let seenEnv = null;
    const r1 = await auth.resolveAuth({}, {
      execImpl: (_cmd, _args, opts, cb) => { seenEnv = opts.env; cb(null, "ghp_from_gh\n"); },
    });
    assert.equal(r1.source, "gh");
    assert.equal(r1.token, "ghp_from_gh");
    assert.equal(seenEnv.GIT_TERMINAL_PROMPT, "0");

    const r2 = await auth.resolveAuth({}, {
      execImpl: (_cmd, _args, _opts, cb) => cb(new Error("no gh")),
      spawnImpl: (_cmd, _args, opts) => {
        seenEnv = opts.env;
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.stdin = { end: () => { child.stdout.end("username=u\npassword=git_tok\n"); child.emit("close", 0); } };
        child.kill = () => {};
        return child;
      },
    });
    assert.equal(r2.source, "git");
    assert.equal(r2.token, "git_tok");
    assert.equal(seenEnv.GIT_TERMINAL_PROMPT, "0");

    const secrets = new Map();
    const app = { secretStorage: { getSecret: async k => secrets.get(k), setSecret: async (k, v) => secrets.set(k, v) } };
    await auth.saveSecretToken(app, "sec_tok");
    const r3 = await auth.resolveAuth(app, {
      execImpl: (_c, _a, _o, cb) => cb(new Error("no gh")),
      spawnImpl: () => { const c = new EventEmitter(); c.stdin = { end: () => c.emit("close", 1) }; c.kill = () => {}; return c; },
    });
    assert.equal(r3.source, "secret");
    assert.equal(r3.token, "sec_tok");
  });

  it("supports GraphQL-first + REST fallback, gzip/br decompression, and ETag/304 zero-disk-write", async () => {
    const client = new github.GitHubClient({
      requestImpl: mockHttps((url, opts) => {
        if (url.endsWith("/graphql")) {
          return {
            status: 200,
            headers: { "content-encoding": "br" },
            body: zlib.brotliCompressSync(Buffer.from(JSON.stringify({
              data: {
                repository: {
                  pullRequests: { nodes: [{ number: 5, title: "GraphQL PR", state: "OPEN", isDraft: false, url: "https://github.com/a/b/pull/5", updatedAt: "2026-12-01T00:00:00Z", body: "PR body", additions: 30, deletions: 10, changedFiles: 2, reviewDecision: "REVIEW_REQUIRED", author: { login: "alice" }, labels: { nodes: [{ name: "feat" }] }, commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] } }] },
                  issues: { nodes: [{ number: 6, title: "GraphQL Issue", state: "OPEN", url: "https://github.com/a/b/issues/6", updatedAt: "2026-12-01T00:00:00Z", body: "", author: { login: "alice" }, labels: { nodes: [] }, comments: { totalCount: 1 } }] },
                },
              },
            }))),
          };
        }
        return { status: 404, body: "{}" };
      }),
    });
    const gqlRes = await client.fetchRepoItems("a/b", { token: "tok" });
    assert.equal(gqlRes.source, "graphql");
    assert.equal(gqlRes.pulls[0].review, "pending");
    assert.equal(gqlRes.pulls[0].checks, "success");
    client.dispose();

    let restCalls = 0;
    const restClient = new github.GitHubClient({
      requestImpl: mockHttps((url, opts) => {
        if (url.endsWith("/graphql")) return { status: 500, body: JSON.stringify({ message: "fail" }) };
        restCalls++;
        if (opts.headers["If-None-Match"] === '"e1"') return { status: 304 };
        const data = url.includes("/pulls")
          ? [{ number: 9, title: "REST PR", state: "open", html_url: "https://github.com/a/b/pull/9", updated_at: "2026-12-01T00:00:00Z", user: { login: "bob" }, labels: [] }]
          : [{ number: 10, title: "REST Issue", state: "open", html_url: "https://github.com/a/b/issues/10", updated_at: "2026-12-01T00:00:00Z", user: { login: "bob" }, labels: [] }];
        return { status: 200, headers: { etag: '"e1"', "content-encoding": "gzip" }, body: zlib.gzipSync(Buffer.from(JSON.stringify(data))) };
      }),
    });
    const vault = makeMemoryVault();
    const plugin = new OrbitProjectsPlugin({ vault, workspace: { on: () => ({}), trigger: () => {}, getLeavesOfType: () => [] }, plugins: { plugins: {} } }, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects" });
    plugin.github = restClient;
    plugin.auth = { token: "tok", source: "gh", host: "github.com" };
    plugin.repoCache = new Map();
    plugin.notifyListeners = new Set();

    await plugin.refreshRepo("a/b");
    const writesAfterFirst = vault.writes.length;
    assert.equal(writesAfterFirst, 1);
    await plugin.refreshRepo("a/b");
    assert.equal(vault.writes.length, writesAfterFirst, "HTTP 304 must trigger zero disk writes");
    assert.ok(restCalls >= 4);
    restClient.dispose();
  });

  it("strips frontmatter, comments, card markers, and wikilinks while preserving code blocks on publish", () => {
    const raw = [
      "---",
      "added: 2026-12-01",
      "---",
      "# Release Plan",
      "Visible %%secret comment%% <!-- html note --> text.",
      'See [Orbit|480](https://example.com/x "card") and [[Folder/Spec|The Spec]] and ![[img.png]].',
      "```md",
      "%%keep inside code%% [[KeepLink]]",
      "```",
    ].join("\n");
    const out = publish.preparePublishPayload(raw, "Fallback");
    assert.equal(out.title, "Release Plan");
    assert.equal(out.stripped.frontmatter, 1);
    assert.equal(out.stripped.comments, 2);
    assert.equal(out.stripped.cards, 1);
    assert.equal(out.stripped.wikilinks, 2);
    assert.equal(out.body.includes("secret comment"), false);
    assert.equal(out.body.includes("html note"), false);
    assert.ok(out.body.includes("[Orbit](https://example.com/x)"));
    assert.ok(out.body.includes("The Spec"));
    assert.ok(out.body.includes("%%keep inside code%% [[KeepLink]]"));
  });

  it("renders Req 8 UI with 40px header, diff micro-bar, CI ring, review badge, strict safe HTML, task creation, keyboard nav, and Notify providers", async () => {
    const env = renderEnv();
    const prevDoc = globalThis.document;
    globalThis.document = env.doc;
    try {
      const createdTasks = [];
      const provided = new Map();
      const listeners = new Map();
      const vault = makeMemoryVault();
      const app = {
        vault,
        workspace: {
          on: (evt, cb) => { if (!listeners.has(evt)) listeners.set(evt, []); listeners.get(evt).push(cb); return { evt, cb }; },
          trigger: (evt, ...a) => { for (const fn of listeners.get(evt) || []) fn(...a); },
          getLeavesOfType: () => [],
        },
        plugins: {
          plugins: {
            "orbit-personal": { settings: { language: "en" }, api: { workspace: { createTask: async v => { createdTasks.push(v); return v; } } } },
            "orbit-notify": { api: { provide: (id, spec) => { provided.set(id, spec); return () => provided.delete(id); }, withdraw: id => provided.delete(id) } },
          },
        },
      };
      const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects" });
      plugin.registerView = () => {};
      plugin.addCommand = () => {};
      offline(plugin);
      await plugin.onload();
      await plugin.api.request({ operation: "projects.set", args: { repo: "acme/site", folder: "Site" } });
      plugin.repoCache.set("acme/site", {
        pulls: [{ kind: "pr", repo: "acme/site", number: 11, title: "Refactor view", state: "open", url: "https://github.com/acme/site/pull/11", updatedAt: "2026-12-04T00:00:00Z", body: "Safe <script>alert(1)</script> ![pic](https://evil.example/a.png)", handle: "dev", additions: 80, deletions: 20, review: "pending", checks: "success", labels: ["ui"] }],
        issues: [],
      });
      plugin.loadDetail = async () => ({ comments: [{ id: 1, handle: "dev", body: "Looks <img src=https://evil.example/x.png> good" }], files: [{ filename: "a.js", status: "modified", additions: 80, deletions: 20 }], checks: [{ name: "ci", status: "success" }], commits: [{ sha: "abc1234", message: "init", handle: "dev" }] });

      assert.ok(provided.has("orbit-projects:reviews"));
      assert.ok(provided.has("orbit-projects:news"));
      assert.equal(provided.get("orbit-projects:reviews").list().length, 1);

      const view = new viewMod.ProjectsView({ app }, plugin);
      view.contentEl = env.doc.createElement("div");
      env.doc.body.appendChild(view.contentEl);
      await view.onOpen();

      assert.ok(view.contentEl.querySelector(".orbit-proj-header"));
      assert.ok(view.contentEl.querySelector(".orbit-proj-diffbar"));
      assert.ok(view.contentEl.querySelector(".orbit-proj-ci--success"));
      assert.ok(view.contentEl.querySelector(".orbit-proj-badge--pending"));

      view.handleKey({ key: "j", target: view.contentEl, preventDefault() {} });
      assert.equal(view.selectedIdx, 0);
      await view.openItem(plugin.itemsOf("acme/site").pulls[0]);

      const detail = view.contentEl.querySelector(".orbit-proj-detail");
      assert.ok(detail);
      assert.equal(detail.querySelectorAll("script").length, 0);
      assert.equal(detail.querySelectorAll("img").length, 0, "remote images must never auto-fetch");

      const taskBtn = [...detail.querySelectorAll("button")].find(b => b.textContent === "Create task");
      assert.ok(taskBtn);
      taskBtn.dispatchEvent(env.event("click"));
      await new Promise(r => setImmediate(r));
      assert.equal(createdTasks.length, 1);
      assert.match(createdTasks[0].title, /acme\/site#11/);
      assert.equal(createdTasks[0].description, "https://github.com/acme/site/pull/11");
      assert.equal(createdTasks[0].body, undefined);

      const status = await plugin.api.request({ operation: "projects.status" });
      assert.equal(status.projectsCount, 1);

      const kitBefore = env.doc.head.children.filter(n => n.getAttribute?.(KIT_STYLE_ATTRIBUTE));
      assert.ok(kitBefore.length > 0);
      plugin.onunload();
      assert.equal(provided.size, 0, "Notify providers must be withdrawn on unload");
      const kitAfter = env.doc.head.children.filter(n => n.getAttribute?.(KIT_STYLE_ATTRIBUTE));
      assert.deepEqual(kitAfter, [], "kit styles must be released on unload");
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it("enforces self-contained tokens.css once, 100% catalog coverage, PROCESS_MODULES, rule-note-text, 0 comments, and 0 banned wording", async () => {
    const suite = JSON.parse(await readFile(path.join(personalRoot, "suite.json"), "utf8"));
    const manifest = JSON.parse(await readFile(path.join(pluginRoot, "manifest.json"), "utf8"));
    assert.equal(manifest.id, "orbit-projects");
    assert.equal(manifest.version, suite.version);
    assert.equal(manifest.isDesktopOnly, true);

    assert.deepEqual(bannedWordingIn(catalog), [], "catalog.js must contain zero PERSONAL_BANNED_WORDING");
    for (const [k, v] of Object.entries(catalog)) {
      assert.equal(BUILD_BANNED.test(k), false, `catalog key banned: ${k}`);
      assert.equal(BUILD_BANNED.test(v), false, `catalog value banned: ${v}`);
    }

    const res = await bundleCommonJs({
      entryFile: path.join(pluginRoot, "src/plugin.js"),
      sourceRoot: obsidianRoot,
      allowedRoots: [personalRoot, path.join(obsidianRoot, "orbit-core")],
      forbidChildProcess: false,
      validateSyntax: true,
    });
    assert.ok(isAscii(res.bundle), "bundle must be pure ASCII");
    assert.equal(res.bundle.split(`"${KIT_STYLES_PATH}/tokens.css": (module, exports) => {`).length - 1, 1, "orbit-projects must bundle tokens.css exactly once");

    const translators = await evaluateBundleTranslators(res.bundle, { instantiate: true });
    const missing = extractTranslationKeys(res.bundle).filter(k => !translators.some(m => m.hasTranslation(k)));
    assert.deepEqual(missing, [], `Missing translation keys: ${missing.join(", ")}`);

    for (const id of res.modules) {
      const code = await readFile(path.join(obsidianRoot, id), "utf8");
      if (code.includes("child_process")) {
        assert.equal(id, "orbit-personal/plugins/orbit-projects/src/auth.js", `Only auth.js may use child_process, found in ${id}`);
      }
    }

    for (const netFile of ["auth.js", "github.js"]) {
      const code = await readFile(path.join(pluginRoot, "src", netFile), "utf8");
      assert.equal(/\bvault\b|\beditor\b|cachedRead|getViewData|MarkdownView/.test(code), false, `${netFile} must not read vault/editor`);
    }
    for (const localFile of ["bindings.js", "publish.js", "view.js", "plugin.js"]) {
      const code = await readFile(path.join(pluginRoot, "src", localFile), "utf8");
      assert.equal(/require\(["'](?:node:)?https?["']\)|requestUrl|\bfetch\s*\(/.test(code), false, `${localFile} must not make network calls directly`);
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
      for (const m of code.matchAll(/\bt\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) {
        assert.equal(BUILD_BANNED.test(m[2]), false, `${file} banned t(): ${m[2]}`);
        assert.equal(PERSONAL_BANNED_WORDING.test(m[2]), false, `${file} banned t(): ${m[2]}`);
      }
    }
  });

  it("blocks backtick XSS and non-http links, preserves filter focus, ignores empty quick-issue, and handles non-JSON 502", async () => {
    const env = renderEnv();
    const prevDoc = globalThis.document;
    globalThis.document = env.doc;
    try {
      const host = env.doc.createElement("div");
      const rendered = viewMod.renderSafeBody(host, "Check `<img src=x onerror=alert(1)>` and <script>bad()</script>");
      assert.equal(rendered.querySelectorAll("img").length, 0);
      assert.equal(rendered.querySelectorAll("script").length, 0);
      assert.ok(rendered.textContent.includes("<img src=x onerror=alert(1)>"));
      assert.equal(viewMod.safeHttpUrl("javascript:alert(1)"), "");
      assert.equal(viewMod.safeHttpUrl("https://github.com/acme/site/pull/1"), "https://github.com/acme/site/pull/1");

      const badRes = new (require("node:events").EventEmitter)();
      badRes.statusCode = 502;
      badRes.headers = { "content-type": "text/html" };
      const gh = new github.GitHubClient({
        requestImpl: (_u, _o, cb) => {
          const req = new (require("node:events").EventEmitter)();
          req.write = () => {};
          req.end = () => { cb(badRes); badRes.emit("data", Buffer.from("<html>Bad Gateway</html>")); badRes.emit("end"); };
          req.destroy = () => {};
          return req;
        },
      });
      await assert.rejects(() => gh.request("https://api.github.com/repos/acme/site"), /GitHub HTTP 502/);
      gh.dispose();

      let quickIssues = 0;
      const listeners = new Map();
      const app = {
        vault: makeMemoryVault(),
        workspace: {
          on: (evt, cb) => { if (!listeners.has(evt)) listeners.set(evt, []); listeners.get(evt).push(cb); return { evt, cb }; },
          trigger: (evt, ...a) => { for (const fn of listeners.get(evt) || []) fn(...a); },
          getLeavesOfType: () => [],
        },
        plugins: { plugins: {} },
      };
      const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects" });
      plugin.registerView = () => {};
      plugin.addCommand = () => {};
      offline(plugin);
      await plugin.onload();
      plugin.boundProjects = [{ repo: "acme/site", folder: "Site" }];
      plugin.repoCache.set("acme/site", {
        pulls: [{ kind: "pr", repo: "acme/site", number: 1, title: "Alpha", state: "open", url: "javascript:alert(1)", body: "" }],
        issues: [],
      });
      plugin.createQuickIssue = async () => { quickIssues++; };
      const view = new viewMod.ProjectsView({ app }, plugin);
      view.contentEl = env.doc.createElement("div");
      await view.onOpen();
      const firstFilter = view.filterEl;
      firstFilter.value = "Alp";
      firstFilter.dispatchEvent(env.event("input"));
      assert.equal(view.filterEl, firstFilter, "typing in filter must not rebuild/destroy input node");
      firstFilter.value = "   ";
      firstFilter.dispatchEvent(env.event("input"));
      const newIssueBtn = [...view.contentEl.querySelectorAll("button")].find(b => b.textContent === "New issue" || b.textContent === "新建议题");
      assert.ok(newIssueBtn);
      newIssueBtn.dispatchEvent(env.event("click"));
      assert.equal(quickIssues, 0, "empty filter must not create a literal placeholder issue");
      await view.openItem(plugin.itemsOf("acme/site").pulls[0]);
      assert.equal([...view.contentEl.querySelectorAll("a")].filter(a => String(a.getAttribute("href") || "").startsWith("javascript:")).length, 0);
      plugin.onunload();
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it("handles P0-6 compressed abort/error, P2-1 4MiB limit and null fetchCard, P1-12 host/EPIPE, and P1-13 fenced/non-first-line H1", async () => {
    const mkCompressedClient = trigger => new github.GitHubClient({
      requestImpl: (_u, _o, cb) => {
        const req = new EventEmitter();
        req.write = () => {};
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
    const errClient = mkCompressedClient(res => {
      res.emit("error", new Error("ECONNRESET"));
    });
    await assert.rejects(() => errClient.request("https://api.github.com/repos/a/b"), /ECONNRESET/);
    errClient.dispose();

    const abortClient = mkCompressedClient(res => {
      res.emit("aborted");
    });
    await assert.rejects(() => abortClient.request("https://api.github.com/repos/a/b"), /aborted/i);
    abortClient.dispose();

    const bigClient = new github.GitHubClient({
      requestImpl: mockHttps(() => ({
        status: 200,
        body: Buffer.alloc(github.MAX_RESPONSE_BYTES + 64, 97),
      })),
    });
    await assert.rejects(() => bigClient.request("https://api.github.com/repos/a/b"), /too large/i);
    bigClient.dispose();

    const nullCardClient = new github.GitHubClient({
      requestImpl: mockHttps(() => ({ status: 204, body: "" })),
    });
    assert.equal(await nullCardClient.fetchCard("https://github.com/a/b/issues/1"), null);
    nullCardClient.dispose();

    let calledExec = 0;
    let calledSpawn = 0;
    for (const badHost of ["-evil.com", "github.com\nprotocol=http", "bad host", "a..b", ""]) {
      assert.equal(auth.isSafeHost(badHost), false);
      const res = await auth.resolveAuth({}, {
        host: badHost,
        execImpl: () => { calledExec++; },
        spawnImpl: () => { calledSpawn++; return new EventEmitter(); },
      });
      assert.equal(res.token, "");
    }
    assert.equal(calledExec, 0);
    assert.equal(calledSpawn, 0);

    const epipeTok = await auth.runGitCredential("github.com", () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stdin = new EventEmitter();
      child.stdin.end = () => {
        child.stdin.emit("error", Object.assign(new Error("EPIPE"), { code: "EPIPE" }));
        child.emit("close", 1);
      };
      child.kill = () => {};
      return child;
    });
    assert.equal(epipeTok, "");

    const codeOnly = "```bash\n# install deps\nnpm i\n```\nBody text";
    const p1 = publish.preparePublishPayload(codeOnly, "NoteFallback");
    assert.equal(p1.title, "NoteFallback");
    assert.ok(p1.body.includes("# install deps"));

    const delayedH1 = "Intro line\n\n```py\n# fake title\n```\n\n# Real Heading\n\nAfter body";
    const p2 = publish.preparePublishPayload(delayedH1, "NoteFallback");
    assert.equal(p2.title, "Real Heading");
    assert.equal(p2.body.includes("# Real Heading"), false);
    assert.ok(p2.body.includes("# fake title"));
    assert.ok(p2.body.includes("Intro line"));
    assert.ok(p2.body.includes("After body"));
  });

  it("covers P1-1 request-changes/detailToken/act-sync and P1-2 unload-during-auth/auto-sync/edit-binding/revealLeaf", async () => {
    const env = renderEnv();
    const prevDoc = globalThis.document;
    const obs = require("obsidian");
    obs.notices.length = 0;
    globalThis.document = env.doc;
    try {
      const vault = makeMemoryVault();
      await bindings.changeBindings(vault, () => [{ id: "acme/old:Site", repo: "acme/old", folder: "Site" }]);
      let revealed = null;
      const fakeLeaf = { view: null };
      let viewRenders = 0;
      const listeners = new Map();
      const app = {
        vault,
        workspace: {
          on: (evt, cb) => {
            if (!listeners.has(evt)) listeners.set(evt, []);
            listeners.get(evt).push(cb);
            return { evt, cb };
          },
          trigger: () => {},
          getLeavesOfType: () => [fakeLeaf],
          revealLeaf: async leaf => { revealed = leaf; },
        },
        plugins: { plugins: { "orbit-personal": { settings: { language: "en" } } } },
      };

      const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects" });
      plugin.registerView = () => {};
      plugin.addCommand = () => {};
      const view = new viewMod.ProjectsView({ app }, plugin);
      view.contentEl = env.doc.createElement("div");
      const origRender = view.render.bind(view);
      view.render = () => { viewRenders++; origRender(); };
      fakeLeaf.view = view;
      await view.onOpen();
      assert.equal(view.activeRepo, "");

      offline(plugin);
      await plugin.onload();
      assert.ok(viewRenders >= 2, "onload must refresh open views after loading bindings");
      assert.equal(view.activeRepo, "acme/old", "render must auto-sync activeRepo to first bound project");

      await plugin.open({ repo: "acme/old" });
      assert.equal(revealed, fakeLeaf, "open() must reveal reused leaf");

      const updated = await plugin.bindProject({
        repo: "acme/new",
        folder: "Site",
        previousId: "acme/old:Site",
        previousRepo: "acme/old",
        previousFolder: "Site",
      });
      assert.equal(updated.length, 1);
      assert.equal(updated[0].repo, "acme/new");
      assert.equal(view.activeRepo, "acme/new", "render must auto-sync when activeRepo was replaced");

      let saveClick = null;
      let textCalls = 0;
      const sp = obs.Setting.prototype;
      const origSetName = sp.setName;
      const origAddText = sp.addText;
      const origAddButton = sp.addButton;
      sp.setName = function () { return this; };
      sp.addText = function (cb) {
        textCalls++;
        const ctrl = { setValue: () => ctrl, onChange: fn => { if (textCalls === 1) fn("not a repo"); return ctrl; } };
        cb(ctrl);
        return this;
      };
      sp.addButton = function (cb) {
        const btn = { setButtonText: () => btn, setCta: () => btn, onClick: fn => { saveClick = fn; return btn; } };
        cb(btn);
        return this;
      };
      try {
        const modal = new OrbitProjectsPlugin.BindProjectModal(app, plugin, {});
        modal.contentEl = env.doc.createElement("div");
        modal.onOpen();
        const noticesBefore = obs.notices.length;
        await saveClick();
        assert.ok(obs.notices.length > noticesBefore, "BindProjectModal must surface error in Notice");
      } finally {
        if (origSetName === undefined) delete sp.setName;
        else sp.setName = origSetName;
        if (origAddText === undefined) delete sp.addText;
        else sp.addText = origAddText;
        if (origAddButton === undefined) delete sp.addButton;
        else sp.addButton = origAddButton;
      }

      const pr1 = { kind: "pr", repo: "acme/new", number: 1, title: "One", state: "open", url: "https://github.com/acme/new/pull/1", body: "B1" };
      const pr2 = { kind: "pr", repo: "acme/new", number: 2, title: "Two", state: "open", url: "https://github.com/acme/new/pull/2", body: "B2" };
      plugin.repoCache.set("acme/new", { pulls: [pr1, pr2], issues: [] });

      let resolveSlow;
      plugin.loadDetail = (_repo, num) => (num === 1
        ? new Promise(r => { resolveSlow = r; })
        : Promise.resolve({ headSha: "c0ffee", comments: [{ id: 2, handle: "u", body: "Fast PR2" }], files: [], checks: [], commits: [] }));
      const pSlow = view.openItem(pr1);
      await view.openItem(pr2);
      resolveSlow({ comments: [{ id: 1, handle: "u", body: "Slow PR1" }], files: [], checks: [], commits: [] });
      await pSlow;
      assert.equal(view.selected.number, 2);
      assert.equal(view.detail.comments[0].body, "Fast PR2");

      const acts = [];
      plugin.act = async (kind, item, data) => {
        acts.push({ kind, num: item.number, data });
        if (kind === "state") {
          plugin.repoCache.set("acme/new", { pulls: [pr1, { ...pr2, state: data.state }], issues: [] });
        }
      };
      plugin.loadDetail = async () => ({ comments: [{ id: 9, handle: "u", body: "Updated" }], files: [], checks: [], commits: [] });
      view.renderBody();
      const reqChangesBtn = [...view.contentEl.querySelectorAll("button")].find(b => b.textContent === "Request changes");
      const commentInput = view.contentEl.querySelector(".orbit-proj-detail__actions input");
      const nBefore = obs.notices.length;
      reqChangesBtn.dispatchEvent(env.event("click"));
      assert.equal(acts.length, 0, "empty Request changes must be refused");
      assert.ok(obs.notices.length > nBefore);

      commentInput.value = "Please fix edge case";
      reqChangesBtn.dispatchEvent(env.event("click"));
      await new Promise(r => setImmediate(r));
      assert.equal(acts.length, 1);
      assert.deepEqual(acts[0].data, { event: "REQUEST_CHANGES", body: "Please fix edge case", headSha: "c0ffee" });

      const closeBtn = [...view.contentEl.querySelectorAll("button")].find(b => b.textContent === "Close");
      closeBtn.dispatchEvent(env.event("click"));
      await new Promise(r => setImmediate(r));
      await new Promise(r => setImmediate(r));
      assert.equal(view.selected.state, "closed");
      assert.ok([...view.contentEl.querySelectorAll("button")].some(b => b.textContent === "Reopen"));

      plugin.onunload();

      let providedLate = 0;
      let latePlugin;
      const lateApp = {
        vault: makeMemoryVault(),
        workspace: {
          on: () => ({}),
          trigger: () => {},
          getLeavesOfType: () => [{ view: { render: () => latePlugin.onunload() } }],
        },
        plugins: { plugins: { "orbit-notify": { api: { provide: () => { providedLate++; return () => {}; } } } } },
      };
      latePlugin = new OrbitProjectsPlugin(lateApp, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects" });
      latePlugin.registerView = () => {};
      latePlugin.addCommand = () => {};
      offline(latePlugin);
      await latePlugin.onload();
      assert.equal(providedLate, 0, "unloading during resolveAuth must not leak notify providers");
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
