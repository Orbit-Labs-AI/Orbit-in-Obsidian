"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { decisionHost, DECISION_ID } = require("./helpers/decision-host.cjs");

const OBSIDIAN = path.resolve(__dirname, "../.."), SRC = path.resolve(__dirname, "../src");
const sourcesIn = (...folders) => folders.flatMap(folder => fs.readdirSync(folder).filter(name => name.endsWith(".js")).map(name => ({ name, text: fs.readFileSync(path.join(folder, name), "utf8") })));
const requiredBy = ({ text }) => [...text.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map(match => match[1]);

async function rendered(t, markdown, renderer) {
  const host = await decisionHost(t, { renderer }), parent = host.place(), { renderMarkdown } = host.source("orbit-decisions/src/ui.js");
  renderMarkdown(new host.obsidian.Component(), parent, markdown, host.app);
  await host.settle();
  return { host, parent };
}

describe("Markdown in a vote renders no HTML, no remote image and no obsidian:// link", () => {
  it("the renderer receives raw HTML as text and remote images as their alt text, while fenced code stays intact", async t => {
    const { host } = await rendered(t, ["<script>alert(1)</script> ![track](https://evil.test/p.png)", "```html", "<script>literal inside code fence</script>", "```"].join("\n"));
    const received = host.renders.at(-1), [first] = received.split("\n");
    assert.ok(received.startsWith("&lt;script>"));
    assert.ok(!first.includes("<script"));
    assert.ok(!first.includes("![track]"), "external markdown image embed must be neutralized");
    assert.ok(received.includes("```html\n<script>literal inside code fence</script>\n```"), "fenced code block stays intact");
  });

  it("rendered links keep http, https, mailto, relative and #hash targets and lose obsidian://, javascript:, vbscript:, data: and file: targets", async t => {
    const safe = ["https://example.com/path", "http://localhost:8080", "mailto:team@example.com", "/notes/plan.md", "#section"];
    const unsafe = ["obsidian://open?vault=TeamHub", "OBSIDIAN://advanced-uri", "javascript:alert(1)", "j a v a s c r i p t:alert(1)", "vbscript:msgbox(1)", "data:text/html,<script>1</script>", "file:///etc/passwd"];
    const { parent } = await rendered(t, "[links](https://example.com/path)", async (_app, _markdown, element) => {
      for (const href of [...safe, ...unsafe]) element.createEl("a", { text: href, attr: { href } });
    });
    const links = [...parent.querySelectorAll("a")];
    assert.equal(links.length, safe.length + unsafe.length);
    assert.deepEqual(links.filter(link => link.hasAttribute("href")).map(link => link.getAttribute("href")), safe);
  });

  it("what is shown is rendered outside the page first and loses scripts, drawings, remote images, handlers and obsidian:// targets", async t => {
    const seen = [];
    const { parent } = await rendered(t, "Click <a href='obsidian://open'>x</a>", async (_app, markdown, element) => {
      seen.push(element.isConnected);
      element.createEl("p", { text: markdown });
      element.createEl("script", { text: "alert(1)" });
      element.createEl("a", { text: "Click me", cls: "external-link internal-link", attr: { href: "obsidian://open?vault=x", "data-href": "obsidian://new", onclick: "evil()", target: "_blank" } });
      element.createEl("a", { text: "Docs", attr: { href: "https://example.com/docs" } });
      element.createEl("img", { attr: { src: "https://tracker.evil/pixel.gif", alt: "TrackAlt", onerror: "fetch('https://evil')" } });
      element.createSvg("svg", { attr: { onload: "evil()" } });
    });
    assert.deepEqual(seen, [false]);
    assert.deepEqual(["script", "svg", "img", "a"].map(tag => parent.querySelectorAll(tag).length), [0, 0, 0, 2]);
    const [unsafe, docs] = parent.querySelectorAll("a");
    assert.deepEqual(["href", "data-href", "onclick"].filter(name => unsafe.hasAttribute(name)), []);
    assert.equal(unsafe.classList.contains("internal-link"), false);
    assert.equal(docs.getAttribute("href"), "https://example.com/docs");
    assert.ok(parent.textContent.includes("TrackAlt"), "the alt text stays");
  });
});

describe("what the plugin is built from, and what it does alone", () => {
  it("src/*.js import orbit-core leaves directly: never journal.js or pack.js", () => {
    const offenders = sourcesIn(SRC).flatMap(file => requiredBy(file).filter(name => /orbit-core\/collab\/(?:journal|pack)(?:\.js)?$/.test(name)).map(name => `${file.name}: ${name}`));
    assert.deepEqual(offenders, []);
  });

  it("the sources require no other plugin, and of Orbit Collab Core only the delete button", () => {
    const foreign = name => name.includes("orbit-identity") || (name.includes("orbit-collab-core") && !name.endsWith("orbit-collab-core/delete-button"));
    const offenders = sourcesIn(SRC, path.join(SRC, "dialog")).flatMap(file => requiredBy(file).filter(foreign).map(name => `${file.name}: ${name}`));
    assert.deepEqual(offenders, []);
  });

  it("every text that the sources translate has a Chinese one once the plugin has registered its catalogs", async t => {
    const host = await decisionHost(t, { language: "zh-CN" }), { hasTranslation } = host.source("orbit-core/runtime/i18n.js");
    const keys = new Set(sourcesIn(SRC, path.join(SRC, "dialog")).flatMap(({ text }) => [...text.matchAll(/\bt\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)].map(match => match[2])));
    assert.ok(keys.size > 100);
    assert.deepEqual([...keys].filter(key => !hasTranslation(key)), []);
  });

  it("without Orbit Identity and Orbit Board nothing fails: controls that need them are disabled, and a linked task still opens at its source", async t => {
    const host = await decisionHost(t, { identity: false, files: { "Notes/x.md": "" } }), { app, source } = host;
    const providers = source("orbit-decisions/src/providers.js"), { taskChooser } = source("orbit-decisions/src/ui.js"), { purgedDecision } = source("orbit-decisions/src/vote-view.js");
    assert.equal(providers.provider(app), null);
    assert.equal(providers.canPickMembers(null), false);
    assert.equal(purgedDecision(app, DECISION_ID), false);
    for (const taskId of ["", "t1"]) {
      const box = host.place();
      taskChooser(app, box, { taskId, choose() {} });
      assert.equal([...box.querySelectorAll("button")].at(-1).disabled, true);
    }
    const opened = [];
    const api = { get: (kind, id) => (kind === "task" && id === "t1" ? { id, source: { path: "Notes/x.md" } } : null), workspace: { openSource: async id => { opened.push(id); } } };
    assert.equal(providers.canOpenTask(app, api, "t1"), true);
    await providers.openLinkedTask(app, api, "t1");
    assert.deepEqual(opened, ["t1"]);
  });

  it("bundles cleanly with orbit-core bundler and carries the kit's CSS layers as string modules without orbit-identity", async () => {
    const { bundleCommonJs } = await import("../../orbit-core/build/bundler.mjs");
    const { modules, bundle } = await bundleCommonJs({ entryFile: path.join(SRC, "plugin.js"), sourceRoot: OBSIDIAN, allowedRoots: [OBSIDIAN], validateSyntax: true });
    for (const id of ["orbit-core/ui/kit-styles-runtime.js", "orbit-core/styles/tokens.css", "orbit-core/styles/collab-people.css", "orbit-core/styles/modals.css", "orbit-core/styles/markdown.css"]) {
      assert.ok(modules.includes(id), `the Decisions bundle carries ${id}`);
    }
    assert.ok(bundle.includes("--orbit-ui-radius-s:"), "the tokens layer's text rides in the bundle");
    const ownCss = fs.readFileSync(path.join(OBSIDIAN, "orbit-decisions/styles.css"), "utf8");
    assert.equal(ownCss.includes("orbit-core-styles"), false);
    assert.equal(/--orbit-ui-radius-s\s*:/.test(ownCss), false);
  });
});
