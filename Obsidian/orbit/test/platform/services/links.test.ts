import assert from "node:assert/strict";
import { test } from "node:test";
import type { EventRef } from "obsidian";
import { createObsidianLinks, extractCanvasLinks, extractExtraLinks, type LinksAppLike } from "../../../src/platform/services/links.ts";
import { Device, World } from "../../kit/world/world.ts";

interface FakeFile {
  path: string;
  extension: string;
  name: string;
  basename: string;
}

function makeFakeApp(write = (file: { path: string }, _from: string) => `[[${file.path}]]`) {
  const contents = new Map<string, string>();
  const unreadable = new Set<string>();
  const folders = new Set<string>();
  const resolvedLinks: Record<string, Record<string, number>> = {};
  const unresolvedLinks: Record<string, Record<string, number>> = {};
  const vaultListeners = new Map<string, Set<(...args: any[]) => void>>();
  const metaListeners = new Map<string, Set<(...args: any[]) => void>>();
  let layoutReady = false;
  const layoutWaiters: (() => void)[] = [];

  const fileOf = (path: string): FakeFile => {
    const name = path.split("/").pop() ?? path;
    const dot = name.lastIndexOf(".");
    return {
      path,
      name,
      extension: dot > 0 ? name.slice(dot + 1) : "",
      basename: dot > 0 ? name.slice(0, dot) : name,
    };
  };

  const emit = (map: Map<string, Set<(...args: any[]) => void>>, name: string, ...args: any[]) => {
    for (const cb of [...(map.get(name) ?? [])]) cb(...args);
  };

  const on = (map: Map<string, Set<(...args: any[]) => void>>) => (name: string, cb: (...args: any[]) => void): EventRef => {
    let set = map.get(name);
    if (!set) map.set(name, set = new Set());
    set.add(cb);
    return { name, cb } as unknown as EventRef;
  };

  const offref = (map: Map<string, Set<(...args: any[]) => void>>) => (ref: EventRef) => {
    const entry = ref as unknown as { name: string; cb: (...args: any[]) => void };
    map.get(entry.name)?.delete(entry.cb);
  };

  const put = (path: string, text: string, notify = false) => {
    const existed = contents.has(path);
    contents.set(path, text);
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
    if (notify) emit(vaultListeners, existed ? "modify" : "create", fileOf(path));
  };

  const remove = (path: string, notify = false) => {
    contents.delete(path);
    unreadable.delete(path);
    delete resolvedLinks[path];
    delete unresolvedLinks[path];
    if (notify) emit(vaultListeners, "delete", fileOf(path));
  };

  const rename = (from: string, to: string, notify = false) => {
    const text = contents.get(from);
    if (text === undefined) return;
    contents.delete(from);
    contents.set(to, text);
    if (unreadable.delete(from)) unreadable.add(to);
    if (resolvedLinks[from]) {
      resolvedLinks[to] = resolvedLinks[from]!;
      delete resolvedLinks[from];
    }
    if (notify) emit(vaultListeners, "rename", fileOf(to), from);
  };

  const resolveLink = (linkpath: string, sourcePath: string): FakeFile | null => {
    const clean = linkpath.replace(/^\/+/, "");
    if (contents.has(clean)) return fileOf(clean);
    if (!/\.[^/.]+$/.test(clean) && contents.has(clean + ".md")) return fileOf(clean + ".md");
    const dir = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/")) : "";
    if (dir) {
      const sibling = dir + "/" + clean;
      if (contents.has(sibling)) return fileOf(sibling);
      if (!/\.[^/.]+$/.test(sibling) && contents.has(sibling + ".md")) return fileOf(sibling + ".md");
    }
    const lower = clean.toLowerCase();
    const lowerMd = /\.[^/.]+$/.test(lower) ? lower : lower + ".md";
    const matches = [...contents.keys()].filter(path => {
      const lp = path.toLowerCase();
      return lp === lower || lp === lowerMd || lp.endsWith("/" + lower) || lp.endsWith("/" + lowerMd);
    }).sort((a, b) => a.length - b.length || a.localeCompare(b));
    return matches[0] ? fileOf(matches[0]) : null;
  };

  const app: LinksAppLike = {
    fileManager: { generateMarkdownLink: write },
    vault: {
      getFiles: () => [...contents.keys()].map(fileOf),
      getAbstractFileByPath: (path: string) => {
        if (contents.has(path)) return fileOf(path);
        if (folders.has(path)) return { path };
        return null;
      },
      cachedRead: async (file) => {
        if (unreadable.has(file.path)) throw new Error("EACCES: cannot read " + file.path);
        const text = contents.get(file.path);
        if (text === undefined) throw new Error("ENOENT: " + file.path);
        return text;
      },
      on: on(vaultListeners),
      offref: offref(vaultListeners),
    },
    metadataCache: {
      resolvedLinks,
      unresolvedLinks,
      getFirstLinkpathDest: (linkpath, sourcePath) => resolveLink(linkpath, sourcePath),
      on: on(metaListeners),
      offref: offref(metaListeners),
    },
    workspace: {
      get layoutReady() { return layoutReady; },
      onLayoutReady(cb: () => void) {
        if (layoutReady) cb();
        else layoutWaiters.push(cb);
      },
    },
  };

  return {
    app,
    contents,
    unreadable,
    resolvedLinks,
    unresolvedLinks,
    put,
    remove,
    rename,
    fireLayoutReady() {
      layoutReady = true;
      for (const cb of layoutWaiters.splice(0)) cb();
    },
    fireResolved() {
      emit(metaListeners, "resolved");
    },
    fireResolve(path: string) {
      emit(metaListeners, "resolve", fileOf(path));
    },
    fireChanged(path: string) {
      emit(metaListeners, "changed", fileOf(path));
    },
    listenerCounts() {
      const count = (map: Map<string, Set<unknown>>) => [...map.values()].reduce((sum, s) => sum + s.size, 0);
      return { vault: count(vaultListeners), meta: count(metaListeners) };
    },
  };
}

test("vault.links writes the target through Obsidian with the source path and the current link format", { tags: ["compose.links"] }, () => {
  let result = "[[Sea Level]]";
  const from = "Data/Plan.md", path = "Notes/Sea Level.md";
  const fake = makeFakeApp((file, source) => {
    assert.equal(file.path, path);
    assert.equal(source, from);
    return result;
  });
  fake.put(path, "Sea");
  const stop = new AbortController();
  const { service } = createObsidianLinks({ app: fake.app, signal: stop.signal });
  try {
    for (result of ["[[Sea Level]]", "[[../Notes/Sea Level]]", "[Sea Level](Notes/Sea%20Level.md)"])
      assert.equal(service.markdown?.(path, from), result);
    assert.equal(service.markdown?.("Notes", from), null);
    assert.equal(service.markdown?.("Missing.md", from), null);
  } finally { stop.abort(); }
});

test("extractExtraLinks finds reference links and HTML media while ignoring code, comments, math and external URLs", { tags: ["lifecycle.link-marks"] }, () => {
  const md = [
    "---",
    'cover: "[[front.png]]"',
    "---",
    "![alt][pic] [ref][r1] [r2][] [r3]",
    '<img src="html.png" alt="x"> <img srcset="a.png 1x, b.png 2x">',
    '<a href="linked.md">link</a> <video src="clip.mp4" poster="thumb.png"></video>',
    '<audio src="snd.mp3"></audio> <source src="vid.webm"> <embed src="sheet.pdf">',
    '<iframe src="frame.html"></iframe> <object data="obj.svg"></object>',
    "",
    '<img src="https://example.com/ext.png"> <a href="mailto:a@b.c">mail</a> <a href="#sec">sec</a>',
    "`![x][pic] <img src='inline-code.png'>`",
    "```md",
    '![x][pic] <img src="fenced.png">',
    "```",
    '    <img src="indented.png">',
    '<code><img src="code-tag.png"> ![x][pic]</code>',
    '<pre><img src="pre-tag.png"></pre>',
    '<!-- <img src="comment.png"> ![x][pic] -->',
    '%% <img src="obs-comment.png"> ![x][pic] %%',
    '$<img src="math.png">$',
    "$$",
    '<img src="block-math.png">',
    "$$",
    "",
    "[PIC]: ref.png",
    '[r1]: <my ref.md> "title"',
    "[r2]: doc2.md",
    "[r3]: doc3.md",
    "[unused]: unused.png",
  ].join("\n");

  const found = extractExtraLinks(md);
  for (const wanted of ["ref.png", "my ref.md", "doc2.md", "doc3.md", "html.png", "a.png", "b.png", "linked.md", "clip.mp4", "thumb.png", "snd.mp3", "vid.webm", "sheet.pdf", "frame.html", "obj.svg"]) {
    assert.ok(found.includes(wanted), `expected extra link ${wanted} in ${JSON.stringify(found)}`);
  }
  for (const ignored of ["inline-code.png", "fenced.png", "indented.png", "code-tag.png", "pre-tag.png", "comment.png", "obs-comment.png", "math.png", "block-math.png", "https://example.com/ext.png", "mailto:a@b.c", "#sec", "unused.png"]) {
    assert.ok(!found.includes(ignored), `unexpected link ${ignored} in ${JSON.stringify(found)}`);
  }
});

test("extractCanvasLinks reads file nodes and markdown/reference/HTML links inside text nodes, and throws on invalid JSON", { tags: ["lifecycle.link-marks"] }, () => {
  const canvas = JSON.stringify({
    nodes: [
      { id: "a", type: "file", file: "canvas-only.png" },
      { id: "b", type: "text", text: '![[map.png]] ![x][pic] <img src="canvas-html.png">\n\n[pic]: canvas-ref.png' },
    ],
    edges: [],
  });
  const found = extractCanvasLinks(canvas);
  assert.deepEqual([...found].sort(), ["canvas-html.png", "canvas-only.png", "canvas-ref.png", "map.png"]);
  assert.throws(() => extractCanvasLinks("{ not json"));
});

test("a link checks headings and block IDs only in notes the reader may know, without scanning the vault", { tags: ["lint.links", "lifecycle.link-marks"] }, () => {
  const fake = makeFakeApp(), stop = new AbortController(), asked: string[] = [];
  fake.put("Coast/Harbour.md", "# High tide");
  fake.put("Private/Log.md", "One ^secret");
  const ctrl = createObsidianLinks({
    app: fake.app, signal: stop.signal,
    hasPlace(path, part) { asked.push(path + part); return part === "#High tide" || part === "#^marker"; },
    linkText: (path, from) => from.startsWith("Coast/") ? "Harbour" : path,
  });
  const may = (path: string) => !path.startsWith("Private/");
  const check = (name: string) => ctrl.service.follow(name, "Coast/Here.md", may);
  assert.equal(check("Private/Log#^secret"), null);
  assert.equal(check("Gone#^secret"), null);
  assert.deepEqual(asked, []);
  assert.deepEqual(check("Harbour#High%20tide"), { path: "Coast/Harbour.md", found: true });
  assert.deepEqual(check("Harbour#^marker"), { path: "Coast/Harbour.md", found: true });
  assert.deepEqual(check("Harbour#Gone"), { path: "Coast/Harbour.md", found: false });
  assert.equal(ctrl.service.write("Coast/Harbour.md", "Coast/Here.md"), "Harbour");
  stop.abort();
  assert.equal(check("Harbour"), null);
});

test("vault.links merges Obsidian resolvedLinks with reference, HTML and canvas links and stays incomplete until ready", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(1);
  const device = new Device(world, []);
  const stop = new AbortController();
  const fake = makeFakeApp();
  fake.put("Plans/Launch.md", [
    '![[map.png]] [[Other]] ![x][pic] <img src="../html.png">',
    "",
    "![y](rel.png)",
    "",
    "[pic]: ref.png",
  ].join("\n"));
  fake.put("Other.md", "See [[Launch]].");
  fake.put("map.png", "png");
  fake.put("html.png", "png");
  fake.put("Plans/rel.png", "png");
  fake.put("Plans/ref.png", "png");
  fake.put("canvas-only.png", "png");
  fake.put("canvas-html.png", "png");
  fake.put("Board.canvas", JSON.stringify({
    nodes: [
      { id: "a", type: "file", file: "canvas-only.png" },
      { id: "b", type: "text", text: '<img src="canvas-html.png">' },
    ],
  }));
  fake.resolvedLinks["Plans/Launch.md"] = { "map.png": 1, "Other.md": 1, "Plans/rel.png": 1 };
  fake.resolvedLinks["Other.md"] = { "Plans/Launch.md": 1 };
  fake.resolvedLinks["Board.canvas"] = { "canvas-only.png": 1 };

  const ctrl = createObsidianLinks({ app: fake.app, clock: device.clock, signal: stop.signal });
  let changes = 0;
  const unwatch = ctrl.service.watch(() => { changes++; });

  assert.equal(ctrl.service.complete, false);

  fake.fireLayoutReady();
  fake.fireResolved();
  await ctrl.ready();

  assert.equal(ctrl.service.complete, true);
  assert.ok(changes > 0);
  assert.deepEqual(ctrl.service.usedBy("Plans/ref.png"), ["Plans/Launch.md"]);
  assert.deepEqual(ctrl.service.usedBy("html.png"), ["Plans/Launch.md"]);
  assert.deepEqual(ctrl.service.usedBy("map.png"), ["Plans/Launch.md"]);
  assert.deepEqual(ctrl.service.usedBy("canvas-only.png"), ["Board.canvas"]);
  assert.deepEqual(ctrl.service.usedBy("canvas-html.png"), ["Board.canvas"]);
  assert.deepEqual(ctrl.service.uses("Plans/Launch.md"), ["Other.md", "Plans/ref.png", "Plans/rel.png", "html.png", "map.png"]);

  assert.equal(ctrl.service.leads("Other", "Plans/Launch.md"), "Other.md");
  assert.equal(ctrl.service.leads("Other#Section|Alias", "Plans/Launch.md"), "Other.md");
  assert.equal(ctrl.service.leads("../html.png", "Plans/Launch.md"), "html.png");
  assert.equal(ctrl.service.leads("./rel.png", "Plans/Launch.md"), "Plans/rel.png");
  assert.equal(ctrl.service.leads("/map.png", "Plans/Launch.md"), "map.png");
  assert.equal(ctrl.service.leads("https://example.com", "Plans/Launch.md"), null);
  assert.equal(ctrl.service.leads("#Heading", "Plans/Launch.md"), null);
  assert.equal(ctrl.service.leads("Plans", "Other.md"), null);

  unwatch();
  ctrl.dispose();
  assert.deepEqual(fake.listenerCounts(), { vault: 0, meta: 0 });
});

test("unreadable markdown or corrupt canvas makes complete false until fixed or deleted", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(2);
  const device = new Device(world, []);
  const stop = new AbortController();
  const fake = makeFakeApp();
  fake.put("Note.md", "ok");
  fake.put("Broken.canvas", "{ corrupt");
  fake.resolvedLinks["Note.md"] = {};
  fake.fireLayoutReady();

  const ctrl = createObsidianLinks({ app: fake.app, clock: device.clock, signal: stop.signal });
  await ctrl.ready();
  assert.equal(ctrl.service.complete, false);

  fake.put("Broken.canvas", JSON.stringify({ nodes: [] }), true);
  await ctrl.ready();
  assert.equal(ctrl.service.complete, true);

  fake.unreadable.add("Note.md");
  fake.put("Note.md", "changed", true);
  await ctrl.ready();
  assert.equal(ctrl.service.complete, false);

  fake.remove("Note.md", true);
  await ctrl.ready();
  assert.equal(ctrl.service.complete, true);

  ctrl.dispose();
});

test("dynamic file creation, edits, renames and deletions update extra links and notify watchers", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(3);
  const device = new Device(world, []);
  const stop = new AbortController();
  const fake = makeFakeApp();
  fake.put("Notes/A.md", '<img src="future.png">');
  fake.resolvedLinks["Notes/A.md"] = {};
  fake.fireLayoutReady();

  const ctrl = createObsidianLinks({ app: fake.app, clock: device.clock, signal: stop.signal });
  await ctrl.ready();
  assert.equal(ctrl.service.complete, true);
  assert.deepEqual(ctrl.service.usedBy("future.png"), []);

  let hits = 0;
  ctrl.service.watch(() => { hits++; });

  fake.put("future.png", "png", true);
  await ctrl.ready();
  assert.deepEqual(ctrl.service.usedBy("future.png"), ["Notes/A.md"]);
  assert.ok(hits > 0);

  fake.rename("Notes/A.md", "Notes/B.md", true);
  await ctrl.ready();
  assert.deepEqual(ctrl.service.usedBy("future.png"), ["Notes/B.md"]);

  fake.put("Notes/B.md", "no images now", true);
  await ctrl.ready();
  assert.deepEqual(ctrl.service.usedBy("future.png"), []);

  ctrl.dispose();
});

test("createObsidianLinks starts lazily with zero reads or listeners before asked, and stays fail-closed when metadataCache is absent", { tags: ["lifecycle.link-marks"] }, async () => {
  const world = new World(4);
  const device = new Device(world, []);
  const stop = new AbortController();
  let getFilesCalls = 0;
  let readCalls = 0;
  let layoutWaiters = 0;
  const fake = makeFakeApp();
  fake.put("A.md", '<img src="pic.png">');
  fake.put("pic.png", "png");
  fake.resolvedLinks["A.md"] = {};
  fake.fireLayoutReady();
  const wrappedApp: LinksAppLike = {
    fileManager: fake.app.fileManager,
    vault: {
      ...fake.app.vault,
      getFiles: () => { getFilesCalls++; return fake.app.vault.getFiles(); },
      cachedRead: f => { readCalls++; return fake.app.vault.cachedRead!(f); },
    },
    metadataCache: fake.app.metadataCache,
    workspace: {
      layoutReady: true,
      onLayoutReady: cb => { layoutWaiters++; cb(); },
    },
  };

  const ctrl = createObsidianLinks({ app: wrappedApp, clock: device.clock, signal: stop.signal });
  assert.deepEqual(fake.listenerCounts(), { vault: 0, meta: 0 });
  assert.equal(getFilesCalls, 0);
  assert.equal(readCalls, 0);
  assert.equal(layoutWaiters, 0);

  await ctrl.ready();
  assert.equal(ctrl.service.complete, true);
  assert.equal(layoutWaiters, 1);
  assert.ok(getFilesCalls >= 1);
  assert.equal(readCalls, 1);
  assert.deepEqual(ctrl.service.usedBy("pic.png"), ["A.md"]);
  ctrl.dispose();
  assert.deepEqual(fake.listenerCounts(), { vault: 0, meta: 0 });

  const bare = createObsidianLinks({
    app: { vault: { on() {}, offref() {} } } as unknown as LinksAppLike,
    clock: device.clock,
    signal: new AbortController().signal,
  });
  assert.equal(bare.service.complete, false);
  assert.deepEqual(bare.service.usedBy("pic.png"), []);
  assert.deepEqual(bare.service.uses("A.md"), []);
  assert.equal(bare.service.leads("pic.png", "A.md"), null);
  await bare.ready();
  bare.dispose();
});
