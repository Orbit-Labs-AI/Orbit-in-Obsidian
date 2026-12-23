import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

class StubComponent {
  constructor() { this.children = new Set(); this.cleanups = []; }
  addChild(child) { this.children.add(child); return child; }
  removeChild(child) { this.children.delete(child); return child; }
  register(cleanup) { this.cleanups.push(cleanup); }
}

function loadCommentRender(render = async () => {}) {
  return loadOrbitModule("collab/comment-render.js", { obsidian: { Component: StubComponent, MarkdownRenderer: { render } } });
}

function environmentWithReplaceChildren() {
  const env = createEnvironment();
  const prototype = Object.getPrototypeOf(env.doc.createElement("div"));
  prototype.replaceChildren ??= function (...nodes) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    for (const node of nodes) this.appendChild(node);
  };
  return env;
}

function elementWith(env, parent, tag, attributes) {
  const node = env.doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  parent.appendChild(node);
  return node;
}

describe("comment preview rendering", () => {
  it("a comment preview never loads media from outside the vault: remote, protocol-relative and data media go, vault media stays", () => {
    const env = createEnvironment();
    const { sanitizeCommentDom } = loadCommentRender();
    const root = env.element("div");
    const remote = elementWith(env, root, "img", { src: "https://tracker.example/pixel.png" });
    const protocolRelative = elementWith(env, root, "img", { src: "//cdn.example/x.png" });
    const inline = elementWith(env, root, "img", { src: "data:image/png;base64,AAAA" });
    const poster = elementWith(env, root, "video", { poster: "https://media.example/poster.png" });
    const srcset = elementWith(env, root, "source", { srcset: "local.png 1x, https://media.example/2x.png 2x" });
    const vault = elementWith(env, root, "img", { src: "Attachments/diagram.png" });
    sanitizeCommentDom(root);
    for (const node of [remote, protocolRelative, inline, poster, srcset]) assert.equal(root.contains(node), false, node.tagName);
    assert.equal(root.contains(vault), true);
    assert.equal(vault.getAttribute("src"), "Attachments/diagram.png");
  });

  it("the renderer receives only alt text for remote images, including references, nested labels and encoded destinations", async t => {
    const env = environmentWithReplaceChildren(), received = [];
    const { liveMarkdown } = loadCommentRender(async (_app, markdown) => { received.push(markdown); });
    const preview = liveMarkdown({}, new StubComponent(), env.element("div"));
    t.after(() => preview.dispose());
    const refs = "\n\n[r]: https://example.test/r.png";
    for (const [input, expected] of [
      ["![one][r] ![r] ![r][]" + refs, "one r r" + refs],
      ["![a [b] c](https://example.test/p.png)", "a [b] c"],
      ["![two](&#104;ttps://example.test/p.png)", "two"],
      ["![three](\nhttps://example.test/p.png)", "three"],
      ["![four](data:image/png;base64,AAAA)", "four"],
      ["![local](Attachments/a.png) ![[embed.png]]", "![local](Attachments/a.png) ![[embed.png]]"],
    ]) {
      await preview.update(input);
      assert.equal(received.at(-1).replaceAll("\u2060", ""), expected);
    }
  });

  it("a comment preview shows code as it was written, without the breaks that kept its tags and images apart", async t => {
    const env = environmentWithReplaceChildren(), code = "`<b>` and `![shot](https://example.test/a.png)`", received = [];
    const { liveMarkdown } = loadCommentRender(async (_app, markdown, element) => {
      received.push(markdown);
      element.appendChild(env.doc.createElement("code")).textContent = markdown;
    });
    const target = env.element("div"), preview = liveMarkdown({}, new StubComponent(), target);
    t.after(() => preview.dispose());
    await preview.update(code);
    assert.notEqual(received[0], code);
    assert.equal(target.textContent, code);
  });

  it("link and other URL attributes follow the safe Markdown module's URL rule", () => {
    const env = createEnvironment();
    const { sanitizeCommentDom } = loadCommentRender();
    const root = env.element("div");
    const web = elementWith(env, root, "a", { href: "https://example.com/docs" });
    const mail = elementWith(env, root, "a", { href: "mailto:team@example.com" });
    const anchor = elementWith(env, root, "a", { href: "#section-1" });
    const app = elementWith(env, root, "a", { href: "obs\tidian://advanced-uri?commandid=app:delete" });
    const file = elementWith(env, root, "a", { href: "file:///etc/passwd" });
    const bounce = elementWith(env, root, "a", { href: "//evil.example/bounce" });
    const sprite = elementWith(env, root, "use", { href: "https://evil.example/sprite.svg#x" });
    sanitizeCommentDom(root);
    assert.deepEqual([web, mail, anchor].map(node => node.getAttribute("href")), ["https://example.com/docs", "mailto:team@example.com", "#section-1"]);
    assert.deepEqual([app, file, bounce, sprite].map(node => node.getAttribute("href")), [null, null, null, null]);
  });

  it("a comment preview marks nothing busy while it renders, and a failed render keeps the member's text", async () => {
    const env = environmentWithReplaceChildren();
    const pending = [];
    const { liveMarkdown } = loadCommentRender((app, markdown, element) => new Promise((resolve, reject) => pending.push({ markdown, element, resolve, reject })));
    const owner = new StubComponent();
    const target = env.element("div");
    const preview = liveMarkdown({}, owner, target, "Notes/a.md");
    const first = preview.update("**first**");
    assert.equal(target.getAttribute("aria-busy"), null);
    pending[0].element.textContent = "first";
    pending[0].resolve();
    assert.equal(await first, true);
    assert.equal(target.textContent, "first");
    const second = preview.update("**second**");
    assert.equal(target.getAttribute("aria-busy"), null);
    pending[1].reject(new Error("renderer failed"));
    assert.equal(await second, false);
    assert.equal(target.getAttribute("aria-busy"), null);
    assert.notEqual(target.textContent, "");
    preview.dispose();
    assert.equal(owner.children.size, 0);
  });
});
