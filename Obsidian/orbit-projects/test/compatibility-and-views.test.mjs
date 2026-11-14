import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createMockApp, installObsidianMock, obsidianState, PLUGIN_ROOT } from "./helpers/mock-env.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const OrbitProjectsPlugin = require("../src/plugin.js");
const catalog = require("../src/catalog.js");
const auth = require("../src/auth.js");
const settings = require("../src/settings.js");
const publish = require("../src/publish.js");
const { itemActions, person } = require("../src/detail-view.js");
const { ProjectsView } = require("../src/workspace-view.js");

test("V2-COMP-01: catalog resolves language standalone without orbit-identity and translates every t() string in src/*.js", () => {
  catalog.ensureCatalogs();
  const prevLang = obsidianState.language;
  try {
    obsidianState.language = "zh";
    const appNoIdentity = createMockApp();
    assert.equal(catalog.resolveLanguage(appNoIdentity), "zh-CN");
    catalog.initI18n(appNoIdentity);

    const { t } = require("../../orbit-core/runtime/i18n.js");
    const srcFiles = fs.readdirSync(path.join(PLUGIN_ROOT, "src")).filter(f => f.endsWith(".js"));
    const missing = [];
    for (const file of srcFiles) {
      const code = fs.readFileSync(path.join(PLUGIN_ROOT, "src", file), "utf8");
      for (const m of code.matchAll(/\bt\(\s*"((?:\\.|[^"\\])+)"/g)) {
        const key = m[1].replace(/\\"/g, '"');
        const val = t(key);
        if (val === key && key !== "GitHub") missing.push(`${file}: ${key}`);
      }
    }
    for (const key of [
      "Pull requests", "Issues", "Published",
      "Related to me", "Everyone", "All",
      "GitHub state: Open", "GitHub state: Closed",
      "a pasted token", "the GitHub CLI", "the Git credential",
      "GitHub did not accept the token.", "GitHub's rate limit is reached.",
      "The repository is private or does not exist for this account.",
      "GitHub refused the request.", "GitHub could not be reached.", "GitHub answered with an error.",
    ]) {
      if (t(key) === key) missing.push(`dynamic: ${key}`);
    }
    assert.deepEqual(missing, [], `Missing zh-CN translations:\n${missing.join("\n")}`);

    obsidianState.language = "en";
    assert.equal(catalog.resolveLanguage(appNoIdentity), "en");
  } finally {
    obsidianState.language = prevLang;
  }
});

test("V2-COMP-02: standalone vault without orbit-identity binds folders, connects GitHub, publishes, and hides Create task button", async () => {
  const app = createMockApp({
    files: {
      "Docs/hello.md": "---\ntitle: Standalone\n---\n\nHello standalone\n",
    },
  });
  app.secretStorage.setSecret(auth.SECRET_ID, JSON.stringify({ base: "https://api.github.com", token: "ghp_standalone_1234" }));

  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.0.1" });
  await plugin.onload();
  await plugin.loadBindings();
  try {
    assert.equal(plugin.isManagedVault(), false);
    assert.equal(plugin.identityPending(), false);
    assert.equal(plugin.isMaintainer(), true);
    assert.equal(plugin.canCreateTask(), false);
    assert.equal(plugin.editRefusal("Docs/hello.md"), null);

    // Setting projects creates Tools/obsidian/projects.json — standalone vault must remain standalone (not misclassified as managed!).
    await plugin.setProjects({ docs: { name: "Docs", folder: "Docs", repo: "org/docs" } });
    await plugin.detectManagedVault();
    assert.equal(plugin.isManagedVault(), false);
    assert.equal(plugin.isMaintainer(), true);

    plugin.http = async ({ url }) => {
      if (url.endsWith("/user")) return { status: 200, headers: {}, text: JSON.stringify({ login: "solo-user" }) };
      if (url.endsWith("/repos/org/docs")) return { status: 200, headers: {}, text: JSON.stringify({ default_branch: "main", full_name: "org/docs" }) };
      if (url.includes("/git/ref/heads/main")) return { status: 200, headers: {}, text: JSON.stringify({ object: { sha: "deadbeef" } }) };
      if (url.includes("/git/ref/heads/docs%2F")) return { status: 404, headers: {}, text: "{}" };
      if (url.endsWith("/git/refs")) return { status: 201, headers: {}, text: "{}" };
      if (url.includes("/contents/")) return { status: 201, headers: {}, text: "{}" };
      if (url.endsWith("/pulls")) return { status: 201, headers: {}, text: JSON.stringify({ number: 5, html_url: "https://github.com/org/docs/pull/5" }) };
      return { status: 404, headers: {}, text: "{}" };
    };

    const res = await plugin.connect({ source: "token", token: "ghp_standalone_1234" });
    assert.equal(res.login, "solo-user");
    assert.equal(plugin.connected(), true);

    const published = await plugin.publishPage("Docs/hello.md", { target: "docs/human/en-US/hello.md" });
    assert.equal(published.pr, 5);

    // detail-view renders @login fallback and hides Create task button when Identity task API is absent.
    const host = app._doc.createElement("div");
    itemActions(host, plugin, { name: "Docs", repo: "org/docs" }, { title: "Issue", number: 1, html_url: "https://github.com/org/docs/issues/1" });
    assert.equal(host.children.length, 1, "Only Copy link action rendered without Identity task bridge");
    const who = person(plugin, host, "solo-user");
    assert.equal(who.textContent, "@solo-user");
  } finally {
    plugin.onunload();
  }
});

test("V2-COMP-06: managed vault fails closed while Identity is missing, loading, returning unknown/Promise, then unblocks once verified", async () => {
  const app = createMockApp({
    files: {
      "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["admin"] }),
      "Tools/obsidian/projects.json": JSON.stringify({ schema: 1, projects: { docs: { name: "Docs", folder: "Docs", repo: "org/docs" } } }),
      "Docs/team.md": "---\ntitle: Team Doc\n---\nBody\n",
    },
    enabledPlugins: ["orbit-identity"],
  });

  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.0.1" });
  await plugin.onload();
  await plugin.loadBindings();
  try {
    // 1) Identity missing while managed vault -> strictly fail closed.
    assert.equal(plugin.isManagedVault(), true);
    assert.equal(plugin.identityPending(), true);
    assert.equal(plugin.isMaintainer(), false);
    assert.equal(plugin.connected(), false);
    assert.equal(plugin.canCreateTask(), false);
    assert.equal(plugin.editRefusal("Docs/team.md")?.pending, true);
    const noteFile = app.vault.getAbstractFileByPath("Docs/team.md");
    assert.ok(publish.refusal(plugin, noteFile));
    await assert.rejects(() => plugin.connect({ source: "token", token: "ghp_secret_123456" }));
    await assert.rejects(() => plugin.setProjects({}));

    // 2) Identity loaded but access.can returns "unknown", throws, or returns Promise -> STILL fail closed!
    let verdict = { ok: false, enforced: false, reason: "unknown" };
    app.plugins.plugins["orbit-identity"] = {
      api: {
        version: 1,
        getActor: () => "member",
        isAdmin: () => false,
        access: { can: () => verdict },
      },
    };
    app.workspace.trigger("orbit-identity:changed");
    assert.equal(plugin.identityPending(), false);
    assert.equal(plugin.editRefusal("Docs/team.md")?.pending, true);

    verdict = Promise.resolve({ ok: true });
    assert.equal(plugin.editRefusal("Docs/team.md")?.pending, true);

    app.plugins.plugins["orbit-identity"].api.access.can = () => { throw new Error("not ready"); };
    assert.equal(plugin.editRefusal("Docs/team.md")?.pending, true);

    app.plugins.plugins["orbit-identity"].api.access.can = () => ({ ok: false, enforced: true, owners: ["alice"] });
    const refused = plugin.editRefusal("Docs/team.md");
    assert.deepEqual(refused, { pending: false, owners: ["alice"] });
    assert.match(publish.refusal(plugin, noteFile), /@alice/);

    // 3) Verified ok verdict allows once GitHub connected.
    app.plugins.plugins["orbit-identity"].api.access.can = () => ({ ok: true, enforced: true, owners: ["alice"] });
    assert.equal(plugin.editRefusal("Docs/team.md"), null);
  } finally {
    plugin.onunload();
  }
});

test("V2-COMP-05: api.fetchCard returns null when disconnected, coalesces live fetches, handles 404/410 vs transient errors, and blocks GHE mismatch", async () => {
  const app = createMockApp({
    localStorage: { [settings.API_BASE_STORAGE_KEY]: "https://api.github.com" },
  });
  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.0.1" });
  await plugin.onload();

  let hits = 0;
  let mode = "ok";
  plugin.http = async ({ url }) => {
    hits++;
    if (url.endsWith("/user")) return { status: 200, headers: {}, text: JSON.stringify({ login: "alice" }) };
    if (mode === "offline") throw new Error("ECONNRESET");
    if (mode === "404") return { status: 404, headers: {}, text: '{"message":"Not Found"}' };
    if (mode === "410") return { status: 410, headers: {}, text: '{"message":"Gone"}' };
    if (mode === "500") return { status: 500, headers: {}, text: "err" };
    return {
      status: 200,
      headers: { etag: '"e1"' },
      text: JSON.stringify({
        number: 12,
        title: "Card Title",
        state: "open",
        html_url: "https://github.com/org/repo/issues/12",
        user: { login: "octocat" },
        updated_at: "2026-11-14T00:00:00Z",
      }),
    };
  };

  try {
    // Disconnected -> returns null with zero requests.
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/12"), null);
    assert.equal(hits, 0);

    await plugin.connect({ source: "token", token: "ghp_connected_abc" });
    hits = 0;

    // Transient 500 error returns null WITHOUT locking 60m cooldown.
    mode = "500";
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/12"), null);
    assert.equal(hits, 1);

    // Immediate retry succeeds cleanly and coalesces 3 concurrent requests into 1 fetch, preserving `author`.
    mode = "ok";
    const [a, b, c] = await Promise.all([
      plugin.api.fetchCard("https://github.com/org/repo/issues/12"),
      plugin.api.fetchCard("https://github.com/org/repo/issues/12"),
      plugin.api.fetchCard("https://github.com/org/repo/issues/12"),
    ]);
    assert.equal(hits, 2);
    assert.equal(a.author, "octocat");
    assert.equal(b.title, "Card Title");
    assert.equal(c.number, 12);

    // Subsequent call within 60m reads cache; force: true bypasses cooldown.
    await plugin.api.fetchCard("https://github.com/org/repo/issues/12");
    assert.equal(hits, 2);
    await plugin.api.fetchCard("https://github.com/org/repo/issues/12", { force: true });
    assert.equal(hits, 3);

    // 404/410 returns null by default or { state: "gone", status } when status: true.
    mode = "404";
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/99"), null);
    assert.deepEqual(await plugin.api.fetchCard("https://github.com/org/repo/issues/99", { status: true }), { state: "gone", status: 404 });
    assert.equal(hits, 4, "Second call inside cooldown reuses gone result");

    mode = "410";
    assert.deepEqual(await plugin.api.fetchCard("https://github.com/org/repo/issues/99", { force: true, status: true }), { state: "gone", status: 410 });
    assert.equal(hits, 5);

    // Enterprise apiBase mismatch must make 0 requests for github.com card URLs.
    await plugin.updateSettings({ apiBase: "https://ghe.internal.example/api/v3" });
    await plugin.connect({ source: "token", token: "ghp_enterprise_xyz" });
    hits = 0;
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/12"), null);
    assert.deepEqual(await plugin.api.fetchCard("https://github.com/org/repo/issues/12", { status: true }), { state: "mismatch" });
    assert.equal(hits, 0);
  } finally {
    plugin.onunload();
  }
});

test("SLICE7-16: Published tab auto-refreshes when vault files or metadataCache change or after publishing", async () => {
  const notePath = "Docs/guide.md";
  const text = "---\ntitle: Guide\n---\n\nInitial\n";
  const hash = publish.textHash(publish.prepare(text).text);
  const app = createMockApp({
    files: {
      "Tools/obsidian/projects.json": JSON.stringify({ schema: 1, projects: { docs: { name: "Docs", folder: "Docs", repo: "org/docs" } } }),
      [notePath]: `---\ntitle: Guide\norbit_published: org/docs:docs/guide.md@${hash}#3\n---\n\nInitial\n`,
    },
  });
  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.0.1" });
  await plugin.onload();
  await plugin.loadBindings();
  plugin.settings.source = "token";

  const view = new ProjectsView({ app }, plugin);
  view.view.tab = "published";
  await view.onOpen();
  try {
    await view.loadPublished(plugin.project("docs"));
    view.render();
    assert.equal(view.published.rows.length, 1);
    assert.equal(view.published.rows[0].changed, false);

    // Edit note on disk -> metadataCache / vault modify triggers auto-refresh in Published tab!
    const file = app.vault.getAbstractFileByPath(notePath);
    await app.vault.modify(file, `---\ntitle: Guide\norbit_published: org/docs:docs/guide.md@${hash}#3\n---\n\nEdited body!\n`);
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.equal(view.published.rows[0].changed, true);

    // Restore matching content -> orbit-projects:changed triggers immediate refreshPublished() back to in-step!
    app._files.set(notePath, `---\ntitle: Guide\norbit_published: org/docs:docs/guide.md@${hash}#3\n---\n\nInitial\n`);
    app.workspace.trigger("orbit-projects:changed");
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(view.published.rows[0].changed, false);
  } finally {
    await view.onClose();
    plugin.onunload();
  }
});

test("V2-COMP-01: orbit-projects bundles standalone CSS from orbit-core/styles/* and valid main.js without orbit-identity", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-projects-bundle-test-"));
  try {
    const buildScript = path.resolve(PLUGIN_ROOT, "../orbit-collab-core/build.mjs");
    execFileSync(process.execPath, [buildScript, "--out", outDir], { stdio: "pipe" });
    const css = fs.readFileSync(path.join(outDir, "orbit-projects", "styles.css"), "utf8");
    const main = fs.readFileSync(path.join(outDir, "orbit-projects", "main.js"), "utf8");
    assert.ok(css.includes("/* === orbit-core-styles:begin === */"));
    assert.ok(css.includes("/* === orbit-core-styles:end === */"));
    assert.ok(css.includes(".orbit-ui-btn"));
    assert.ok(css.includes(".orbit-ui-modal"));
    assert.ok(css.includes(".orbit-ui-list-row"));
    assert.ok(css.includes(".orbit-projects-view"));
    new vm.Script(main, { filename: "orbit-projects/main.js" });
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
