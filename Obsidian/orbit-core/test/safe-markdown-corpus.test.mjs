import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { escapeHtmlOutsideCode, sanitizeRenderedDom, BLOCKED_TAGS } = require("../markdown/safe-markdown.js");

const RLO = String.fromCodePoint(0x202e), SOH = String.fromCodePoint(1);
const HOSTILE = [
  "<script>alert(1)</script>",
  "<SCRIPT SRC=//evil.test/x.js></SCRIPT>",
  "<<script>script>alert(1)<</script>/script>",
  "<img src=x onerror=\"alert(1)\">",
  "<svg onload=alert(1)><circle r=1 /></svg>",
  "<iframe srcdoc=\"<script>alert(1)</script>\"></iframe>",
  "[click <img src=x onerror=alert(1)>](https://example.com)",
  "[[Some note|<img src=x onerror=alert(1)>]]",
  "> quoted <style>body{background:url(javascript:alert(1))}</style>",
  "- [ ] task <a href=\"javascript:alert(1)\">x</a>",
  "| a | <details open ontoggle=alert(1)> |\n| --- | --- |\n| <b onmouseover=x>b</b> | c |",
  "> [!note] title <b onmouseover=alert(1)>hover</b>",
  "<!-- note --><math><mi xlink:href=\"javascript:alert(1)\">x</mi></math>",
  "<div>\n<script>alert(1)</script>\n</div>",
  "<a href=\"jav&#x09;ascript:alert(1)\">x</a>",
  `a file ${RLO}gnp.exe and <a href="obsidian://open?vault=x">open</a>`,
  "`<b>code</b>` then <i onclick=x>i</i>",
  "$a<b$ and $$x<y$$ and <u onfocus=x>",
  "<base href=\"https://evil.test/\"><meta http-equiv=refresh content=\"0;url=javascript:x\">",
  "<form action=\"https://evil.test\"><input name=p></form><button formaction=javascript:x>b</button>",
  "1. item <object data=\"x.swf\"></object><embed src=x>",
];

const stripCode = text => text
  .replace(/^ {0,3}(\`{3,}|~{3,})[^\n]*\n[\s\S]*?\n {0,3}\1[ \t]*$/gm, "")
  .replace(/(\`+)[\s\S]*?[^\`]\1(?!\`)/g, "")
  .replace(/\$\$[\s\S]*?\$\$/g, "")
  .replace(/\$[^$\n]+\$/g, "");

test("no tag of a hostile note survives the escape outside code and math, so Obsidian's renderer receives text, never HTML", () => {
  for (const sample of HOSTILE) {
    const escaped = escapeHtmlOutsideCode(sample);
    assert.doesNotMatch(stripCode(escaped), /<[A-Za-z/!?]/, sample);
  }
  assert.equal(escapeHtmlOutsideCode("`<b>code</b>`").replaceAll("\u2060", ""), "`<b>code</b>`", "code keeps its text");
  assert.match(escapeHtmlOutsideCode("$a<b$"), /\\lt /, "math keeps its comparison as \\lt");
});

function node(tag, attributes = {}, children = []) {
  const element = {
    tagName: tag.toUpperCase(), parentNode: null, children: [], attributeMap: new Map(Object.entries(attributes)),
    get attributes() { return [...this.attributeMap].map(([name, value]) => ({ name, value })); },
    getAttribute(name) { return this.attributeMap.has(name) ? this.attributeMap.get(name) : null; },
    removeAttribute(name) { this.attributeMap.delete(name); },
    remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; } },
    querySelectorAll() { const out = [], walk = el => { for (const child of el.children) { out.push(child); walk(child); } }; walk(this); return out; },
  };
  for (const child of children) { child.parentNode = element; element.children.push(child); }
  return element;
}

test("every dangerous URL, handler, style and tag in rendered output is removed, and safe links and styles stay", () => {
  const dangerousHrefs = ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "java\nscript:alert(1)", `${SOH}javascript:x`,
    "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "file:///etc/passwd", "obsidian://open?vault=Secret", "//evil.test/x", "\\\\evil\\share", "ms-settings:privacy", "chrome-extension://abc/x.html"];
  const links = dangerousHrefs.map(href => node("a", { href }));
  const safe = [node("a", { href: "https://example.com/a" }), node("a", { href: "mailto:team@example.com" }), node("a", { href: "Notes/Plan.md" }), node("a", { href: "#heading" })];
  const images = ["javascript:x", "https://tracker.test/p.png", "data:image/svg+xml;base64,PHN2Zz4=", "file:///etc/hosts"].map(src => node("img", { src }));
  const keptImage = node("img", { src: "data:image/png;base64,iVBORw0KGgo=" });
  const handlers = node("b", { onclick: "x()", ONERROR: "y()", onMouseOver: "z()", class: "ok" });
  const styles = ["background:url(https://tracker.test/p.png)", "width:expression(alert(1))", "@import 'x.css'", "behavior:url(x.htc)", "-moz-binding:url(x.xml#x)"].map(style => node("span", { style }));
  const keptStyle = node("span", { style: "color: red" });
  const others = [node("img", { srcset: "javascript:x 1x, https://ok.test/a.png 2x" }), node("button", { formaction: "javascript:x" }), node("a", { "xlink:href": "javascript:x" }), node("video", { poster: "javascript:x" }), node("td", { background: "javascript:x" }), node("iframe", { src: "https://example.com" })];
  const blocked = [...BLOCKED_TAGS].map(tag => node(tag.toLowerCase()));
  const root = node("div", {}, [...links, ...safe, ...images, keptImage, handlers, ...styles, keptStyle, ...others, ...blocked]);
  sanitizeRenderedDom(root);
  links.forEach((link, index) => assert.equal(link.getAttribute("href"), null, dangerousHrefs[index]));
  for (const link of safe) assert.notEqual(link.getAttribute("href"), null);
  for (const image of images) assert.equal(image.getAttribute("src"), null);
  assert.notEqual(keptImage.getAttribute("src"), null);
  assert.deepEqual(handlers.attributes.map(item => item.name), ["class"]);
  for (const styled of styles) assert.equal(styled.getAttribute("style"), null);
  assert.equal(keptStyle.getAttribute("style"), "color: red");
  assert.equal(others[0].getAttribute("srcset"), null);
  assert.equal(others[1].getAttribute("formaction"), null);
  assert.equal(others[2].getAttribute("xlink:href"), null);
  assert.equal(others[3].getAttribute("poster"), null);
  assert.equal(others[4].getAttribute("background"), null);
  assert.equal(others[5].parentNode, null, "an iframe is removed whatever its source");
  for (const element of blocked) assert.equal(element.parentNode, null, element.tagName);
});
