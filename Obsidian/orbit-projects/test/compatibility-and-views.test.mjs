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

test("V2-COMP-01: orbit-projects carries the kit's CSS from orbit-core/styles/* in a valid main.js and keeps only its own rules in styles.css, without orbit-identity", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-projects-bundle-test-"));
  try {
    const buildScript = path.resolve(PLUGIN_ROOT, "../orbit-collab-core/build.mjs");
    execFileSync(process.execPath, [buildScript, "--out", outDir], { stdio: "pipe" });
    const css = fs.readFileSync(path.join(outDir, "orbit-projects", "styles.css"), "utf8");
    const main = fs.readFileSync(path.join(outDir, "orbit-projects", "main.js"), "utf8");
    assert.equal(css.includes("orbit-core-styles"), false);
    assert.equal(/--orbit-ui-radius-s\s*:/.test(css), false);
    assert.ok(css.includes(".orbit-projects-view"));
    for (const id of ["orbit-core/ui/kit-styles.js", "orbit-core/styles/tokens.css", "orbit-core/styles/panel.css", "orbit-core/styles/modals.css", "orbit-core/styles/windowed-list.css"]) {
      assert.ok(main.includes(JSON.stringify(id)), `expected the Projects bundle to carry ${id}`);
    }
    assert.ok(main.includes(".orbit-ui-btn"));
    assert.ok(main.includes(".orbit-ui-modal"));
    assert.ok(main.includes(".orbit-ui-list-row"));
    new vm.Script(main, { filename: "orbit-projects/main.js" });
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

function createMockMenu() {
  const items = [];
  return {
    items,
    addItem(fn) {
      const entry = {
        section: "",
        title: "",
        icon: "",
        handler: null,
        setSection(s) { this.section = s; return this; },
        setTitle(t) { this.title = t; return this; },
        setIcon(i) { this.icon = i; return this; },
        onClick(cb) { this.handler = cb; return this; },
      };
      fn(entry);
      items.push(entry);
      return this;
    },
  };
}

test("S9-04: TFolder right-click file-menu opens project workspace (bound folder + subfolders), deduplicates with split-explorer, and offers maintainer binding", async () => {
  let isAdmin = true;
  const app = createMockApp({
    files: {
      "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["yhyfhgs"] }),
      "Tools/obsidian/projects.json": JSON.stringify({
        schema: 1,
        projects: { orbit: { name: "Orbit", folder: "产品与研发/Orbit", repo: "Orbit-Labs-AI/Orbit" } },
      }),
      "产品与研发/Orbit/README.md": "# Orbit\n",
      "产品与研发/Orbit/Core/spec.md": "# Spec\n",
      "产品与研发/Unbound/idea.md": "# Idea\n",
      "Archive/Old/legacy.md": "# Legacy\n",
    },
    plugins: {
      "orbit-identity": {
        api: {
          version: 1,
          getActor: () => (isAdmin ? "yhyfhgs" : "theasong"),
          isAdmin: () => isAdmin,
          access: { can: () => ({ ok: true, enforced: true, owners: ["yhyfhgs"] }) },
        },
      },
    },
    enabledPlugins: ["orbit-identity"],
  });

  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.1.0" });
  await plugin.onload();
  await plugin.loadBindings();

  let openedProject = null;
  plugin.open = async opts => { openedProject = opts?.project || null; };

  try {
    const boundFolder = app.vault.getAbstractFileByPath("产品与研发/Orbit");
    const subFolder = app.vault.getAbstractFileByPath("产品与研发/Orbit/Core");
    const unboundFolder = app.vault.getAbstractFileByPath("产品与研发/Unbound");
    const archiveFolder = app.vault.getAbstractFileByPath("Archive/Old");

    // 1) Maintainer right-clicks bound folder -> Open project workspace + Edit repository binding…
    const menu1 = createMockMenu();
    plugin.onFileMenu(menu1, boundFolder);
    assert.deepEqual(menu1.items.map(i => i.title), ["Open project workspace", "Edit repository binding…"]);
    menu1.items[0].handler();
    assert.equal(openedProject, "orbit");

    // 2) Maintainer right-clicks subfolder inside bound project -> Open project workspace + Bind GitHub repository…
    openedProject = null;
    const menu2 = createMockMenu();
    plugin.onFileMenu(menu2, subFolder);
    assert.deepEqual(menu2.items.map(i => i.title), ["Open project workspace", "Bind GitHub repository…"]);
    menu2.items[0].handler();
    assert.equal(openedProject, "orbit");

    // 3) When orbit-split-explorer already handles exact bound folder, skip duplicate Open on exact folder, still add on subfolder!
    app.plugins.plugins["orbit-split-explorer"] = { splitActive: true };
    const menuSplitExact = createMockMenu();
    plugin.onFileMenu(menuSplitExact, boundFolder);
    assert.deepEqual(menuSplitExact.items.map(i => i.title), ["Edit repository binding…"]);
    const menuSplitSub = createMockMenu();
    plugin.onFileMenu(menuSplitSub, subFolder);
    assert.deepEqual(menuSplitSub.items.map(i => i.title), ["Open project workspace", "Bind GitHub repository…"]);
    delete app.plugins.plugins["orbit-split-explorer"];

    // 4) Non-maintainer member sees Open project workspace on bound folders, and no bind action on unbound folders.
    isAdmin = false;
    const memberBoundMenu = createMockMenu();
    plugin.onFileMenu(memberBoundMenu, subFolder);
    assert.deepEqual(memberBoundMenu.items.map(i => i.title), ["Open project workspace"]);

    const memberUnboundMenu = createMockMenu();
    plugin.onFileMenu(memberUnboundMenu, unboundFolder);
    assert.equal(memberUnboundMenu.items.length, 0);

    // 5) Forbidden folders (Archive/) never offer repository binding even to maintainers.
    isAdmin = true;
    const archiveMenu = createMockMenu();
    plugin.onFileMenu(archiveMenu, archiveFolder);
    assert.equal(archiveMenu.items.length, 0);
  } finally {
    plugin.onunload();
  }
});

test("S9-05: openBindDialog create/edit/delete, Settings tab actions, and ProjectsView auto-connect + cross-account chip + tab counts", async () => {
  const emptyBin = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-empty-bin-"));
  const prevPath = process.env.PATH;
  const nonExistentGit = path.join(emptyBin, "no-git");
  process.env.PATH = emptyBin;

  const app = createMockApp({
    files: {
      "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["yhyfhgs"] }),
      "产品与研发/轻舟日程/README.md": "# 轻舟日程\n",
    },
    plugins: {
      "orbit-identity": {
        api: {
          version: 1,
          getActor: () => "yhyfhgs",
          isAdmin: () => true,
          access: { can: () => ({ ok: true, enforced: true, owners: ["yhyfhgs"] }) },
        },
      },
      "orbit-sync": { local: { gitBinary: nonExistentGit } },
    },
    enabledPlugins: ["orbit-identity"],
  });
  app.secretStorage.setSecret(
    auth.secretKeyFor("yhyfhgs"),
    JSON.stringify({ base: "https://api.github.com", token: "ghp_yhy_work_token_99" }),
  );

  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.1.0" });
  await plugin.onload();
  await plugin.loadBindings();
  plugin.http = async ({ url }) => {
    if (url.endsWith("/user")) return { status: 200, headers: {}, text: JSON.stringify({ login: "owner-work" }) };
    if (url.includes("/pulls")) {
      return {
        status: 200,
        headers: { etag: '"p1"' },
        text: JSON.stringify([
          { number: 11, title: "Add calendar sync", state: "open", user: { login: "owner-work" }, updated_at: "2026-11-14T10:00:00Z", pull_request: {} },
          { number: 12, title: "Unrelated PR", state: "open", user: { login: "someone" }, updated_at: "2026-11-14T09:00:00Z", pull_request: {} },
        ]),
      };
    }
    return { status: 200, headers: {}, text: "[]" };
  };

  const view = new ProjectsView({ app }, plugin);
  await view.onOpen();
  try {
    // 1) Empty bindings state shows maintainer 1-click Bind button.
    view.render();
    const emptyBindBtn = view.bodyEl.querySelector('[data-action="bind"]');
    assert.ok(emptyBindBtn, "Maintainer sees 1-click Bind GitHub repository… button in empty state");

    // 2) openBindDialog normalizes GitHub URL, suggests ID, and creates binding.
    obsidianState.openModals.length = 0;
    const modal = settings.openBindDialog(plugin, { folder: "产品与研发/轻舟日程" });
    assert.ok(modal);
    const repoInput = modal.contentEl.querySelector('input[data-field="repo"]');
    const idInput = modal.contentEl.querySelector('input[data-field="id"]');
    repoInput.value = "https://github.com/example-org/sample-calendar.git";
    repoInput.dispatchEvent("input");
    assert.equal(idInput.value, "sample-calendar");
    modal.contentEl.querySelector('[data-action="save"]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(plugin.projects().length, 1);
    assert.equal(plugin.project("sample-calendar")?.repo, "example-org/sample-calendar");

    // 3) Disconnected view renders 1-click auto-connect button + live local credential detection hint.
    view.render();
    await new Promise(resolve => setTimeout(resolve, 20));
    const autoBtn = view.bodyEl.querySelector('[data-action="connect-auto"]');
    const hintEl = view.bodyEl.querySelector('[data-role="connect-hint"]');
    assert.ok(autoBtn, "Primary 1-click auto-connect button rendered");
    assert.match(autoBtn.textContent, /@yhyfhgs/);
    assert.match(hintEl.textContent, /@yhyfhgs/);

    // 4) ConnectModal renders auto row without breaking [data-source] hooks, and offers cross-account authorization on mismatch.
    const waitEl = async (fn, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const val = fn();
        if (val) return val;
        await new Promise(resolve => setTimeout(resolve, 15));
      }
      return fn();
    };
    obsidianState.openModals.length = 0;
    const connectModal = plugin.openConnect();
    const manualSources = connectModal.contentEl.querySelectorAll("[data-source]").map(el => el.dataset.source);
    assert.deepEqual(manualSources, ["token", "gh", "git"]);
    connectModal.contentEl.querySelector('[data-action="connect-auto"]').click();
    const allowMismatchBtn = await waitEl(() => connectModal.contentEl.querySelector('[data-action="allow-mismatch"]'));
    assert.ok(allowMismatchBtn, "Offers explicit cross-account authorization button when viewer !== actor");
    allowMismatchBtn.click();
    await waitEl(() => plugin.connection.state().login === "owner-work");
    assert.equal(plugin.connection.state().login, "owner-work");

    // 5) Connected view displays folder badge, cross-account header chip (`TeamHub @yhyfhgs · GitHub @owner-work`), tab counts, and New issue button.
    await view.refresh(true);
    view.render();
    const folderBadge = view.headerEl.querySelector(".orbit-projects-folder-badge");
    const connChip = view.headerEl.querySelector(".orbit-projects-connection-chip");
    assert.equal(folderBadge?.textContent, "产品与研发/轻舟日程");
    assert.equal(connChip?.textContent, "TeamHub @yhyfhgs · GitHub @owner-work");
    assert.match(connChip?.title || "", /automatic GitHub identity/);
    const pullsTab = view.bodyEl.querySelector('[data-tab="pulls"]');
    assert.match(pullsTab?.textContent || "", /1/, "Pull requests tab displays scoped count (1 related PR)");
    assert.ok(view.bodyEl.querySelector('[data-action="new-issue"]'), "New issue button rendered");

    // 6) Settings tab renders Open, Edit, Remove and Bind a folder… controls, and openBindDialog delete removes binding.
    plugin._settingTab.display();
    assert.ok(plugin._settingTab.containerEl.querySelector('[data-action="edit"]'));
    assert.ok(plugin._settingTab.containerEl.querySelector('[data-action="bind"]'));
    const editModal = settings.openBindDialog(plugin, { existing: plugin.project("sample-calendar") });
    editModal.contentEl.querySelector('[data-action="delete"]').click();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(plugin.projects().length, 0);
  } finally {
    await view.onClose();
    plugin.onunload();
    process.env.PATH = prevPath;
    fs.rmSync(emptyBin, { recursive: true, force: true });
  }
});

test("S9-06: performance caches (projectOf, incremental summaries/reviewedByMe, rows() memo, loadPublished stat memo) invalidate accurately", async () => {
  const bindingsMod = require("../src/bindings.js");
  const githubMod = require("../src/github.js");

  // 1) bindings.projectOf longest-prefix match + segment boundary safety.
  const map = {
    parent: { name: "Orbit", folder: "产品与研发/Orbit", repo: "Orbit-Labs-AI/Orbit" },
    nested: { name: "Orbit Core", folder: "产品与研发/Orbit/Core", repo: "Orbit-Labs-AI/orbit-core" },
  };
  assert.equal(bindingsMod.projectOf(map, "产品与研发/Orbit/Core/i18n.md")?.id, "nested");
  assert.equal(bindingsMod.projectOf(map, "产品与研发/Orbit/README.md")?.id, "parent");
  assert.equal(bindingsMod.projectOf(map, "产品与研发/Orbit-Extra/README.md"), null);

  // 2) loadPublished skips cachedRead when file.stat (mtime, size) is unchanged, and re-hashes immediately when mtime updates.
  const notePath = "Docs/perf.md";
  const body = "---\ntitle: Perf\n---\n\nFast body\n";
  const hash = publish.textHash(publish.prepare(body).text);
  const full = `---\ntitle: Perf\norbit_published: org/docs:docs/perf.md@${hash}#9\n---\n\nFast body\n`;
  const stats = new Map([[notePath, { mtime: 1000, size: full.length }]]);
  const app = createMockApp({
    files: {
      "Tools/obsidian/projects.json": JSON.stringify({ schema: 1, projects: { docs: { name: "Docs", folder: "Docs", repo: "org/docs" } } }),
      [notePath]: full,
    },
    fileStats: stats,
  });
  let cachedReadCalls = 0;
  const origCachedRead = app.vault.cachedRead.bind(app.vault);
  app.vault.cachedRead = async file => { cachedReadCalls++; return origCachedRead(file); };

  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.1.0" });
  await plugin.onload();
  await plugin.loadBindings();
  plugin.cache = githubMod.createCache(null, () => plugin.cacheChanged());
  plugin.http = async ({ url }) => ({ status: 200, headers: {}, text: url.endsWith("/user") ? '{"login":"alice"}' : "[]" });
  await plugin.connect({ source: "token", token: "ghp_perf_token_1234" });

  const view = new ProjectsView({ app }, plugin);
  await view.onOpen();
  try {
    const project = plugin.project("docs");
    await view.loadPublished(project);
    assert.equal(cachedReadCalls, 1);
    assert.equal(view.published.rows[0].changed, false);

    // Repeat scan with identical stat -> zero cachedRead calls!
    await view.loadPublished(project);
    assert.equal(cachedReadCalls, 1);

    // Update content + stat.mtime -> re-reads and marks changed: true!
    const updated = `---\ntitle: Perf\norbit_published: org/docs:docs/perf.md@${hash}#9\n---\n\nUpdated body!\n`;
    stats.set(notePath, { mtime: 2000, size: updated.length });
    app._files.set(notePath, updated);
    await view.loadPublished(project);
    assert.equal(cachedReadCalls, 2);
    assert.equal(view.published.rows[0].changed, true);

    // 3) Incremental summaries() + reviewedByMe() stay coherent across additions, overwrites, and clearCache().
    plugin.cache.set("full https://api.github.com/repos/org/docs/issues/42", {
      etag: '"i42"',
      body: { number: 42, title: "Initial title", state: "open", html_url: "https://github.com/org/docs/issues/42", user: { login: "bob" }, updated_at: "2026-11-14T01:00:00Z" },
    });
    assert.equal(plugin.lookup("https://github.com/org/docs/issues/42")?.title, "Initial title");
    assert.equal(plugin.reviewedByMe("org/docs", 42), false);

    plugin.cache.set("full https://api.github.com/repos/org/docs/pulls/42/reviews?per_page=100", {
      etag: '"r42"',
      body: [{ id: 1, user: { login: "alice" }, state: "APPROVED" }],
    });
    assert.equal(plugin.reviewedByMe("org/docs", 42), true);

    // Overwriting an existing cache key updates summary cleanly.
    plugin.cache.set("full https://api.github.com/repos/org/docs/issues/42", {
      etag: '"i42-v2"',
      body: { number: 42, title: "Updated title", state: "closed", html_url: "https://github.com/org/docs/issues/42", user: { login: "bob" }, updated_at: "2026-11-14T02:00:00Z" },
    });
    assert.equal(plugin.lookup("https://github.com/org/docs/issues/42")?.title, "Updated title");

    await plugin.clearCache();
    assert.equal(plugin.lookup("https://github.com/org/docs/issues/42"), null);
    assert.equal(plugin.reviewedByMe("org/docs", 42), false);
  } finally {
    await view.onClose();
    plugin.onunload();
  }
});
