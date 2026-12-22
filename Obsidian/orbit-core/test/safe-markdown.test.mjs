import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  sanitizeRenderedDom,
  escapeHtmlOutsideCode,
  safeUrl,
  splitPlainTextParagraphs,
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

describe("orbit-core safe Markdown escaping rules", () => {
  it("splitPlainTextParagraphs gives the paragraphs of plain text that needs no renderer, and null for anything Markdown would change", () => {
    assert.deepEqual(splitPlainTextParagraphs("One line"), ["One line"]);
    assert.deepEqual(splitPlainTextParagraphs("First\r\n\r\nSecond\n"), ["First", "Second"]);
    assert.equal(splitPlainTextParagraphs("Two\nlines"), null);
    assert.equal(splitPlainTextParagraphs("**bold**"), null);
    assert.equal(splitPlainTextParagraphs("- item"), null);
    assert.equal(splitPlainTextParagraphs("   "), null);
  });

  it("checks indentation before trimming the first paragraph", () => {
    for (const start of ["    ", "\t", "\n    "]) {
      assert.equal(splitPlainTextParagraphs(start + "code\n\nParagraph"), null);
    }
  });

  it("leaves code inside nested quotes intact and resumes escaping when the quote ends", () => {
    const sample = "> > ~~~~md\r\n> > ~~~\r\n> > ![chart](https://example.org/chart.png) <i>test</i>";
    const after = "> ![outside](https://example.org/outside.png) <b>x</b>";
    const escaped = "> outside &lt;b>x&lt;/b>";
    for (const end of ["", "\r\n> > ~~~~"]) {
      assert.equal(escapeHtmlOutsideCode(sample + end + "\r\n" + after), sample + end + "\r\n" + escaped);
    }
    const quoted = "> ~~~md\n> ![chart](https://example.org/chart.png)\n> ~~~";
    assert.equal(escapeHtmlOutsideCode(quoted), quoted);
    const reference = "> ~~~\n> [chart]: https://example.org/chart.png\n\n![outside][real]\n\n[real]: https://example.org/real.png";
    assert.equal(escapeHtmlOutsideCode(reference), reference.replace("![outside][real]", "outside"));
  });

  it("keeps code starting on a list marker and filters images and HTML after the block", () => {
    for (const [start, indent, after] of [
      ["1. ```sh", "   ", ""],
      ["- ~~~", "  ", ""],
      ["> - ~~~", ">   ", "> "],
      ["12) + ~~~", "      ", "    "],
      ["* > ~~~", "  > ", "  "],
    ]) {
      const marker = start.includes("~") ? "~~~" : "```";
      for (const extra of ["", "   "]) {
        const code = [start, indent + "<i>sample</i> ![code](https://example.org/a)", indent + extra + marker].join("\r\n");
        const ref = "\r\n\r\n[r]: https://example.org/r";
        const text = code + "\r\n" + after + "![remote](https://example.org/b) ![plot][r] <b>text</b>" + ref;
        assert.equal(escapeHtmlOutsideCode(text), code + "\r\n" + after + "remote plot &lt;b>text&lt;/b>" + ref);
      }
    }
  });

  it("leaving a list item ends its unclosed code block, but a blank line does not", () => {
    const code = "> 1. ~~~\n>    <i>one</i>\n>\n>    <i>two</i>";
    const text = code + "\n> 2. ![plot][r] <b>text</b>\n\n[r]: https://example.org/r";
    assert.equal(escapeHtmlOutsideCode(text), code + "\n> 2. plot &lt;b>text&lt;/b>\n\n[r]: https://example.org/r");
  });

  it("a fence drawn in a formula or in a deeper quote neither opens nor closes a code block", () => {
    const image = "![outside](https://example.org/outside.png)";
    for (const prefix of ["", "> "]) {
      const formula = ["$$", "~~~", "$$"].map(line => prefix + line).join("\n");
      assert.equal(escapeHtmlOutsideCode(formula + "\n\n" + image), formula + "\n\noutside");
    }
    const example = "> ~~~\n> > ~~~\n> " + image + "\n> ~~~\n";
    assert.equal(escapeHtmlOutsideCode(example + "> " + image), example + "> outside");
  });

  it("an over-indented marker in an example cannot expose the image after the real closer", () => {
    for (const prefix of ["", "> ", "> > "]) {
      const example = ["~~~", "    ~~~", "<i>sample</i>", "~~~"].map(line => prefix + line).join("\n");
      const after = prefix + "![outside](https://example.org/outside.png)";
      assert.equal(escapeHtmlOutsideCode(example + "\n" + after), example + "\n" + prefix + "outside");
    }
  });

  it("keeps < inside an indented code block, and still escapes an indented paragraph of a list item", () => {
    assert.equal(escapeHtmlOutsideCode("Intro\n\n    <div>code</div>\n\nAfter <b>x</b>"), "Intro\n\n    <div>code</div>\n\nAfter &lt;b>x&lt;/b>");
    assert.equal(escapeHtmlOutsideCode("- item\n\n    <b>in the item</b>"), "- item\n\n    &lt;b>in the item&lt;/b>");
    const step = "1. ~~~\n   example\n   ~~~\n\n    ";
    assert.equal(escapeHtmlOutsideCode(step + "![plot](https://example.org/p) <b>step</b>"), step + "plot &lt;b>step&lt;/b>");
    assert.equal(escapeHtmlOutsideCode("[^1]: Note.\n\n    <img src=\"https://t.test/p.png\">"), "[^1]: Note.\n\n    &lt;img src=\"https://t.test/p.png\">");
  });

  it("writes < inside math as \\lt, so math renders and nothing becomes HTML", () => {
    assert.equal(escapeHtmlOutsideCode("Inline $a<b$ and $$c<d$$ here <i>x</i>"), "Inline $a\\lt b$ and $$c\\lt d$$ here &lt;i>x&lt;/i>");
    assert.equal(escapeHtmlOutsideCode("$$\na<b\n$$\n<b>after</b>"), "$$\na\\lt b\n$$\n&lt;b>after&lt;/b>");
    assert.equal(escapeHtmlOutsideCode("costs $5 <img src=x> and $10"), "costs $5 &lt;img src=x> and $10");
  });

  it("leaves a backslash-escaped < and a < that starts no tag as written", () => {
    assert.equal(escapeHtmlOutsideCode("\\<b> stays, a < b stays, <3 stays, <b> goes"), "\\<b> stays, a < b stays, <3 stays, &lt;b> goes");
    assert.equal(escapeHtmlOutsideCode("\\\\<b>"), "\\\\&lt;b>");
  });

  it("turns remote images into their alt text, inline or by reference, and keeps local images and embeds", () => {
    const md = [
      "![pixel](https://tracker.test/p.png) ![local](Attachments/a.png) ![[embed.png]]",
      "![ref image][r] ![r][] ![r] ![[r]] ![safe][s]",
      "`![code](https://kept.test/c.png)`",
      "",
      "[r]: https://tracker.test/q.png",
      "[s]: Attachments/s.png",
    ].join("\n");
    assert.equal(escapeHtmlOutsideCode(md), [
      "pixel ![local](Attachments/a.png) ![[embed.png]]",
      "ref image r r ![[r]] ![safe][s]",
      "`![code](https://kept.test/c.png)`",
      "",
      "[r]: https://tracker.test/q.png",
      "[s]: Attachments/s.png",
    ].join("\n"));
    assert.equal(escapeHtmlOutsideCode("![x](//cdn.test/a.png) ![y](<https://t.test/a b.png>)"), "x y");
  });
});

describe("orbit-core safe Markdown rendering", async () => {
  const { createEnvironment, loadOrbitModule } = await import("./helpers/kit-dom.mjs");
  function renderer({ render = null } = {}) {
    const calls = [];
    class Component { constructor() { this.children = []; } addChild(child) { this.children.push(child); return child; } removeChild(child) { this.children = this.children.filter(item => item !== child); } }
    const MarkdownRenderer = {
      async render(app, markdown, container) {
        calls.push(markdown);
        if (render) return render(markdown, container);
        const p = container.ownerDocument.createElement("p");
        p.textContent = `rendered:${markdown}`;
        container.appendChild(p);
      },
    };
    const module = loadOrbitModule("markdown/safe-markdown.js", { obsidian: { MarkdownRenderer, Component } });
    return { module, calls, Component };
  }

  it("strips remote images with bracketed captions, balanced URLs and list references before rendering", async () => {
    const { module, calls } = renderer();
    const target = createEnvironment().element("div");
    const input = [
      "![[chart] result](https://example.org/chart.png) ![[chart]](https://example.org/a.png)",
      "![chart](https://example.org/plot(2).png \"Plot )\") after",
      "![unit](<https://example.org/sample (2).png>) ![figure](https://example.org/a\\)b.png)",
      "![daily][id] ![nested][] ![quoted] ![[local.png]] ![local](folder/p(2).png)",
      "",
      "- [id]: https://example.org/p.png",
      "1. > [nested]: //example.org/img.png",
      "> - [quoted]:",
      ">   https://example.org/img.png",
    ];
    await module.renderSafeMarkdown({}, input.join("\n"), target);
    await module.renderSafeMarkdown({}, "![outer ![nested](https://example.org/n.png)](https://example.org/a.png)", target);
    assert.equal(calls[1], "outer nested");
    await module.renderSafeMarkdown({}, "![plot][a\\]b]\n\n* [a\\]b]: https://example.org/n.png", target);
    assert.equal(calls[2], "plot\n\n* [a\\]b]: https://example.org/n.png");
    await module.renderSafeMarkdown({}, "![local][r]\n\n    [r]: https://example.org/code.png\n\n[r]: folder/p.png", target);
    assert.equal(calls[3], "![local][r]\n\n    [r]: https://example.org/code.png\n\n[r]: folder/p.png");
    assert.equal(calls[0], [
      "[chart] result [chart]",
      "chart after",
      "unit figure",
      "daily nested quoted ![[local.png]] ![local](folder/p(2).png)",
      ...input.slice(4),
    ].join("\n"));
  });

  it("draws plain text at once without the renderer, also when a component is given", async () => {
    const env = createEnvironment();
    const { module, calls, Component } = renderer();
    const target = env.element("div");
    let styled = false;
    await module.renderSafeMarkdown({}, "Just words.\n\nTwo paragraphs.", target, "n.md", new Component(), { ensureStyles: node => { styled = node === target; } });
    assert.equal(styled, true);
    assert.equal(calls.length, 0);
    assert.deepEqual(target.children.map(node => node.textContent), ["Just words.", "Two paragraphs."]);
  });

  it("liveMarkdown shows the text instead of rejecting when rendering fails, and a superseded render never overwrites newer text", async () => {
    const env = createEnvironment();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const { module, Component } = renderer({
      render: async (markdown, container) => {
        if (markdown.includes("boom")) throw new Error("renderer failed");
        if (markdown.includes("slow")) await gate;
        const p = container.ownerDocument.createElement("p");
        p.textContent = `rendered:${markdown}`;
        container.appendChild(p);
      },
    });
    const owner = new Component();
    const target = env.element("div");
    const docs = [];
    const live = module.liveMarkdown({}, owner, target, "n.md", { ensureStyles: node => docs.push(node.ownerDocument) });
    await live.update("**boom**");
    assert.equal(target.textContent, "**boom**");
    const slow = live.update("**slow**");
    await live.update("**fast**");
    release();
    await slow;
    assert.equal(target.textContent, "rendered:**fast**");
    assert.equal(docs.length, 3);
    assert.ok(docs.every(doc => doc === target.ownerDocument));
    live.dispose();
    assert.equal(owner.children.length, 0);
  });

  it("the strict policy blocks svg, math and media, turns remote images into their alt text and keeps only safe links", () => {
    const env = createEnvironment();
    const { module } = renderer();
    const root = env.element("div");
    Object.defineProperty(Object.getPrototypeOf(root), "attributes", { configurable: true, get() { return [...this.attributeMap].map(([name, value]) => ({ name, value })); } });
    const svg = env.element("svg", { parent: root });
    const video = env.element("video", { parent: root });
    const remote = env.element("img", { parent: root, attributes: { src: "https://tracker.test/p.png", alt: "chart" } });
    const local = env.element("img", { parent: root, attributes: { src: "app://local/a.png", alt: "local" } });
    const styled = env.element("span", { parent: root, attributes: { style: "color: red" } });
    const safe = env.element("a", { parent: root, attributes: { href: "https://example.com", "data-href": "https://example.com" } });
    const internal = env.element("a", { parent: root, attributes: { href: "obsidian://open?vault=x", "data-href": "obsidian://open" } });
    module.sanitizeRenderedDom(root, { policy: "strict" });
    assert.equal(svg.parentNode, null);
    assert.equal(video.parentNode, null);
    assert.equal(remote.parentNode, null);
    assert.equal(local.parentNode, null);
    assert.ok(root.textContent.includes("chart") && root.textContent.includes("local"));
    assert.equal(styled.getAttribute("style"), null);
    assert.equal(safe.getAttribute("href"), "https://example.com");
    assert.equal(internal.getAttribute("href"), null);
    assert.equal(internal.getAttribute("data-href"), null);
  });
});
