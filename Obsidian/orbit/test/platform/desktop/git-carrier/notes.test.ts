import assert from "node:assert/strict";
import { test } from "node:test";
import { PagesEngine } from "../../../../src/platform/pages/engine.ts";
import { incomingNotes, isBlockingView } from "../../../../src/platform/desktop/git-carrier/obsidian.ts";
import { MemoryPages } from "../../../kit/pages/index.ts";
import { simpleGuard } from "./simple-guard.ts";
import { clock, shared } from "./two.ts";

test("incoming texts use Pages, retain the exact prior version once and retry just the held files", { tags: ["guard.kept-versions", "sync.delivery-status"] }, async t => {
  const path = "Plan.md", board = "Draft.canvas", other = "Archive/Text.md";
  const files = { [path]: "one\n", [board]: "{}", [other]: "\ufeffbefore\r\n" };
  const { add } = await shared(t, files), kit = new MemoryPages({ clock: clock() });
  for (const [name, raw] of Object.entries(files)) kit.seed(name, raw);
  const pane = kit.openPane(path), saved: string[] = [];
  let full = true, canvasOpen = true;
  const ann = await add("Ann"), ben = await add("Ben", {
    ...incomingNotes({ note: kit.engine.note.bind(kit.engine) }, file => canvasOpen && file === board),
    guard: { ...simpleGuard, async beforeWrite(file, previous, reason) {
      if (file === other && full) throw Object.assign(new Error("out of room"), { code: "full" });
      saved.push([reason, file, Buffer.from(previous)].join(":"));
    } },
  });
  await Promise.all([ann.now(), ben.now()]);
  pane.setComposing(true);
  await ann.write(path, "theirs\n");
  await ann.write(other, "after");
  await ann.write(board, '{"nodes":[]}');
  await ann.write("New.md", "new");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("New.md"), "new");
  assert.deepEqual(saved, []);
  assert.equal(await ben.read(path), "one\n");
  for (const file of [path, board]) assert.deepEqual(ben.carrier.place(file), { at: "held-back", why: "open" });
  assert.deepEqual(ben.carrier.place(other), { at: "held-back", why: "full" });
  pane.setComposing(false);
  full = canvasOpen = false;
  await ben.now();
  assert.deepEqual(saved.sort(), Object.entries(files).map(([file, before]) => "carrier:" + file + ":" + before).sort());
  assert.equal(pane.text, "theirs\n");
  assert.equal(await ben.read(path), pane.text);
  assert.equal(await ben.read(board), '{"nodes":[]}');
  assert.equal(await ben.read(other), "after");
  assert.equal(await ben.git("status", "--porcelain"), "");
});

test("the queued comparison refuses an editor cache that disagrees with Git", { tags: ["sync.delivery-status"] }, async t => {
  const { add } = await shared(t), kit = new MemoryPages({ clock: clock() });
  kit.seed("Plan.md", "new here");
  const ann = await add("Ann"), ben = await add("Ben", incomingNotes({ note: kit.engine.note.bind(kit.engine) }, () => false));
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("Plan.md");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("Plan.md"), "one\n");
  assert.deepEqual(ben.carrier.place("Plan.md"), { at: "held-back", why: "open" });
  kit.seed("Plan.md", "one\n");
  await ben.now();
  assert.equal(await ben.read("Plan.md"), null);
});

test("QuotaExceededError while keeping a draft holds only that note as full and lets other notes land", { tags: ["guard.kept-versions", "sync.delivery-status"] }, async t => {
  const { add } = await shared(t, { "Open.md": "para1\n\npara2\n", "Other.md": "other1\n" });
  const kit = new MemoryPages({ clock: clock() });
  kit.seed("Open.md", "para1\n\npara2\n");
  kit.seed("Other.md", "other1\n");
  const pane = kit.openPane("Open.md");
  pane.type(" ada", 5);
  const encode = (text: string) => new TextEncoder().encode(text);
  const eng = new PagesEngine({
    clock: clock(),
    signal: new AbortController().signal,
    clashes: {
      async write() { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); },
      async remove() {},
      async move() {},
      async all() { return []; },
    },
    requiresLanding: true,
    emit() {},
    exists: async p => kit.files.has(p),
    read: async p => kit.readRaw(p)!,
    readBytes: async p => kit.files.has(p) ? encode(kit.readRaw(p)!) : null,
    writeBytes: async (_p, _b, install) => { await install?.(); },
    process: async () => {},
    panesOf: p => p === "Open.md" ? [{
      pane,
      text: () => pane.text,
      base: () => "para1\n\npara2\n",
      holds: path => path === "Open.md",
      isComposing: () => false,
      apply: () => true,
      withdraw: () => false,
    }] : [],
    looseOf: () => [],
    departing: () => [],
    carries: () => false,
    keptAside() {},
    outlived() {},
  });
  const ann = await add("Ann");
  const ben = await add("Ben", incomingNotes({ note: eng.note.bind(eng) }, () => false));
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("Open.md", "para1\n\npara2 ann\n");
  await ann.write("Other.md", "other2 ann\n");
  await ann.now();
  const status = await ben.now();
  assert.equal(status.phase, "settled");
  assert.equal(await ben.read("Other.md"), "other2 ann\n");
  assert.deepEqual(ben.carrier.place("Open.md"), { at: "held-back", why: "full" });
});

test("concurrent edits to different paragraphs converge automatically on closed and open notes without conflict markers", { tags: ["sync.conflict-records", "sync.delivery-status"] }, async t => {
  const initial = "## First\n\nParagraph one initial.\n\n## Second\n\nParagraph two initial.\n";
  const { add, there } = await shared(t, { "Note.md": initial });
  const kit = new MemoryPages({ clock: clock() });
  kit.seed("Note.md", initial);
  const pane = kit.openPane("Note.md");
  const ann = await add("Ann");
  const ben = await add("Ben", incomingNotes({ note: kit.engine.note.bind(kit.engine) }, () => false));
  await Promise.all([ann.now(), ben.now()]);

  const annEdit = initial.replace("Paragraph two initial.", "Paragraph two from Ann.");
  const benEdit = initial.replace("Paragraph one initial.", "Paragraph one from Ben.");
  await ann.write("Note.md", annEdit);
  await ann.now();
  pane.replace(initial.indexOf("Paragraph one initial."), initial.indexOf("Paragraph one initial.") + "Paragraph one initial.".length, "Paragraph one from Ben.");
  const cursorBefore = pane.cursor;
  await kit.save("Note.md");
  await ben.write("Note.md", benEdit);

  const stBen = await ben.now();
  await ann.now();
  const expected = "## First\n\nParagraph one from Ben.\n\n## Second\n\nParagraph two from Ann.\n";
  assert.equal(stBen.phase, "settled");
  assert.deepEqual([...ben.carrier.held()], []);
  assert.deepEqual(ben.clashes, []);
  assert.equal(await ben.read("Note.md"), expected);
  assert.equal(await ann.read("Note.md"), expected);
  assert.equal(await there("Note.md"), expected.trimEnd());
  assert.equal(pane.text, expected);
  assert.equal(pane.cursor, cursorBefore);
});

test("offline concurrent edits to different paragraphs converge on reconnect while same-sentence clashes stay held and open canvas waits", { tags: ["sync.conflict-records", "sync.offline-retry"] }, async t => {
  const initial = "## 第一段\n\n春天的早晨，团队在讨论第一段的内容。\n\n## 第二段\n\n第二段描述了项目的进度和下一步计划。\n";
  const canvasInit = JSON.stringify({ nodes: [{ id: "n1", type: "text", text: "A", x: 0, y: 0, width: 100, height: 60 }], edges: [] });
  const { add, road } = await shared(t, { "Para.md": initial, "Same.md": initial, "Board.canvas": canvasInit });
  let canvasOpen = true;
  const ann = await add("Ann");
  const ben = await add("Ben", { waits: path => canvasOpen && path === "Board.canvas" ? "open" : null });
  await Promise.all([ann.now(), ben.now()]);

  await road.close("Ben");
  await ben.write("Para.md", initial.replace("春天的早晨，团队在讨论第一段的内容。", "离线时在第一段记下第 eee111 项决定。"));
  await ben.write("Same.md", initial.replace("春天的早晨，团队在讨论第一段的内容。", "甲组把第 ccc111 项里程碑改到周三。"));
  await ben.write("Board.canvas", JSON.stringify({ nodes: [{ id: "n1", type: "text", text: "A", x: 0, y: 0, width: 100, height: 60 }, { id: "nB", type: "text", text: "Ben", x: 200, y: 0, width: 100, height: 60 }], edges: [] }));
  assert.equal((await ben.now()).phase, "offline");

  await ann.write("Para.md", initial.replace("第二段描述了项目的进度和下一步计划。", "在线时在第二段补充第 fff111 项进展。"));
  await ann.write("Same.md", initial.replace("春天的早晨，团队在讨论第一段的内容。", "乙组把第 ddd222 项里程碑改到周五。"));
  await ann.write("Board.canvas", JSON.stringify({ nodes: [{ id: "n1", type: "text", text: "A", x: 0, y: 0, width: 100, height: 60 }, { id: "nA", type: "text", text: "Ann", x: 0, y: 200, width: 100, height: 60 }], edges: [] }));
  await ann.now();

  await road.reopen("Ben");
  await ben.now();
  await ann.now();

  const mergedPara = "## 第一段\n\n离线时在第一段记下第 eee111 项决定。\n\n## 第二段\n\n在线时在第二段补充第 fff111 项进展。\n";
  assert.equal(await ben.read("Para.md"), mergedPara);
  assert.equal(await ann.read("Para.md"), mergedPara);
  assert.equal(ben.carrier.place("Para.md")?.at, "elsewhere");

  assert.deepEqual(ben.carrier.place("Same.md"), { at: "held-back", why: "clash" });
  assert.equal(ben.clashes.some(c => c.path === "Same.md"), true);
  assert.equal((await ben.read("Same.md"))?.includes("ccc111"), true);
  assert.equal((await ann.read("Same.md"))?.includes("ddd222"), true);

  assert.deepEqual(ben.carrier.place("Board.canvas"), { at: "held-back", why: "open" });
  canvasOpen = false;
  await ben.now();
  await ann.now();
  const boardBen = JSON.parse((await ben.read("Board.canvas"))!);
  const boardAnn = JSON.parse((await ann.read("Board.canvas"))!);
  assert.deepEqual(boardBen.nodes.map((n: { id: string }) => n.id).sort(), ["n1", "nA", "nB"]);
  assert.deepEqual(boardAnn.nodes.map((n: { id: string }) => n.id).sort(), ["n1", "nA", "nB"]);
  assert.equal(ben.carrier.place("Board.canvas")?.at, "elsewhere");
});

test("companion sidebar views do not block an open Markdown note, while canvas and third-party editable views still block", { tags: ["sync.delivery-status"] }, () => {
  const path = "产品与研发/协作测试/并发编辑.md";
  for (const type of ["backlink", "outgoing-link", "outline", "file-properties", "localgraph"]) {
    assert.equal(isBlockingView({ file: { path }, getViewType: () => type }, path), false, type);
  }
  assert.equal(isBlockingView({ file: { path }, getViewType: () => "markdown", save: () => {}, setViewData: () => {} }, path), false);
  assert.equal(isBlockingView({ file: { path }, getViewType: () => "kanban", save: () => {}, setViewData: () => {} }, path), true);
  assert.equal(isBlockingView({ file: { path: "Board.canvas" }, getViewType: () => "canvas" }, "Board.canvas"), true);
  assert.equal(isBlockingView({ file: { path: "Other.md" }, getViewType: () => "kanban", save: () => {} }, path), false);
});

test("after reopening with an unmodified open note and companion sidebar views, a remote edit made while closed lands cleanly", { tags: ["sync.delivery-status"] }, async t => {
  const path = "产品与研发/协作测试/并发编辑.md";
  const before = "## 第一段\n\n春天的早晨，团队在讨论第一段的内容。\n\n## 第二段\n\n第二段描述了项目的进度和下一步计划。\n";
  const after = before.replace("第二段描述了项目的进度和下一步计划。", "对方休眠期间在第二段补充了纪要。");
  const { add, open } = await shared(t, { [path]: before });
  const ann = await add("Ann"), ben = await add("Ben");
  await Promise.all([ann.now(), ben.now()]);
  await ben.stop();
  await ann.write(path, after);
  await ann.now();
  const kit = new MemoryPages({ clock: clock() });
  kit.seed(path, before);
  const pane = kit.openPane(path);
  const leaves = [
    { file: { path }, getViewType: () => "markdown", save: () => {}, setViewData: () => {} },
    ...["backlink", "outgoing-link", "outline", "file-properties", "localgraph"].map(type => ({ file: { path }, getViewType: () => type })),
  ];
  const reopened = await open("Ben", incomingNotes({ note: kit.engine.note.bind(kit.engine) }, file => leaves.some(view => isBlockingView(view, file))));
  const state = await reopened.now();
  assert.equal(state.phase, "settled");
  assert.deepEqual([...reopened.carrier.held()], []);
  assert.equal(await reopened.read(path), after);
  assert.equal(pane.text, after);
  assert.equal(reopened.carrier.place(path)?.at, "elsewhere");
});
