import assert from "node:assert/strict";
import test from "node:test";
import { domHost } from "../dom-host.ts";
import { installObsidianStub } from "./obsidian-stub.ts";

installObsidianStub();
const { createShow } = await import("../../../src/ui/rich-field/show.ts");
const { Component, MarkdownRenderer } = await import("obsidian");

test("outside Markdown stays outside the vault, renderer, embeds and command handlers, also on update", { tags: ["docmodel.safe-render"] }, async t => {
  const { win, dispose } = domHost(), owner = new Component();
  const render = t.mock.method(MarkdownRenderer, "render", async () => { throw new Error("native render"); });
  t.after(() => { owner.unload(); dispose(); });
  const app = { get vault(): never { throw new Error("vault lookup"); } };
  const text = [
    "# A **heading**", "> A *quotation* and `code`", "- [ ] Open\n- [x] Done", "1. One\n2. Two",
    "| Left | Right |\n| --- | --- |\n| **One** | Two |",
    "~~~orbit-example\nNo processor\n~~~", "$$\nx + y\n$$",
    "![Photograph](https://example.org/image.png) [Page](https://example.org/path)",
    "![[Private]] [[Internal]] [Bad](file:///not-a-note) [No](obsidian://open) [Mail](mailto:name@example.org)",
    '<img src="https://example.org/picture">', "<script>literal</script>",
  ].join("\n\n");
  const shown = createShow({ app, owner } as never, win.document.body, { text, shape: "long", external: true });
  await shown.ready;
  const el = shown.el;
  assert.equal(el.querySelector("h1 strong")?.textContent, "heading");
  assert.equal(el.querySelector("blockquote em")?.textContent, "quotation");
  assert.equal(el.querySelector("blockquote code")?.textContent, "code");
  assert.equal(el.querySelectorAll("ol li").length, 2);
  assert.equal(el.querySelector("table td strong")?.textContent, "One");
  assert.equal(el.querySelector("pre code")?.textContent, "No processor");
  const checks = [...el.querySelectorAll("input")];
  assert.deepEqual(checks.map(box => [box.disabled, box.checked]), [[true, false], [true, true]]);
  assert.equal(el.querySelector("script, img, iframe, video, audio, object, embed, style, svg, form, .internal-embed") === null, true);
  assert.match(el.textContent!, /\$\$\s*x \+ y\s*\$\$/);
  assert.match(el.textContent!, /!\[\[Private\]\]/);
  assert.ok(el.textContent!.includes("<script>literal</script>"));
  assert.deepEqual([...el.querySelectorAll("a")].map(a => [a.textContent, a.getAttribute("href")]), [
    ["Photograph", "https://example.org/image.png"], ["Page", "https://example.org/path"],
  ]);
  await shown.update("![Again](https://example.net/next) [No](https://user@example.net/file) ![[Elsewhere]]");
  assert.equal(el.querySelectorAll("a").length, 1);
  assert.equal(el.querySelector("a")?.getAttribute("href"), "https://example.net/next");
  assert.equal(el.querySelectorAll("img").length, 0);
  assert.equal(render.mock.callCount(), 0);
});

test("a megabyte of unmatched brackets stays legible as one literal passage", { tags: ["docmodel.safe-render"] }, async t => {
  const { win, dispose } = domHost(), owner = new Component();
  t.after(() => { owner.unload(); dispose(); });
  const text = "[".repeat(1_048_576) + "Last line";
  const shown = createShow({ app: {}, owner } as never, win.document.body, { text, external: true });
  await shown.ready;
  assert.equal(shown.el.textContent?.length, text.length);
  assert.ok(shown.el.textContent?.endsWith("Last line"));
  assert.ok(shown.el.querySelectorAll("*").length < 4);
});
