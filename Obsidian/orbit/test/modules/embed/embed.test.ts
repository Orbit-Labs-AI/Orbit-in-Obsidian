import assert from "node:assert/strict";
import test from "node:test";
import { componentModule, kinds } from "../../../src/contracts/component.ts";
import { decisionBlockKind } from "../../../src/contracts/decision.ts";
import { taskBlockKind } from "../../../src/contracts/task.ts";
import { decisionKindCode } from "../../../src/modules/decision/blocks.ts";
import { taskKindCode } from "../../../src/modules/task/blocks.ts";
import { read } from "../../../src/shared/block/read.ts";
import { act, detailModule, items as detailItems, parts as detailParts } from "../../../src/contracts/detail.ts";
import { docmodelModule, type ManagedNotes, type ManagedWrite } from "../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule, noteMarks, type NoteMark, type NoteMarkHost, type NoteMarksCode } from "../../../src/contracts/editor.ts";
import { embedModule, getLink, linkedKinds, listItems, listPlaces, openHere, openPicker, updateLink, updateTitles, type LinkedNow } from "../../../src/contracts/embed.ts";
import { contract, files, give, implement, offer, pages, Refusal } from "../../../src/kernel/index.ts";
import { createInserter } from "../../../src/modules/embed/insert.ts";
import type { KnownItems } from "../../../src/modules/embed/known.ts";
import { apply } from "../../../src/shared/markdown/text.ts";
import type { Context, Eye, FileInfo, Files, Key, Module, Setup } from "../../../src/kernel/index.ts";
import { findItemLinks, paperItemText, parseItemAddress, writeItemAddress, writeItemMarkdown } from "../../../src/shared/item-link.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { Device, World } from "../../kit/world/world.ts";
import { MemoryPages } from "../docmodel/pages.ts";

class EmbedDevice extends Device {
  readonly pages = new MemoryPages();
  readonly reads: string[] = [];
  readonly state = new Map<Key, { title: string; state: string; deleted?: boolean }>([
    ["task:t1" as Key, { title: "Ship release", state: "In progress" }],
    ["decision:d1" as Key, { title: "Pick harbour", state: "Open" }],
    ["project:p1" as Key, { title: "North coast", state: "Active" }],
  ]);

  constructor(world: World) {
    const linked = <K extends string>(kind: K, zh: string, en: string, icon: string) => give(linkedKinds, {
      id: `fakeembed.${kind}` as const,
      feature: "embed.link",
      data: { kind, name: { zh, en }, icon, opens: item => act(openHere, { path: item }, []) },
    });
    const fakeKinds = contract({
      id: "fakeembed",
      name: { zh: "测试条目", en: "Fake items" },
      what: { zh: "测试", en: "Test" },
      gives: [
        give(kinds, { id: "fakeembed.task-block", feature: "embed.block", data: taskBlockKind.data }),
        give(kinds, { id: "fakeembed.decision-block", feature: "embed.block", data: decisionBlockKind.data }),
        linked("task", "任务", "Task", "check"),
        linked("decision", "决策", "Decision", "scale"),
        linked("project", "项目", "Project", "folder"),
      ],
    });
    const fakeMod: Module = {
      of: fakeKinds,
      load: async () => ({
        default: implement(fakeKinds, () => {
          const watch = (item: Key, _stay: unknown, show: (now: LinkedNow) => void) => {
            const entry = this.state.get(item);
            if (!entry) show({ is: "unknown" });
            else if (entry.deleted) show({ is: "deleted", title: entry.title });
            else show({ is: "here", title: entry.title, state: { words: { zh: entry.state, en: entry.state }, mark: "in-progress" }, steps: [] });
            return () => {};
          };
          return {
            gives: {
              "fakeembed.task-block": taskKindCode,
              "fakeembed.decision-block": decisionKindCode,
              "fakeembed.task": { watch },
              "fakeembed.decision": { watch },
              "fakeembed.project": { watch },
            },
          };
        }),
      }),
    };
    super(world, [
      { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
      { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
      { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
      { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
      { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
      { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
      fakeMod,
    ], "ada");
  }

  override setup(): Setup {
    const info = (path: string): FileInfo => ({ path, bytes: this.pages.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...this.pages.files.keys()].map(info),
      get: path => (this.pages.files.has(path) ? info(path) : undefined),
      read: async path => {
        this.reads.push(path);
        return this.pages.files.get(path)!;
      },
      bytes: async path => new TextEncoder().encode(this.pages.files.get(path)!),
      write: async (path, seen, text) => {
        if (seen !== null || this.pages.files.has(path)) return false;
        this.pages.files.set(path, text);
        this.pages.meanwhile("replaced", path);
        return true;
      },
      move: async () => false,
      trash: async () => {},
    };
    const base = super.setup();
    return { ...base, services: [...base.services!, offer(files, { for: () => vault }), offer(pages, this.pages)] };
  }
}

async function openEmbed(notes: Readonly<Record<string, string>>) {
  const dev = new EmbedDevice(new World());
  for (const [p, text] of Object.entries(notes)) dev.pages.files.set(p, text);
  await dev.open();
  await dev.world.finish(dev.orbit.part("embed").start());
  await dev.world.finish(dev.orbit.part("fakeembed").start());
  return dev;
}

test("item links parse short, long and legacy addresses and format paper text cleanly", { tags: ["embed.link", "embed.old-links", "embed.paper"] }, () => {
  assert.deepEqual(parseItemAddress("obsidian://orbit?task=t1"), { item: "task:t1", kind: "task", legacy: false });
  assert.deepEqual(parseItemAddress("obsidian://orbit?open=item&item=decision:d1&vault=Team"), { item: "decision:d1", kind: "decision", legacy: true });
  assert.deepEqual(parseItemAddress("obsidian://orbit-board?task=t1"), { item: "task:t1", kind: "task", legacy: true });
  assert.equal(writeItemAddress("task:t1" as Key), "obsidian://orbit?task=t1");
  assert.equal(writeItemMarkdown("task:t1" as Key, "Ship release", "card"), '[Ship release](obsidian://orbit?task=t1 "card")');
  assert.equal(paperItemText("Ship release", "In progress", "2026-12-29", "en"), "Ship release (In progress, 2026-12-29)");
  assert.equal(paperItemText("发布版本", "进行中", "2026-12-29", "zh"), "发布版本（进行中，2026-12-29）");
});

test("embed.list and embed.get resolve live items, cards, blocks and unknown items safely", { tags: ["embed.read", "embed.card", "embed.block"] }, async t => {
  const note = [
    "# Plan",
    "",
    "See [Old title](obsidian://orbit?task=t1) and [Secret](obsidian://orbit?task=missing).",
    "",
    '[Pick harbour](obsidian://orbit?decision=d1 "card")',
    "",
    "```orbit",
    "task: Ship release",
    "id: task:t1",
    "```",
    "",
  ].join("\n");
  const dev = await openEmbed({ "Plan.md": note });
  t.after(() => dev.close());

  const { out: listed } = await dev.world.finish(dev.orbit.me.call(listItems, { file: "Plan.md" }));
  assert.equal(listed.items.length, 4);
  assert.equal(listed.items[0]!.item, "task:t1");
  assert.equal(listed.items[0]!.title, "Ship release");
  assert.equal(listed.items[0]!.old, true);
  assert.equal(listed.items[1]!.is, "unknown");
  assert.equal(listed.items[2]!.as, "card");
  assert.equal(listed.items[3]!.as, "block");

  const { out: gotCard } = await dev.world.finish(dev.orbit.me.call(getLink, { item: "task:t1" as Key, as: "card" }));
  assert.equal(gotCard.markdown, '[Ship release](obsidian://orbit?task=t1 "card")');

  const { out: gotBlock } = await dev.world.finish(dev.orbit.me.call(getLink, { item: "decision:d1" as Key, as: "block" }));
  checkBlock(gotBlock.markdown, "decision:d1", "Pick harbour");

  await assert.rejects(
    () => dev.world.finish(dev.orbit.me.call(getLink, { item: "project:p1" as Key, as: "block" })),
    (e: unknown) => e instanceof Refusal && e.code === "no-block",
  );
});

test("embed.update switches link/card/block on standalone lines and refuses inline cards", { tags: ["embed.form", "embed.act"] }, async t => {
  const note = "# Notes\n\nIn a sentence [Ship release](obsidian://orbit?task=t1).\n\n[Pick harbour](obsidian://orbit?decision=d1)\n";
  const dev = await openEmbed({ "Notes.md": note });
  t.after(() => dev.close());

  const { out: listed } = await dev.world.finish(dev.orbit.me.call(listItems, { file: "Notes.md" }));
  const inlineItem = listed.items[0]!;
  const aloneItem = listed.items[1]!;

  await assert.rejects(
    () => dev.world.finish(dev.orbit.me.call(updateLink, { file: "Notes.md", at: inlineItem.at, item: inlineItem.item, as: "card" })),
    (e: unknown) => e instanceof Refusal && e.code === "not-alone",
  );

  const { out: asCard } = await dev.world.finish(dev.orbit.me.call(updateLink, { file: "Notes.md", at: aloneItem.at, item: aloneItem.item, as: "card" }));
  assert.ok(dev.pages.files.get("Notes.md")!.includes('[Pick harbour](obsidian://orbit?decision=d1 "card")'));

  await dev.world.finish(dev.orbit.me.call(updateLink, { file: "Notes.md", at: asCard.at, item: aloneItem.item, as: "block" }));
  checkBlock(dev.pages.files.get("Notes.md")!, "decision:d1", "Pick harbour");

  await assert.rejects(
    () => dev.world.finish(dev.orbit.me.call(openHere, { path: "Notes.md" })),
    (e: unknown) => e instanceof Refusal && e.code === "no-item",
  );
});

test("embed.update-titles refreshes old titles while keeping custom wording, and embed.list-places finds notes", { tags: ["embed.titles", "embed.places", "embed.insert"] }, async t => {
  const dev = await openEmbed({
    "A.md": "# A\n\n[Old task name](obsidian://orbit?task=t1) and [see custom](obsidian://orbit?task=t1)\n",
    "B.md": "# B\n\nLegacy [Old](obsidian://orbit-board?task=t1)\n",
  });
  t.after(() => dev.close());

  const item = "task:t1" as Key;
  dev.reads.length = 0;
  const stop = dev.orbit.me.items(detailParts, all => {
    const part = all.find(one => one.id === "embed.where");
    assert.ok(part?.code);
    part.code.says?.(item, dev.orbit.me, () => {});
    part.code.rows?.(item, dev.orbit.me, () => {});
  });
  await dev.world.run();
  stop();
  assert.deepEqual(dev.reads, []);
  const { out: places } = await dev.world.finish(dev.orbit.me.call(listPlaces, { item }));
  assert.deepEqual(dev.reads, ["A.md", "B.md"]);
  assert.equal(places.places.length, 3);
  assert.deepEqual([...new Set(places.places.map(p => p.path))].sort(), ["A.md", "B.md"]);

  const { out: updated } = await dev.world.finish(dev.orbit.me.call(updateTitles, { file: "A.md" }));
  assert.equal(updated.changed, 1);
  assert.ok(dev.pages.files.get("A.md")!.includes("[Ship release](obsidian://orbit?task=t1)"));
  assert.ok(dev.pages.files.get("A.md")!.includes("[see custom](obsidian://orbit?task=t1)"));

  await dev.world.finish(dev.orbit.me.call(openPicker, { path: "A.md" }));

  const found = findItemLinks(parse(dev.pages.files.get("A.md")!));
  assert.equal(found.length, 2);

  let markCode: NoteMarksCode | undefined;
  await new Promise<void>(resolve => {
    const stop = dev.orbit.me.items(noteMarks, all => {
      const hit = all.find(i => i.id === "embed.marks");
      if (hit) {
        markCode = hit.code;
        void Promise.resolve().then(() => stop());
        resolve();
      }
    });
  });
  const text = dev.pages.files.get("A.md")!;
  const marksSeen: (readonly NoteMark[])[] = [];
  const host: NoteMarkHost = {
    note: "A.md",
    pane: "p1",
    mode: "live",
    length: text.length,
    version: Symbol("v"),
    set: m => { marksSeen.push(m); return true; },
    slice: (a, b) => text.slice(a, b),
    visible: () => [{ from: 0, to: text.length }],
    rectOf: () => null,
    scrollTo: () => {},
    onViewport: () => () => {},
    onChange: () => () => {},
  };
  const stopMarks = markCode!.watch(host);
  assert.equal(marksSeen.at(-1)?.length, 2);
  stopMarks();
  void detailItems;
});

test("inserting an item respects block IDs and refuses code or a note changed during lookup", { tags: ["embed.insert"] }, async () => {
  const file = "Harbour.md";
  async function insert(marked: string, changed = false, title = "Check tide") {
    const before = { path: file, version: "1", text: marked.replace("¦", ""), headings: [] };
    const ui = { notes: { caret: () => marked.indexOf("¦") }, stay: () => ({}) };
    const context = { has: () => true, use: () => ui } as unknown as Context;
    const known = { snapshot: async () => ({ title }) } as unknown as KnownItems;
    let result = before.text;
    const notes = {
      read: async () => before,
      async write(request: ManagedWrite) {
        const now = changed ? { ...before, version: "2", text: "New\n" + before.text } : before;
        result = apply(now.text, request.make(now));
      },
    } as unknown as ManagedNotes;
    const inserter = createInserter(context, known, () => notes);
    await inserter.insertItemAtCursor(file, "task:t1", { signal: new AbortController().signal } as Eye);
    return result;
  }
  const link = "[Check tide](obsidian://orbit?task=t1)";
  const afterBang = await insert("Done!¦");
  assert.equal(afterBang, "Done! " + link);
  assert.equal(findItemLinks(parse(afterBang))[0]?.item, "task:t1");
  assert.equal(await insert("First\\¦\nNext"), "First" + link + "\\\nNext");
  assert.equal(await insert("First\\\\\\¦\nNext"), "First\\\\" + link + "\\\nNext");
  assert.equal(await insert("High water ^bank¦\n"), "High water" + link + " ^bank\n");
  assert.equal(await insert("¦# Harbour"), "# Harbour" + link);
  assert.equal(await insert("See [Tide](htt¦ps://sea.test) now"), "See [Tide](https://sea.test)" + link + " now");
  await assert.rejects(insert("A `co¦de`"), { code: "here" });
  await assert.rejects(insert("Hi¦gh water", true), { code: "changed" });
  const inTable = await insert("| a¦ | b |\n| - | - |\n| c | d |", false, "Fix A | B");
  assert.equal(inTable, "| a[Fix A \\| B](obsidian://orbit?task=t1) | b |\n| - | - |\n| c | d |");
  const parsedTable = parse(inTable);
  assert.deepEqual([...parsedTable.blocks()].filter(b => b.kind === "row").map(r => r.children.length), [2, 2]);
  assert.equal(findItemLinks(parsedTable)[0]?.label, "Fix A | B");
});

const realKinds = [{ ...taskBlockKind.data, ...taskKindCode }, { ...decisionBlockKind.data, ...decisionKindCode }];

function checkBlock(markdown: string, item: Key, title: string) {
  const tree = parse(markdown);
  const code = [...tree.blocks()].find(block => block.kind === "code" && block.info === "orbit");
  assert.ok(code);
  const body = tree.source(code).split("\n").slice(1, -1).join("\n");
  const result = read(body, { kinds: realKinds, workspace: "team", acts: () => [], act: () => null });
  assert.deepEqual(result.findings, []);
  assert.equal(result.kind?.name, item.split(":")[0]);
  assert.equal(result.values["id"], item);
  assert.equal(result.title, title.replace(/\n/g, " "));
}

for (const [item, prefix] of [["task:t1", ""], ["decision:d1", "- "], ["task:t1", "> "]] as const) {
  test(`an item at “${prefix}” keeps its words, neighbours and undo steps through card, block and link`, { tags: ["embed.form", "embed.block"] }, async t => {
    const file = "Notes.md";
    const title = 'Ship: "Now" `draft` [one] 🚢\nNext';
    const link = writeItemMarkdown(item, title);
    const note = `[Other](obsidian://orbit?task=t1)\n\n${prefix}${link}\n\nEnd`;
    const dev = await openEmbed({ [file]: note });
    t.after(() => dev.close());
    dev.state.get(item)!.title = title;
    const pane = dev.pages.open(file);
    const list = async () => (await dev.world.finish(dev.orbit.me.call(listItems, { file }))).out.items;
    let at = (await list())[1]!.at;
    const before: string[] = [];
    for (const as of ["card", "block", "link"] as const) {
      before.push(pane.text);
      at = (await dev.world.finish(dev.orbit.me.call(updateLink, { file, item, at, as }))).out.at;
      const items = await list();
      assert.equal(items.length, 2);
      assert.equal(items[1]!.as, as);
      assert.equal(items[1]!.at, at);
      assert.ok(pane.text.startsWith(note.slice(0, note.indexOf(link))));
      assert.ok(pane.text.endsWith("\n\nEnd"));
      if (as === "block") checkBlock(pane.text, item, title);
    }
    assert.equal(pane.text, note);
    for (const text of before.reverse()) {
      pane.undo();
      assert.equal(pane.text, text);
    }
  });
}

test("a block-only note follows a rename without changing neighbouring code or losing its quote", { tags: ["embed.titles", "embed.places"] }, async t => {
  const item = "task:t1", file = "Names.md";
  const note = "> ```orbit\n> task: Old\n> id: task:t1\n> ```\n\n```orbit\ntask: Manual\nid: task:t1\n# Leave this alone\n```";
  const dev = await openEmbed({ [file]: note });
  t.after(() => dev.close());
  assert.equal((await dev.world.finish(dev.orbit.me.call(listPlaces, { item }))).out.places[0]?.path, file);
  assert.equal((await dev.world.finish(dev.orbit.me.call(updateTitles, { file }))).out.changed, 1);
  assert.equal(dev.pages.files.get(file), note.replace("Old", "Ship release"));
});

test("a title too long for the live block reader is refused without changing the link or stale block", { tags: ["embed.block", "embed.titles"] }, async t => {
  const file = "Names.md", title = "a".repeat(300), item = "task:t1";
  const original = writeItemMarkdown(item, title) + "\n\n```orbit\ntask: Old\nid: task:t1\n```";
  const dev = await openEmbed({ [file]: original });
  t.after(() => dev.close());
  dev.state.get(item)!.title = title;
  const { out } = await dev.world.finish(dev.orbit.me.call(listItems, { file }));
  const refused = (error: unknown) => error instanceof Refusal && error.code === "no-block" && /title/i.test(error.message);
  await assert.rejects(dev.world.finish(dev.orbit.me.call(updateLink, { file, item, at: out.items[0]!.at, as: "block" })), refused);
  await assert.rejects(dev.world.finish(dev.orbit.me.call(getLink, { item, as: "block" })), refused);
  await assert.rejects(dev.world.finish(dev.orbit.me.call(updateTitles, { file })), refused);
  assert.equal(dev.pages.files.get(file), original);
});

test("a review without a declared block kind cannot be made a live block", { tags: ["embed.block"] }, async t => {
  const dev = await openEmbed({});
  t.after(() => dev.close());
  await assert.rejects(dev.world.finish(dev.orbit.me.call(getLink, { item: "review:r1", as: "block" })),
    (error: unknown) => error instanceof Refusal && error.code === "no-block");
});
