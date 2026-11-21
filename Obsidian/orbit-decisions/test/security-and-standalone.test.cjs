"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { DECISIONS_SRC, createMockObsidian, createMockDocument, loadDecisionModule } = require("./helpers/mock-env.cjs");

describe("V3-22: safe Markdown rendering blocks HTML, tracking beacons, and obsidian:// links", () => {
  const doc = createMockDocument();
  const obsidian = createMockObsidian({
    doc,
    MarkdownRenderer: {
      async render(app, md, container) {
        // Simulate rendered dangerous markup produced even if Markdown or plugins inject elements
        const p = container.ownerDocument.createElement("p");
        p.textContent = md;
        container.appendChild(p);

        const script = container.ownerDocument.createElement("script");
        script.textContent = "alert(1)";
        container.appendChild(script);

        const obsLink = container.ownerDocument.createElement("a");
        obsLink.setAttribute("href", "obsidian://open?vault=x");
        obsLink.setAttribute("data-href", "obsidian://new");
        obsLink.setAttribute("onclick", "evil()");
        obsLink.setAttribute("target", "_blank");
        obsLink.classList.add("external-link", "internal-link");
        obsLink.textContent = "Click me";
        container.appendChild(obsLink);

        const safeLink = container.ownerDocument.createElement("a");
        safeLink.setAttribute("href", "https://example.com/docs");
        safeLink.textContent = "Docs";
        container.appendChild(safeLink);

        const beacon = container.ownerDocument.createElement("img");
        beacon.setAttribute("src", "https://tracker.evil/pixel.gif");
        beacon.setAttribute("alt", "TrackAlt");
        beacon.setAttribute("onerror", "fetch('https://evil')");
        container.appendChild(beacon);

        const svg = container.ownerDocument.createElement("svg");
        svg.setAttribute("onload", "evil()");
        container.appendChild(svg);
      },
    },
  });
  const ui = loadDecisionModule("ui.js", obsidian);

  it("escapeUnsafeMarkdownHtml escapes raw HTML and remote images outside fenced code blocks", () => {
    const md = [
      "<script>alert(1)</script> ![track](https://evil.test/p.png)",
      "```html",
      "<script>literal inside code fence</script>",
      "```",
    ].join("\n");
    const escaped = ui.escapeUnsafeMarkdownHtml(md);
    assert.ok(escaped.startsWith("&lt;script>"));
    assert.ok(!escaped.split("\n")[0].includes("<script"));
    assert.ok(!escaped.split("\n")[0].includes("![track]"), "external markdown image embed must be neutralized");
    assert.ok(escaped.includes("```html\n<script>literal inside code fence</script>\n```"), "fenced code block stays intact");
  });

  it("isSafeLinkUrl allows http/https/mailto/relative/#hash and rejects obsidian://, javascript:, data:, file:", () => {
    assert.equal(ui.isSafeLinkUrl("https://example.com/path"), true);
    assert.equal(ui.isSafeLinkUrl("http://localhost:8080"), true);
    assert.equal(ui.isSafeLinkUrl("mailto:team@example.com"), true);
    assert.equal(ui.isSafeLinkUrl("/notes/plan.md"), true);
    assert.equal(ui.isSafeLinkUrl("#section"), true);

    assert.equal(ui.isSafeLinkUrl("obsidian://open?vault=TeamHub"), false);
    assert.equal(ui.isSafeLinkUrl("OBSIDIAN://advanced-uri"), false);
    assert.equal(ui.isSafeLinkUrl("javascript:alert(1)"), false);
    assert.equal(ui.isSafeLinkUrl("j a v a s c r i p t:alert(1)"), false);
    assert.equal(ui.isSafeLinkUrl("vbscript:msgbox(1)"), false);
    assert.equal(ui.isSafeLinkUrl("data:text/html,<script>1</script>"), false);
    assert.equal(ui.isSafeLinkUrl("file:///etc/passwd"), false);
  });

  it("renderMarkdown renders off-DOM and sanitizes dangerous elements, attributes, beacons, and obsidian:// links", async () => {
    const parent = doc.createElement("div");
    const owner = new obsidian.Component();
    ui.renderMarkdown(owner, parent, "Click <a href='obsidian://open'>x</a>");

    // Allow promise microtasks to flush
    await new Promise(resolve => setImmediate(resolve));

    const scripts = parent.querySelectorAll("script");
    const svgs = parent.querySelectorAll("svg");
    const imgs = parent.querySelectorAll("img");
    const links = parent.querySelectorAll("a");
    assert.equal(scripts.length, 0);
    assert.equal(svgs.length, 0);
    assert.equal(imgs.length, 0, "remote tracking image must be stripped");
    assert.equal(links.length, 2);
    assert.equal(links[0].hasAttribute("href"), false, "obsidian:// link href must be removed");
    assert.equal(links[0].hasAttribute("data-href"), false);
    assert.equal(links[0].hasAttribute("onclick"), false);
    assert.equal(links[0].classList.contains("internal-link"), false);
    assert.equal(links[1].getAttribute("href"), "https://example.com/docs");
    assert.ok(parent.textContent.includes("TrackAlt"), "img alt text preserved safely");
  });
});

describe("V2-ARCH-02, V2-COMP-01, V2-COMP-02: core exports, standalone operation, locales, and CSS bundling", () => {
  const obsidian = createMockObsidian();

  it("src/core.js composes leaf orbit-core modules without journal.js and src/*.js import leaves directly", () => {
    const core = require("../src/core.js");
    for (const key of ["newId", "validLogin", "safeNotePath", "parseDecisionBlock", "decisionState", "tallyDecision", "VOTE_GRACE_MS", "RECHECK_FIELDS", "LINK_RELATIONS"]) {
      assert.ok(key in core, `Expected export ${key} in src/core.js`);
    }
    assert.equal("Journal" in core, false, "src/core.js must not pull Journal");
    assert.equal("packIndex" in core, false, "src/core.js must not pull pack.js");

    const topJs = fs.readdirSync(DECISIONS_SRC).filter(name => name.endsWith(".js"));
    for (const name of topJs) {
      const text = fs.readFileSync(path.join(DECISIONS_SRC, name), "utf8");
      for (const match of text.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) {
        const spec = match[1];
        assert.notEqual(spec, "./core", `${name} must import direct orbit-core leaves rather than ./core`);
        assert.ok(!/orbit-core\/collab\/(?:core|journal|pack)(?:\.js)?$/.test(spec), `${name} must not import ${spec}`);
      }
    }
  });

  it("zero sibling or legacy orbit-collab-core imports remain (except delete-button per Wave 1 contract)", () => {
    const offenders = [];
    for (const dir of [DECISIONS_SRC, path.join(DECISIONS_SRC, "dialog")]) {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith(".js")) continue;
        const text = fs.readFileSync(path.join(dir, name), "utf8");
        for (const match of text.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) {
          const spec = match[1];
          if (spec.includes("orbit-identity")) offenders.push(`${name}: ${spec}`);
          if (spec.includes("orbit-collab-core") && !spec.endsWith("orbit-collab-core/delete-button")) {
            offenders.push(`${name}: ${spec}`);
          }
        }
      }
    }
    assert.deepEqual(offenders, []);
  });

  it("plugin registers modular orbit-core locales covering all t() keys in src/**", () => {
    const PluginClass = loadDecisionModule("plugin.js", obsidian);
    const i18n = require("../../orbit-core/runtime/i18n.js");
    const app = { vault: { getConfig: () => "zh-CN" }, workspace: { on: () => () => {} }, plugins: { plugins: {} } };
    const plugin = new PluginClass(app, { id: "orbit-decisions", version: "0.0.9" });
    plugin.onload();

    const keys = new Set();
    for (const dir of [DECISIONS_SRC, path.join(DECISIONS_SRC, "dialog")]) {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith(".js")) continue;
        const text = fs.readFileSync(path.join(dir, name), "utf8");
        for (const match of text.matchAll(/\bt\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) keys.add(match[2]);
      }
    }
    const missing = [...keys].filter(k => !i18n.hasTranslation(k));
    assert.deepEqual(missing, []);
  });

  it("operates gracefully without orbit-identity or orbit-board (zero null crashes or dead controls)", () => {
    const providers = loadDecisionModule("providers.js", obsidian);
    const voteView = loadDecisionModule("vote-view.js", obsidian);
    const tasks = loadDecisionModule("tasks.js", obsidian);

    const appNoIdentity = { plugins: { plugins: {} }, workspace: {} };
    assert.equal(providers.provider(appNoIdentity), null);
    assert.equal(providers.canPickMembers(null), false);
    assert.equal(voteView.purgedDecision(appNoIdentity, "11111111-1111-4111-8111-111111111111"), false);

    // taskChooser disables button cleanly without api
    const parent = createMockDocument().createElement("div");
    tasks.taskChooser(appNoIdentity, parent, { taskId: "", choose() {} });
    const btn = parent.querySelector("button");
    assert.ok(btn);
    assert.equal(btn.disabled, true);
    tasks.taskChooser(appNoIdentity, parent, { taskId: "t1", choose() {} });
    const btns = parent.querySelectorAll("button");
    assert.equal(btns[btns.length - 1].disabled, true);

    // openLinkedTask falls back to api.workspace.openSource when orbit-board is absent
    const opened = [];
    const fallbackApi = {
      get: (kind, id) => (kind === "task" && id === "t1" ? { id: "t1", source: { path: "Notes/x.md" } } : null),
      workspace: { openSource: async id => { opened.push(id); } },
    };
    const appWithVault = {
      vault: { getAbstractFileByPath: p => (p === "Notes/x.md" ? { path: p } : null) },
      plugins: { plugins: {} },
    };
    assert.equal(providers.canOpenTask(appWithVault, fallbackApi, "t1"), true);
    return providers.openLinkedTask(appWithVault, fallbackApi, "t1").then(() => {
      assert.deepEqual(opened, ["t1"]);
    });
  });

  it("bundles cleanly with orbit-core bundler and carries the kit's CSS layers as string modules without orbit-identity", async () => {
    const bundler = await import(pathToFileURL(path.resolve(__dirname, "../../orbit-core/build/bundler.mjs")).href);
    const obsidianRoot = path.resolve(__dirname, "../..");
    const bundleResult = await bundler.bundleCommonJs({
      entryFile: path.join(obsidianRoot, "orbit-decisions/src/plugin.js"),
      sourceRoot: obsidianRoot,
      allowedRoots: [obsidianRoot],
      validateSyntax: true,
    });
    for (const id of ["orbit-core/ui/kit-styles.js", "orbit-core/styles/tokens.css", "orbit-core/styles/collab-people.css", "orbit-core/styles/modals.css", "orbit-core/styles/markdown.css"]) {
      assert.ok(bundleResult.modules.includes(id), `the Decisions bundle carries ${id}`);
    }
    assert.ok(bundleResult.bundle.includes("--orbit-ui-radius-s:"), "the tokens layer's text rides in the bundle");
    const ownCss = fs.readFileSync(path.join(obsidianRoot, "orbit-decisions/styles.css"), "utf8");
    assert.equal(ownCss.includes("orbit-core-styles"), false);
    assert.equal(/--orbit-ui-radius-s\s*:/.test(ownCss), false);
  });
});
