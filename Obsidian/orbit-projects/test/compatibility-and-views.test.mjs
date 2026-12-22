import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import loader from "../../orbit-testkit/loader.cjs";
import { projectDevice } from "./helpers/project-host.mjs";
import { mountView } from "./helpers/project-view.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url));

test("catalog resolves language standalone without orbit-identity and translates every t() string in src/*.js", async context => {
  const { app: appNoIdentity, host, source } = await projectDevice(context, { language: "zh" });
  const catalog = source("orbit-projects/src/catalog.js");
  catalog.ensureCatalogs();
  assert.equal(catalog.resolveLanguage(appNoIdentity), "zh-CN");
  catalog.initI18n(appNoIdentity);

  const { t } = source("orbit-core/runtime/i18n.js");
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

  host.obsidian.getLanguage = () => "en";
  assert.equal(catalog.resolveLanguage(appNoIdentity), "en");
});

test("standalone vault without orbit-identity binds folders, connects GitHub, publishes, and hides Create task button", async t => {
  const { app, plugin, dom, source } = await projectDevice(t, {
    version: "0.0.1",
    files: {
      "Docs/hello.md": "---\ntitle: Standalone\n---\n\nHello standalone\n",
    },
  });
  const auth = source("orbit-projects/src/auth.js");
  const parts = source("orbit-projects/src/view-parts.js");
  app.secretStorage.setSecret(auth.SECRET_ID, JSON.stringify({ base: "https://api.github.com", token: "ghp_standalone_1234" }));

  await plugin.load();
  await plugin.loadBindings();
  try {
    assert.equal(plugin.isManagedVault(), false);
    assert.equal(plugin.identityPending(), false);
    assert.equal(plugin.isMaintainer(), true);
    assert.equal(plugin.canCreateTask(), false);
    assert.equal(plugin.editRefusal("Docs/hello.md"), null);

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

    const host = dom.document.createElement("div");
    const who = parts.person(plugin, host, "solo-user");
    assert.equal(who.textContent, "@solo-user");
  } finally {
    plugin.unload();
  }
});

test("managed vault fails closed while Identity is missing, loading, returning unknown/Promise, then unblocks once verified", async t => {
  const { app, plugin, source } = await projectDevice(t, {
    version: "0.0.1",
    files: {
      "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["admin"] }),
      "Tools/obsidian/projects.json": JSON.stringify({ schema: 1, projects: { docs: { name: "Docs", folder: "Docs", repo: "org/docs" } } }),
      "Docs/team.md": "---\ntitle: Team Doc\n---\nBody\n",
    },
    enabledPlugins: ["orbit-identity"],
  });

  const publish = source("orbit-projects/src/publish.js");
  await plugin.load();
  await plugin.loadBindings();
  try {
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

    app.plugins.plugins["orbit-identity"].api.access.can = () => ({ ok: false, owners: ["alice", "not a login"] });
    assert.deepEqual(plugin.editRefusal("Docs/team.md"), { pending: false, owners: ["alice"] }, "a verdict that does not say whether rules are enforced refuses");

    app.plugins.plugins["orbit-identity"].api.access.can = () => ({ ok: true, enforced: true, owners: ["alice"] });
    assert.equal(plugin.editRefusal("Docs/team.md"), null);
  } finally {
    plugin.unload();
  }
});

test("api.fetchCard returns null when disconnected, coalesces live fetches, handles 404/410 vs transient errors, and blocks GHE mismatch", async t => {
  const { app, plugin, source } = await projectDevice(t, { version: "0.0.1" });
  const settings = source("orbit-projects/src/settings.js");
  app.saveLocalStorage(settings.API_BASE_STORAGE_KEY, "https://api.github.com");
  await plugin.load();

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
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/12"), null);
    assert.equal(hits, 0);

    await plugin.connect({ source: "token", token: "ghp_connected_abc" });
    hits = 0;

    mode = "500";
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/12"), null);
    assert.equal(hits, 1);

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

    await plugin.api.fetchCard("https://github.com/org/repo/issues/12");
    assert.equal(hits, 2);
    await plugin.api.fetchCard("https://github.com/org/repo/issues/12", { force: true });
    assert.equal(hits, 3);

    mode = "404";
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/99"), null);
    assert.deepEqual(await plugin.api.fetchCard("https://github.com/org/repo/issues/99", { status: true }), { state: "gone", status: 404 });
    assert.equal(hits, 4, "Second call inside cooldown reuses gone result");

    mode = "410";
    assert.deepEqual(await plugin.api.fetchCard("https://github.com/org/repo/issues/99", { force: true, status: true }), { state: "gone", status: 410 });
    assert.equal(hits, 5);

    await plugin.updateSettings({ apiBase: "https://ghe.internal.example/api/v3" });
    await plugin.connect({ source: "token", token: "ghp_enterprise_xyz" });
    hits = 0;
    assert.equal(await plugin.api.fetchCard("https://github.com/org/repo/issues/12"), null);
    assert.deepEqual(await plugin.api.fetchCard("https://github.com/org/repo/issues/12", { status: true }), { state: "mismatch" });
    assert.equal(hits, 0);
  } finally {
    plugin.unload();
  }
});

test("Published tab auto-refreshes when vault files or metadataCache change or after publishing", async t => {
  const notePath = "Docs/guide.md";
  const text = "---\ntitle: Guide\n---\n\nInitial\n";
  const publish = loader.createSandbox({}).source("orbit-projects/src/publish.js");
  const hash = publish.textHash(publish.prepare(text).text);
  const device = await projectDevice(t, {
    version: "0.0.1",
    files: {
      "Tools/obsidian/projects.json": JSON.stringify({ schema: 1, projects: { docs: { name: "Docs", folder: "Docs", repo: "org/docs" } } }),
      [notePath]: `---\ntitle: Guide\norbit_published: org/docs:docs/guide.md@${hash}#3\n---\n\nInitial\n`,
    },
  });
  const { app, plugin, source } = device;
  const { PUBLISHED_RESCAN_DELAY_MS } = source("orbit-projects/src/workspace-view.js");
  await plugin.load();
  await plugin.loadBindings();
  plugin.settings.source = "token";
  plugin.http = async () => ({ status: 404, headers: {}, text: "{}" });

  const h = await mountView(device, { tab: "published" });
  h.view.onOpen();
  await h.settle();
  assert.equal(h.view.published.rows.length, 1);
  assert.equal(h.view.published.rows[0].changed, false);
  assert.equal(h.view.bodyEl.querySelectorAll(".orbit-projects-row[data-kind=\"published\"]").length, 1);

  const file = app.vault.getAbstractFileByPath(notePath);
  await app.vault.modify(file, `---\ntitle: Guide\norbit_published: org/docs:docs/guide.md@${hash}#3\n---\n\nEdited body!\n`);
  await h.clock.advance(PUBLISHED_RESCAN_DELAY_MS);
  await h.settle();
  assert.equal(h.view.published.rows[0].changed, true);

  await app.vault.modify(file, `---\ntitle: Guide\norbit_published: org/docs:docs/guide.md@${hash}#3\n---\n\nInitial\n`);
  app.workspace.trigger("orbit-projects:changed", { reason: "published", keys: [notePath] });
  await h.settle();
  assert.equal(h.view.published.rows[0].changed, false);
});

test("orbit-projects carries the kit's CSS from orbit-core/styles/* in a valid main.js and keeps only its own rules in styles.css, without orbit-identity", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-projects-bundle-test-"));
  try {
    const buildScript = path.resolve(PLUGIN_ROOT, "../orbit-collab-core/build.mjs");
    execFileSync(process.execPath, [buildScript, "--out", outDir], { stdio: "pipe" });
    const css = fs.readFileSync(path.join(outDir, "orbit-projects", "styles.css"), "utf8");
    const main = fs.readFileSync(path.join(outDir, "orbit-projects", "main.js"), "utf8");
    assert.equal(css.includes("orbit-core-styles"), false);
    assert.equal(/--orbit-ui-radius-s\s*:/.test(css), false);
    assert.ok(css.includes(".orbit-projects-view"));
    for (const id of ["orbit-core/ui/kit-styles-runtime.js", "orbit-core/styles/tokens.css", "orbit-core/styles/panel.css", "orbit-core/styles/modals.css", "orbit-core/styles/windowed-list.css"]) {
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

test("TFolder right-click file-menu opens project workspace (bound folder + subfolders), deduplicates with split-explorer, and offers maintainer binding", async t => {
  let isAdmin = true;
  const { app, plugin, host } = await projectDevice(t, {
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

  await plugin.load();
  await plugin.loadBindings();

  let openedProject = null;
  plugin.open = async opts => { openedProject = opts?.project || null; };

  try {
    const boundFolder = app.vault.getAbstractFileByPath("产品与研发/Orbit");
    const subFolder = app.vault.getAbstractFileByPath("产品与研发/Orbit/Core");
    const unboundFolder = app.vault.getAbstractFileByPath("产品与研发/Unbound");
    const archiveFolder = app.vault.getAbstractFileByPath("Archive/Old");

    const menu1 = new host.obsidian.Menu();
    plugin.onFileMenu(menu1, boundFolder);
    assert.deepEqual(menu1.items.map(i => i.title), ["Open project workspace", "Edit repository binding…"]);
    menu1.items[0].dom.click();
    assert.equal(openedProject, "orbit");

    openedProject = null;
    const menu2 = new host.obsidian.Menu();
    plugin.onFileMenu(menu2, subFolder);
    assert.deepEqual(menu2.items.map(i => i.title), ["Open project workspace", "Bind GitHub repository…"]);
    menu2.items[0].dom.click();
    assert.equal(openedProject, "orbit");

    app.plugins.plugins["orbit-split-explorer"] = { splitActive: true };
    const menuSplitExact = new host.obsidian.Menu();
    plugin.onFileMenu(menuSplitExact, boundFolder);
    assert.deepEqual(menuSplitExact.items.map(i => i.title), ["Edit repository binding…"]);
    const menuSplitSub = new host.obsidian.Menu();
    plugin.onFileMenu(menuSplitSub, subFolder);
    assert.deepEqual(menuSplitSub.items.map(i => i.title), ["Open project workspace", "Bind GitHub repository…"]);
    app.plugins.plugins["orbit-split-explorer"].api = { isSplitActive: () => false };
    const inactive = new host.obsidian.Menu();
    plugin.onFileMenu(inactive, boundFolder);
    assert.deepEqual(inactive.items.map(i => i.title), ["Open project workspace", "Edit repository binding…"]);
    delete app.plugins.plugins["orbit-split-explorer"];

    isAdmin = false;
    const memberBoundMenu = new host.obsidian.Menu();
    plugin.onFileMenu(memberBoundMenu, subFolder);
    assert.deepEqual(memberBoundMenu.items.map(i => i.title), ["Open project workspace"]);

    const memberUnboundMenu = new host.obsidian.Menu();
    plugin.onFileMenu(memberUnboundMenu, unboundFolder);
    assert.equal(memberUnboundMenu.items.length, 0);

    isAdmin = true;
    const archiveMenu = new host.obsidian.Menu();
    plugin.onFileMenu(archiveMenu, archiveFolder);
    assert.equal(archiveMenu.items.length, 0);
  } finally {
    plugin.unload();
  }
});

test("Projects queries Sync for the device's Git program on each use, including older builds", async t => {
  const sync = { local: { gitBinary: "/old/git" } };
  const { plugin, source } = await projectDevice(t, { plugins: { "orbit-sync": sync } });
  t.mock.method(source("orbit-projects/src/auth.js"), "createConnection", (_app, options) => options);
  const connection = plugin.connection;
  assert.equal(connection.gitBinary(), "/old/git");
  sync.api = { gitBinary: () => "/new/git" };
  assert.equal(connection.gitBinary(), "/new/git");
  sync.api.gitBinary = () => "";
  assert.equal(connection.gitBinary(), "");
});

test("openBindDialog create/edit/delete, Settings tab actions, and ProjectsView auto-connect + cross-account chip + tab counts", async t => {
  const nonExistentGit = "/synthetic/no-git";
  const unavailable = t.mock.fn(() => { throw Object.assign(new Error(), { code: "ENOENT" }); });

  const device = await projectDevice(t, {
    builtins: { child_process: { execFile: unavailable } },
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
  const { app, plugin, source } = device;
  const settings = source("orbit-projects/src/settings.js");
  const auth = source("orbit-projects/src/auth.js");
  app.secretStorage.setSecret(
    auth.secretKeyFor("yhyfhgs"),
    JSON.stringify({ base: "https://api.github.com", token: "ghp_yhy_work_token_99" }),
  );

  await plugin.load();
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

  const h = await mountView(device);
  h.view.onOpen();
  await h.settle();
  const view = h.view;
  const emptyBindBtn = view.bodyEl.querySelector('[data-action="bind"]');
  assert.ok(emptyBindBtn, "Maintainer sees 1-click Bind GitHub repository… button in empty state");

  const modal = settings.openBindDialog(plugin, { folder: "产品与研发/轻舟日程" });
  assert.ok(modal);
  const repoInput = modal.contentEl.querySelector('input[data-field="repo"]');
  const idInput = modal.contentEl.querySelector('input[data-field="id"]');
  repoInput.value = "https://github.com/example-org/sample-calendar.git";
  repoInput.dispatchEvent(new h.dom.window.Event("input", { bubbles: true }));
  assert.equal(idInput.value, "sample-calendar");
  modal.contentEl.querySelector('[data-action="save"]').click();
  await h.settle();
  assert.equal(plugin.projects().length, 1);
  assert.equal(plugin.project("sample-calendar")?.repo, "example-org/sample-calendar");

  await h.settle();
  const autoBtn = view.bodyEl.querySelector('[data-action="connect-auto"]');
  const hintEl = view.bodyEl.querySelector('[data-role="connect-hint"]');
  assert.ok(autoBtn, "Primary 1-click auto-connect button rendered");
  assert.match(autoBtn.textContent, /@yhyfhgs/);
  assert.match(hintEl.textContent, /@yhyfhgs/);

  const connectModal = plugin.openConnect();
  const manualSources = [...connectModal.contentEl.querySelectorAll("[data-source]")].map(el => el.dataset.source);
  assert.deepEqual(manualSources, ["token", "gh", "git"]);
  connectModal.contentEl.querySelector('[data-action="connect-auto"]').click();
  await h.settle();
  const allowMismatchBtn = connectModal.contentEl.querySelector('[data-action="allow-mismatch"]');
  assert.ok(unavailable.mock.calls.some(call => call.arguments[0] === nonExistentGit), "auto-connect tried the program configured in the earlier Sync build");
  assert.ok(allowMismatchBtn, "Offers explicit cross-account authorization button when viewer !== actor");
  allowMismatchBtn.click();
  await h.settle();
  assert.equal(plugin.connection.state().login, "owner-work");

  await view.refresh(true);
  await h.settle();
  const folderBadge = view.headerEl.querySelector(".orbit-projects-folder-badge");
  const connChip = view.headerEl.querySelector(".orbit-projects-connection-chip");
  assert.equal(folderBadge?.textContent, "产品与研发/轻舟日程");
  assert.equal(connChip?.textContent, "TeamHub @yhyfhgs · GitHub @owner-work");
  assert.match(connChip?.title || "", /automatic GitHub identity/);
  const pullsTab = view.headerEl.querySelector('[data-tab="pulls"]');
  assert.match(pullsTab?.textContent || "", /1/, "Pull requests tab displays scoped count (1 related PR)");
  const newPull = view.headerEl.querySelector('[data-action="new-pull"]');
  assert.ok(newPull && !newPull.hidden, "New pull request is the primary action of the Pull requests tab");
  assert.ok(view.headerEl.querySelector('[data-action="new-issue"]') === null, "New issue shows on the Issues tab only");

  plugin.settingTab.display();
  assert.ok(plugin.settingTab.containerEl.querySelector('[data-action="edit"]'));
  assert.ok(plugin.settingTab.containerEl.querySelector('[data-action="bind"]'));
  const editModal = settings.openBindDialog(plugin, { existing: plugin.project("sample-calendar") });
  editModal.contentEl.querySelector('[data-action="delete"]').click();
  await h.settle();
  const ask = h.dom.document.querySelector('.orbit-ui-confirm [data-action="confirm"]');
  assert.ok(ask, "Removing a team binding asks first");
  assert.equal(plugin.projects().length, 1, "Nothing is removed before the confirmation");
  ask.click();
  await h.settle();
  assert.equal(plugin.projects().length, 0);
});

test("projectOf matches the longest bound folder, and the Published scan skips unchanged notes and re-reads a changed one", async t => {
  const { source } = loader.createSandbox({});
  const bindingsMod = source("orbit-projects/src/bindings.js");
  const publish = source("orbit-projects/src/publish.js");

  const map = {
    parent: { name: "Orbit", folder: "产品与研发/Orbit", repo: "Orbit-Labs-AI/Orbit" },
    nested: { name: "Orbit Core", folder: "产品与研发/Orbit/Core", repo: "Orbit-Labs-AI/orbit-core" },
  };
  assert.equal(bindingsMod.projectOf(map, "产品与研发/Orbit/Core/i18n.md")?.id, "nested");
  assert.equal(bindingsMod.projectOf(map, "产品与研发/Orbit/README.md")?.id, "parent");
  assert.equal(bindingsMod.projectOf(map, "产品与研发/Orbit-Extra/README.md"), null);

  const notePath = "Docs/perf.md";
  const body = "---\ntitle: Perf\n---\n\nFast body\n";
  const hash = publish.textHash(publish.prepare(body).text);
  const full = `---\ntitle: Perf\norbit_published: org/docs:docs/perf.md@${hash}#9\n---\n\nFast body\n`;
  const stats = new Map([[notePath, { mtime: 1000, size: full.length }]]);
  const device = await projectDevice(t, {
    files: {
      "Tools/obsidian/projects.json": JSON.stringify({ schema: 1, projects: { docs: { name: "Docs", folder: "Docs", repo: "org/docs" } } }),
      [notePath]: full,
    },
    fileStats: stats,
  });
  const { app, plugin } = device;
  let cachedReadCalls = 0;
  const origCachedRead = app.vault.cachedRead.bind(app.vault);
  app.vault.cachedRead = async file => { cachedReadCalls++; return origCachedRead(file); };

  await plugin.load();
  await plugin.loadBindings();
  plugin.http = async () => ({ status: 404, headers: {}, text: "{}" });
  const h = await mountView(device);
  const project = plugin.project("docs");
  await h.view.loadPublished(project);
  assert.equal(cachedReadCalls, 1);
  assert.equal(h.view.published.rows[0].changed, false);

  await h.view.loadPublished(project);
  assert.equal(cachedReadCalls, 1);

  const updated = `---\ntitle: Perf\norbit_published: org/docs:docs/perf.md@${hash}#9\n---\n\nUpdated body!\n`;
  const file = app.vault.getFileByPath(notePath);
  await app.vault.modify(file, updated);
  Object.assign(file.stat, { mtime: 2000, size: updated.length });
  await h.view.loadPublished(project);
  assert.equal(cachedReadCalls, 2);
  assert.equal(h.view.published.rows[0].changed, true);
});
