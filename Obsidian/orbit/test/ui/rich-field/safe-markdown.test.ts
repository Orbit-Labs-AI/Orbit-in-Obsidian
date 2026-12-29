import assert from "node:assert/strict";
import { test } from "node:test";
import { installObsidianStub } from "./obsidian-stub.ts";

installObsidianStub();

const {
  escapeHtmlOutsideCode,
  flattenLineBlocks,
  SAFE_BREAK,
  safeUrl,
  sanitizeRenderedDom,
  splitPlainTextParagraphs,
} = await import("../../../src/ui/rich-field/safe-markdown.ts");

interface MockNode {
  nodeType: number;
  tagName?: string;
  nodeValue?: string;
  textContent: string;
  attributes?: Array<{ name: string; value: string }>;
  childNodes: MockNode[];
  children: MockNode[];
  parentNode: MockNode | null;
  parentElement: MockNode | null;
  ownerDocument: MockDocument;
  classList?: { remove(...names: string[]): void };
  removed?: boolean;
  remove(): void;
  appendChild(child: MockNode): MockNode;
  replaceChildren(...nodes: MockNode[]): void;
  removeAttribute(name: string): void;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  hasAttribute(name: string): boolean;
  insertBefore(child: MockNode, ref: MockNode | null): MockNode;
  querySelectorAll(selector: string): MockNode[];
}

interface MockDocument {
  createElement(tag: string): MockNode;
  createTextNode(text: string): MockNode;
}

function makeDoc(): MockDocument {
  const doc: MockDocument = {
    createTextNode(text: string): MockNode {
      const node: MockNode = {
        nodeType: 3,
        nodeValue: text,
        get textContent() {
          return this.nodeValue ?? "";
        },
        set textContent(v: string) {
          this.nodeValue = v;
        },
        childNodes: [],
        children: [],
        parentNode: null,
        parentElement: null,
        ownerDocument: doc,
        remove() {
          if (this.parentNode) {
            const p = this.parentNode;
            p.childNodes = p.childNodes.filter(c => c !== this);
            p.children = p.children.filter(c => c !== this);
            this.parentNode = null;
            this.parentElement = null;
          }
        },
        appendChild(c) {
          return c;
        },
        replaceChildren() {},
        removeAttribute() {},
        getAttribute() {
          return null;
        },
        setAttribute() {},
        hasAttribute() {
          return false;
        },
        insertBefore(c) {
          return c;
        },
        querySelectorAll() {
          return [];
        },
      };
      return node;
    },
    createElement(tag: string): MockNode {
      const attrs: Array<{ name: string; value: string }> = [];
      const classes = new Set<string>();
      const node: MockNode = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        attributes: attrs,
        childNodes: [],
        children: [],
        parentNode: null,
        parentElement: null,
        ownerDocument: doc,
        classList: {
          remove(...names: string[]) {
            for (const n of names) classes.delete(n);
          },
        },
        get textContent() {
          return this.childNodes.map(c => c.textContent).join("");
        },
        set textContent(v: string) {
          this.replaceChildren(v ? doc.createTextNode(v) : doc.createTextNode(""));
        },
        remove() {
          this.removed = true;
          if (this.parentNode) {
            const p = this.parentNode;
            p.childNodes = p.childNodes.filter(c => c !== this);
            p.children = p.children.filter(c => c !== this);
            this.parentNode = null;
            this.parentElement = null;
          }
        },
        appendChild(child: MockNode) {
          if (child.parentNode) child.remove();
          child.parentNode = this;
          child.parentElement = this;
          this.childNodes.push(child);
          if (child.nodeType === 1) this.children.push(child);
          return child;
        },
        replaceChildren(...nodes: MockNode[]) {
          for (const old of [...this.childNodes]) {
            old.parentNode = null;
            old.parentElement = null;
          }
          this.childNodes = [];
          this.children = [];
          for (const n of nodes) this.appendChild(n);
        },
        removeAttribute(name: string) {
          const i = attrs.findIndex(a => a.name.toLowerCase() === name.toLowerCase());
          if (i >= 0) attrs.splice(i, 1);
        },
        getAttribute(name: string) {
          return attrs.find(a => a.name.toLowerCase() === name.toLowerCase())?.value ?? null;
        },
        setAttribute(name: string, value: string) {
          const existing = attrs.find(a => a.name.toLowerCase() === name.toLowerCase());
          if (existing) existing.value = value;
          else attrs.push({ name, value });
        },
        hasAttribute(name: string) {
          return attrs.some(a => a.name.toLowerCase() === name.toLowerCase());
        },
        insertBefore(child: MockNode, ref: MockNode | null) {
          if (child.parentNode) child.remove();
          child.parentNode = this;
          child.parentElement = this;
          const idx = ref ? this.childNodes.indexOf(ref) : -1;
          if (idx < 0) this.childNodes.push(child);
          else this.childNodes.splice(idx, 0, child);
          this.children = this.childNodes.filter(c => c.nodeType === 1);
          return child;
        },
        querySelectorAll(selector: string) {
          const out: MockNode[] = [];
          const wantTag = selector === "*" ? null : selector.toUpperCase();
          const walk = (el: MockNode) => {
            for (const c of el.children) {
              if (!wantTag || c.tagName === wantTag) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
      };
      return node;
    },
  };
  return doc;
}

const makeEl = (doc: MockDocument, tag: string, attrs: Record<string, string> = {}, children: MockNode[] = []) => {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const child of children) el.appendChild(child);
  return el;
};

const shown = (markdown: string): string => escapeHtmlOutsideCode(markdown).replaceAll(SAFE_BREAK, "");

test("sanitizeRenderedDom strips dangerous tags, event handlers, unsafe URLs, CSS expressions, and allows vault media when opted in", { tags: ["ui.safe-markdown"] }, () => {
  const doc = makeDoc();
  const script = makeEl(doc, "script");
  const iframe = makeEl(doc, "iframe", { src: "https://evil.test" });
  const badLink = makeEl(doc, "a", {
    href: "javascript:alert(1)",
    onclick: "steal()",
    style: "color:red;behavior:url(#x)",
  });
  const obsLink = makeEl(doc, "a", { href: "obsidian://open?vault=Secret", ping: "https://evil.test/ping" });
  const okLink = makeEl(doc, "a", { href: "https://example.com" });
  const okDataImg = makeEl(doc, "img", { src: "data:image/png;base64,AAAA", onerror: "xss()" });
  const badDataImg = makeEl(doc, "img", { src: "data:text/html;base64,PHNjcmlwdD4=" });
  const vaultImg = makeEl(doc, "img", { src: "app://local/vault/pic.png" });
  const remoteImg = makeEl(doc, "img", { src: "https://evil.test/pixel.png", srcset: "https://evil.test/pixel.png 2x" });
  const root = makeEl(doc, "div", {}, [
    script,
    iframe,
    badLink,
    obsLink,
    okLink,
    okDataImg,
    badDataImg,
    vaultImg,
    remoteImg,
  ]);

  sanitizeRenderedDom(root as unknown as Element, { vaultMedia: true });

  assert.equal(script.removed, true);
  assert.equal(iframe.removed, true);
  assert.equal(badLink.hasAttribute("href"), false);
  assert.equal(badLink.hasAttribute("onclick"), false);
  assert.equal(badLink.hasAttribute("style"), false);
  assert.equal(obsLink.hasAttribute("href"), false);
  assert.equal(obsLink.hasAttribute("ping"), false);
  assert.equal(okLink.hasAttribute("href"), true);
  assert.equal(okDataImg.hasAttribute("src"), true);
  assert.equal(okDataImg.hasAttribute("onerror"), false);
  assert.equal(badDataImg.hasAttribute("src"), false);
  assert.equal(vaultImg.hasAttribute("src"), true);
  assert.equal(remoteImg.hasAttribute("src"), false);
  assert.equal(remoteImg.hasAttribute("srcset"), false);
});

test("escapeHtmlOutsideCode escapes raw HTML and remote beacons while preserving code spans, fences, math, and vault embeds", { tags: ["ui.safe-markdown"] }, () => {
  const md = [
    'Hello <h1>Title</h1> <script>alert(1)</script> and `<img src="https://kept.test/a.png">`!',
    "",
    "```html",
    '<iframe src="https://inside-fence.test"></iframe>',
    "```",
    "",
    "Math $a < b$ and vault ![[photo.png]] and ![local](imgs/a.png) and ![remote](https://evil.test/beacon.png)",
  ].join("\n");
  const out = shown(md);
  assert.ok(out.includes("Hello &lt;h1>Title&lt;/h1> &lt;script>alert(1)&lt;/script>"));
  assert.ok(out.includes('`<img src="https://kept.test/a.png">`'));
  assert.ok(out.includes('<iframe src="https://inside-fence.test"></iframe>'));
  assert.ok(out.includes("$a \\lt  b$"));
  assert.ok(out.includes("![[photo.png]]"));
  assert.ok(out.includes("![local](imgs/a.png)"));
  assert.ok(!out.includes("https://evil.test/beacon.png"));
  assert.ok(out.includes("remote"));
});

test("ui.safe-markdown: the source stays inert if a later renderer classifies code differently", { tags: ["ui.safe-markdown"] }, () => {
  const sample = '<b>map</b> ![leaf](https://images.invalid/leaf)';
  for (const code of ["\x60\x60\x60html\n" + sample + "\n\x60\x60\x60", "- ~~~\r\n  " + sample + "\r\n  ~~~", "    " + sample, "> \x60" + sample + "\x60"]) {
    const escaped = escapeHtmlOutsideCode(code);
    assert.equal(escaped.replaceAll(SAFE_BREAK, ""), code);
    assert.ok(!escaped.includes("<b>") && !escaped.includes("![leaf]"));
  }
});

test("ui.safe-markdown: nested, reference and multiline media keep the label but not a remote destination", { tags: ["ui.safe-markdown"] }, () => {
  const url = "https&colon;//images.invalid/x";
  for (const source of ["![leaf](" + url + ")", "![leaf](\r\n" + url + ")", "![leaf](<" + url + ">\n\"title\")", "- ![leaf](<" + url + ">)", "> [!note]\n> ![leaf](" + url + ")"]) {
    const result = shown(source);
    assert.ok(result.includes("leaf") && !result.includes("images.invalid"), source);
  }
  for (const reference of ["![leaf][REF]", "![ref][]", "![ref]"]) {
    const result = escapeHtmlOutsideCode(reference + "\n\n[ref]: https://images.invalid/x");
    assert.ok(!result.startsWith("!["));
  }
  const local = '![leaf](maps/leaf.png\n"title")';
  assert.equal(escapeHtmlOutsideCode(local), local);
  assert.equal(shown("![leaf][park]\n\n[park]: maps/leaf.png"), "![leaf][park]\n\n[park]: maps/leaf.png");
});

test("ui.safe-markdown: an explicit image destination wins over a label that looks like a vault embed", { tags: ["ui.safe-markdown"] }, () => {
  const web = "https://images.invalid/shore.png";
  assert.equal(shown("![[Shore]](" + web + ")"), "[Shore]");
  assert.ok(!escapeHtmlOutsideCode("![[Shore]][photo]\n\n[photo]: " + web).startsWith("!["));
  assert.equal(escapeHtmlOutsideCode("![[Shore.png|Map]]"), "![[Shore.png|Map]]");
});

test("ui.safe-markdown: code, math and ordinary text retain their own delimiters and line endings", { tags: ["ui.safe-markdown"] }, () => {
  assert.equal(shown("One $a < b$\r\n\r\n> \x60<i>\x60 and <em>"), "One $a \\lt  b$\r\n\r\n> \x60<i>\x60 and &lt;em>");
  assert.equal(shown("Before ![[Map.png]] and ![map](maps/(one).png) after"), "Before ![[Map.png]] and ![map](maps/(one).png) after");
});

test("safeUrl allows https/http/mailto links and local/vault images while blocking obsidian://, javascript:, and remote media", { tags: ["ui.safe-markdown"] }, () => {
  assert.equal(safeUrl("https://example.com/a", "href", "A"), true);
  assert.equal(safeUrl("http://example.com/a", "href", "A"), true);
  assert.equal(safeUrl("mailto:team@example.com", "href", "A"), true);
  assert.equal(safeUrl("#section", "href", "A"), true);
  assert.equal(safeUrl("Attachments/shot.png", "src", "IMG"), true);
  assert.equal(safeUrl("app://local/pic.png", "src", "IMG", { vaultMedia: true }), true);
  assert.equal(safeUrl("capacitor://localhost/_capacitor_file_/pic.png", "src", "IMG", { vaultMedia: true }), true);
  assert.equal(safeUrl("app://local/pic.png", "src", "IMG", { vaultMedia: false }), false);
  assert.equal(safeUrl("obsidian://open?vault=x", "href", "A"), false);
  assert.equal(safeUrl("obsidian://orbit?person=p", "href", "A"), true);
  assert.equal(safeUrl("obsidian://orbit?person=p", "src", "IMG"), false);
  assert.equal(safeUrl("obsidian://orbit?person=p", "href", "AREA"), false);
  assert.equal(safeUrl("obsidian://orbit.evil?person=p", "href", "A"), false);
  assert.equal(safeUrl("//evil.test/steal", "href", "A"), false);
  assert.equal(safeUrl("https://evil.test/beacon.png", "src", "IMG"), false);
  assert.equal(safeUrl("https://evil.test/poster.jpg", "poster", "VIDEO"), false);
});

test("splitPlainTextParagraphs separates plain paragraphs and rejects any Markdown or indentation syntax", () => {
  assert.deepEqual(splitPlainTextParagraphs("One line"), ["One line"]);
  assert.deepEqual(splitPlainTextParagraphs("First\r\n\r\nSecond\n"), ["First", "Second"]);
  assert.equal(splitPlainTextParagraphs("Two\nlines"), null);
  assert.equal(splitPlainTextParagraphs("**bold**"), null);
  assert.equal(splitPlainTextParagraphs("- item"), null);
  assert.equal(splitPlainTextParagraphs("    code\n\nParagraph"), null);
  assert.equal(splitPlainTextParagraphs("   "), null);
});

test("flattenLineBlocks unwraps headings, lists, blockquotes, tables, and rules into a single inline paragraph while keeping inline formatting (V10)", { tags: ["editor.line-field"] }, () => {
  const doc = makeDoc();
  const strong = makeEl(doc, "strong", {}, [doc.createTextNode("bold")]);
  const h1 = makeEl(doc, "h1", {}, [doc.createTextNode("Heading "), strong]);
  const ul = makeEl(doc, "ul", {}, [
    makeEl(doc, "li", {}, [doc.createTextNode("one")]),
    makeEl(doc, "li", {}, [doc.createTextNode("two")]),
  ]);
  const hr = makeEl(doc, "hr");
  const root = makeEl(doc, "div", {}, [h1, ul, hr]);

  flattenLineBlocks(root as unknown as HTMLElement);

  assert.equal(root.children.length, 1);
  assert.equal(root.children[0]?.tagName, "P");
  assert.equal(root.querySelectorAll("h1").length, 0);
  assert.equal(root.querySelectorAll("ul").length, 0);
  assert.equal(root.querySelectorAll("li").length, 0);
  assert.equal(root.querySelectorAll("hr").length, 0);
  assert.equal(root.querySelectorAll("strong").length, 1);
  assert.equal(root.textContent, "Heading bold one two");
});
