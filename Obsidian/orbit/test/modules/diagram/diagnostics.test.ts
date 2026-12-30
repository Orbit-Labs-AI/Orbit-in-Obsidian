import { deepStrictEqual, doesNotMatch, equal, ok } from "node:assert/strict";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import type { App } from "obsidian";
import { diagramHost, diagramModule, type DiagramHost } from "../../../src/contracts/diagram.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import type { FolderNode } from "../../../src/shared/diagram/folder-map.ts";
import { diagnostic, diagnosticFields, type Diagnostic } from "../../../src/contracts/system.ts";
import { contract, implement, offer, updateSettings, type Fence, type Module, type Orbit, type Setup } from "../../../src/kernel/index.ts";
import type { DiagramDiagnostic, ObsidianDiagramRuntime } from "../../../src/platform/diagram-adapter.ts";
import type { PeleEngine, PeleHandle } from "../../../src/shared/diagram/pele.ts";
import { Device, World } from "../../kit/world/world.ts";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "mock:obsidian-diagram-diagnostics", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url !== "mock:obsidian-diagram-diagnostics") return next(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export class Component { unloaded = false; load() {} unload() { this.unloaded = true; } }
        export class Notice { constructor(msg) {} }
        export const MarkdownRenderer = { render: (...args) => globalThis.__diagMdRender?.(...args) };
        export const loadMermaid = async () => {};
        export const normalizePath = p => String(p || "").replace(/^\\/+|\\/+$/g, "");
        export const setIcon = (el, icon) => el.setAttribute("data-icon", icon);
        export const debounce = (fn) => { const d = (...a) => fn(...a); d.cancel = () => {}; return d; };
      `,
    };
  },
});

const { createObsidianDiagramAdapter } = await import("../../../src/platform/diagram-adapter.ts");

class FakeEl {
  tagName: string;
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  ownerDocument: FakeDoc;
  attrs = new Map<string, string>();
  listeners = new Map<string, ((e: unknown) => void)[]>();
  style: Record<string, unknown>;
  textContent = "";
  clientWidth = 640;
  clientHeight = 300;
  readonly #classes = new Set<string>();
  readonly classList: { add(...c: string[]): void; remove(...c: string[]): void; contains(c: string): boolean; toggle(c: string, on?: boolean): boolean };

  constructor(tag: string, doc: FakeDoc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    const set = this.#classes;
    this.classList = {
      add: (...cs: string[]) => cs.forEach(c => c.split(/\s+/).filter(Boolean).forEach(x => set.add(x))),
      remove: (...cs: string[]) => cs.forEach(c => set.delete(c)),
      contains: (c: string) => set.has(c),
      toggle: (c: string, on?: boolean) => {
        const next = on === undefined ? !set.has(c) : on;
        if (next) set.add(c); else set.delete(c);
        return next;
      },
    };
    this.style = {
      setProperty: (k: string, v: string) => { this.style[k] = v; },
      removeProperty: (k: string) => { delete this.style[k]; },
    };
  }
  get className(): string { return [...this.#classes].join(" "); }
  set className(v: string) { this.#classes.clear(); this.classList.add(v); }
  get parentElement(): FakeEl | null { return this.parentNode; }
  get firstElementChild(): FakeEl | null { return this.children[0] ?? null; }
  get isConnected(): boolean { let p: FakeEl | null = this; while (p) { if (p === this.ownerDocument.body) return true; p = p.parentNode; } return false; }
  get outerHTML(): string {
    const tag = this.tagName.toLowerCase(), a = [...this.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join("");
    return `<${tag}${a}>${this.children.map(ch => ch.outerHTML).join("") || this.textContent}</${tag}>`;
  }
  appendChild<T extends FakeEl>(child: T): T { child.remove(); child.parentNode = this; this.children.push(child); return child; }
  remove(): void { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; } }
  replaceChildren(...nodes: FakeEl[]): void { for (const c of [...this.children]) c.remove(); for (const n of nodes) this.appendChild(n); }
  setAttribute(k: string, v: string): void { if (k === "class") this.className = v; else this.attrs.set(k, String(v)); }
  getAttribute(k: string): string | null { return k === "class" ? this.className : (this.attrs.get(k) ?? null); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  addEventListener(ev: string, fn: (e: unknown) => void): void { const l = this.listeners.get(ev) ?? []; l.push(fn); this.listeners.set(ev, l); }
  removeEventListener(ev: string, fn: (e: unknown) => void): void { const l = this.listeners.get(ev) ?? []; this.listeners.set(ev, l.filter(x => x !== fn)); }
  cloneNode(deep = false): FakeEl {
    const copy = new FakeEl(this.tagName, this.ownerDocument);
    for (const [k, v] of this.attrs) copy.attrs.set(k, v);
    copy.className = this.className;
    copy.textContent = this.textContent;
    if (deep) for (const ch of this.children) copy.appendChild(ch.cloneNode(true));
    return copy;
  }
  matches(sel: string): boolean {
    if (sel.includes(",") && !sel.includes('"')) return sel.split(",").some(part => this.matches(part.trim()));
    const token = sel.trim();
    if (!token || token.startsWith(":")) return false;
    const tag = /^[a-z0-9-]+/i.exec(token)?.[0]?.toLowerCase();
    if (tag && this.tagName.toLowerCase() !== tag) return false;
    const classes = [...token.matchAll(/\.([a-z0-9_-]+)/gi)].map(m => m[1]!);
    if (!classes.every(c => this.#classes.has(c))) return false;
    const attrM = /\[([a-z-]+)="([^"]+)"\]/.exec(token);
    return !attrM || this.getAttribute(attrM[1]!) === attrM[2]!;
  }
  closest(sel: string): FakeEl | null { for (let el: FakeEl | null = this; el; el = el.parentNode) if (el.matches(sel)) return el; return null; }
  querySelector(sel: string): FakeEl | null { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel: string): FakeEl[] {
    if (sel.startsWith(":scope > ")) { const sub = sel.slice(":scope > ".length); return this.children.filter(c => c.matches(sub)); }
    const out: FakeEl[] = [];
    const walk = (el: FakeEl) => { for (const ch of el.children) { if (ch.matches(sel)) out.push(ch); walk(ch); } };
    walk(this);
    return out;
  }
}

class FakeDoc {
  body: FakeEl;
  defaultView: Record<string, unknown>;
  fonts = { status: "loaded", ready: Promise.resolve() };
  importCost = 0;
  readonly #clock: { advance(ms: number): void };
  constructor(clock: { advance(ms: number): void }) {
    this.#clock = clock;
    this.body = new FakeEl("body", this);
    this.defaultView = { getComputedStyle: () => ({ color: "#333333", fontFamily: "sans-serif", paddingLeft: "0", paddingRight: "0" }) };
  }
  createElement(tag: string): FakeEl {
    const el = new FakeEl(tag, this);
    if (tag === "canvas") (el as unknown as Record<string, unknown>)["getContext"] = () => ({ font: "", measureText: (t: string) => ({ width: t.length * 7 }) });
    return el;
  }
  importNode(node: FakeEl): FakeEl {
    this.#clock.advance(this.importCost);
    const copy = node.cloneNode(true);
    const rebind = (el: FakeEl) => { el.ownerDocument = this; for (const c of el.children) rebind(c); };
    rebind(copy);
    return copy;
  }
}

const listenerContract = contract({ id: "diagram-diagnostics-listener", name: { zh: "诊断监听", en: "Diagnostic listener" } });
const allowedKeys = ["count", "level", "ms", "step"];

function typed(entry: Diagnostic): void {
  equal(diagnosticFields.check(entry).ok, true, `the typed signal accepts ${JSON.stringify(entry)}`);
  deepStrictEqual(Object.keys(entry).filter(key => !allowedKeys.includes(key)), [], "nothing but the declared fields leaves the module");
}

async function harness(t: TestContext, extra: Module[] = []) {
  const world = new World(17);
  const clock = { ms: 1_000, advance(by: number) { clock.ms += by; } };
  const doc = new FakeDoc(clock);
  const state = { parseFails: false };
  const legacy: DiagramDiagnostic[] = [];
  const seen: Diagnostic[] = [];
  let seq = 0;
  const folderTree: { path: string; name: string; children: FolderNode[] } = { path: "", name: "", children: [{ path: "Work", name: "Work", children: [] }] };
  const app = {
    vault: {
      getName: () => "Vault", getRoot: () => folderTree, getAbstractFileByPath: () => null, on: () => ({}), offref() {},
    },
    workspace: {
      on: () => ({}), offref() {}, onLayoutReady() {}, trigger() {},
      iterateAllLeaves: (each: (leaf: unknown) => void) => { each({ view: { containerEl: doc.body } }); },
    },
  } as unknown as App;

  const originalParser = globalThis.DOMParser;
  const g = globalThis as unknown as Record<string, unknown>;
  g["DOMParser"] = class {
    parseFromString(html: string) {
      if (state.parseFails) return { body: { firstElementChild: null } };
      const root = doc.createElement("div"), svg = doc.createElement("svg");
      svg.textContent = html;
      root.appendChild(svg);
      return { body: root };
    }
  };
  g["__diagMdRender"] = async () => {};

  const basePele = {
    mount: ((el: unknown, text: string, opts?: Record<string, unknown>) => {
      const target = el as FakeEl, svg = doc.createElement("svg");
      target.replaceChildren(svg);
      const result = { svg: svg.outerHTML, width: 120, height: 80, type: "flowchart" };
      (opts?.["onRender"] as ((r: unknown) => void) | undefined)?.(result);
      return { source: text, result, update() {}, refresh() {}, destroy() {} };
    }) as PeleEngine["mount"],
    render: ((text: string) => ({ svg: `<svg data-len="${text.length}"></svg>`, width: 100, height: 60, type: "flowchart" })) as PeleEngine["render"],
  };
  let runtime!: ObsidianDiagramRuntime, globalObj!: Record<string, unknown>, device!: Device, orbit!: Orbit;
  const hostProxy = new Proxy({}, {
    get: (_target, key: string) => {
      const value = (runtime.host as unknown as Record<string, unknown>)[key];
      return typeof value === "function" ? value.bind(runtime.host) : value;
    },
  }) as DiagramHost;
  const modules: Module[] = [
    ...extra,
    { of: diagramModule, load: () => import("../../../src/modules/diagram/index.ts") },
    { of: listenerContract, load: async () => ({ default: implement(listenerContract, context => {
      context.hear(diagnostic, entry => { seen.push(entry); });
      return {};
    }) }) },
  ];
  class Here extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, language: "en", services: [...(base.services ?? []), offer(diagramHost, hostProxy)] };
    }
  }
  const boot = async () => {
    globalObj = { pele: basePele };
    runtime = createObsidianDiagramAdapter({
      app, language: () => "en", globalObject: globalObj, now: () => clock.ms,
      onDiagnostic: entry => { legacy.push(entry); },
    });
    runtime.start();
    device = new Here(world, modules);
    orbit = await device.open();
    await world.finish(orbit.part("diagram").start());
    await world.finish(orbit.part(listenerContract.id).start());
    await world.run();
  };
  await boot();

  t.after(async () => {
    try { await device.close(); } catch {}
    runtime.dispose();
    if (originalParser) g["DOMParser"] = originalParser; else delete g["DOMParser"];
    delete g["__diagMdRender"];
  });

  const el = (): HTMLElement => {
    const made = doc.createElement("div");
    doc.body.appendChild(made);
    return made as unknown as HTMLElement;
  };
  return {
    world, doc, seen, legacy, basePele, state, clock, el, boot, folderTree,
    orbit: () => orbit,
    host: () => runtime.host,
    pele: () => globalObj["pele"] as PeleEngine,
    nextSource: (prefix: string) => `flowchart LR\n${prefix}${++seq}-->${++seq}`,
    mount: (text: string) => (globalObj["pele"] as PeleEngine).mount(el(), text, {}),
    reopen: async () => { await device.close(); runtime.dispose(); await boot(); },
  };
}

async function liveMap(h: Awaited<ReturnType<typeof harness>>, source: string) {
  const el = h.el(), orbit = h.orbit();
  const draw = orbit.part("diagram").living?.handlers.gives?.["diagram.folders-fence"] as Fence;
  let mermaid = "";
  (globalThis as unknown as Record<string, unknown>)["__diagMdRender"] = (_app: unknown, md: string) => {
    mermaid = md;
    throw new Error("Exercise the SVG fallback");
  };
  await draw(source, { el, signal: orbit.me.signal, input: {}, title() {}, close() {}, pressed: () => undefined }, orbit.me);
  return () => {
    const svg = el.querySelector("svg")?.textContent;
    ok(svg && mermaid.includes("flowchart LR"));
    return [mermaid, svg];
  };
}

test("live maps omit private roots and nested subtrees from Mermaid and SVG, including after reconfiguration", { tags: ["diagram.folders"] }, async t => {
  const h = await harness(t, [
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  ]);
  const { world, folderTree } = h;
  await world.finish(h.orbit().part("guard").start());
  await world.finish(h.orbit().part("document").start());
  await world.run();
  const folder = (path: string, ...children: FolderNode[]): FolderNode => ({ path, name: path.split("/").at(-1)!, children });
  folderTree.children = [
    folder("Private", folder("Private/Diary")),
    folder("Work", folder("Work/私人", folder("Work/私人/Hidden")), folder("Work/Sketches"), folder("Work/Plans")),
  ];
  const map = await liveMap(h, "depth: all");
  for (const output of map()) {
    ok(output.includes("Sketches") && output.includes("Plans"));
    doesNotMatch(output, /Private|Diary|私人|Hidden/);
  }
  await world.finish(h.orbit().me.call(updateSettings, { for: "person", set: { [privateFolder.id]: "Sketches" } }));
  await world.run();
  for (const output of map()) {
    ok(output.includes("Plans"));
    doesNotMatch(output, /Sketches/);
  }
  const root = await liveMap(h, "root: Private");
  for (const output of root()) {
    ok(output.includes("?"));
    doesNotMatch(output, /Private|Diary/);
  }
});

test("live maps name no folders without a file register, even for an explicit root", { tags: ["diagram.folders"] }, async t => {
  const h = await harness(t);
  for (const source of ["", "root: Work"]) {
    const map = await liveMap(h, source);
    for (const output of map()) doesNotMatch(output, /Work/);
  }
});

test("refresh removes obsolete labels while a replacement map is rendering", { tags: ["diagram.folders"] }, async t => {
  const h = await harness(t);
  const el = h.el(), pending = Promise.withResolvers<void>();
  let shared = true;
  (globalThis as unknown as Record<string, unknown>)["__diagMdRender"] = (_app: unknown, md: string, body: FakeEl) => {
    body.textContent = md;
    if (!shared) return pending.promise;
  };
  h.host().mountFolderMap(el, "root: Work", h.orbit().me.signal, () => shared);
  await h.world.run();
  ok(el.outerHTML.includes("Work"));
  shared = false;
  h.host().refreshFolderMaps?.();
  doesNotMatch(el.outerHTML, /Work/);
  shared = true;
  h.host().refreshFolderMaps?.();
  pending.resolve();
  await h.world.run();
  ok(el.outerHTML.includes("Work"));
});

test("fast renders stay quiet while slow render, heatmap and folder-map runs carry only bounded typed fields", { tags: ["system.diagram-diagnostics"] }, async t => {
  const h = await harness(t);
  const { world } = h;
  h.mount(h.nextSource("fast"));
  h.pele().render(h.nextSource("fastRender"), {});
  h.host().mountHeatmap(h.el(), "heatmap\ncolumns [C1]\nrow Fast [1]", new AbortController().signal);
  h.host().mountFolderMap(h.el(), "root: Work", new AbortController().signal, () => true);
  await world.run();
  deepStrictEqual(h.seen, [], "a fast render of every kind records nothing");

  const expected: Diagnostic[] = [];
  const mountSpy = h.basePele.mount;
  h.basePele.mount = (el, text, opts) => { h.clock.advance(140.6); return mountSpy(el, text, opts); };
  h.mount("flowchart LR\nSlowA-->SlowB\nSlowB-->SlowC");
  expected.push({ step: "diagram.render", level: "slow", ms: 141, count: 3 });
  h.basePele.mount = mountSpy;

  const renderSpy = h.basePele.render;
  h.basePele.render = (text, opts) => { h.clock.advance(180); return renderSpy(text, opts); };
  h.pele().render("flowchart LR\nOnlyOne", {});
  expected.push({ step: "diagram.render", level: "slow", ms: 180, count: 2 });
  h.basePele.render = renderSpy;

  h.doc.importCost = 240;
  h.host().mountHeatmap(h.el(), "heatmap\ncolumns [SlowCol]\nrow SlowRow [7]", new AbortController().signal);
  h.doc.importCost = 0;
  expected.push({ step: "diagram.heatmap", level: "slow", ms: 240, count: 1 });

  h.basePele.mount = (el, text, opts) => { h.clock.advance(90_000_000); return mountSpy(el, text, opts); };
  h.mount(h.nextSource("huge"));
  expected.push({ step: "diagram.render", level: "slow", ms: 86_400_000, count: 2 });
  h.basePele.mount = mountSpy;

  const g = globalThis as unknown as Record<string, unknown>;
  g["__diagMdRender"] = async () => { h.clock.advance(130); };
  const fm = h.el();
  h.host().mountFolderMap(fm, "root: Work\ndepth: 2", new AbortController().signal, () => true);
  await world.run();
  expected.push({ step: "diagram.folder", level: "slow", ms: 130 });
  ok(fm.children.length > 0, "the slow folder map still draws");

  deepStrictEqual(h.seen, expected);
  for (const entry of h.seen) typed(entry);
  ok(h.legacy.some(entry => entry.level === "perf" && entry.event === "diagrams.mount" && typeof entry.ms === "number" && entry.ms >= 140 && entry.ms < 141 && entry.data?.["engine"] === "pele"), "the existing hook still receives its own entries");
});

test("refused and failing renders, heatmaps and folder maps are observable with unchanged outcomes and no private marker", { tags: ["system.diagram-diagnostics"] }, async t => {
  const h = await harness(t);
  const { world } = h;
  const mark = "MARK-9f3c7e", secretPath = `Secret/${mark}/note-${mark}.md`, url = `https://${mark}.private.invalid/path`;
  const expected: Diagnostic[] = [];

  const refusalErr = new Error(`refused ${mark} ${secretPath}`);
  h.basePele.mount = (el, text) => {
    (el as unknown as FakeEl).replaceChildren();
    return { source: text, error: refusalErr, update() {}, refresh() {}, destroy() {} } as unknown as PeleHandle;
  };
  const refusedEl = h.el();
  const refusedHandle = h.pele().mount(refusedEl, `flowchart ${mark}\n${url}`, {});
  equal(refusedHandle.error, refusalErr);
  ok(refusedEl.querySelector(".pele-error"), "a refused render still shows the local error box");
  expected.push({ step: "diagram.render", level: "refused" });

  const mountErr = new Error(`mount boom ${mark} ${url}`);
  h.basePele.mount = () => { throw mountErr; };
  const mountTarget = h.el();
  let mountThrown: unknown;
  try { h.pele().mount(mountTarget, `flowchart ${mark}\n${secretPath}`, {}); } catch (err) { mountThrown = err; }
  equal(mountThrown, mountErr, "an immediate mount still throws the original error object");
  equal(mountTarget.querySelector(".pele-error"), null, "the immediate throw keeps its original outcome");
  expected.push({ step: "diagram.render", level: "error" });

  const renderErr = new Error(`render boom ${mark} ${secretPath}`);
  h.basePele.render = () => { throw renderErr; };
  let thrown: unknown;
  try { h.pele().render(`flowchart ${mark}\n${url}`, {}); } catch (err) { thrown = err; }
  equal(thrown, renderErr);
  expected.push({ step: "diagram.render", level: "error" });

  const hmEl = h.el();
  h.host().mountHeatmap(hmEl, `heatmap\ncolumns [A]\nrow ${mark} [not-${mark}-number]`, new AbortController().signal);
  ok(hmEl.querySelector(".pele-error"), "a failed heatmap still shows the local error box");
  expected.push({ step: "diagram.heatmap", level: "error" });

  h.state.parseFails = true;
  const g = globalThis as unknown as Record<string, unknown>;
  g["__diagMdRender"] = async () => { throw new Error(`markdown failed ${mark} ${url}`); };
  const fEl = h.el();
  h.host().mountFolderMap(fEl, `root: Folder-${mark}\n# ${secretPath}`, new AbortController().signal, () => true);
  await world.run();
  h.state.parseFails = false;
  ok(fEl.querySelector(".pele-error"), "a failed folder map still shows the local error box");
  expected.push({ step: "diagram.folder", level: "error" });

  deepStrictEqual(h.seen, expected);
  for (const entry of h.seen) typed(entry);
  doesNotMatch(JSON.stringify(h.seen), /MARK-9f3c7e|private\.invalid|Secret\//, "no note text, path, address or error message reaches the signal");
  ok(h.legacy.some(entry => entry.event === "diagrams.heatmap-error" && entry.data?.["engine"] === "pele"), "the existing hook keeps its own entries");
});

test("stopping the module and reopening the device neither duplicates nor loses the listener", { tags: ["system.diagram-diagnostics"] }, async t => {
  const h = await harness(t);
  const { world } = h;
  h.basePele.mount = () => { throw new Error("MARK-reopen private detail"); };
  const attempt = (source: string) => { try { h.mount(source); } catch {} };

  attempt(h.nextSource("r1"));
  await world.run();
  equal(h.seen.length, 1);

  await world.finish(h.orbit().part("diagram").stop());
  await world.finish(h.orbit().part("diagram").start());
  await world.run();
  attempt(h.nextSource("r2"));
  await world.run();
  equal(h.seen.length, 2, "a restarted module listens once");

  await h.reopen();
  equal(h.seen.length, 2, "reopening records nothing again");
  attempt(h.nextSource("r3"));
  await world.run();
  equal(h.seen.length, 3, "one render after reopening emits once");

  await world.finish(h.orbit().part("diagram").stop());
  await world.run();
  attempt(h.nextSource("r4"));
  await world.run();
  equal(h.seen.length, 3, "a stopped module leaves no live listener on the adapter");
  doesNotMatch(JSON.stringify(h.seen), /MARK/);
});
