import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { pdfApp } from "./helpers/pdf-app.mjs";

const NOTES = { "Notes/Page.md": "", "Notes/Other.md": "", "Notes/Third.md": "" };

async function printedNote(markup = "", files = NOTES) {
  const world = await pdfApp({ files }), { document } = world.host.dom.window, file = world.file("Notes/Page.md");
  const job = new world.plugin.internals.PrintDocument(world.plugin, [file], "Page");
  const root = document.body.createDiv(), page = root.createDiv({ attr: { id: "pd-0" } });
  page.innerHTML = markup;
  Object.assign(job, { doc: document, root, win: world.host.dom.window });
  job.docs.push({ file, idx: 0, el: page, viewEl: page, sz: page });
  return { ...world, job, page };
}

describe("a note's properties in the PDF", () => {
  it("show nested values, links and tags as text a person can read", async () => {
    const { host, job, page } = await printedNote();
    job.buildProps(page, { nested: { key: "value", list: [1, 2] }, link: "[[Other|the other note]]", web: "https://example.org/a", tags: ["one", "two"], several: ["[[Third]]", { a: 1 }], empty: null });
    const value = key => page.querySelector(`[data-property-key="${key}"] .metadata-property-value`);
    assert.equal(value("nested").textContent, '{"key":"value","list":[1,2]}');
    assert.equal(value("empty").textContent, "");
    assert.deepEqual([value("link").textContent, value("link").querySelector("a.internal-link").getAttribute("data-href")], ["the other note", "Other"]);
    assert.equal(value("web").querySelector("a.external-link").getAttribute("href"), "https://example.org/a");
    assert.deepEqual([...value("several").querySelectorAll(".multi-select-pill-content")].map(node => node.textContent), ["Third", '{"a":1}']);
    assert.equal(value("tags").getAttribute("data-property-type"), "tags");
    await host.dispose();
  });

  it("carry the kind and the icon that Obsidian gives an unassigned property for its value", async () => {
    const { host, job, page } = await printedNote();
    host.app.metadataTypeManager = { getAssignedWidget: () => null, getTypeInfo: (name, value) => ({ expected: /^\d{4}-/.test(value) ? { type: "date", icon: "lucide-calendar" } : { type: "text", icon: "lucide-text" } }) };
    job.buildProps(page, { created: "2026-01-05" });
    assert.equal(page.querySelector(".metadata-property-value").getAttribute("data-property-type"), "date");
    assert.ok(page.querySelector(".metadata-property-icon svg").classList.contains("lucide-calendar"));
    await host.dispose();
  });
});

describe("what is wider than the page", () => {
  it("shrinks until it fits although small letters need more room than their share", async () => {
    const { host, plugin } = await printedNote(), { fitZoom } = plugin.internals, tried = [];
    const widthAt = zoom => { tried.push(zoom); return 1786 * zoom * (1 + (1 - zoom) / 40) + 21 * (1 - zoom); };
    const zoom = fitZoom(657, widthAt);
    assert.ok(widthAt(zoom) <= 657 && widthAt(zoom) > 640, `${widthAt(zoom)} px wide`);
    assert.equal(tried.at(-3), zoom, "the zoom found last is the one in use");
    assert.equal(fitZoom(657, () => 90_000), 0.2);
    await host.dispose();
  });
});

describe("one long page", () => {
  it("counts the lines of a shrunken table as thick as they are printed, and leaves the table as it was", async () => {
    const lines = side => `border-${side}-width: 1px`;
    const { host, job, page } = await printedNote(`<table class="fit" style="zoom: 0.4"><tr><td style="${lines("top")}; ${lines("left")}">a</td><td>b</td></tr></table><table><tr><td style="${lines("top")}">c</td></tr></table>`);
    const styles = () => [...page.querySelectorAll("td")].map(cell => ["top", "left"].map(side => cell.style.getPropertyValue(`border-${side}-width`)).join("|")), before = styles();
    let measured = null;
    page.getBoundingClientRect = () => { measured = styles(); return { height: 700 }; };
    assert.equal(job.printedHeight(page), 700);
    assert.deepEqual(measured, ["2.5px|2.5px", "|", "1px|"]);
    assert.deepEqual(styles(), before);
    await host.dispose();
  });
});

describe("a font typed by name", () => {
  it("is used whatever signs its name holds, alone or in a list", async () => {
    const { host, plugin } = await printedNote(), { cjkFallbackFonts, fontList } = plugin.internals;
    assert.equal(cjkFallbackFonts("M+ 1p"), '"M+ 1p"');
    assert.equal(fontList(`Lato 2.0, 'Songti SC', "PingFang SC", serif`), `"Lato 2.0", 'Songti SC', "PingFang SC", serif`);
    assert.equal(fontList('"Half typed; }'), '"Half typed"');
    assert.equal(fontList(" , "), "");
    await host.dispose();
  });
});

describe("links in the PDF", () => {
  it("lead from an embedded note to its own headings on the page and its own neighbours", async () => {
    const { host, job, page } = await printedNote(`<h2 data-heading="Part">Part</h2>
      <span class="internal-embed markdown-embed" src="Other"><h2 data-heading="Part">Part</h2><a class="internal-link" id="own" data-href="#Part">Part</a><a class="internal-link" id="missing" data-href="#Elsewhere">Elsewhere</a></span>
      <a class="internal-link" id="page" data-href="#Part">Part</a>`);
    job.prepare();
    const anchor = id => job.linkInfo.get(page.querySelector("#" + id));
    const [onPage, embedded] = [...page.querySelectorAll("h2")];
    assert.equal(anchor("page").anc, onPage.id);
    assert.ok(embedded.id);
    assert.equal(anchor("own").anc, embedded.id);
    assert.deepEqual([anchor("missing").anc, anchor("missing").path, anchor("missing").sub], ["", "Notes/Other.md", "#Elsewhere"]);
    await host.dispose();
  });

  it("show a link to a note that does not exist as paler than the others, as the note does", async () => {
    const { host, job, page } = await printedNote('<a class="internal-link" id="there" data-href="Other">Other</a><a class="internal-link" id="nowhere" data-href="Nowhere">Nowhere</a>');
    job.prepare();
    assert.deepEqual([page.querySelector("#there").classList.contains("is-unresolved"), page.querySelector("#nowhere").classList.contains("is-unresolved")], [false, true]);
    await host.dispose();
  });
});
