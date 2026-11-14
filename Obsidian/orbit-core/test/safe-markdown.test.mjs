import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  sanitizeRenderedDom,
  renderSafeMarkdown,
  escapeHtmlOutsideCode,
  safeUrl,
} = require("../markdown/safe-markdown.js");

function makeNode(tag, attrs = {}, children = []) {
  const node = {
    tagName: tag.toUpperCase(),
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    children: [...children],
    parentNode: null,
    removed: false,
    remove() {
      this.removed = true;
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
        this.parentNode = null;
      }
    },
    removeAttribute(name) {
      this.attributes = this.attributes.filter(a => a.name !== name);
    },
    hasAttribute(name) {
      return this.attributes.some(a => a.name.toLowerCase() === name.toLowerCase());
    },
    querySelectorAll() {
      const out = [];
      const walk = el => {
        for (const c of el.children) {
          out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  for (const child of node.children) child.parentNode = node;
  return node;
}

describe("orbit-core markdown/safe-markdown", () => {
  it("strips dangerous tags, inline event handlers, unsafe URLs, and CSS expressions (V3-22)", () => {
    const script = makeNode("script", {}, []);
    const iframe = makeNode("iframe", { src: "https://evil.test" }, []);
    const link = makeNode("a", { href: "javascript:alert(1)", onclick: "steal()", style: "color:red;behavior:url(#x)" }, []);
    const okImg = makeNode("img", { src: "data:image/png;base64,AAAA", onerror: "xss()" }, []);
    const badImg = makeNode("img", { src: "data:text/html;base64,PHNjcmlwdD4=" }, []);
    const root = makeNode("div", {}, [script, iframe, link, okImg, badImg]);

    sanitizeRenderedDom(root);

    assert.equal(script.removed, true);
    assert.equal(iframe.removed, true);
    assert.equal(link.hasAttribute("href"), false);
    assert.equal(link.hasAttribute("onclick"), false);
    assert.equal(link.hasAttribute("style"), false);
    assert.equal(okImg.hasAttribute("src"), true);
    assert.equal(okImg.hasAttribute("onerror"), false);
    assert.equal(badImg.hasAttribute("src"), false);
  });

  it("escapes < outside code spans/fences and enforces strict URL allowlist blocking obsidian:// and remote media beacons (V3-22)", () => {
    const md = [
      "Hello <script>alert(1)</script> and `<img src=\"https://kept-in-code.test/a.png\">`!",
      "",
      "```html",
      "<iframe src=\"https://inside-fence.test\"></iframe>",
      "```",
      "",
      "After <img src=\"https://evil.test/beacon.png\">",
    ].join("\n");
    const escaped = escapeHtmlOutsideCode(md);
    assert.ok(escaped.includes("Hello &lt;script>alert(1)&lt;/script>"));
    assert.ok(escaped.includes("`<img src=\"https://kept-in-code.test/a.png\">`"));
    assert.ok(escaped.includes("<iframe src=\"https://inside-fence.test\"></iframe>"));
    assert.ok(escaped.includes("After &lt;img src=\"https://evil.test/beacon.png\">"));

    assert.equal(safeUrl("https://example.com/a", "href", "A"), true);
    assert.equal(safeUrl("http://example.com/a", "href", "A"), true);
    assert.equal(safeUrl("mailto:team@example.com", "href", "A"), true);
    assert.equal(safeUrl("#section", "href", "A"), true);
    assert.equal(safeUrl("Attachments/shot.png", "src", "IMG"), true);
    assert.equal(safeUrl("obsidian://open?vault=x", "href", "A"), false);
    assert.equal(safeUrl("//evil.test/steal", "href", "A"), false);
    assert.equal(safeUrl("https://evil.test/beacon.png", "src", "IMG"), false);
    assert.equal(safeUrl("https://evil.test/poster.jpg", "poster", "VIDEO"), false);

    const obsidianLink = makeNode("a", { href: "obsidian://open?vault=Secret", ping: "https://evil.test/ping" });
    const httpsLink = makeNode("a", { href: "https://example.com" });
    const beaconImg = makeNode("img", { src: "https://evil.test/pixel.png", srcset: "https://evil.test/pixel.png 2x" });
    const dom = makeNode("div", {}, [obsidianLink, httpsLink, beaconImg]);
    sanitizeRenderedDom(dom);
    assert.equal(obsidianLink.hasAttribute("href"), false);
    assert.equal(obsidianLink.hasAttribute("ping"), false);
    assert.equal(httpsLink.hasAttribute("href"), true);
    assert.equal(beaconImg.hasAttribute("src"), false);
    assert.equal(beaconImg.hasAttribute("srcset"), false);
  });
});
