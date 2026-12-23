import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { obsidianStub, requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { renderMarkdown } = require("../plugins/orbit-board/src/ui.js");
const { stripUnsafeProtocols } = require("../core/safe-markdown.js");

const settle = () => new Promise(resolve => setImmediate(resolve));

describe("a task's preview in Board", () => {
  it("shows the task's title in its detail view, not the preview fallback", async () => {
    const env = renderEnv(), parent = env.element("div", { parent: env.doc.body });
    const target = renderMarkdown({}, parent, "Read the paper on soil", "Orbit/任务.md", null);
    await settle();
    assert.equal(target.textContent, "Read the paper on soil");
  });

  it("shows pictures of the vault, and no other address of the app", async t => {
    const env = renderEnv(), parent = env.element("div", { parent: env.doc.body }), { render } = obsidianStub.MarkdownRenderer;
    t.after(() => { obsidianStub.MarkdownRenderer.render = render; });
    const vault = "app://a1b2c3/Users/me/Vault/", sources = [`${vault}Media/soil.png?1700000000`, "app://obsidian.md/app.js", "app://a1b2c3/Users/me/Other/x.png", `${vault}../secret.png`, "https://example.org/x.png"];
    obsidianStub.MarkdownRenderer.render = async (_app, _text, target) => {
      for (const src of sources) {
        const image = env.element("img", { parent: target, attributes: { src } });
        Object.defineProperty(image, "attributes", { get: () => [...image.attributeMap].map(([name, value]) => ({ name, value })) });
      }
    };
    const app = { vault: { adapter: { getResourcePath: path => `${vault}${path}?1` } } };
    const target = renderMarkdown(app, parent, "![[soil.png]]", "", null);
    await settle();
    assert.deepEqual(target.querySelectorAll("img").map(node => node.getAttribute("src")), [sources[0], null, null, null, null]);
  });

  it("removes unsafe link targets from a rendered element tree, xlink:href included, and keeps safe ones", () => {
    const env = renderEnv(), root = env.element("div", { parent: env.doc.body });
    const local = env.element("a", { parent: root }), web = env.element("a", { parent: root });
    const image = env.element("img", { parent: root }), frame = env.element("iframe", { parent: root }), use = env.element("use", { parent: root });
    local.setAttribute("href", "obsidian://open?vault=x");
    web.setAttribute("href", "https://example.org/notes");
    image.setAttribute("src", "data:image/png;base64,AAAA");
    frame.setAttribute("src", "data:text/html,<p>x</p>");
    use.setAttribute("xlink:href", "javascript:alert(1)");
    stripUnsafeProtocols(root);
    assert.equal(local.getAttribute("href"), null);
    assert.equal(web.getAttribute("href"), "https://example.org/notes");
    assert.equal(image.getAttribute("src"), "data:image/png;base64,AAAA");
    assert.equal(frame.getAttribute("src"), null);
    assert.equal(use.getAttribute("xlink:href"), null);
  });
});
