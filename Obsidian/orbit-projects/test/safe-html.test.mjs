import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createDom } from "../../orbit-testkit/dom.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const fixtures = JSON.parse(fs.readFileSync(new URL("./fixtures/html-trees.json", import.meta.url), "utf8"));
const answers = new Map(Object.values(fixtures).map(({ html, body }) => [html, body]));
const OUTPUT_ATTRIBUTES = Object.freeze({ a: ["href", "class", "rel", "target"], details: ["open"], input: ["type", "class", "disabled"] });
const elementsOf = node => [...node.querySelectorAll("*")];
const depthOf = node => Math.max(0, ...Array.from(node.children, child => 1 + depthOf(child)));

function fromTree(doc, item) {
  if (typeof item === "string") return doc.createTextNode(item);
  if (typeof item.comment === "string") return doc.createComment(item.comment);
  const element = doc.createElement(item.tag);
  for (const [name, value] of Object.entries(item.attrs)) element.setAttribute(name, value);
  for (const child of item.children) element.appendChild(fromTree(doc, child));
  return element;
}

function renderer(t) {
  const dom = createDom();
  t.after(() => dom.dispose());
  const doc = dom.document;
  const { source } = loader.createSandbox({}, { globals: dom.globals() });
  const safe = source("orbit-core/projects/safe-gfm.js");
  const parser = new dom.window.DOMParser();
  const empty = parser.parseFromString.bind(parser, "", "text/html");
  t.mock.method(dom.window.DOMParser.prototype, "parseFromString", (html, type) => {
    assert.equal(type, "text/html");
    assert.ok(answers.has(html), "the parser must have a recorded answer");
    const inert = empty();
    for (const item of answers.get(html)) inert.body.appendChild(fromTree(inert, item));
    return inert;
  });
  function render(html) {
    const host = doc.createElement("div");
    safe.renderBody(host, { body_html: html });
    return host;
  }
  return { doc, safe, render, source };
}

test("every saved attack leaves only allow-listed elements, attributes and https links without credentials", t => {
  const { render, safe } = renderer(t);
  const OUTPUT_TAGS = new Set([...safe.KEEP, "a", "input"]);
  for (const [name, { html }] of Object.entries(fixtures)) {
    const host = render(html);
    for (const element of elementsOf(host)) {
      assert.ok(OUTPUT_TAGS.has(element.localName), `${name}: <${element.localName}> is not allowed`);
      for (const attribute of element.getAttributeNames()) {
        assert.ok((OUTPUT_ATTRIBUTES[element.localName] || []).includes(attribute), `${name}: ${element.localName}[${attribute}] is not allowed`);
      }
      if (element.localName === "a") {
        const url = new URL(element.href);
        assert.equal(url.protocol, "https:", `${name}: link ${element.href}`);
        assert.equal(url.username + url.password, "", `${name}: link with credentials`);
        assert.equal(element.className, "external-link");
        assert.equal(element.rel, "noopener noreferrer");
      }
      if (element.localName === "input") {
        assert.equal(element.type, "checkbox");
        assert.equal(element.disabled, true);
      }
    }
    assert.doesNotMatch(host.textContent, /alert\(/, `${name}: text of a dropped element or attribute survived`);
  }
});

test("links keep only https targets: script, data, relative, protocol-relative, credential, obsidian and file links become their text", t => {
  const { render } = renderer(t);
  for (const name of ["jsLink", "jsLinkEntity", "dataLink", "relLink", "protocolRelative", "credsLink", "obsidianLink", "base"]) {
    const host = render(fixtures[name].html);
    assert.equal(elementsOf(host).filter(element => element.localName === "a").length, 0, name);
  }
  assert.equal(render(fixtures.obsidianLink.html).textContent, "ofa");
  const mention = elementsOf(render(fixtures.mention.html)).filter(element => element.localName === "a");
  assert.deepEqual(mention.map(element => element.href), ["https://github.com/alice", "https://github.com/o/r/issues/1"]);
});

test("images become a link with their alt text, so nothing is fetched; inside a link the image is its label only", t => {
  const { render } = renderer(t);
  const plain = render(`<p>${fixtures.imgOnerror.html}</p>`.replace(/^<p>|<\/p>$/g, ""));
  assert.equal(plain.textContent, "[pic]");
  const linked = render(fixtures.imgHttps.html);
  const links = elementsOf(linked).filter(element => element.localName === "a");
  assert.equal(links.length, 1, "no link nested in a link");
  assert.equal(links[0].href, "https://github.com/x");
  assert.equal(links[0].textContent, "[shot]");
  const picture = render(fixtures.mediaTags.html);
  assert.equal(elementsOf(picture).length, 0);
});

test("task list checkboxes are shown and never editable; other inputs and form controls are dropped", t => {
  const { render } = renderer(t);
  const boxes = elementsOf(render(fixtures.checkbox.html)).filter(element => element.localName === "input");
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].checked, true);
  assert.equal(boxes[0].className, "task-list-item-checkbox");
  assert.equal(elementsOf(render(fixtures.textInput.html)).filter(element => element.localName === "input").length, 0);
  assert.equal(render(fixtures.form.html).textContent, "");
});

test("details keep their open state; deep markup is cut to text past 64 levels; comments and wrappers leave their text", t => {
  const { safe, render } = renderer(t);
  const details = elementsOf(render(fixtures.detailsOpen.html)).find(element => element.localName === "details");
  assert.equal(details.open, true);
  const deepTree = render(fixtures.deep.html);
  assert.equal(deepTree.textContent, "deep");
  assert.ok(depthOf(deepTree) <= safe.MAX_DEPTH);
  assert.equal(render(fixtures.comments.html).textContent, "visible");
  assert.equal(render(fixtures.codeBlock.html).textContent, "const a = 1;");
  assert.deepEqual(elementsOf(render(fixtures.codeBlock.html)).map(element => element.localName), ["pre"]);
  assert.equal(render(fixtures.vaultEmbedText.html).textContent.includes("![[Secret Note]]"), true, "vault embeds stay inert text");
});

test("the text fallback for an oversized body strips tags in one pass", t => {
  const { doc, safe } = renderer(t);
  const unmatched = 80000;
  const body = `${"x".repeat(safe.MAX_HTML + 1)}<b>bold</b>${"<".repeat(unmatched)}`;
  let inspected = 0;
  const counted = {
    toString: () => body,
    slice: (...args) => body.slice(...args),
    indexOf(ch, from = 0) {
      const end = body.indexOf(ch, from);
      inspected += (end < 0 ? body.length : end + 1) - from;
      return end;
    },
  };
  const text = safe.plainTextOf(counted);
  assert.equal(inspected, body.length, "each character is scanned once, even after the last closing bracket");
  assert.ok(safe.safeFragment(doc, body).textContent === text);
  assert.equal(text.length, safe.MAX_HTML + 1 + " bold ".length + unmatched);
  assert.ok(text.includes(" bold "));
  for (const [html, expected] of [["a<b>c</b>d", "a c d"], ["<a<b>x", " x"], ["x<y", "x<y"], ["<<>>", " >"], ["", ""], ["no tags", "no tags"]]) {
    assert.equal(safe.plainTextOf(html), html.replace(/<[^>]*>/g, " "), html);
    assert.equal(safe.plainTextOf(html), expected, html);
  }
});

test("a pending GitHub reply closes code only on a matching fence at least as long as its opener", t => {
  const { doc, safe } = renderer(t);
  const host = doc.createElement("div");
  for (const mark of ["~", "`"]) {
    const inner = [mark.repeat(3), "inside", mark.repeat(4) + "not a closer", mark.repeat(3)].join("\n");
    safe.renderBody(host, { body: ["before", "  " + mark.repeat(4) + "md", inner, mark.repeat(5) + "  ", "after"].join("\n") });
    const pre = elementsOf(host).filter(el => el.localName === "pre");
    assert.equal(pre.length, 1);
    assert.equal(pre[0].textContent, inner);
    assert.equal(elementsOf(host).at(-1).textContent, "after");
  }
});

test("the shared Markdown destination parser keeps the raw path, decoded link and title separately", t => {
  const { source: load } = renderer(t);
  const { parseParenTarget } = load("orbit-core/markdown/link-target.js");
  const rawDest = "https://example.org/(one\\(two\\))";
  const source = '[label](' + rawDest + ' "card")';
  const link = parseParenTarget(source + " afterwards", 7);
  assert.equal(link.rawDest, rawDest);
  assert.equal(link.target, "https://example.org/(one(two))");
  assert.equal(link.title, "card");
  assert.equal(link.end, source.length);
  assert.equal(parseParenTarget(source.slice(0, -1), 7), null);
});

test("a pending GitHub reply keeps balanced link targets and leaves an unclosed link as text", t => {
  const { doc, safe } = renderer(t);
  const host = doc.createElement("div");
  const target = "https://example.org/wiki/Plant_(biology_(botany))";
  const broken = "[broken](https://example.org/wiki/Plant_(biology)";
  safe.renderBody(host, { body: "[wiki](" + target + ") [next](https://example.org/a\\(b\\)) " + broken });
  assert.deepEqual(elementsOf(host).filter(el => el.localName === "a").map(el => el.href), [target, "https://example.org/a(b)"]);
  assert.equal(host.textContent, "wiki next " + broken);
});

test("a body without body_html is shown as plain text paragraphs, never interpreted", t => {
  const { doc, safe } = renderer(t);
  const host = doc.createElement("div");
  safe.renderBody(host, { body: "First ![[Secret]]\n\n<script>alert(1)</script>" });
  assert.deepEqual(elementsOf(host).map(element => element.localName), ["p", "p"]);
  assert.equal(elementsOf(host)[1].textContent, "<script>alert(1)</script>");
});

test("safe-gfm terminates on empty headings, adds orbit-projects-html, and renders safe Markdown fallback", t => {
  const { doc, safe } = renderer(t);
  const host = doc.createElement("div");
  safe.renderBody(host, {
    body: "## \n#   \n######\n## Heading\n\n> Quoted *em* ~~del~~ [ok](https://example.com) [bad](javascript:alert(1))\n\n1. First\n2. Second\n\n- [x] Done\n- [ ] Todo",
  });
  assert.equal(host.classList.contains("orbit-projects-html"), true);
  assert.equal(host.classList.contains("orbit-ui-markdown"), true);
  assert.equal(host.querySelector("h2")?.textContent, "Heading");
  assert.ok(host.querySelector("blockquote"));
  assert.equal(host.querySelector("em")?.textContent, "em");
  assert.equal(host.querySelector("del")?.textContent, "del");
  const links = host.querySelectorAll("a");
  assert.equal(links.length, 1);
  assert.equal(links[0].getAttribute("href"), "https://example.com/");
  assert.equal(links[0].textContent, "ok");
  assert.ok(host.textContent.includes("bad"));
  assert.ok(host.querySelector("ol"));
  const checks = host.querySelectorAll("input");
  assert.equal(checks.length, 2);
  assert.equal(checks[0].checked, true);
  assert.equal(checks[0].disabled, true);
  assert.equal(checks[1].checked, false);
});
