import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { sanitizeRenderedDom } = require("../markdown/safe-markdown.js");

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
});
