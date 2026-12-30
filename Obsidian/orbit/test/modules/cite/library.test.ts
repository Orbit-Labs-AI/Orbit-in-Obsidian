import test from "node:test";
import assert from "node:assert/strict";
import { citations, positions } from "../../../src/modules/cite/note.ts";
import * as c from "../../../src/contracts/cite.ts";
import { offer, Refusal, type Context, type Stay } from "../../../src/kernel/index.ts";
import { state, type State } from "../../../src/ui/component.ts";
import type { Language } from "../../../src/ui/words.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";
import { inLanguage } from "../../../src/ui/words.ts";
import type { Writing } from "../../../src/modules/cite/note.ts";
import { type Ref } from "../../../src/modules/cite/records.ts";
import { views } from "../../../src/modules/cite/view.ts";
import { domHost } from "../../ui/dom-host.ts";
import { entry, read, type Work } from "../../../src/modules/cite/text.ts";
import { corrections, find, identity, locations, readForCite } from "../../../src/modules/cite/records.ts";
import { pasteText, signs } from "../../../src/modules/cite/interact.ts";
import { parseFile } from "../../../src/modules/cite/files.ts";

test("cite.bibliography receives managed notes before the window can provide a stay", { tags: ["cite.bibliography"] }, async t => {
  let ready = false;
  class StartingDesk extends Desk {
    override setup() {
      const base = super.setup();
      const ui = {
        stay: (signal: AbortSignal) => {
          if (!ready) throw new Refusal("off", "Orbit is still starting. Try again in a moment.");
          return this.orbit.stay(this.orbit.me, signal);
        },
      } as Screens;
      return { ...base, services: [...base.services!, offer(screens, ui)] };
    }
  }
  const desk = new StartingDesk(new World(), undefined, true, [{ of: c.citeModule, load: () => import("../../../src/modules/cite/index.ts") }]);
  const path = "Crossing.md";
  desk.pages.files.set(path, "At low tide[^estuary].");
  const orbit = await desk.open();
  t.after(() => desk.close());
  await desk.world.finish(orbit.part("docmodel").start());
  await desk.world.run();
  ready = true;
  await desk.finish(orbit.me.call(c.createReference, { label: "estuary", title: "Estuary", authors: [], kind: "article" }));
  const result = await desk.finish(orbit.me.call(c.updateBibliography, { path }));
  assert.equal(result.written, 1);
  assert.equal(desk.pages.files.get(path), "At low tide[^estuary].\n\n## References\n\n[^estuary]: Estuary.");
});

test("cite.library: a pasted BibTeX book retains its author and original key when saved", { tags: ["cite.library"] }, async t => {
  const desk = new Desk(new World(), undefined, true, [{ of: c.citeModule, load: () => import("../../../src/modules/cite/index.ts") }]);
  const orbit = await desk.open();
  t.after(() => desk.close());
  const [book] = parseFile("@book{summer, title={Summer Quays}, author={Chen, Zhang}, year={2022}, publisher={Harbour Press}}").rows;
  assert.ok(book);
  const { reference } = await desk.finish(orbit.me.call(c.createReference, book));
  const kept = orbit.me.get(c.references, reference);
  assert.equal(kept?.title, "Summer Quays");
  assert.equal(kept?.authors[0]?.family, "Chen");
  assert.equal(kept?.more?.id, '"summer"');
});

const item = {label:"li2024",title:"星空",authors:[{family:"李"}],kind:"book",issued:"2024"} as const;
const index=new Map([[item.label,item]]);
test("cite.library: deterministic keys never cross privacy scopes", { tags: ["cite.library"] },()=>{
  assert.equal(identity(item,false),identity({...item,title:"星 空"},false));
  assert.notEqual(identity(item,false),identity(item,true));
});
test("cite.correct: changing authors clears confirmation, pagination does not", { tags: ["cite.correct"] },()=>{
  assert.equal(corrections(item,{authors:[{family:"王"}]}).confirmed,null);
  assert.equal(corrections(item,{pages:"7"}).confirmed,undefined);
});
test("cite.where-cited: renamed notes show up once, private notes never enter shared counts", { tags: ["cite.where-cited"] },async()=>{
  let allowed=true,reads=0;
  const source={get:(path:string)=>({path,changed:1,bytes:1,folder:false}),read:async()=>{reads++;allowed=false;return "[^hidden]";}};
  const check=()=>readForCite(source,"changed.md",()=>allowed?"shared":"unknown");
  assert.equal(await check(),undefined);
  assert.equal(await check(),undefined);
  assert.equal(reads,1);
  const seen=new Map([["private.md",new Map([[item.label,2]])],["renamed.md",new Map([[item.label,1]])]]);
  assert.deepEqual(locations(seen,item,path=>path==="renamed.md"),[{path:"renamed.md",times:1}]);
});
test("cite.find: Pinyin finds a work offline, stale selection never deletes text", { tags: ["cite.find"] },()=>{
  assert.equal(find([item],"xingkong")[0]?.label,item.label);
  assert.throws(()=>positions(read("A A"),{from:0,to:3},undefined,"A"));
});
test("cite.paste: only identifiers and BibTeX are offered, without changing the pasted text", { tags: ["cite.paste"] },()=>{
  assert.equal(pasteText("https://doi.org/10.1000/182"),true);
  assert.equal(pasteText("@book{a,title={Water}}"),true);
  assert.equal(pasteText("Some text I copied"),false);
});
test("cite.on-screen: warn of a retraction and skip code", { tags: ["cite.on-screen"] },()=>{
  const marks=signs("[^li2024] `[^li2024]`",new Map<string,Work>([[item.label,{...item,notice:"retracted"}]]),"en");
  assert.equal(marks.length,1);
  assert.equal(marks[0]?.tone,"warn");
});
test("cite.in-files: separate bibliography order and visible footnote number; ordinary notes stay ordinary", { tags: ["cite.in-files"] },()=>{
  const note=read("[^1] [^li2024] [^li2024]\n\n[^1]: ordinary");
  assert.deepEqual(citations(note,index).map(c=>[c.number,c.shown,c.times]),[[1,2,2]]);
});


type BoxSize = { target: Element; borderBoxSize: { inlineSize: number; blockSize: number }[] };
const refRow = (id: string, over: Partial<Ref> = {}): Ref => ({
  key: ("reference:" + id) as Ref["key"], label: id, title: "Title " + id, kind: "article",
  authors: [{ family: "Tyack", given: "Peter" }], issued: "2024", origin: "person", confirmed: null,
  ...over, $: { revision: 1, private: false, ...(over.$ ?? {}) },
} as unknown as Ref);

async function mountCite(t: import("node:test").TestContext, which: "cite.references" | "cite.reference" | "cite.cite", options: {
  rows?: readonly Ref[];
  input?: unknown;
  lang?: "zh" | "en";
  look?: unknown;
} = {}) {
  const dom = domHost();
  const { win, host, keep } = dom;
  const language = host.language as State<Language>;
  if (options.lang) language.value = options.lang;
  const document = win.document;
  const iconElements = (name: string) => {
    const el = document.createElement("span");
    el.setAttribute("data-icon", name);
    return el as unknown as SVGElement;
  };
  host.icon = name => iconElements(name);
  const observers = new Set<{ cb: (entries: BoxSize[]) => void; els: Set<Element> }>();
  (win as unknown as Record<string, unknown>)["ResizeObserver"] = class {
    cb: (entries: BoxSize[]) => void;
    els = new Set<Element>();
    constructor(cb: (entries: BoxSize[]) => void) { this.cb = cb; observers.add(this); }
    observe(el: Element) { this.els.add(el); }
    unobserve(el: Element) { this.els.delete(el); }
    disconnect() { this.els.clear(); observers.delete(this); }
  };

  let rows: readonly Ref[] = options.rows ?? [];
  const pushers = new Set<(next: readonly Ref[]) => void>();
  const calls: { id: string; input: unknown }[] = [];
  const end = new AbortController(), moduleEnd = new AbortController();
  const say = (words: readonly [string, string]) => inLanguage(words, language.peek());
  const stay = {
    signal: end.signal, me: "me", by: { person: "me" }, via: "window", workspace: { kind: "solo", name: "Solo" },
    leaving() {}, settings: () => () => {}, rights: () => () => {}, items: () => () => {},
    setting: (of: { normal: unknown }) => of.normal,
    say: (words: readonly [string, string]) => say(words),
    may: () => ({ ok: true }),
    live: (_of: unknown, _q: unknown, show: (r: readonly Ref[]) => void) => {
      show(rows);
      pushers.add(show);
      return () => pushers.delete(show);
    },
    all: () => rows,
    get: (_of: unknown, key: unknown) => rows.find(r => r.key === key),
    answer: (op: { id: string }, input: { reference?: unknown }, show: (v: unknown) => void) => {
      if (op.id === c.getReference.id) {
        const r = rows.find(item => item.key === input.reference) ?? rows[0];
        show({ entry: r ? entry(r, "plain") : "", notes: [] });
      }
      return () => {};
    },
    call: async (op: { id: string }, input: { path?: string } = {}) => {
      calls.push({ id: op.id, input });
      return { out: { path: input.path ?? "", count: rows.length, reference: rows[0]?.key }, act: "act:test" };
    },
  };
  const ui = {
    host, here: dom.ground, note: state(null), stay: () => stay as unknown as Stay,
    pressed: () => undefined, open: async () => {}, again() {}, lines: () => [],
    notes: { text: async () => null, show: async () => {} },
  };
  const context = { use: () => ui as unknown as Screens, signal: moduleEnd.signal, now: () => 0 };
  const writing = { works: () => new Map(rows.map(row => [row.key, row])) };
  const el = document.createElement("div");
  el.tabIndex = -1;
  document.body.appendChild(el);
  const titles: string[] = [], kept: unknown[] = [];
  const screen = {
    el, host, signal: end.signal, input: options.input, look: options.look, keep: (look: unknown) => { kept.push(look); },
    title(words: string) { titles.push(words); }, close() {}, pressed: () => undefined,
  };
  const draw = views(context as unknown as Context, writing as unknown as Writing)[which]!;
  void draw(screen as never, stay as never);

  const settle = async (width = 1024) => {
    for (let i = 0; i < 6; i += 1) {
      for (const o of [...observers]) if (o.els.size) o.cb([...o.els].map(target => ({ target, borderBoxSize: [{ inlineSize: width, blockSize: 800 }] })));
      await Promise.resolve();
      dom.flushFrames();
      await new Promise(done => setImmediate(done));
    }
  };
  const click = async (target: Element | null | undefined) => {
    assert.ok(target, "element to click exists");
    (target as HTMLElement).click();
    await settle();
  };
  t.after(() => { end.abort(); moduleEnd.abort(); dom.dispose(); });
  return {
    el, dom, calls, keep, language, settle, click, titles, kept,
    push(next: readonly Ref[]) {
      rows = next;
      for (const show of [...pushers]) show(rows);
    },
  };
}

const buttonsIn = (root: ParentNode) => [...root.querySelectorAll("button")];
const buttonByText = (root: ParentNode, text: string) => buttonsIn(root).find(b => b.textContent?.includes(text));

test("cite.library page has one magnifier, a globe on lookup, and counts on chips that hide at zero unless on", { tags: ["cite.library"] }, async t => {
  const rows = [
    refRow("u1", { title: "Shared sky", authors: [{ family: "Li" }], issued: "2024", confirmed: null }),
    refRow("u2", { title: "shared sky", authors: [{ family: "He" }], issued: "2024", confirmed: null }),
    refRow("c1", { title: "Confirmed sea", issued: "2020", confirmed: "2024-01-01T00:00:00Z" as Ref["confirmed"] }),
  ];
  const page = await mountCite(t, "cite.references", { rows, lang: "en" });
  await page.settle(1024);

  const lookup = page.el.querySelector('[data-tool="lookup"]');
  assert.ok(lookup, "lookup tool drawn");
  assert.equal(lookup.querySelectorAll('[data-icon="globe"]').length, 1, "lookup tool uses globe");
  assert.equal(lookup.querySelectorAll('[data-icon="search"]').length, 0, "lookup tool is not a magnifier");
  const searchIcons = [...page.el.querySelectorAll('[data-icon="search"]')].filter(icon => !icon.closest(".orbit-page-seek"));
  assert.equal(searchIcons.length, 1, "only one search icon on the library page outside the folded seek button");
  assert.ok(searchIcons[0]!.closest(".orbit-page-find"), "the single magnifier belongs to the page search field");

  const chips = () => [...page.el.querySelectorAll(".orbit-filter-chip")];
  assert.equal(chips().length, 2, "both filter chips drawn");
  const chipFor = (label: string) => chips().find(chip => chip.textContent?.includes(label));
  const unconfirmedChip = chipFor("Not confirmed"), dupChip = chipFor("Possible duplicates");
  assert.ok(unconfirmedChip && dupChip, "both chip labels present");
  assert.equal(unconfirmedChip.querySelector(".orbit-filter-chip-count")?.textContent, "2", "two unconfirmed references counted");
  assert.equal(dupChip.querySelector(".orbit-filter-chip-count")?.textContent, "2", "doubles size counted on duplicate chip");

  await page.click(unconfirmedChip);
  page.push([refRow("c1", { title: "Confirmed sea", confirmed: "2024-01-01T00:00:00Z" as Ref["confirmed"] })]);
  await page.settle(1024);
  const stillOn = chips().find(chip => chip.textContent?.includes("Not confirmed"));
  assert.ok(stillOn, "active chip stays when count reaches zero");
  assert.equal(stillOn.getAttribute("data-on"), "", "chip still on");
  assert.equal(stillOn.querySelector(".orbit-filter-chip-count")?.textContent, "0");

  await page.click(stillOn);
  assert.equal(chips().length, 0, "chips hidden when both counts are zero and inactive");
});

test("cite.library comes back with the words of its search and the filters of its tab, and keeps what is typed", { tags: ["cite.library"] }, async t => {
  const rows = [
    refRow("u1", { title: "Map of the coast", confirmed: null }),
    refRow("c1", { title: "Confirmed sea", confirmed: "2024-01-01T00:00:00Z" as Ref["confirmed"] }),
  ];
  const page = await mountCite(t, "cite.references", { rows, lang: "en", look: { query: "Map", unconfirmed: true } });
  await page.settle(1024);
  const field = page.el.querySelector<HTMLInputElement>(".orbit-page-find input");
  assert.equal(field?.value, "Map", "the words of the tab stand in the search field");
  assert.equal([...page.el.querySelectorAll(".orbit-filter-chip")].find(one => one.textContent?.includes("Not confirmed"))?.getAttribute("data-on"), "", "the kept filter is on");
  assert.deepEqual(page.kept.at(-1), { query: "Map", unconfirmed: true, dupes: false });
  field!.value = "Sea";
  field!.dispatchEvent(new page.dom.win.Event("input", { bubbles: true }));
  await page.settle(1024);
  assert.deepEqual(page.kept.at(-1), { query: "Sea", unconfirmed: true, dupes: false });
});

test("cite.library asks for the export path in a slip at its tool, never above the table, and a toast names the written file", { tags: ["cite.library"] }, async t => {
  const page = await mountCite(t, "cite.references", {
    rows: [refRow("c1", { confirmed: "2024-01-01T00:00:00Z" as Ref["confirmed"] })], lang: "zh",
  });
  await page.settle(1024);
  assert.equal(page.el.querySelector(".orbit-page-news"), null, "no news line at rest");
  assert.equal(page.el.querySelector(".orbit-page-body input"), null, "no export field inside content at rest");
  assert.equal(buttonByText(page.el.querySelector(".orbit-page-body")!, c.exportReferences.name!.zh), undefined, "no export button inside content at rest");

  const exportTool = page.el.querySelector('[data-tool="export"] button');
  await page.click(exportTool);
  await page.settle(1024);
  assert.equal(page.el.querySelector(".orbit-page-news"), null, "nothing moves the table");
  const slip = page.dom.win.document.querySelector(".orbit-popover");
  assert.ok(slip, "slip at the tool");
  const input = slip.querySelector("input");
  assert.ok(input, "path field in the slip");
  assert.equal(page.el.querySelector(".orbit-page-body input"), null, "content body still has no export field");

  input.value = "Exports/MyLib.bib";
  input.dispatchEvent(new page.dom.win.Event("input", { bubbles: true }));
  await page.settle(1024);
  await page.click(buttonByText(slip, "导出"));
  await page.settle(1024);
  const exportCalls = page.calls.filter(call => call.id === c.exportReferences.id);
  assert.equal(exportCalls.length, 1);
  assert.equal((exportCalls[0]!.input as { path: string }).path, "Exports/MyLib.bib");
  assert.ok(page.dom.win.document.body.textContent?.includes("Exports/MyLib.bib"), "toast names the exported file");
});

test("cite.library narrow list at 390px shows authors and year only and table header says 核实状态 / Verification", { tags: ["cite.library"] }, async t => {
  const rows = [
    refRow("r1", { title: "Alpha study", authors: [{ family: "Zhang" }], issued: "2021", confirmed: null }),
    refRow("r2", { title: "Beta study", authors: [{ family: "Wang" }], issued: "2022", confirmed: "2024-01-01T00:00:00Z" as Ref["confirmed"] }),
  ];
  const page = await mountCite(t, "cite.references", { rows, lang: "en" });
  await page.settle(1024);
  const headerFor = () => [...page.el.querySelectorAll('[role="columnheader"]')].find(h => h.textContent?.includes("Verification") || h.textContent?.includes("核实状态"));
  assert.ok(headerFor(), "Verification column header in table at wide size");
  page.language.value = "zh";
  await page.settle(1024);
  assert.equal(headerFor()?.textContent, "核实状态");
  page.language.value = "en";
  await page.settle(1024);
  assert.equal(headerFor()?.textContent, "Verification");

  await page.settle(390);
  const listRows = [...page.el.querySelectorAll('.orbit-list-line[data-kind="row"]')];
  assert.equal(listRows.length, 2, "two narrow list rows drawn at 390px");
  assert.equal(page.el.querySelector(".orbit-table"), null, "table not drawn at 390px");
  for (const row of listRows) {
    const facts = row.querySelectorAll("[data-fact], .orbit-list-fact").length;
    assert.ok(facts <= 2 && facts > 0, "at most two facts per narrow row, got " + facts);
    assert.equal(row.querySelector('[data-fact="status"]'), null, "status not a fact in narrow row");
    assert.ok(!row.textContent?.includes("Not confirmed") && !row.textContent?.includes("Unconfirmed"), "status words absent from narrow row");
  }
  assert.ok(listRows[0]!.textContent?.includes("Zhang") && listRows[0]!.textContent?.includes("2021"), "authors and year shown in narrow row");
  assert.ok(page.el.textContent?.includes("Not confirmed"), "unconfirmed chip still above narrow list");
});

test("cite.library BibTeX offer names adding a BibTeX entry with its title", { tags: ["cite.library"] }, async t => {
  const page = await mountCite(t, "cite.references", { input: { text: "@article{sky, title={Sky Map}}" }, lang: "zh" });
  await page.settle(1024);
  assert.ok(buttonByText(page.el, "添加 BibTeX 条目：Sky Map"), "Chinese BibTeX label has action and title");
  page.language.value = "en";
  await page.settle(1024);
  assert.ok(buttonByText(page.el, "Add BibTeX entry: Sky Map"), "English BibTeX label has action and title");
});

test("Add reference shows Not set for empty fields and saves a title alone", { tags: ["cite.library"] }, async t => {
  const page = await mountCite(t, "cite.reference", { lang: "en" });
  assert.deepEqual(page.dom.errors, []);
  assert.match(page.el.querySelector(".orbit-property-list")?.textContent ?? "", /Not set/);
  const title = page.el.querySelector<HTMLTextAreaElement>(".orbit-writing-field textarea");
  assert.ok(title, "the title is a WritingField");
  title.value = "**Sky** Map with [[Notes/A|a link]]";
  title.dispatchEvent(new page.dom.win.Event("input", { bubbles: true }));
  await page.settle();
  await page.click(buttonByText(page.el, "Save"));
  assert.deepEqual(page.dom.errors, []);
  assert.deepEqual(page.calls.find(call => call.id === c.createReference.id)?.input, { title: "**Sky** Map with [[Notes/A|a link]]", authors: [], kind: "article" });
});

test("cite.reference dialog folds duplicates into one line, has one Save in SettingSheet and delete in Toolbar", { tags: ["cite.correct"] }, async t => {
  const target = refRow("main", { title: "Deep dives", authors: [{ family: "Tyack" }], issued: "2024", doi: "10.1000/one", label: "tyack2024deep" });
  const d1 = refRow("dup1", { title: "Deep dives", authors: [{ family: "Tyack" }], issued: "2024", doi: "10.1000/two", label: "tyack2024a" });
  const d2 = refRow("dup2", { title: "Deep dives", authors: [{ family: "Tyack" }], issued: "2024", doi: "10.1000/three", label: "tyack2024b" });
  const otherPrivate = refRow("priv", { title: "Deep dives", issued: "2024", doi: "10.1000/priv", $: { private: true } as Ref["$"] });
  const page = await mountCite(t, "cite.reference", {
    rows: [target, d1, d2, otherPrivate], input: { reference: target.key }, lang: "en",
  });
  await page.settle(1024);

  const sheet = page.el.querySelector(".orbit-setting-sheet");
  assert.ok(sheet, "SettingSheet wraps dialog content");
  const actBox = sheet.querySelector(".orbit-setting-sheet-act");
  assert.ok(actBox, "SettingSheet act slot exists");
  const filled = [...page.el.querySelectorAll('button[data-tone="main"]')];
  assert.equal(filled.length, 1, "exactly one filled button in dialog");
  assert.equal(actBox.querySelectorAll('button[data-tone="main"]').length, 1, "the one filled button is in the sheet act slot");
  assert.equal(actBox.textContent?.trim(), "Save", "sheet act is Save");

  assert.equal(page.el.querySelectorAll(".orbit-alert-bar").length, 0, "no ink AlertBar for a formatted entry or without notice");
  const intro = page.el.querySelector(".orbit-setting-intro");
  assert.ok(intro, "SettingIntro drawn for formatted entry");
  assert.ok(intro.textContent?.includes("Deep dives") && intro.textContent?.includes("2024"), "SettingIntro holds formatted entry");

  const toolbar = page.el.querySelector('[role="toolbar"]');
  assert.ok(toolbar, "Toolbar drawn");
  const deleteBtn = buttonByText(toolbar, "Delete a reference");
  assert.ok(deleteBtn, "delete action inside Toolbar");
  assert.ok(deleteBtn.querySelector('[data-icon="trash-2"]'), "delete action uses trash-2 icon");
  assert.equal(buttonByText(actBox, "Delete a reference"), undefined, "delete is not in the foot act slot");
  const toolbarButtons = buttonsIn(toolbar);
  assert.ok(toolbarButtons.indexOf(deleteBtn) === toolbarButtons.length - 2, "delete is last action before More in Toolbar");

  const foldLines = [...page.el.querySelectorAll("[data-fold]")].filter(el => el.getAttribute("data-fold") !== "advanced");
  assert.equal(foldLines.length, 1, "exactly one duplicate fold line besides Advanced");
  assert.equal(foldLines[0]!.textContent, "2 possible duplicates");
  assert.ok(page.el.querySelectorAll('[data-fold="advanced"]').length === 1, "Advanced stays its own fold");
  assert.equal(buttonByText(page.el, "Merge into this one"), undefined, "no per-duplicate merge buttons while folded");

  const sheetClasses = [...sheet.children].map(child => child.className);
  const orderOf = (part: string) => sheetClasses.findIndex(cls => cls.includes(part));
  assert.ok(orderOf("orbit-writing-field") < orderOf("orbit-setting-intro"), "title before SettingIntro");
  assert.ok(orderOf("orbit-setting-intro") < orderOf("orbit-toolbar"), "SettingIntro before Toolbar");
  assert.ok(orderOf("orbit-toolbar") < orderOf("orbit-property-list"), "Toolbar before PropertyList");
  assert.ok(orderOf("orbit-property-list") < orderOf("orbit-disclosure"), "PropertyList before Advanced");

  await page.click(foldLines[0]);
  assert.deepEqual(page.keep.read("open:cite.same"), { at: foldLines[0]!.getAttribute("data-fold") }, "fold remembers open state under cite.same");
  const openBody = page.el.querySelector(".orbit-disclosure-body");
  assert.ok(openBody, "duplicate fold opened");
  const actionRows = [...openBody.querySelectorAll(".orbit-action-row")];
  assert.equal(actionRows.length, 2, "one ActionRow per possible duplicate");
  for (const [i, row] of actionRows.entries()) {
    const dup = [d1, d2][i]!;
    assert.ok(row.textContent?.includes(dup.title), "duplicate title shown");
    const mergeBtn = buttonByText(row, "Merge into this one");
    assert.ok(mergeBtn, "merge button has Merge into this one label");
  }
  await page.click(buttonByText(actionRows[0]!, "Merge into this one"));
  const mergeCall = page.calls.find(call => call.id === c.mergeReferences.id);
  assert.ok(mergeCall, "merging calls mergeReferences");
  assert.equal((mergeCall.input as { keep: string; drop: string }).keep, target.key);
  assert.equal((mergeCall.input as { keep: string; drop: string }).drop, d1.key);
});

test("Cite dialog keeps one title, an open focused search field and a quiet Add reference; reference labels are short with their explanation in the field", { tags: ["cite.find", "cite.correct"] }, async t => {
  const rows = [refRow("r1", { title: "Estuary currents", authors: [{ family: "Li" }], issued: "2024", confirmed: null })];
  const dialog = await mountCite(t, "cite.cite", { rows, input: { path: "Crossing.md" }, lang: "en" });
  await dialog.settle(1024);
  assert.deepEqual(dialog.dom.errors, []);
  assert.deepEqual(dialog.titles, ["Cite"], "the dialog carries its title once");
  assert.equal(dialog.el.querySelector(".orbit-page-title"), null, "no page heading inside the dialog");
  assert.equal(dialog.el.querySelector("h1, h2, h3"), null, "no heading inside the dialog body");
  const search = dialog.el.querySelector<HTMLInputElement>(".orbit-plain-field-input");
  assert.ok(search, "the search field stays open");
  assert.ok(search.hasAttribute("data-first"), "the dialog puts the caret into the search field when it opens");
  assert.equal(search.placeholder, "Title, author or identifier");
  const label = dialog.el.querySelector(`[id="${search.getAttribute("aria-labelledby")}"]`);
  assert.equal(label?.textContent, "Search");
  assert.ok(label?.closest("[data-unseen]"), "the field is named without a second visible Search");
  search.value = "Estuary";
  search.dispatchEvent(new dialog.dom.win.Event("input", { bubbles: true }));
  await dialog.settle(1024);
  assert.ok(dialog.el.textContent?.includes("Estuary currents"), "typing filters the reference list");
  assert.ok(dialog.el.querySelector('[data-icon="globe"]'), "lookup keeps the globe icon");
  const add = buttonByText(dialog.el, "Add reference");
  assert.ok(add, "Add reference stands in the dialog");
  assert.equal(add.getAttribute("data-tone"), "quiet", "Add reference is a quiet action");
  dialog.el.remove();

  const form = await mountCite(t, "cite.reference", { rows, input: { reference: rows[0]!.key }, lang: "en" });
  await form.settle(1024);
  assert.deepEqual(form.dom.errors, []);
  const names = [...form.el.querySelectorAll(".orbit-property-list dt")].map(node => node.textContent?.trim());
  assert.deepEqual(names, ["Type", "Authors", "Published", "Published in", "DOI"], "facts carry short names");
  const published = [...form.el.querySelectorAll(".orbit-property-list dt")].find(node => node.textContent?.trim() === "Published")!.nextElementSibling!.querySelector<HTMLElement>('[role="button"]');
  assert.ok(published, "published date is editable");
  await form.click(published);
  const field = form.dom.win.document.querySelector<HTMLInputElement>(".orbit-popover .orbit-plain-field-input");
  assert.ok(field, "the field's editor opened");
  assert.equal(field.placeholder, c.referenceFacts.issued.says!.en, "the contract's explanation stands in the empty field");
  assert.equal(field.value, "2024");
});

test("cite.reference dialog warns in an AlertBar only when notice is set and orders notice before title", { tags: ["cite.correct"] }, async t => {
  const target = refRow("warn", { title: "Warned work", notice: "retracted" as Ref["notice"], label: "warn2024" });
  const page = await mountCite(t, "cite.reference", { rows: [target], input: { reference: target.key }, lang: "zh" });
  await page.settle(1024);
  const alerts = [...page.el.querySelectorAll(".orbit-alert-bar")];
  assert.equal(alerts.length, 1, "only the notice AlertBar drawn");
  assert.equal(alerts[0]!.getAttribute("data-tone"), "warn");
  assert.ok(alerts[0]!.textContent?.includes("已撤稿"));
  const sheet = page.el.querySelector(".orbit-setting-sheet")!;
  assert.ok(sheet.children[0]?.classList.contains("orbit-alert-bar"), "AlertBar first in SettingSheet");
  assert.ok(page.el.querySelector(".orbit-setting-intro"), "formatted entry still quiet in SettingIntro");
});
