"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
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

  const { execFileSync } = require("node:child_process");
  const tmpOut = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "orbit-board-css-"));
  try {
    execFileSync(process.execPath, [path.resolve(BOARD_ROOT, "../orbit-collab-core/build.mjs"), "--out", tmpOut], {
      stdio: "pipe",
    });
    const builtCss = fs.readFileSync(path.join(tmpOut, "orbit-board/styles.css"), "utf8");
    assert.equal(stylesCss, builtCss, "checked-in orbit-board/styles.css matches bundler standalone output");
    const builtMain = fs.readFileSync(path.join(tmpOut, "orbit-board/main.js"), "utf8");
    for (const id of [
    "orbit-core/ui/kit-styles.js",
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
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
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

  // All tabs render without TypeError crashes when peer plugins are absent.
  for (const mode of ["tasks", "mentions", "reviews", "decisions", "posts"]) {
    f.view.selectTab(mode);
  }
  f.view.selectTab("tasks");
  for (const layout of ["list", "table", "board", "whiteboard"]) {
    f.view.layout = layout;
    f.view.renderData();
  }

  // View Options / More actions menu disables Canvas export and Scan scope when provider/snapshot unavailable.
  const optsBtn = f.view.moreButton;
  assert.ok(optsBtn, "More actions button should exist");
  optsBtn.click();
  const menu = f.host.Menu.last;
  assert.ok(menu, "Menu should open");
  const exportItem = menu.items.find(item => item.icon === "layout-dashboard");
  const scanItem = menu.items.find(item => item.icon === "folder-search");
  assert.equal(exportItem?.disabled, true, "Export to Canvas should be disabled without snapshot");
  assert.equal(scanItem?.disabled, true, "Scan scope should be disabled without workspace");

  // SaveViewModal and ScopeModal degrade safely without dead writable actions.
  const { SaveViewModal, ScopeModal } = f.modalsModule;
  const saveModal = new SaveViewModal(f.plugin, f.view);
  saveModal.onOpen();
  const savePrimary = saveModal.modalEl.querySelector("button.mod-cta") || saveModal.modalEl.querySelectorAll("button").at(-1);
  assert.equal(savePrimary?.disabled, true, "Save current view must disable saving when read-only/unavailable");
  saveModal.onClose();

  const scopeModal = new ScopeModal(f.plugin);
  scopeModal.onOpen();
  scopeModal.onClose();

  // TaskEditorModal locks safely in standalone read-only mode (no broken enabled write controls).
  const { TaskEditorModal } = f.taskModalsModule;
  const editor = new TaskEditorModal(f.plugin, null, {});
  editor.onOpen();
  assert.equal(editor.locked, true, "TaskEditorModal must lock in read-only/standalone mode");
  const assigneeWrap = editor.modalEl.querySelector('[data-field="assignee"]');
  assert.equal(assigneeWrap?.querySelector("button"), null, "Locked TaskEditorModal hides assignee picker button");
  editor.onClose();

  // If orbit-identity drops after an editable TaskEditorModal opens, clicking assignee fails cleanly via attempt without throwing.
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

  // Public API calls degrade/fail cleanly rather than throwing TypeError on null provider.
  assert.throws(() => f.plugin.api.createTask({ title: "X" }), /Orbit Identity|workspace|enable/i);
  assert.throws(() => f.plugin.api.updateTask("t-1", { title: "Y" }), /Orbit Identity|workspace|enable/i);
  assert.deepEqual(f.plugin.api.history("t-1"), []);
  assert.deepEqual(f.plugin.api.query({}), []);
  await assert.rejects(() => f.plugin.api.exportCanvas([]), /Orbit Identity|workspace|enable|snapshot/i);

  // DecisionSummaryModal degrades cleanly when offline and disables voting when orbit-decisions is missing.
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

  // 1. escapeHtmlOutsideCode escapes single/multi-line raw HTML and unclosed comments in prose, leaving code spans/fences verbatim.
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
  const escaped = escapeHtmlOutsideCode(md);
  assert.match(escaped, /&lt;script>alert\(1\)&lt;\/script>/);
  assert.match(escaped, /&lt;img src=x onerror=alert\(2\)>/);
  assert.match(escaped, /&lt;img\nsrc='https:\/\/track\.example\/p\.png'>/);
  assert.match(escaped, /&lt;!-- unclosed comment/);
  assert.ok(escaped.includes("`<script>keep()</script>`"));
  assert.ok(escaped.includes("```not-escaped <tag>```"));
  assert.ok(escaped.includes("<div onclick='bad()'>verbatim fence</div>"));
  assert.ok(escaped.includes("<node attr='1'/>"));

  // 2. renderMarkdown passes clean prose without '<' unmodified to MarkdownRenderer.render.
  const app = { document: doc };
  const owner = new host.Component();
  owner.load();
  const cleanHost = doc.createElement("div");
  renderMarkdown(app, cleanHost, "Plain **bold** text", "note.md", owner);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(renderedInputs[0], "Plain **bold** text");

  // 3. Prose with raw HTML gets escaped before renderMarkdown invokes MarkdownRenderer.render.
  const htmlHost = doc.createElement("div");
  renderMarkdown(app, htmlHost, "Hi <script>boom()</script>", "note.md", owner);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(renderedInputs[1], "Hi &lt;script>boom()&lt;/script>");

  // 4. DOM sanitization strips dangerous elements, event handlers, CSS urls, tracking media, and forbidden schemes.
  const root = doc.createElement("div");
  root.innerHTML = [
    '<script>evil()</script>',
    '<style>body{background:url(https://track.example/a)}</style>',
    '<iframe src="https://evil.example"></iframe>',
    '<svg onload="alert(1)"><image href="https://track.example/svg.png"></image></svg>',
    '<img src="https://track.example/pixel.png" alt="tracker" onerror="alert(1)">',
    '<img src="app://obsidian.md/vault/local.png" alt="local">',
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
  sanitizeBoardMarkdown(root);

  assert.equal(root.querySelectorAll("script, style, iframe, video, audio, image").length, 0);
  // Remote tracking image neutralized, while Obsidian local vault image stays allowed.
  const imgs = root.querySelectorAll("img");
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].getAttribute("src"), "app://obsidian.md/vault/local.png");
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
  // All non-(http|https|mailto|relative) link schemes and protocol-relative URLs were stripped cleanly.
  for (let i = 0; i < 8; i++) {
    assert.equal(links[i].getAttribute("href"), null);
  }
  // Safe links preserved + external https gets noopener noreferrer.
  assert.equal(links[8].getAttribute("href"), "https://example.com/ok");
  assert.match(links[8].getAttribute("rel") || "", /noopener/);
  assert.match(links[8].getAttribute("rel") || "", /noreferrer/);
  assert.equal(links[9].getAttribute("href"), "#heading");
  assert.equal(links[10].getAttribute("href"), "notes/todo.md");

  owner.unload();
});
