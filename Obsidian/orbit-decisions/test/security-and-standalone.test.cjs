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

  it("the renderer receives raw HTML as text and remote images as their alt text, while fenced code stays intact", async () => {
    const md = [
      "<script>alert(1)</script> ![track](https://evil.test/p.png)",
      "```html",
      "<script>literal inside code fence</script>",
      "```",
    ].join("\n");
    const parent = doc.createElement("div");
    ui.renderMarkdown(new obsidian.Component(), parent, md);
    await new Promise(resolve => setImmediate(resolve));
    const received = parent.querySelector("p").textContent;
    assert.ok(received.startsWith("&lt;script>"));
    assert.ok(!received.split("\n")[0].includes("<script"));
    assert.ok(!received.split("\n")[0].includes("![track]"), "external markdown image embed must be neutralized");
    assert.ok(received.includes("```html\n<script>literal inside code fence</script>\n```"), "fenced code block stays intact");
  });

  it("rendered links keep http, https, mailto, relative and #hash targets and lose obsidian://, javascript:, vbscript:, data: and file: targets", async () => {
    const safe = ["https://example.com/path", "http://localhost:8080", "mailto:team@example.com", "/notes/plan.md", "#section"];
    const unsafe = ["obsidian://open?vault=TeamHub", "OBSIDIAN://advanced-uri", "javascript:alert(1)", "j a v a s c r i p t:alert(1)", "vbscript:msgbox(1)", "data:text/html,<script>1</script>", "file:///etc/passwd"];
    const linkObsidian = createMockObsidian({
      doc,
      MarkdownRenderer: {
        async render(_app, _md, container) {
          for (const href of [...safe, ...unsafe]) {
            const link = container.ownerDocument.createElement("a");
            link.setAttribute("href", href);
            link.textContent = href;
            container.appendChild(link);
          }
        },
      },
    });
    const linkUi = loadDecisionModule("ui.js", linkObsidian);
    const parent = doc.createElement("div");
    linkUi.renderMarkdown(new linkObsidian.Component(), parent, "[links](https://example.com/path)");
    await new Promise(resolve => setImmediate(resolve));
    const links = parent.querySelectorAll("a");
    assert.equal(links.length, safe.length + unsafe.length);
    assert.deepEqual([...links].filter(link => link.hasAttribute("href")).map(link => link.getAttribute("href")), safe);
  });

  it("renderMarkdown renders off-DOM and sanitizes dangerous elements, attributes, beacons, and obsidian:// links", async () => {
    const parent = doc.createElement("div");
    const owner = new obsidian.Component();
    ui.renderMarkdown(owner, parent, "Click <a href='obsidian://open'>x</a>");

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

  it("src/*.js import orbit-core leaves directly: never ./core, journal.js or pack.js", () => {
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
    const tasks = loadDecisionModule("ui.js", obsidian);

    const appNoIdentity = { plugins: { plugins: {} }, workspace: {} };
    assert.equal(providers.provider(appNoIdentity), null);
    assert.equal(providers.canPickMembers(null), false);
    assert.equal(voteView.purgedDecision(appNoIdentity, "11111111-1111-4111-8111-111111111111"), false);

    const parent = createMockDocument().createElement("div");
    tasks.taskChooser(appNoIdentity, parent, { taskId: "", choose() {} });
    const btn = parent.querySelector("button");
    assert.ok(btn);
    assert.equal(btn.disabled, true);
    tasks.taskChooser(appNoIdentity, parent, { taskId: "t1", choose() {} });
    const btns = parent.querySelectorAll("button");
    assert.equal(btns[btns.length - 1].disabled, true);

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
    for (const id of ["orbit-core/ui/kit-styles-runtime.js", "orbit-core/styles/tokens.css", "orbit-core/styles/collab-people.css", "orbit-core/styles/modals.css", "orbit-core/styles/markdown.css"]) {
      assert.ok(bundleResult.modules.includes(id), `the Decisions bundle carries ${id}`);
    }
    assert.ok(bundleResult.bundle.includes("--orbit-ui-radius-s:"), "the tokens layer's text rides in the bundle");
    const ownCss = fs.readFileSync(path.join(obsidianRoot, "orbit-decisions/styles.css"), "utf8");
    assert.equal(ownCss.includes("orbit-core-styles"), false);
    assert.equal(/--orbit-ui-radius-s\s*:/.test(ownCss), false);
  });
});
