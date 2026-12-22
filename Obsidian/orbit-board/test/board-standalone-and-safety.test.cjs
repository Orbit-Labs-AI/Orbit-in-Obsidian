"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBoardFixture, createDomFixture, createHost, loadBoard } = require("./helpers/board-test-env.cjs");

const BOARD_ROOT = path.resolve(__dirname, "..");

test("V2-COMP-01: orbit-board carries the kit's styles in its bundle and keeps only its own rules in styles.css, standalone without orbit-identity", async () => {
  const stylesCss = fs.readFileSync(path.join(BOARD_ROOT, "styles.css"), "utf8");
  assert.equal(stylesCss.includes("orbit-core-styles"), false, "styles.css carries no generated core block");
  assert.equal(/--orbit-ui-radius-s\s*:/.test(stylesCss), false, "only the kit's tokens layer declares the --orbit-ui-* tokens");
  for (const token of [".orbit-board", ".orbit-board-wb-viewport"]) {
    assert.ok(stylesCss.includes(token), `expected styles.css to include ${token}`);
  }
  assert.equal(/Orbit Identity's stylesheet/i.test(stylesCss), false);
  const cssLayer10 = fs.readFileSync(path.join(BOARD_ROOT, "styles/10-board.css"), "utf8");
  assert.equal(/Orbit Identity's stylesheet/i.test(cssLayer10), false);

  const builtMain = fs.readFileSync(path.join(BOARD_ROOT, "main.js"), "utf8");
  {
    for (const id of [
    "orbit-core/ui/kit-styles-runtime.js",
    "orbit-core/styles/tokens.css",
    "orbit-core/styles/panel.css",
    "orbit-core/styles/modals.css",
    "orbit-core/styles/cards.css",
    "orbit-core/styles/markdown.css",
    "orbit-core/styles/loading.css",
    "orbit-core/styles/overlay.css",
    "orbit-core/styles/controls.css",
    "orbit-core/styles/collab-people.css",
    ]) {
      assert.ok(builtMain.includes(JSON.stringify(id)), `expected the Board bundle to carry ${id}`);
    }
    for (const token of [
      "--orbit-ui-radius-s",
      "--orbit-ui-surface",
      ".orbit-person",
      ".orbit-ui-toolbar",
      ".orbit-ui-group",
      ".orbit-ui-btn",
      ".orbit-ui-chip",
      ".orbit-ui-markdown",
    ]) {
      assert.ok(builtMain.includes(token), `expected the kit text in the Board bundle to include ${token}`);
    }
  }
});

test("S4-04: retired bases-view and Open task Bases menu entry are completely removed", () => {
  for (const file of fs.readdirSync(path.join(BOARD_ROOT, "src"))) {
    if (!file.endsWith(".js")) continue;
    const text = fs.readFileSync(path.join(BOARD_ROOT, "src", file), "utf8");
    assert.equal(text.includes("bases-view"), false, `${file} must not import bases-view`);
    assert.equal(text.includes("registerBoardBase"), false, `${file} must not call registerBoardBase`);
    assert.equal(text.includes("Open task Bases"), false, `${file} must not reference Open task Bases`);
  }
});

test("V2-COMP-02: Board operates gracefully without orbit-identity, orbit-decisions, or orbit-comments", async t => {
  const f = await createBoardFixture({
    withIdentity: false,
    withDecisions: false,
    withComments: false,
    snapshot: {
      available: false,
      canWrite: false,
      actor: "",
      tasks: [
        { id: "t-1", kind: "task", heads: ["h1"], values: { title: "Standalone task", status: "open", owner: "alice" }, history: [] },
      ],
      decisions: [
        { id: "d-1", kind: "decision", heads: ["h1"], values: { title: "Standalone decision", options: ["Yes", "No"], owner: "alice" }, history: [] },
      ],
    },
  });
  t.after(() => f.cleanup());

  for (const mode of ["tasks", "mentions", "reviews", "decisions", "posts"]) {
    f.view.selectTab(mode);
  }
  f.view.selectTab("tasks");
  for (const layout of ["list", "table", "board", "whiteboard"]) {
    f.view.layout = layout;
    f.view.renderData();
  }

  const optsBtn = f.view.moreButton;
  assert.ok(optsBtn, "More actions button should exist");
  optsBtn.click();
  const menu = f.host.Menu.last;
  assert.ok(menu, "Menu should open");
  const exportItem = menu.items.find(item => item.icon === "layout-dashboard");
  const scanItem = menu.items.find(item => item.icon === "folder-search");
  assert.equal(exportItem?.disabled, true, "Export to Canvas should be disabled without snapshot");
  assert.equal(scanItem?.disabled, true, "Scan scope should be disabled without workspace");

  const { SaveViewModal, ScopeModal } = f.modalsModule;
  const saveModal = new SaveViewModal(f.plugin, f.view);
  saveModal.onOpen();
  const savePrimary = saveModal.modalEl.querySelector("button.mod-cta") || saveModal.modalEl.querySelectorAll("button").at(-1);
  assert.equal(savePrimary?.disabled, true, "Save current view must disable saving when read-only/unavailable");
  saveModal.onClose();

  const scopeModal = new ScopeModal(f.plugin);
  scopeModal.onOpen();
  scopeModal.onClose();

  const { TaskEditorModal } = f.taskModalsModule;
  const editor = new TaskEditorModal(f.plugin, null, {});
  editor.onOpen();
  assert.equal(editor.locked, true, "TaskEditorModal must lock in read-only/standalone mode");
  const assigneeWrap = editor.modalEl.querySelector('[data-field="assignee"]');
  assert.equal(assigneeWrap?.querySelector("button"), null, "Locked TaskEditorModal hides assignee picker button");
  editor.onClose();

  const fLive = await createBoardFixture({ withIdentity: true, canWrite: true });
  const liveEditor = new fLive.taskModalsModule.TaskEditorModal(fLive.plugin, null, {});
  liveEditor.onOpen();
  delete fLive.app.plugins.plugins["orbit-identity"];
  const liveChooseBtn = liveEditor.modalEl.querySelector('[data-field="assignee"] button');
  assert.ok(liveChooseBtn, "Editable modal renders assignee button");
  liveChooseBtn.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  liveEditor.onClose();
  await fLive.cleanup();

  await assert.rejects(f.plugin.api.createTask({ title: "X" }), /Orbit Identity|workspace|enable/i);
  await assert.rejects(f.plugin.api.updateTask("t-1", { title: "Y" }), /Orbit Identity|workspace|enable/i);
  assert.deepEqual(f.plugin.api.history("t-1"), []);
  assert.deepEqual(f.plugin.api.query({}), []);
  await assert.rejects(() => f.plugin.api.exportCanvas([]), /Orbit Identity|workspace|enable|snapshot/i);

  const { DecisionSummaryModal } = f.decisionsModule;
  const offlineSummary = new DecisionSummaryModal(f.plugin, "d-1");
  offlineSummary.onOpen();
  assert.ok(offlineSummary.modalEl.textContent.length > 0);
  offlineSummary.onClose();

  const fNoDec = await createBoardFixture({
    withIdentity: true,
    withDecisions: false,
    withComments: false,
    snapshot: {
      available: true,
      canWrite: true,
      actor: "alice",
      decisions: [
        { id: "d-1", kind: "decision", heads: ["h1"], conflicts: {}, values: { title: "Standalone decision", mode: "single", status: "open", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], quorum: 1, owner: "alice" }, history: [{ id: "de1", at: "2026-11-10T00:00:00.000Z", actor: "alice", parents: [], patch: {}, ops: [] }] },
      ],
    },
  });
  t.after(() => fNoDec.cleanup());
  const summaryModal = new fNoDec.decisionsModule.DecisionSummaryModal(fNoDec.plugin, "d-1");
  summaryModal.onOpen();
  assert.equal(summaryModal.primary?.disabled, true, "Open voting controls must disable when orbit-decisions is absent");
  summaryModal.onClose();
  await fNoDec.cleanup();

  await f.cleanup();
});

test("Rendered Board images come from the current vault, and stay hidden when its root is unavailable", async () => {
  const { doc } = createDomFixture();
  const base = "app://" + "k3v9".repeat(9) + "/Users/me/Orbit%20Notes/";
  const host = createHost({ renderHook: async (_app, _md, box) => { box.innerHTML = '<img src="' + base + 'notes/shot.png?3" alt="shot">'; } });
  const { uiModule } = loadBoard(host);
  for (const adapter of [{ getResourcePath: path => base + path }, {}]) {
    const root = doc.createElement("div");
    const app = { vault: { adapter } };
    uiModule.renderMarkdown({ app }, root, "![[shot.png]]", "notes/a.md", new host.Component());
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(root.querySelectorAll("img").length, adapter.getResourcePath ? 1 : 0);
  }
});

test("V3-22: escapeHtmlOutsideCode and sanitizeBoardMarkdown/renderMarkdown block unsafe HTML, tracking media, and obsidian:// links", async () => {
  const { doc } = createDomFixture();
  const renderedInputs = [];
  const host = createHost({
    renderHook: async (_app, text, el) => {
      renderedInputs.push(text);
      if (text.includes("<")) el.innerHTML = text;
      else el.textContent = text;
    },
  });
  const { uiModule } = loadBoard(host);
  const { escapeHtmlOutsideCode, sanitizeBoardMarkdown, renderMarkdown } = uiModule;

  const md = [
    "Prose <script>alert(1)</script> and <img src=x onerror=alert(2)>",
    "Multiline <img\nsrc='https://track.example/p.png'> and <!-- unclosed comment",
    "Inline code `<script>keep()</script>` and ```not-escaped <tag>```",
    "```html",
    "<div onclick='bad()'>verbatim fence</div>",
    "```",
    "~~~xml",
    "<node attr='1'/>",
    "~~~",
  ].join("\n");
  const escaped = escapeHtmlOutsideCode(md).replaceAll("\u2060", "");
  assert.match(escaped, /&lt;script>alert\(1\)&lt;\/script>/);
  assert.match(escaped, /&lt;img src=x onerror=alert\(2\)>/);
  assert.match(escaped, /&lt;img\nsrc='https:\/\/track\.example\/p\.png'>/);
  assert.match(escaped, /&lt;!-- unclosed comment/);
  assert.ok(escaped.includes("`<script>keep()</script>`"));
  assert.ok(escaped.includes("```not-escaped <tag>```"));
  assert.ok(escaped.includes("<div onclick='bad()'>verbatim fence</div>"));
  assert.ok(escaped.includes("<node attr='1'/>"));

  const plugin = { app: { document: doc } };
  const owner = new host.Component();
  owner.load();
  const cleanHost = doc.createElement("div");
  renderMarkdown(plugin, cleanHost, "Plain **bold** text", "note.md", owner);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(renderedInputs[0], "Plain **bold** text");

  const htmlHost = doc.createElement("div");
  renderMarkdown(plugin, htmlHost, "Hi <script>boom()</script>", "note.md", owner);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(renderedInputs[1], "Hi &lt;script>boom()&lt;/script>");

  const root = doc.createElement("div");
  root.innerHTML = [
    '<script>evil()</script>',
    '<style>body{background:url(https://track.example/a)}</style>',
    '<iframe src="https://evil.example"></iframe>',
    '<svg onload="alert(1)"><image href="https://track.example/svg.png"></image></svg>',
    '<img src="https://track.example/pixel.png" alt="tracker" onerror="alert(1)">',
    '<img src="app://obsidian.md/vault/local.png" alt="program">',
    '<img src="app://live/Vault/local.png?4" srcset="app://other/Vault/foreign.png 2x" alt="local">',
    '<img src="app://live/Vault2/other.png" alt="other vault">',
    '<img src="app://live/Vault/../outside.png" alt="outside">',
    '<video src="https://track.example/v.mp4"></video>',
    '<audio src="https://track.example/a.mp3"></audio>',
    '<a href="obsidian://open?vault=secret" onclick="alert(1)">Bad Obsidian</a>',
    '<a href="file:///etc/passwd">Bad File</a>',
    '<a href="javascript:alert(1)">Bad JS</a>',
    '<a href="data:text/html,<script>1</script>">Bad Data</a>',
    '<a href="vscode://file/etc/passwd">Bad VSCode</a>',
    '<a href="//evil.example/track">Bad Protocol-Relative</a>',
    '<a href="app://other-origin/x">Bad App</a>',
    '<a href="app://obsidian.md/doc" style="background:url(https://track.example/s)">App Link</a>',
    '<a href="https://example.com/ok">Safe HTTPS</a>',
    '<a href="#heading">Safe Anchor</a>',
    '<a href="notes/todo.md">Safe Relative</a>',
  ].join("");
  sanitizeBoardMarkdown(root, { vault: { adapter: { getResourcePath: file => "app://live/Vault/" + file } } });

  assert.equal(root.querySelectorAll("script, style, iframe, video, audio, image").length, 0);
  const imgs = root.querySelectorAll("img");
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].getAttribute("src"), "app://live/Vault/local.png?4");
  assert.equal(imgs[0].getAttribute("srcset"), null);
  for (const svg of root.querySelectorAll("svg")) {
    assert.equal(svg.getAttribute("onload"), null);
    assert.equal(svg.querySelectorAll("image, script").length, 0);
  }
  const links = root.querySelectorAll("a");
  assert.equal(links.length, 11);
  for (const link of links) {
    assert.equal(link.getAttribute("onclick"), null);
    assert.equal(link.getAttribute("style"), null);
  }
  for (let i = 0; i < 8; i++) {
    assert.equal(links[i].getAttribute("href"), null);
  }
  assert.equal(links[8].getAttribute("href"), "https://example.com/ok");
  assert.match(links[8].getAttribute("rel") || "", /noopener/);
  assert.match(links[8].getAttribute("rel") || "", /noreferrer/);
  assert.equal(links[9].getAttribute("href"), "#heading");
  assert.equal(links[10].getAttribute("href"), "notes/todo.md");

  owner.unload();
});

test("new task paths take the current member folder from Identity's API or its earlier settings", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const identity = f.app.plugins.plugins["orbit-identity"];
  const target = () => f.uiModule.memberTaskNotePath(f.app, {}, "bob");
  identity.settings.memberRoot = "Old";
  assert.equal(target(), "Old/bob (@bob)/任务与待办.md");
  identity.api.memberRoot = () => "New";
  assert.equal(target(), "New/bob (@bob)/任务与待办.md");
});

test("A task has one home: neither the board menu nor the plugin's API offers to copy tasks into a second store", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.selectTab("tasks", "");
  f.view.openBoardMenu({ detail: 1, clientX: 1, clientY: 1 });
  const titles = f.host.Menu.last.items.map(item => item.title || "");
  assert.ok(titles.includes("Refresh"), "the board menu is open");
  assert.deepEqual(titles.filter(title => /migrat|database/i.test(title)), []);
  assert.deepEqual(Object.keys(f.plugin.api).filter(name => /migrat/i.test(name)), []);
});
