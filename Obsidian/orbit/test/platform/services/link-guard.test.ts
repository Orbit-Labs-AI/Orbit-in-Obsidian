import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { App, TFile } from "obsidian";
import {
  applyLinkUpdates,
  installLinkGuard,
  rememberLinks,
  updateLinks,
  type LinkGuardHost,
  type LinkMove,
  type LinkUpdate,
  type LinkUpdateError,
} from "../../../src/platform/services/link-guard.ts";
import { bare } from "../../../src/platform/pages/text.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";
const notesHelperUrl = new URL("../../../../orbit-testkit/obsidian/notes.mjs", import.meta.url).href;
const yamlHelperUrl = new URL("../../../../orbit-testkit/obsidian/yaml.mjs", import.meta.url).href;
const { frontMatterInfo } = await import(notesHelperUrl) as {
  frontMatterInfo(text: string): { exists: boolean; frontmatter: string; from: number; to: number; contentStart: number };
};
const { parseYaml } = await import(yamlHelperUrl) as {
  parseYaml(yaml: string): unknown;
};

const { createMetadataCache } = await import(new URL("../../../../orbit-testkit/obsidian/metadata.mjs", import.meta.url).href);
const { parseNote } = await import(notesHelperUrl);

const PLAN = "[Plan](Docs/Plan.md)";
const MOVED = "[Plan](../Docs/2026/Plan.md)";
const BEFORE = `# Tasks\n\n- [ ] Write the plan\n\nDocument: ${PLAN}\n`;
const PULLED = `# Tasks\n\n- [x] Collect the numbers of the first week\n- [ ] Write the plan\n\nDocument: ${MOVED}\n`;

interface FakeVaultOptions {
  readonly files: Record<string, string>;
  readonly language?: string;
}

interface FakeFile extends TFile {
  path: string;
  extension: string;
  name: string;
  basename: string;
}

function makeFile(path: string): FakeFile {
  const slash = path.lastIndexOf("/");
  const name = slash < 0 ? path : path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1) : "";
  const basename = dot > 0 ? name.slice(0, dot) : name;
  return { path, name, basename, extension } as FakeFile;
}

function spliced(text: string, updates: readonly LinkUpdate[]): string {
  let next = text;
  const positional = [...updates]
    .filter((u): u is LinkUpdate & { reference: { position: { start: { offset: number }; end: { offset: number } } } } =>
      "position" in u.reference)
    .sort((a, b) => b.reference.position.start.offset - a.reference.position.start.offset);
  for (const { reference, change } of positional) {
    next = next.slice(0, reference.position.start.offset) + change + next.slice(reference.position.end.offset);
  }
  return next;
}

function createHarness(options: FakeVaultOptions) {
  const files = new Map<string, string>(Object.entries(options.files));
  const failRead = new Map<string, NodeJS.ErrnoException>();
  const failWrite = new Map<string, NodeJS.ErrnoException>();
  const writes: string[] = [];
  const notices: { message: string; timeoutMs?: number }[] = [];
  const logged: { event: string; [key: string]: unknown }[] = [];
  let language = options.language ?? "en";

  const makeErrno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

  const vault = {
    getAbstractFileByPath(path: string) {
      return files.has(path) ? makeFile(path) : null;
    },
    getFiles() {
      return [...files.keys()].map(makeFile);
    },
    async read(file: FakeFile) {
      const err = failRead.get(file.path);
      if (err) throw err;
      const text = files.get(file.path);
      if (text === undefined) throw makeErrno("ENOENT");
      return text;
    },
    async modify(file: FakeFile, data: string) {
      const err = failWrite.get(file.path);
      if (err) throw err;
      files.set(file.path, data);
      writes.push(file.path);
    },
    async process(file: FakeFile, fn: (data: string) => string) {
      const rErr = failRead.get(file.path);
      if (rErr) throw rErr;
      const current = files.get(file.path);
      if (current === undefined) throw makeErrno("ENOENT");
      const next = fn(current);
      if (next !== current) {
        const wErr = failWrite.get(file.path);
        if (wErr) throw wErr;
        files.set(file.path, next);
        writes.push(file.path);
      }
      return next;
    },
  };

  const nativeProto = {
    async updateInternalLinks(updates: Map<string, LinkUpdate[]>) {
      for (const page of updates.keys()) {
        const file = vault.getAbstractFileByPath(page);
        if (file) await vault.process(file, text => spliced(text, updates.get(page) ?? []));
      }
    },
  };
  const metadataCache = Object.create(nativeProto) as Record<string, unknown>;
  metadataCache.linkUpdaters = {};
  const index = createMetadataCache({ ...vault, classes: { Events: class {}, TFile: Object } });
  metadataCache.getFileCache = (file: TFile) => parseNote(bare(files.get(file.path)!));
  metadataCache.getFirstLinkpathDest = index.getFirstLinkpathDest.bind(index);
  metadataCache.getLinkpathDest = index.getLinkpathDest.bind(index);
  metadataCache.computeMetadataAsync = async (buffer: ArrayBuffer) => parseNote(new TextDecoder().decode(buffer));

  const app = { vault, metadataCache } as unknown as App;

  const host: LinkGuardHost = {
    parseYaml,
    getFrontMatterInfo: frontMatterInfo,
    notice: (message, timeoutMs) => { notices.push(timeoutMs === undefined ? { message } : { message, timeoutMs }); },
    language: () => language,
  };

  async function moveOnDisk(moves: readonly LinkMove[]) {
    const remembered = await rememberLinks(app);
    for (const move of moves) {
      if (move.folder) {
        const prefix = move.from + "/";
        const moving = [...files.entries()].filter(([p]) => p.startsWith(prefix));
        for (const [p, content] of moving) {
          files.delete(p);
          files.set(move.to + p.slice(move.from.length), content);
        }
      } else {
        const content = files.get(move.from);
        assert.notEqual(content, undefined, `move source exists: ${move.from}`);
        files.delete(move.from);
        files.set(move.to, content!);
      }
    }
    return remembered;
  }

  return {
    app,
    files,
    writes,
    notices,
    logged,
    host,
    at: (path: string) => files.get(path),
    set: (path: string, content: string) => { files.set(path, content); },
    setLanguage: (lang: string) => { language = lang; },
    failRead: (path: string, code: string) => { failRead.set(path, makeErrno(code)); },
    failWrite: (path: string, code: string) => { failWrite.set(path, makeErrno(code)); },
    moveOnDisk,
    install(extra?: { pages?: MemoryPages["service"]; signal?: AbortSignal }) {
      return installLinkGuard(app, {
        host,
        onWarn: (event, data) => { logged.push({ event, ...data }); },
        ...extra,
      });
    },
    async callNative(updates: Map<string, LinkUpdate[]>) {
      await (app.metadataCache as unknown as { updateInternalLinks(u: Map<string, LinkUpdate[]>): Promise<void> }).updateInternalLinks(updates);
    },
  };
}

function recorded(text: string, original: string, change: string, from = 0): LinkUpdate {
  const start = text.indexOf(original, from);
  assert.ok(start >= 0, `${original} stands in the page`);
  return {
    reference: {
      original,
      link: original,
      position: { start: { offset: start }, end: { offset: start + original.length } },
    },
    change,
  };
}

function updatesOf(pages: Record<string, LinkUpdate[]>): Map<string, LinkUpdate[]> {
  return new Map(Object.entries(pages));
}

const card = (id: string, text: string) => ({ id, type: "text", x: 0, y: 0, width: 300, height: 150, text });
const canvasDoc = (...nodes: Record<string, unknown>[]) =>
  `{\n\t"nodes":[\n${nodes.map(node => `\t\t${JSON.stringify(node)}`).join(",\n")}\n\t],\n\t"edges":[]\n}`;
const cardTexts = (raw: string) => (JSON.parse(raw) as { nodes: { text?: string }[] }).nodes.map(n => n.text);

describe("link-guard guarding Obsidian updateInternalLinks", { tags: ["document.links-follow"] }, () => {
  test("a rename never writes a link over other text in a page that a pull changed meanwhile", async () => {
    const h = createHarness({ files: { "Team/Tasks.md": BEFORE } });
    const updates = updatesOf({ "Team/Tasks.md": [recorded(BEFORE, PLAN, MOVED)] });
    h.set("Team/Tasks.md", PULLED);
    await h.callNative(updates);
    assert.notEqual(h.at("Team/Tasks.md"), PULLED, "without the guard the old position is overwritten");

    const remove = h.install();
    try {
      h.set("Team/Tasks.md", PULLED);
      await h.callNative(updates);
      assert.equal(h.at("Team/Tasks.md"), PULLED);
      assert.deepEqual(h.notices, []);
      assert.deepEqual(h.logged, [{ event: "links.update-skipped", links: 1, pages: ["Team/Tasks.md"] }]);
    } finally {
      remove();
    }
  });

  test("links at recorded offsets update cleanly in LF, CRLF, BOM, emoji and multi-link notes", async () => {
    const pages: Record<string, string> = {
      "lf.md": `a ${PLAN} b ${PLAN}\n![[pic.png]]\n`,
      "crlf.md": `a\r\n\r\n${PLAN}\r\nb\r\n`,
      "emoji.md": `\u{1F600}\u{1F600} ${PLAN}\n`,
      "bom.md": `\uFEFFa ${PLAN} b\n`,
    };
    const h = createHarness({ files: pages });
    const remove = h.install();
    try {
      const bom = recorded(pages["bom.md"]!.slice(1), PLAN, MOVED);
      await h.callNative(updatesOf({
        "lf.md": [
          recorded(pages["lf.md"]!, PLAN, MOVED),
          recorded(pages["lf.md"]!, PLAN, MOVED, 5),
          recorded(pages["lf.md"]!, "![[pic.png]]", "![[img/pic.png]]"),
        ],
        "crlf.md": [recorded(pages["crlf.md"]!, PLAN, MOVED)],
        "emoji.md": [recorded(pages["emoji.md"]!, PLAN, MOVED)],
        "bom.md": [bom],
      }));
      assert.equal(h.at("lf.md"), `a ${MOVED} b ${MOVED}\n![[img/pic.png]]\n`);
      assert.equal(h.at("crlf.md"), `a\r\n\r\n${MOVED}\r\nb\r\n`);
      assert.equal(h.at("emoji.md"), `\u{1F600}\u{1F600} ${MOVED}\n`);
      assert.equal(h.at("bom.md"), `\uFEFFa ${MOVED} b\n`);
      assert.deepEqual(h.logged, []);
    } finally {
      remove();
    }
  });

  test("a picture inside a link and the link around it both update and trailing text stays", async () => {
    const picture = "![alt](img/pic.png)";
    const outer = `[${picture}](Docs/Plan.md)`;
    const page = `${outer} and the rest of the line\n`;
    const h = createHarness({ files: { "a.md": page } });
    const remove = h.install();
    try {
      await h.callNative(updatesOf({
        "a.md": [
          recorded(page, outer, `[${picture}](../Docs/Plan.md)`),
          recorded(page, picture, "![alt](../img/pic.png)"),
        ],
      }));
      assert.equal(h.at("a.md"), "[![alt](../img/pic.png)](../Docs/Plan.md) and the rest of the line\n");
    } finally {
      remove();
    }
  });

  test("one unwritable page does not stop others, gone pages are ignored, and error names failed paths", async () => {
    const page = `see ${PLAN}\n`;
    const h = createHarness({ files: { "a.md": page, "b.md": page, "c.md": page, "gone.md": page } });
    h.failWrite("a.md", "EBUSY");
    h.failRead("gone.md", "ENOENT");
    const remove = h.install();
    try {
      const updates = updatesOf(Object.fromEntries(
        ["a.md", "gone.md", "b.md", "c.md"].map(name => [name, [recorded(page, PLAN, MOVED)]]),
      ));
      await assert.rejects(h.callNative(updates), (error: unknown) => {
        const err = error as LinkUpdateError;
        assert.equal(err.code, "LINKS_NOT_UPDATED");
        assert.deepEqual(err.paths, ["a.md"]);
        assert.equal((err.cause as NodeJS.ErrnoException).code, "EBUSY");
        assert.match(err.message, /a\.md/);
        return true;
      });
      assert.deepEqual([h.at("a.md"), h.at("b.md"), h.at("c.md")], [page, `see ${MOVED}\n`, `see ${MOVED}\n`]);
    } finally {
      remove();
    }
  });

  test("a skipped page that still holds the old link notifies the member in both English and Chinese", async () => {
    for (const [lang, pattern] of [["en", /a\.md/], ["zh", /a\.md/]] as const) {
      const h = createHarness({ files: { "a.md": BEFORE }, language: lang });
      const updates = updatesOf({ "a.md": [recorded(BEFORE, PLAN, MOVED)] });
      const remove = h.install();
      try {
        const typed = `A new first line.\n${BEFORE}`;
        h.set("a.md", typed);
        await h.callNative(updates);
        assert.equal(h.at("a.md"), typed);
        assert.equal(h.notices.length, 1);
        assert.match(h.notices[0]!.message, pattern);
        if (lang === "zh") assert.match(h.notices[0]!.message, /笔记/);
        else assert.match(h.notices[0]!.message, /note/);
      } finally {
        remove();
      }
    }
  });

  test("a property is updated only while it still holds the recorded link", async () => {
    const page = (related: string[]) => `---\n${JSON.stringify({ related, up: "[[Home]]" })}\n---\ntext ${PLAN}\n`;
    const prop = (key: string, original: string, change: string): LinkUpdate => ({
      reference: { key, original, link: original },
      change,
    });
    const before = page(["[[A]]", "[[B]]"]);
    const h = createHarness({ files: { "a.md": before, "b.md": before } });
    const remove = h.install();
    try {
      const updates = updatesOf(Object.fromEntries(
        ["a.md", "b.md"].map(name => [name, [
          prop("related.0", "[[A]]", "[[Old/A]]"),
          prop("up", "[[Home]]", "[[Start/Home]]"),
        ]]),
      ));
      h.set("b.md", page(["[[New]]", "[[A]]"]));
      await h.callNative(updates);
      assert.deepEqual(parseYaml(frontMatterInfo(h.at("a.md")!).frontmatter), { related: ["[[Old/A]]", "[[B]]"], up: "[[Start/Home]]" });
      assert.deepEqual(parseYaml(frontMatterInfo(h.at("b.md")!).frontmatter), { related: ["[[New]]", "[[A]]"], up: "[[Start/Home]]" });
      assert.ok(h.at("b.md")!.endsWith(`---\ntext ${PLAN}\n`));
    } finally {
      remove();
    }
  });

  test("links in properties preserve LF, CRLF, BOM and BOM+CRLF", async () => {
    const page = (up: string) => `---\nup: "${up}"\nmood: calm\n---\ntext ${PLAN}\n`;
    const win = (s: string) => s.replace(/\n/g, "\r\n");
    const moved = page("[[Start/Home]]").replace(PLAN, MOVED);
    const pages: Record<string, (up: string) => string> = {
      "lf.md": page,
      "crlf.md": up => win(page(up)),
      "bom.md": up => `\uFEFF${page(up)}`,
      "both.md": up => `\uFEFF${win(page(up))}`,
    };
    const h = createHarness({
      files: Object.fromEntries(Object.entries(pages).map(([name, fn]) => [name, fn("[[Home]]")])),
    });
    const remove = h.install();
    try {
      await h.callNative(updatesOf(Object.fromEntries(Object.entries(pages).map(([name, fn]) => [name, [
        { reference: { key: "up", original: "[[Home]]", link: "Home" }, change: "[[Start/Home]]" },
        recorded(bare(fn("[[Home]]")), PLAN, MOVED),
      ]]))));
      assert.deepEqual(Object.keys(pages).map(h.at), [moved, win(moved), `\uFEFF${moved}`, `\uFEFF${win(moved)}`]);
      assert.deepEqual([h.logged, h.notices], [[], []]);
    } finally {
      remove();
    }
  });

  test("canvas text cards update only while holding recorded links, preserve layout, and report missing/broken cards", async () => {
    function canvasHarness(raw: string, places: [LinkUpdate, string | undefined][]) {
      const h = createHarness({ files: { "a.canvas": raw } });
      const nodeOf = new WeakMap<object, string | undefined>(places.map(([u, id]) => [u.reference, id]));
      (h.app.metadataCache as unknown as { linkUpdaters: Record<string, unknown> }).linkUpdaters.canvas = {
        canvas: { index: { refNodeIds: nodeOf } },
        applyUpdates: () => { throw new Error("native canvas updater must not run when guarded"); },
      };
      const remove = h.install();
      const updates = updatesOf({ "a.canvas": places.map(([u]) => u) });
      return { ...h, remove, rename: () => h.callNative(updates) };
    }

    const link = () => recorded(`see ${PLAN}`, PLAN, MOVED);
    const before = canvasDoc(
      card("1", `see ${PLAN}`),
      card("2", "another text that a pull brought"),
      { id: "3", type: "file", file: "Docs/Plan.md" },
    );
    const h1 = canvasHarness(before, [[link(), "1"], [link(), "2"], [link(), "gone"]]);
    try {
      await h1.rename();
      assert.equal(h1.at("a.canvas"), before.replace(PLAN, MOVED));
      assert.deepEqual(h1.logged, [{ event: "links.update-skipped", links: 2, pages: ["a.canvas"] }]);
      assert.deepEqual(h1.notices, []);
    } finally {
      h1.remove();
    }

    const saved = canvasDoc(card("1", "See 联系林老师确认预算，周五交稿。"));
    for (const saveFirst of [false, true]) {
      const h2 = canvasHarness(canvasDoc(card("1", `See ${PLAN}`)), [[recorded(`See ${PLAN}`, PLAN, MOVED), "1"]]);
      try {
        const file = h2.app.vault.getAbstractFileByPath("a.canvas") as TFile;
        const steps = [h2.rename, () => h2.app.vault.modify(file, saved)];
        await Promise.all((saveFirst ? steps.reverse() : steps).map(step => step()));
        assert.deepEqual(cardTexts(h2.at("a.canvas")!), cardTexts(saved));
      } finally {
        h2.remove();
      }
    }

    const unknownBefore = canvasDoc(card("1", `see ${PLAN}`));
    const h3 = canvasHarness(unknownBefore, [[recorded(`see ${PLAN}`, PLAN, MOVED), undefined]]);
    try {
      await h3.rename();
      assert.equal(h3.at("a.canvas"), unknownBefore);
      assert.deepEqual(h3.writes, []);
      assert.equal(h3.notices.length, 1);
      assert.match(h3.notices[0]!.message, /a\.canvas/);
    } finally {
      h3.remove();
    }

    const h4 = canvasHarness("{ not a canvas", [[recorded(`see ${PLAN}`, PLAN, MOVED), "1"]]);
    try {
      await assert.rejects(h4.rename(), (error: unknown) => {
        const err = error as LinkUpdateError;
        return err.code === "LINKS_NOT_UPDATED" && err.paths.join() === "a.canvas";
      });
      assert.equal(h4.at("a.canvas"), "{ not a canvas");
    } finally {
      h4.remove();
    }
  });

  test("Obsidian gets its own function back on unload, also when another plugin wrapped the guard later", async () => {
    const h = createHarness({ files: { "a.md": BEFORE } });
    const cache = h.app.metadataCache as unknown as { updateInternalLinks: (u: Map<string, LinkUpdate[]>) => Promise<void> };
    const own = cache.updateInternalLinks;

    const r1 = h.install();
    r1();
    assert.ok(cache.updateInternalLinks === own);
    assert.equal(Object.hasOwn(cache, "updateInternalLinks"), false);

    const r2 = h.install();
    const guard = cache.updateInternalLinks;
    const later = function (this: unknown, updates: Map<string, LinkUpdate[]>) {
      return guard.call(this, updates);
    };
    cache.updateInternalLinks = later;
    r2();
    assert.ok(cache.updateInternalLinks === later);
    await cache.updateInternalLinks(updatesOf({ "a.md": [recorded(BEFORE, PLAN, MOVED)] }));
    assert.equal(h.at("a.md"), BEFORE.replace(PLAN, MOVED));
    assert.deepEqual(h.logged, []);
  });
});

function openHarness(files: Record<string, string>) {
  const world = new World(7);
  const device = new Device(world, []);
  const memPages = new MemoryPages({ clock: device.clock, restMs: 100, composePollMs: 10 });
  for (const [p, raw] of Object.entries(files)) memPages.seed(p, raw);

  const h = createHarness({ files });
  const origProcess = h.app.vault.process.bind(h.app.vault);
  (h.app.vault as unknown as { process: typeof origProcess }).process = async (file, fn) => {
    const next = await origProcess(file, fn);
    memPages.seed(file.path, next);
    return next;
  };
  return { world, memPages, h };
}

describe("open notes through Pages", { tags: ["document.links-follow"] }, () => {

  test("applyLinkUpdates goes through Pages for an open note and keeps words typed after or above a link", async () => {
    const { world, memPages, h } = openHarness({ "a.md": BEFORE });
    const pane = memPages.openPane("a.md");
    pane.type("\nTyped while renaming.", BEFORE.length, BEFORE.length);

    const result = await world.finish(applyLinkUpdates(
      h.app,
      updatesOf({ "a.md": [recorded(BEFORE, PLAN, MOVED)] }),
      { pages: memPages.service, host: h.host },
    ));
    assert.equal(result.unrepaired.length, 0);
    assert.equal(result.changed.length, 1);
    assert.equal(pane.text, BEFORE.replace(PLAN, MOVED) + "\nTyped while renaming.");
    assert.equal(memPages.readRaw("a.md"), BEFORE.replace(PLAN, MOVED) + "\nTyped while renaming.");

    const shifted = openHarness({ "a.md": BEFORE });
    const pane2 = shifted.memPages.openPane("a.md");
    pane2.type("Inserted line above\n", 0, 0);
    const r2 = await shifted.world.finish(applyLinkUpdates(
      shifted.h.app,
      updatesOf({ "a.md": [recorded(BEFORE, PLAN, MOVED)] }),
      { pages: shifted.memPages.service, host: shifted.h.host },
    ));
    assert.equal(pane2.text, "Inserted line above\n" + BEFORE);
    assert.equal(r2.unrepaired.length, 1);
    assert.equal(r2.unrepaired[0]!.path, "a.md");
    assert.equal(r2.unrepaired[0]!.reason, "changed");
  });

  test("updateLinks goes through Pages for an open note, waits for IME composition, and keeps words typed anywhere", async () => {
    const one = "# One\n\nSee [Two](../B/two.md) and [[../B/two]].\n";
    const { world, memPages, h } = openHarness({
      "A/one.md": one,
      "B/two.md": "# Two\n",
    });
    const moves: LinkMove[] = [{ from: "A/one.md", to: "T/A/one.md" }];
    const movesSnapshot = await h.moveOnDisk(moves);
    memPages.seed("T/A/one.md", one);
    const pane = memPages.openPane("T/A/one.md");
    pane.type("刚刚输入的中文段落\n", 0, 0);
    pane.setComposing(true);

    const pending = updateLinks(h.app, moves, { remembered: movesSnapshot, notes: ["T/A/one.md"], pages: memPages.service, host: h.host });
    await world.run(world.now + 30);
    assert.ok(pane.text.includes("../B/two.md"), "waits while composing");
    pane.type("完成", pane.text.length, pane.text.length);
    pane.setComposing(false);

    const result = await world.finish(pending);
    assert.deepEqual(result.unrepaired, []);
    assert.equal(result.changed.length, 1);
    assert.equal(
      pane.text,
      "刚刚输入的中文段落\n# One\n\nSee [Two](../../B/two.md) and [[../../B/two]].\n完成",
    );
    assert.equal(memPages.readRaw("T/A/one.md"), pane.text);
  });

  test("when Pages refuses a turn due to a clash, updateLinks leaves the open editor untouched and reports unrepaired links", async () => {
    const one = "See [Two](../B/two.md)\n";
    const h = createHarness({ files: { "A/one.md": one, "B/two.md": "# Two\n" } });
    const remembered = await h.moveOnDisk([{ from: "A/one.md", to: "T/A/one.md" }]);
    const fakePane = {
      state: { doc: { toString: () => one + "unsaved" } },
      composing: false,
      dispatch() {},
    };
    const clashingPages = {
      panes: (p: string) => (p === "T/A/one.md" ? [fakePane] : []),
      turn: async () => null,
    };
    const result = await updateLinks(
      h.app,
      [{ from: "A/one.md", to: "T/A/one.md" }],
      { remembered, notes: ["T/A/one.md"], pages: clashingPages, host: h.host },
    );
    assert.equal(h.at("T/A/one.md"), one);
    assert.equal(result.skipped.includes("T/A/one.md"), true);
    assert.equal(result.unrepaired.length, 1);
    assert.equal(result.unrepaired[0]!.reason, "clash");
  });
});

describe("updateLinks for split, archive and register", { tags: ["document.links-follow"] }, () => {
  test("folder move keeps relative Markdown and wiki links relative, preserves code/dead/headings/angle brackets, and updates linkers and canvas", async () => {
    const initial: Record<string, string> = {
      "s1/A/one.md": [
        "# One",
        "md-out [B](../B/two.md)",
        "wiki-out [[../B/two]]",
        "md-in [three](three.md)",
        "wiki-in [[./three]]",
        "abs [[s1/B/two]]",
        "short [[two-s1]]",
        "pic ![p](img/p.png)",
        "embed ![[s1/A/img/p.png]]",
        "angle [B](<../B/two words.md>)",
        "code `[x](../B/two.md)`",
        "dead [d](../B/none.md)",
        "head [h](../B/two.md#Two)",
        "",
      ].join("\n"),
      "s1/A/three.md": "# Three\nback [one](one.md)\n",
      "s1/A/sub/deep.md": "# Deep\nup [one](../one.md)\nupwiki [[../../B/two]]\n",
      "s1/A/img/p.png": "png",
      "s1/B/two.md": "# Two\nrel [one](../A/one.md)\nabs [[s1/A/one]]\nrelwiki [[../A/one]]\n",
      "s1/B/two-s1.md": "# Two S1\n",
      "s1/B/two words.md": "# Two Words\n",
      "s1/Board.canvas": canvasDoc(
        { id: "a", type: "file", file: "s1/A/one.md", x: 0, y: 0, width: 200, height: 100 },
        card("b", "Card [one](A/one.md) and [[./A/one]]"),
      ),
    };
    const h = createHarness({ files: initial });
    const forwardMoves: LinkMove[] = [{ from: "s1/A", to: "s1/T/A", folder: true }];
    const forwardMovesSnapshot = await h.moveOnDisk(forwardMoves);

    const res = await updateLinks(h.app, forwardMoves, { remembered: forwardMovesSnapshot, host: h.host });
    assert.deepEqual(res.unrepaired, []);
    assert.deepEqual(res.failed, []);

    assert.equal(h.at("s1/T/A/one.md"), [
      "# One",
      "md-out [B](../../B/two.md)",
      "wiki-out [[../../B/two]]",
      "md-in [three](three.md)",
      "wiki-in [[./three]]",
      "abs [[s1/B/two]]",
      "short [[two-s1]]",
      "pic ![p](img/p.png)",
      "embed ![[s1/T/A/img/p.png]]",
      "angle [B](<../../B/two words.md>)",
      "code `[x](../B/two.md)`",
      "dead [d](../B/none.md)",
      "head [h](../../B/two.md#Two)",
      "",
    ].join("\n"));
    assert.equal(h.at("s1/T/A/three.md"), initial["s1/A/three.md"]);
    assert.equal(h.at("s1/T/A/sub/deep.md"), "# Deep\nup [one](../one.md)\nupwiki [[../../../B/two]]\n");
    assert.equal(h.at("s1/B/two.md"), "# Two\nrel [one](../T/A/one.md)\nabs [[s1/T/A/one]]\nrelwiki [[../T/A/one]]\n");

    const canvasAfter = JSON.parse(h.at("s1/Board.canvas")!) as { nodes: { id: string; file?: string; text?: string }[] };
    assert.equal(canvasAfter.nodes[0]!.file, "s1/T/A/one.md");
    assert.equal(canvasAfter.nodes[1]!.text, "Card [one](T/A/one.md) and [[./T/A/one]]");

    const backMoves: LinkMove[] = [{ from: "s1/T/A", to: "s1/A", folder: true }];
    const backMovesSnapshot = await h.moveOnDisk(backMoves);
    const backRes = await updateLinks(h.app, backMoves, { remembered: backMovesSnapshot, host: h.host });
    assert.deepEqual(backRes.unrepaired, []);
    for (const [path, text] of Object.entries(initial)) {
      assert.equal(h.at(path), text, `round-trip restores ${path} identically`);
    }
  });

  test("archive scopes updateLinks to moved notes only, leaving other notes untouched and restoring cleanly", async () => {
    const noteBefore = "[[../Notes/my budget#Q4|budget]] ![[../../Images/chart.png|300]] [[./n]] [[../missing]] [[my budget]]\n`[[../Notes/my budget]]`\n";
    const otherBefore = "See [note](../Plan/note.md) and [[Work/Plan/note]]\n";
    const h = createHarness({
      files: {
        "Work/Plan/note.md": noteBefore,
        "Work/Plan/n.md": "companion",
        "Work/Notes/my budget.md": "target",
        "Work/Notes/other.md": otherBefore,
        "Archive/Work/Notes/my budget.md": "wrong",
        "Images/chart.png": "image",
      },
    });
    const archiveMove: LinkMove[] = [{ from: "Work/Plan", to: "Archive/Work/Plan", folder: true }];
    const archiveMoveSnapshot = await h.moveOnDisk(archiveMove);
    const r1 = await updateLinks(h.app, archiveMove, {
      remembered: archiveMoveSnapshot,
      notes: ["Archive/Work/Plan/note.md", "Archive/Work/Plan/n.md"],
      host: h.host,
    });
    assert.deepEqual(r1.unrepaired, []);
    assert.equal(
      h.at("Archive/Work/Plan/note.md"),
      noteBefore.replace("../Notes", "../../../Work/Notes").replace("../../Images", "../../../Images"),
    );
    assert.equal(h.at("Work/Notes/other.md"), otherBefore, "other notes must not be rewritten on archive");

    const restoreMove: LinkMove[] = [{ from: "Archive/Work/Plan", to: "Work/Plan", folder: true }];
    const restoreMoveSnapshot = await h.moveOnDisk(restoreMove);
    const r2 = await updateLinks(h.app, restoreMove, {
      remembered: restoreMoveSnapshot,
      notes: ["Work/Plan/note.md", "Work/Plan/n.md"],
      host: h.host,
    });
    assert.deepEqual(r2.unrepaired, []);
    assert.equal(h.at("Work/Plan/note.md"), noteBefore);
    assert.equal(h.at("Work/Notes/other.md"), otherBefore);
  });

  test("relative link edge cases: clash rename angle brackets, same-named neighbour, dead links, code/quotes/math/comments, escaped pipe", async () => {
    const h1 = createHarness({
      files: {
        "Projects/X/n.md": "Plan\n\n![](img.png)\n",
        "Projects/X/img.png": "new",
        "Archive/Projects/X/img.png": "older",
      },
    });
    const clashMoves: LinkMove[] = [
      { from: "Projects/X/n.md", to: "Archive/Projects/X/n.md" },
      { from: "Projects/X/img.png", to: "Archive/Projects/X/img (archived 2026-11-22).png" },
    ];
    const clashMovesSnapshot = await h1.moveOnDisk(clashMoves);
    await updateLinks(h1.app, clashMoves, { remembered: clashMovesSnapshot, notes: ["Archive/Projects/X/n.md"], host: h1.host });
    assert.equal(h1.at("Archive/Projects/X/n.md"), "Plan\n\n![](<img (archived 2026-11-22).png>)\n");

    const h2 = createHarness({
      files: {
        "A/n.md": "[see](other.md) ![dead](../logo.png) [[./n.md#^abc\\|N]] [link [with] brackets](other.md)\n",
        "A/other.md": "old",
        "B/other.md": "other",
        "logo.png": "coincidental",
      },
    });
    const m2: LinkMove[] = [{ from: "A/n.md", to: "B/n.md" }];
    const m2Snapshot = await h2.moveOnDisk(m2);
    await updateLinks(h2.app, m2, { remembered: m2Snapshot, notes: ["B/n.md"], host: h2.host });
    assert.equal(
      h2.at("B/n.md"),
      "[see](../A/other.md) ![dead](../logo.png) [[./n.md#^abc\\|N]] [link [with] brackets](../A/other.md)\n",
    );

    const fencedLines = [
      "> ```",
      "> sample",
      "```js",
      "[code](n.md)",
      "```",
      "[text](n.md)",
      "> ~~~",
      "> code",
      "[after](n.md)",
      "$$",
      "[math](n.md)",
      "$$",
      "<!-- [comment](n.md) -->",
      "",
      "    [indented](n.md)",
      "",
      "Inline ``[do not](n.md)`` code.",
      "[![pic](p.png)](n.md)",
    ];
    for (const eol of ["\r\n", "\n"]) {
      const h3 = createHarness({
        files: {
          "Work/Plan/note.md": fencedLines.join(eol),
          "Work/Plan/n.md": "target",
          "Work/Plan/p.png": "png",
        },
      });
      const m3: LinkMove[] = [{ from: "Work/Plan/note.md", to: "Brand/Assets/note.md" }];
      const m3Snapshot = await h3.moveOnDisk(m3);
      await updateLinks(h3.app, m3, { remembered: m3Snapshot, notes: ["Brand/Assets/note.md"], host: h3.host });
      const expected = fencedLines.map((line, i) => {
        if (i === 5) return line.replace("n.md", "../../Work/Plan/n.md");
        if (i === 17) return "[![pic](../../Work/Plan/p.png)](../../Work/Plan/n.md)";
        return line;
      }).join(eol);
      assert.equal(h3.at("Brand/Assets/note.md"), expected);
    }
  });

  test("updateLinks handles frontmatter properties, shortest wikilink rename/disambiguation, move chains, case-only renames and write failures", async () => {
    const fmNote = "\uFEFF---\r\nup: \"[[../B/two]]\"\r\nrelated:\r\n  - \"[[A/alpha]]\"\r\n  - \"[[unique]]\"\r\n---\r\nBody [[unique]] and [plan](plan.md)\r\n";
    const h = createHarness({
      files: {
        "A/note.md": fmNote,
        "A/alpha.md": "alpha",
        "A/plan.md": "plan",
        "B/two.md": "two",
        "C/unique.md": "u",
        "D/broken.md": "See [alpha](../A/alpha.md)\n",
      },
    });
    const moves: LinkMove[] = [
      { from: "A/note.md", to: "X/A/note.md" },
      { from: "A/alpha.md", to: "Y/alpha.md" },
      { from: "A/plan.md", to: "A/Plan.md" },
      { from: "C/unique.md", to: "C/renamed.md" },
    ];
    const movesSnapshot = await h.moveOnDisk(moves);
    h.failWrite("D/broken.md", "EBUSY");

    const res = await updateLinks(h.app, moves, { remembered: movesSnapshot, host: h.host });
    assert.equal(res.failed.length, 1);
    assert.equal(res.failed[0]!.path, "D/broken.md");
    assert.ok(res.unrepaired.some(item => item.path === "D/broken.md" && item.reason === "failed"));

    const updated = h.at("X/A/note.md")!;
    assert.ok(updated.startsWith("\uFEFF---\r\n"), "BOM and CRLF preserved");
    assert.ok(updated.includes("Body [[renamed]] and [plan](../../A/Plan.md)\r\n"));
    const fm = parseYaml(frontMatterInfo(bare(updated)).frontmatter) as { up: string; related: string[] };
    assert.equal(fm.up, "[[../../B/two]]");
    assert.deepEqual(fm.related, ["[[Y/alpha]]", "[[renamed]]"]);
  });

  test("installLinkGuard warns and returns no-op disposer when updateInternalLinks is missing", () => {
    const logged: { event: string }[] = [];
    const app = { vault: {}, metadataCache: {} } as unknown as App;
    const remove = installLinkGuard(app, { onWarn: event => { logged.push({ event }); } });
    assert.deepEqual(logged, [{ event: "links.guard-unavailable" }]);
    remove();
  });

  test("updateLinks preserves cursor and undo stack in an open note while keeping repaired links", async () => {
    const initial = "# Note\n\nSee [Two](../B/two.md).\n\nDraft: ";
    const { world, memPages, h } = openHarness({
      "A/one.md": initial,
      "B/two.md": "# Two\n",
    });
    const moves: LinkMove[] = [{ from: "A/one.md", to: "T/A/one.md" }];
    const movesSnapshot = await h.moveOnDisk(moves);
    memPages.seed("T/A/one.md", initial);
    const pane = memPages.openPane("T/A/one.md");
    pane.setCursor(initial.length);
    pane.type("hello world", initial.length, initial.length);
    const cursorBefore = pane.cursor;

    const res = await world.finish(updateLinks(h.app, moves, { remembered: movesSnapshot, notes: ["T/A/one.md"], pages: memPages.service, host: h.host }));
    assert.deepEqual(res.unrepaired, []);
    assert.equal(res.changed.length, 1);
    assert.equal(pane.text, "# Note\n\nSee [Two](../../B/two.md).\n\nDraft: hello world");
    assert.equal(pane.cursor, cursorBefore + 3);
    assert.equal(pane.undo(), true);
    assert.equal(pane.text, "# Note\n\nSee [Two](../../B/two.md).\n\nDraft: ");
  });

  test("applyLinkUpdates updates frontmatter property and body link together on an open note without losing typed words", async () => {
    const doc = "---\nup: \"[[Home]]\"\n---\nSee [Plan](Docs/Plan.md)\n";
    const { world, memPages, h } = openHarness({ "a.md": doc });
    const pane = memPages.openPane("a.md");
    pane.type("\nTyped note.", doc.length, doc.length);

    const res = await world.finish(applyLinkUpdates(
      h.app,
      updatesOf({
        "a.md": [
          { reference: { key: "up", original: "[[Home]]", link: "Home" }, change: "[[Start/Home]]" },
          recorded(doc, PLAN, MOVED),
        ],
      }),
      { pages: memPages.service, host: h.host },
    ));
    assert.deepEqual(res.unrepaired, []);
    assert.equal(res.changed.length, 1);
    assert.equal(res.changed[0]!.links.length, 2);
    assert.equal(pane.text, `---\nup: "[[Start/Home]]"\n---\nSee ${MOVED}\n\nTyped note.`);
    assert.equal(memPages.readRaw("a.md"), pane.text);
  });

  test("excluded folders and AbortSignal stop writes safely and report exact unrepaired reasons", async () => {
    const h = createHarness({
      files: {
        "Secret/a.md": "See [Two](../B/two.md)\n",
        "Public/b.md": "See [Two](../B/two.md)\n",
        "B/two.md": "# Two\n",
      },
      language: "zh",
    });
    const moves: LinkMove[] = [{ from: "B/two.md", to: "C/two.md" }];
    const movesSnapshot = await h.moveOnDisk(moves);

    const rExcluded = await updateLinks(h.app, moves, {
      remembered: movesSnapshot,
      excluded: p => p.startsWith("Secret/"),
      notify: true,
      host: h.host,
    });
    assert.equal(h.at("Secret/a.md"), "See [Two](../B/two.md)\n");
    assert.equal(h.at("Public/b.md"), "See [Two](../C/two.md)\n");
    assert.deepEqual(rExcluded.failed, []);
    assert.deepEqual(rExcluded.skipped, ["Secret/a.md"]);
    assert.equal(rExcluded.unrepaired.length, 1);
    assert.equal(rExcluded.unrepaired[0]!.reason, "excluded");
    assert.equal(h.notices.length, 1);
    assert.match(h.notices[0]!.message, /Secret\/a\.md/);
    assert.match(h.notices[0]!.message, /笔记/);

    const stop = new AbortController();
    stop.abort();
    const h2 = createHarness({ files: { "Public/b.md": "See [Two](../B/two.md)\n", "B/two.md": "# Two\n" } });
    const snapshot2 = await h2.moveOnDisk(moves);
    const rAborted = await updateLinks(h2.app, moves, { remembered: snapshot2, signal: stop.signal, host: h2.host });
    assert.equal(h2.at("Public/b.md"), "See [Two](../B/two.md)\n");
    assert.equal(rAborted.unrepaired.length, 1);
    assert.equal(rAborted.unrepaired[0]!.reason, "aborted");

    const h3 = createHarness({ files: { "Secret/a.md": "See [Two](../B/two.md)\n", "B/two.md": "# Two\n" } });
    const snapshot3 = await h3.moveOnDisk(moves);
    const fakePane = { state: { doc: { toString: () => "See [Two](../B/two.md)\n" } }, composing: false, dispatch() {} };
    const forbiddenPages = {
      panes: (p: string) => (p === "Secret/a.md" ? [fakePane] : []),
      turn: async () => { throw Object.assign(new Error("forbidden"), { code: "forbidden" }); },
    };
    const rForbidden = await updateLinks(h3.app, moves, { remembered: snapshot3, pages: forbiddenPages, host: h3.host });
    assert.deepEqual(rForbidden.failed, []);
    assert.equal(rForbidden.unrepaired.length, 1);
    assert.equal(rForbidden.unrepaired[0]!.reason, "excluded");
  });

  test("swap renames, multi-step folder+file chains, shortest collision disambiguation, case-only folder rename, titles, extensionless links, managed pages, and prototype safety", async () => {
    const hSwap = createHarness({
      files: {
        "A.md": "A body\n",
        "B.md": "B body\n",
        "Index.md": "Go [A](A.md) and [B](B.md)\n",
      },
    });
    const swapMoves: LinkMove[] = [
      { from: "A.md", to: "tmp.md" },
      { from: "B.md", to: "A.md" },
      { from: "tmp.md", to: "B.md" },
    ];
    const swapMovesSnapshot = await hSwap.moveOnDisk(swapMoves);
    const swapRes = await updateLinks(hSwap.app, swapMoves, { remembered: swapMovesSnapshot, host: hSwap.host });
    assert.deepEqual(swapRes.unrepaired, []);
    assert.equal(hSwap.at("Index.md"), "Go [A](B.md) and [B](A.md)\n");

    const hChain = createHarness({
      files: {
        "docs/a.md": "A\n",
        "sub/dup.md": "root dup\n",
        "other/sub/x.md": "nested\n",
        "Ref.md": "[[dup]] [[x]] [t](docs/a.md \"see [fake](docs/a.md)\") [noext](docs/a)\n",
        "Tasks.md": "---\norbit_kind: tasks\n---\n[keep](docs/a.md)\n",
        "Board.md": "<!-- orbit-tasks:begin -->\n[keep](docs/a.md)\n",
      },
    });
    const chainMoves: LinkMove[] = [
      { from: "docs", to: "Docs", folder: true },
      { from: "Docs/a.md", to: "Docs/alpha.md" },
      { from: "other/sub/x.md", to: "other/sub/dup.md" },
    ];
    const chainMovesSnapshot = await hChain.moveOnDisk(chainMoves);
    const chainRes = await updateLinks(hChain.app, chainMoves, { remembered: chainMovesSnapshot, host: hChain.host });
    assert.deepEqual(chainRes.unrepaired, []);
    assert.equal(
      hChain.at("Ref.md"),
      "[[sub/dup]] [[other/sub/dup]] [t](Docs/alpha.md \"see [fake](docs/a.md)\") [noext](Docs/alpha)\n",
    );
    assert.equal(hChain.at("Tasks.md"), "---\norbit_kind: tasks\n---\n[keep](docs/a.md)\n");
    assert.equal(hChain.at("Board.md"), "<!-- orbit-tasks:begin -->\n[keep](docs/a.md)\n");

    const hProto = createHarness({ files: { "p.md": "---\nup: \"[[Home]]\"\n---\n" } });
    const protoRes = await applyLinkUpdates(
      hProto.app,
      updatesOf({
        "p.md": [
          { reference: { key: "__proto__.polluted", original: "x" }, change: "y" },
          { reference: { key: "constructor.prototype.polluted", original: "x" }, change: "y" },
        ],
      }),
      { host: hProto.host },
    );
    assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
    assert.equal(protoRes.unrepaired.length, 2);
  });

  test("installLinkGuard shares registered host and pages with direct updateLinks and auto-disposes on signal abort", async () => {
    const doc = "---\nup: \"[[../B/two]]\"\n---\nBody [Two](../B/two.md)\n";
    const { world, memPages, h } = openHarness({
      "A/one.md": doc,
      "B/two.md": "# Two\n",
    });
    const stop = new AbortController();
    const cache = h.app.metadataCache as unknown as { updateInternalLinks: unknown };
    const nativeFn = cache.updateInternalLinks;
    installLinkGuard(h.app, { host: h.host, pages: () => memPages.service, signal: stop.signal });
    assert.notEqual(cache.updateInternalLinks, nativeFn);

    const moves: LinkMove[] = [{ from: "A/one.md", to: "T/A/one.md" }];
    const movesSnapshot = await h.moveOnDisk(moves);
    memPages.seed("T/A/one.md", doc);
    const pane = memPages.openPane("T/A/one.md");
    pane.type("\nMore.", doc.length, doc.length);

    const res = await world.finish(updateLinks(h.app, moves, { remembered: movesSnapshot, notes: ["T/A/one.md"] }));
    assert.deepEqual(res.unrepaired, []);
    assert.equal(pane.text, "---\nup: \"[[../../B/two]]\"\n---\nBody [Two](../../B/two.md)\n\nMore.");

    stop.abort();
    assert.equal(cache.updateInternalLinks, nativeFn);
  });
});

describe("links recorded before the first move", { tags: ["document.links-follow"] }, () => {
  for (const [name, line] of [
    ["short Markdown", "[n](Note.md)"],
    ["partial Markdown", "[n](Deep/Note.md)"],
    ["loose list", "- a\n\n\t- b [[Note]]"],
    ["second paragraph", "1. a\n\n    more [[Note]]"],
    ["inline math", "$$x$$ math [[Note]]"],
    ["outside a task block", "<!-- orbit-tasks:begin -->\n<!-- orbit-tasks:end -->\n\nMine [[Note]]"],
  ] as const) test(name + " uses the indexed reference", async () => {
    const h = createHarness({ files: { "Projects/Deep/Note.md": "# Note", "Daily/Log.md": line } });
    const original = line.slice(line.indexOf("["));
    const reference = { ...recorded(line, original, "").reference, link: original.startsWith("[[") ? "Note" : original.slice(4, -1) };
    h.app.metadataCache.getFileCache = file => file.path === "Daily/Log.md" ? { links: [reference] } as ReturnType<App["metadataCache"]["getFileCache"]> : {};
    const moves = [{ from: "Projects/Deep/Note.md", to: "Projects/Deep/Plan.md" }];
    const remembered = await h.moveOnDisk(moves);
    const answer = await updateLinks(h.app, moves, { remembered });
    assert.deepEqual(answer.unrepaired, []);
    assert.equal(h.at("Daily/Log.md"), line.replace("Note", "Plan"));
  });

  test("an unindexed lookalike in a list code block is not a link", async () => {
    const code = "- a\n\t```\n\t[[Note]]\n\t```\n";
    const h = createHarness({ files: { "Note.md": "n", "Log.md": code } });
    h.app.metadataCache.getFileCache = () => ({});
    const moves = [{ from: "Note.md", to: "Plan.md" }];
    const remembered = await h.moveOnDisk(moves);
    await updateLinks(h.app, moves, { remembered });
    assert.equal(h.at("Log.md"), code);
  });

  test("the chosen neighbour survives a rename and a move to another Meeting", async () => {
    for (const move of [{ from: "A/Meeting.md", to: "A/Minutes.md" }, { from: "A/Log.md", to: "B/Log.md" }]) {
      const h = createHarness({ files: { "A/Log.md": "[[Meeting]] [m](Meeting.md)", "A/Meeting.md": "a", "B/Meeting.md": "b" } });
      const remembered = await h.moveOnDisk([move]);
      const result = await updateLinks(h.app, [move], { remembered });
      const after = h.at(move.from.endsWith("Log.md") ? "B/Log.md" : "A/Log.md");
      assert.deepEqual(result.unrepaired, []);
      assert.equal(after, move.from.endsWith("Log.md") ? "[[A/Meeting]] [m](../A/Meeting.md)" : "[[Minutes]] [m](Minutes.md)");
    }
  });

  test("two simultaneous pairs exchange names once, even after a restart", async () => {
    const h = createHarness({ files: { "A.md": "a", "B.md": "b", "Log.md": "[[A]] [[B]]" } });
    const remembered = await h.moveOnDisk([{ from: "A.md", to: "tmp.md" }, { from: "B.md", to: "A.md" }, { from: "tmp.md", to: "B.md" }]);
    const pairs = [{ from: "A.md", to: "B.md" }, { from: "B.md", to: "A.md" }];
    for (const attempt of [1, 2]) {
      const result = await updateLinks(h.app, pairs, { remembered: JSON.parse(JSON.stringify(remembered)) });
      assert.equal(h.at("Log.md"), "[[B]] [[A]]");
      assert.deepEqual(result.unrepaired, []);
      assert.equal(result.changed.length, attempt === 1 ? 1 : 0);
    }
  });

  test("replaying a moved note cannot retarget a repaired relative link", async () => {
    const h = createHarness({ files: { "T/A/one.md": "[b](../../B/two.md)", "B/two.md": "target", "T/B/two.md": "other" } });
    const moves = [{ from: "T/A/one.md", to: "A/one.md" }];
    const remembered = await h.moveOnDisk(moves);
    for (const attempt of [1, 2]) {
      const answer = await updateLinks(h.app, moves, { remembered });
      assert.equal(h.at("A/one.md"), "[b](../B/two.md)", "attempt " + attempt);
      assert.deepEqual(answer.unrepaired, []);
    }
  });

  for (const name of ["C# plan", "a|b plan", "[Draft] plan", "50% off"]) test("repair or name each unsupported link to " + name, async () => {
    const h = createHarness({ files: { "Note.md": "n", "Log.md": "[[Note]]\n[n](Note.md)" } });
    const moves = [{ from: "Note.md", to: name + ".md" }];
    const remembered = await h.moveOnDisk(moves);
    const answer = await updateLinks(h.app, moves, { remembered });
    const [wiki, md] = h.at("Log.md")!.split("\n");
    const named = answer.unrepaired.map(one => one.original);
    if (/[#|\[\]]/.test(name)) {
      assert.ok(named.includes("[[Note]]"));
      assert.equal(wiki, "[[Note]]");
    } else assert.equal(wiki, "[[" + name + "]]");
    if (name.includes("#")) assert.ok(named.includes("[n](Note.md)"));
    else assert.equal(decodeURI(md!.slice(4, -1).replace(/^<|>$/g, "")), name + ".md");
  });

  test("new links above an indexed reference do not displace its only occurrence", async () => {
    const h = createHarness({ files: { "N.md": "n", "Ref.md": "old [[N]]", "First.md": "first" } });
    const moves = [{ from: "N.md", to: "M.md" }];
    const remembered = await h.moveOnDisk(moves);
    h.set("Ref.md", "[[First]]\nold [[N]]");
    const result = await updateLinks(h.app, moves, { remembered });
    assert.deepEqual(result.unrepaired, []);
    assert.equal(h.at("Ref.md"), "[[First]]\nold [[M]]");
  });

  test("the original spelling of unrelated links and the rest of a property section survive", async () => {
    const props = '---\n# my remark\nzip: 01234\nup: "[[N]]"\n---\n[n](汉字.md)\n';
    const h = createHarness({ files: { "N.md": "n", "汉字.md": "C", "Log.md": props } });
    const moves = [{ from: "N.md", to: "M.md" }];
    const remembered = await h.moveOnDisk(moves);
    await updateLinks(h.app, moves, { remembered, host: h.host });
    assert.equal(h.at("Log.md"), props.replace("[[N]]", "[[M]]"));
  });

  test("a file card flushes the board's pending save before Obsidian's rename starts", async () => {
    const h = createHarness({ files: { "Board.canvas": canvasDoc({ id: "a", type: "file", file: "N.md" }), "N.md": "# n" } });
    let saved = false;
    const view = {
      file: makeFile("Board.canvas"),
      getViewData: () => h.at("Board.canvas"),
      canvas: { nodes: new Map() },
      async save() { saved = true; },
    };
    Object.assign(h.app, { workspace: { getLeavesOfType: () => [{ view }] } });
    const readings: boolean[] = [];
    h.app.vault.rename = async () => { readings.push(saved); };
    const original = h.app.vault.rename;
    const remove = h.install();
    await h.app.vault.rename(makeFile("X.md"), "Y.md");
    await h.app.vault.rename(makeFile("N.md"), "M.md");
    remove();
    assert.deepEqual(readings, [false, true]);
    assert.ok(h.app.vault.rename === original);
  });

  test("native updates finish their admitted round when the plugin stops", async () => {
    const h = createHarness({ files: { "a.md": "[[N]]", "b.md": "[[N]]", "c.md": "[[N]]" } });
    const off = new AbortController();
    h.install({ signal: off.signal });
    const round = h.callNative(new Map([...h.files.keys()].map(path => [path, [recorded("[[N]]", "[[N]]", "[[M]]")]])));
    off.abort();
    await round;
    assert.deepEqual([...h.files.values()], ["[[M]]", "[[M]]", "[[M]]"]);
  });

  test("a moved note is repaired even inside an excluded folder; only other notes are named", async () => {
    const h = createHarness({ files: { "A/F.md": "[n](../N.md)", "N.md": "# n", "Guides/G.md": "[[A/F]]" } });
    const moves = [{ from: "A/F.md", to: "Archive/A/F.md" }];
    const remembered = await h.moveOnDisk(moves);
    const answer = await updateLinks(h.app, moves, { remembered, excluded: () => true });
    assert.equal(h.at("Archive/A/F.md"), "[n](../../N.md)");
    assert.equal(h.at("Guides/G.md"), "[[A/F]]");
    assert.deepEqual(answer.unrepaired.map(one => [one.path, one.reason]), [["Guides/G.md", "excluded"]]);
  });

  test("the native guard updates links even where Orbit would not edit", async () => {
    const h = createHarness({ files: { "Guides/G.md": "[[N]]" } });
    const remove = installLinkGuard(h.app, { host: h.host, excluded: () => true });
    const updates = updatesOf({ "Guides/G.md": [recorded("[[N]]", "[[N]]", "[[M]]")] });
    const direct = await applyLinkUpdates(h.app, updates, { excluded: () => false });
    assert.deepEqual(direct.unrepaired.map(link => link.reason), ["excluded"]);
    assert.equal(h.at("Guides/G.md"), "[[N]]");
    await h.callNative(updates);
    remove();
    assert.equal(h.at("Guides/G.md"), "[[M]]");
    assert.deepEqual(h.notices, []);
  });

  for (const native of [false, true]) test((native ? "native guard" : "move") + " saves unsaved words on a live canvas", async () => {
    const text = "[[Note]]";
    const initial = canvasDoc(card("b", text), card("c", "old"));
    const h = createHarness({ files: { "Board.canvas": initial, "Note.md": "# Note" } });
    const live = JSON.parse(initial);
    live.nodes[1].text = "just typed";
    const view = {
      file: makeFile("Board.canvas"),
      getViewData: () => JSON.stringify(live),
      canvas: { nodes: new Map(live.nodes.map((node: { id: string; text: string }) => [node.id, { setText(value: string) { node.text = value; } }])) },
      async save() { h.set("Board.canvas", JSON.stringify(live)); },
    };
    Object.assign(h.app, { workspace: { getLeavesOfType: () => [{ view }] } });
    const update = recorded(text, text, "[[Plan]]");
    const refNodeIds = new WeakMap([[update.reference, "b"]]);
    Object.assign(h.app.metadataCache, { linkUpdaters: { canvas: { canvas: { index: { refNodeIds } } } } });
    if (native) {
      const remove = h.install();
      await h.callNative(updatesOf({ "Board.canvas": [update] }));
      remove();
    } else {
      const moves = [{ from: "Note.md", to: "Plan.md" }];
      const remembered = await h.moveOnDisk(moves);
      await updateLinks(h.app, moves, { remembered });
    }
    assert.deepEqual(cardTexts(h.at("Board.canvas")!), ["[[Plan]]", "just typed"]);
    assert.deepEqual(cardTexts(view.getViewData()), ["[[Plan]]", "just typed"]);
  });
});
