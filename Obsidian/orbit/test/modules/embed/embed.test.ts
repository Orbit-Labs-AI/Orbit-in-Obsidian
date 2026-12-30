import assert from "node:assert/strict";
import test from "node:test";
import { componentModule, kinds } from "../../../src/contracts/component.ts";
import { copyDecision, createDecision, decisionBlockKind, decisionItem, placeDecision } from "../../../src/contracts/decision.ts";
import { taskBlockKind } from "../../../src/contracts/task.ts";
import { decisionKindCode } from "../../../src/modules/decision/blocks.ts";
import { taskKindCode } from "../../../src/modules/task/blocks.ts";
import { read } from "../../../src/shared/block/read.ts";
import { act, detailModule, items as detailItems, parts as detailParts, type ItemNow } from "../../../src/contracts/detail.ts";
import { docmodelModule, type ManagedNotes, type ManagedWrite } from "../../../src/contracts/docmodel.ts";
import { documentModule, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { editorModule, noteMarks, type NoteMark, type NoteMarkHost, type NoteMarksCode } from "../../../src/contracts/editor.ts";
import { embedModule, getLink, linkedKinds, listItems, listPlaces, openHere, openPicker, updateLink, updateTitles, type LinkedNow } from "../../../src/contracts/embed.ts";
import { exportNotes } from "../../../src/contracts/export.ts";
import { identityChanged, identityReads } from "../../../src/contracts/identity.ts";
import { lintRules, type NoteRulesCode } from "../../../src/contracts/lint.ts";
import { itemSources } from "../../../src/contracts/search.ts";
import { screens, type Pasted, type PastedAt, type Pasting, type Screens } from "../../../src/ui/host.ts";
import { domHost } from "../../ui/dom-host.ts";
import { contract, dialogs, files, give, implement, offer, pages, Refusal, type Draw } from "../../../src/kernel/index.ts";
import { createInserter } from "../../../src/modules/embed/insert.ts";
import { createEmbedMarks } from "../../../src/modules/embed/marks.ts";
import { KnownItems } from "../../../src/modules/embed/known.ts";
import { apply } from "../../../src/shared/markdown/text.ts";
import type { Context, Eye, FileInfo, Files, Key, Module, Setup, Stay } from "../../../src/kernel/index.ts";
import { findItemLinks, paperItemText, parseItemAddress, writeItemAddress, writeItemMarkdown } from "../../../src/shared/item-link.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { ActiveWorld, Device, World } from "../../kit/world/world.ts";
import { modules as allModules } from "../../../src/modules/index.ts";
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

  await assert.rejects(
    () => dev.world.finish(dev.orbit.me.call(openPicker, { path: "A.md" })),
    (e: unknown) => e instanceof Refusal && e.code === "no-cursor",
  );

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

test("embed.marks waits for shell attachment before staying and releases item watches on detach", { tags: ["embed.link"] }, () => {
  const text = "See [Old title](obsidian://orbit?task=t1)";
  function harness() {
    let attached = false;
    let attachRun: ((session: AbortSignal) => void) | undefined;
    let stays = 0, unsubscribed = 0, changeListeners = 0, changeStops = 0;
    const watched: Key[] = [], stopped: Key[] = [], marksSeen: (readonly NoteMark[])[] = [];
    const ui = {
      stay: (signal: AbortSignal): Stay => {
        stays++;
        if (!attached) throw new Refusal("off", { zh: "Orbit 还在启动，请稍后再试。", en: "Orbit is still starting. Try again in a moment." });
        return {
          signal,
          leaving(last: () => void) {
            signal.addEventListener("abort", () => last(), { once: true });
          },
        } as unknown as Stay;
      },
      whenAttached(run: (session: AbortSignal) => void) {
        attachRun = run;
        return () => { unsubscribed++; };
      },
    } as unknown as Screens;
    const known = {
      describe: (item: Key, now: LinkedNow) => ({
        item, now,
        title: now.is === "here" || now.is === "deleted" ? now.title : "",
        state: null, says: null, is: now.is,
      }),
      watch: (item: Key, _stay: Stay, show: (now: LinkedNow) => void) => {
        watched.push(item);
        show({ is: "here", title: "Ship release", state: { words: { zh: "进行中", en: "In progress" }, mark: "in-progress" }, steps: [] });
        return () => { stopped.push(item); };
      },
    } as unknown as KnownItems;
    const abort = new AbortController();
    const context = {
      signal: abort.signal,
      has: (service: unknown) => service === screens,
      use: () => ui,
      say: (words: { en: string }) => words.en,
    } as unknown as Context;
    const host: NoteMarkHost = {
      note: "Plan.md", pane: "p1", mode: "live",
      length: text.length,
      version: Symbol("v"),
      set: marks => { marksSeen.push(marks); return true; },
      slice: (from, to) => text.slice(from, to),
      visible: () => [{ from: 0, to: text.length }],
      rectOf: () => null,
      scrollTo: () => {},
      onViewport: () => () => {},
      onChange: () => {
        changeListeners++;
        return () => { changeListeners--; changeStops++; };
      },
    };
    return {
      code: createEmbedMarks(context, known),
      host, marksSeen, watched, stopped,
      get stays() { return stays; },
      get unsubscribed() { return unsubscribed; },
      get changeListeners() { return changeListeners; },
      get changeStops() { return changeStops; },
      attach(session: AbortSignal) { attached = true; attachRun?.(session); },
      fire(session: AbortSignal) { attachRun?.(session); },
    };
  }

  const before = harness();
  const stopBefore = before.code.watch(before.host);
  assert.equal(before.stays, 0);
  assert.equal(before.watched.length, 0);
  assert.equal(before.marksSeen.at(-1)?.length, 1);
  assert.equal(before.marksSeen.at(-1)![0]!.label, "Old title");
  assert.equal(before.marksSeen.at(-1)![0]!.tone, "muted");
  const session = new AbortController();
  before.attach(session.signal);
  assert.equal(before.stays, 1);
  assert.deepEqual(before.watched, ["task:t1"]);
  assert.equal(before.marksSeen.at(-1)![0]!.label, "Ship release");
  assert.equal(before.marksSeen.at(-1)![0]!.tone, "chip");
  session.abort();
  assert.deepEqual(before.stopped, ["task:t1"]);
  stopBefore();
  assert.equal(before.unsubscribed, 1);
  assert.equal(before.changeListeners, 0);
  assert.equal(before.changeStops, 1);
  assert.deepEqual(before.marksSeen.at(-1), []);

  const early = harness();
  const stopEarly = early.code.watch(early.host);
  stopEarly();
  assert.equal(early.unsubscribed, 1);
  assert.deepEqual(early.marksSeen.at(-1), []);
  early.fire(new AbortController().signal);
  assert.equal(early.stays, 0);
  assert.equal(early.watched.length, 0);

  const aborted = harness();
  const stopAborted = aborted.code.watch(aborted.host);
  const ended = new AbortController();
  ended.abort();
  aborted.fire(ended.signal);
  assert.equal(aborted.stays, 0);
  assert.equal(aborted.watched.length, 0);
  stopAborted();

  const attached = harness();
  const stopAttached = attached.code.watch(attached.host);
  const live = new AbortController();
  attached.attach(live.signal);
  assert.deepEqual(attached.watched, ["task:t1"]);
  stopAttached();
  assert.deepEqual(attached.stopped, ["task:t1"]);
  assert.equal(attached.unsubscribed, 1);
  assert.equal(attached.changeStops, 1);
  assert.deepEqual(attached.marksSeen.at(-1), []);
});

test("inserting an item respects block IDs and refuses code or a note changed during lookup", { tags: ["embed.insert"] }, async () => {
  const file = "Harbour.md";
  async function insert(marked: string, changed = false, title = "Check tide") {
    const before = { path: file, version: "1", text: marked.replace("¦", ""), headings: [] };
    const ui = { note: { value: { path: file, selected: false }, peek: () => ({ path: file, selected: false }) }, notes: { caret: () => marked.indexOf("¦") }, stay: () => ({}) };
    const context = { has: () => true, use: () => ui } as unknown as Context;
    const known = { snapshot: async () => ({ is: "here", title }) } as unknown as KnownItems;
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
  assert.equal(await insert("Work: ¦"), "Work: " + link);
  assert.equal(await insert("Work: ¦ ^abc"), "Work: " + link + " ^abc");
  assert.equal(await insert("Work:¦ ^abc"), "Work:" + link + " ^abc");
  assert.equal(await insert("Work: ¦^abc"), "Work:" + link + " ^abc");
  assert.equal(await insert("one  ¦\ntwo"), "one" + link + "  \ntwo");
  assert.equal(await insert("one ¦\ntwo"), "one " + link + "\ntwo");
  assert.equal(await insert("one  ¦\n\ntwo"), "one  " + link + "\n\ntwo");
  assert.equal(await insert("# Work: ¦"), "# Work: " + link);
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



test("embed.paper converts readable item links on export and hides missing or private items", { tags: ["embed.paper"] }, async t => {
  const note = [
    "# Summary",
    "",
    "Inline [Old title](obsidian://orbit?task=t1), [Ghost](obsidian://orbit?task=missing), [Secret link](obsidian://orbit?task=priv1) and [Secret detail](obsidian://orbit?review=priv2).",
    "",
    '[Pick harbour](obsidian://orbit?decision=d1 "card")',
    "",
    "Old [North coast](obsidian://orbit?project=p1).",
    "",
    "| Item | Notes |",
    "| --- | --- |",
    "| [Pipe](obsidian://orbit?task=pipe) | ok |",
    "",
    "```md",
    "[In code](obsidian://orbit?task=t1)",
    "```",
    "",
    "```orbit",
    "task: Ship release",
    "id: task:t1",
    "```",
  ].join("\n");

  const world = new World();
  const privateDetail = contract({
    id: "fakeprivate",
    name: { zh: "私密条目测试", en: "Private detail test" },
    what: { zh: "测试", en: "Test" },
    gives: [
      give(detailItems, {
        id: "fakeprivate.review",
        feature: "detail.item",
        data: {
          kind: "review",
          name: { zh: "审阅", en: "Review" },
          icon: "eye",
          fields: { title: { name: { zh: "标题", en: "Title" }, type: { kind: "text" } as never, in: "title" } },
          sentences: [{ words: { zh: "{state}", en: "{state}" } }],
          parts: {},
        },
      }),
    ],
  });
  const privateMod: Module = {
    of: privateDetail,
    load: async () => ({
      default: implement(privateDetail, () => ({
        gives: {
          "fakeprivate.review": {
            isPrivate: (item: Key) => item === "review:priv2",
            now: (item: Key) => item === "review:priv2"
              ? {
                  fate: "here" as const,
                  private: true as const,
                  item: { key: item, title: "Secret Review Title", revision: "r1" as never },
                  values: {},
                  texts: {},
                  path: [],
                  state: { words: { zh: "进行中", en: "Open" }, mark: "in-progress" as const },
                  lines: [],
                  steps: [],
                  mayNot: [],
                  open: [],
                }
              : { fate: "unknown" as const },
            watch: (_item: Key, _stay: unknown, show: (now: { fate: "unknown" }) => void) => { show({ fate: "unknown" }); return () => {}; },
            parts: {},
            choices: () => [],
            nameOf: () => "",
          },
        },
      })),
    }),
  };


  const dev = new EmbedDevice(world);
  const origLinked = dev.state;
  origLinked.set("project:p1" as Key, { title: "North coast", state: "Active", deleted: true });
  origLinked.set("task:pipe" as Key, { title: "Fix A | B", state: "Open" });
  dev.pages.files.set("Plan.md", note);

  const customLinked = contract({
    id: "fakeprivlink",
    name: { zh: "私密链接测试", en: "Private linked test" },
    what: { zh: "测试", en: "Test" },
    gives: [
      give(linkedKinds, {
        id: "fakeprivlink.message" as const,
        feature: "embed.link",
        data: { kind: "message", name: { zh: "消息", en: "Message" }, icon: "mail", opens: (item: Key) => act(openHere, { path: item }, []) },
      }),
    ],
  });
  const customLinkedMod: Module = {
    of: customLinked,
    load: async () => ({
      default: implement(customLinked, () => ({
        gives: {
          "fakeprivlink.message": {
            watch: (item: Key, stay: { readPrivate(): boolean }, show: (now: LinkedNow) => void) => {
              if (item === "message:priv3") {
                show(stay.readPrivate()
                  ? { is: "here", title: "Private Message Canary", state: { words: { zh: "私密", en: "Private" }, mark: "in-progress" }, steps: [] }
                  : { is: "unknown" });
              } else {
                show({ is: "unknown" });
              }
              return () => {};
            },
          },
        },
      })),
    }),
  };



  const extraDev = new Device(world, [
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    privateMod,
    customLinkedMod,
  ], "ada");
  const pages2 = new MemoryPages();
  const noteWithAll = note.replace("task=priv1", "message=priv3");
  pages2.files.set("Plan.md", noteWithAll);
  const baseSetup = extraDev.setup.bind(extraDev);
  extraDev.setup = () => {
    const info = (path: string): FileInfo => ({ path, bytes: pages2.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...pages2.files.keys()].map(info),
      get: path => (pages2.files.has(path) ? info(path) : undefined),
      read: async path => pages2.files.get(path)!,
      bytes: async path => new TextEncoder().encode(pages2.files.get(path)!),
      write: async () => false,
      move: async () => false,
      trash: async () => {},
    };
    const b = baseSetup();
    return { ...b, services: [...b.services!, offer(files, { for: () => vault }), offer(pages, pages2)] };
  };

  await dev.open();
  t.after(() => dev.close());
  await dev.world.finish(dev.orbit.part("embed").start());
  await dev.world.finish(dev.orbit.part("fakeembed").start());

  let paperPrepare: ((path: string, text: string) => string | Promise<string>) | undefined;
  const stop = dev.orbit.me.items(exportNotes, items => {
    paperPrepare = items.find(one => one.id === "embed.paper")?.code;
  });
  await dev.world.run();
  stop();
  assert.ok(paperPrepare, "embed.paper must be registered on export.notes");

  const out = await paperPrepare!("Plan.md", note);
  assert.match(out, /Inline Ship release（In progress，\d{4}-\d{2}-\d{2}）, 未知条目, 未知条目 and 未知条目\./);
  assert.match(out, /Pick harbour（Open，\d{4}-\d{2}-\d{2}）/);
  assert.match(out, /Old North coast（已删除，\d{4}-\d{2}-\d{2}）\./);
  assert.match(out, /\| Fix A \\\| B（Open，\d{4}-\d{2}-\d{2}） \| ok \|/);
  assert.ok(out.includes("[In code](obsidian://orbit?task=t1)"));
  assert.ok(out.includes("```orbit\ntask: Ship release\nid: task:t1\n```"));

  await extraDev.open();
  t.after(() => extraDev.close());
  await world.finish(extraDev.orbit.part("embed").start());
  await world.finish(extraDev.orbit.part("fakeprivate").start());
  await world.finish(extraDev.orbit.part("fakeprivlink").start());
  let privPrepare: ((path: string, text: string) => string | Promise<string>) | undefined;
  const stop2 = extraDev.orbit.me.items(exportNotes, items => {
    privPrepare = items.find(one => one.id === "embed.paper")?.code;
  });
  await world.run();
  stop2();
  const privOut = await privPrepare!("Plan.md", noteWithAll);
  assert.ok(!privOut.includes("Secret Review Title"), "private detail item title must never leak on export");
  assert.ok(!privOut.includes("Private Message Canary"), "private linked item title must never leak on export");
  assert.ok(!privOut.includes("obsidian://orbit?review=priv2"));
  assert.ok(!privOut.includes("obsidian://orbit?message=priv3"));
  assert.match(privOut, /未知条目 and 未知条目\./);
});

test("embed.open-picker opens the item picker dialog, respects scope, inserts chosen item, and wires item pasting", { tags: ["embed.insert"] }, async t => {
  const opened: { id: string; input: unknown }[] = [];
  const pastings: Pasting[] = [];
  const seenScopes: string[] = [];
  const world = new World();

  const fakeSearch = contract({
    id: "fakesearch",
    name: { zh: "测试搜索来源", en: "Fake search source" },
    what: { zh: "测试", en: "Test" },
    gives: [
      give(itemSources, { id: "fakesearch.tasks", feature: "embed.insert", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check" } }),
      give(linkedKinds, { id: "fakesearch.task" as const, feature: "embed.link", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check", opens: (item: Key) => act(openHere, { path: item }, []) } }),
      give(kinds, { id: "fakesearch.task-block", feature: "embed.block", data: taskBlockKind.data }),
    ],
  });
  const fakeSearchMod: Module = {
    of: fakeSearch,
    load: async () => ({
      default: implement(fakeSearch, () => ({
        gives: {
          "fakesearch.tasks": {
            tables: [],
            entries: (_eye, scope) => {
              seenScopes.push(scope);
              const shared = [{ item: "task:t1" as Key, title: "Ship release", state: { zh: "进行中", en: "In progress" } }];
              return scope === "all"
                ? [...shared, { item: "task:priv1" as Key, title: "Private Canary Task", state: { zh: "私密", en: "Private" } }]
                : shared;
            },
            watch: () => () => {},
          },
          "fakesearch.task": {
            watch: (item: Key, stay: { readPrivate(): boolean }, show: (now: LinkedNow) => void) => {
              if (item === "task:t1") show({ is: "here", title: "Ship release", state: { words: { zh: "进行中", en: "In progress" }, mark: "in-progress" }, steps: [] });
              else if (item === "task:priv1" && stay.readPrivate()) show({ is: "here", title: "Private Canary Task", state: { words: { zh: "私密", en: "Private" }, mark: "in-progress" }, steps: [] });
              else show({ is: "unknown" });
              return () => {};
            },
          },
          "fakesearch.task-block": taskKindCode,
        },
      })),
    }),
  };

  const memPages = new MemoryPages();
  memPages.files.set("Plan.md", "Work: \n");
  memPages.files.set("Private/Diary.md", "Secret: \n");
  let currentNote = "Plan.md";

  const dom = domHost();
  t.after(() => dom.dispose());

  let orbitRef!: Device["orbit"];
  const dev = new Device(world, [
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    fakeSearchMod,
  ], "ada");

  const origSetup = dev.setup.bind(dev);
  dev.setup = () => {
    const info = (path: string): FileInfo => ({ path, bytes: memPages.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...memPages.files.keys()].map(info),
      get: path => (memPages.files.has(path) ? info(path) : undefined),
      read: async path => memPages.files.get(path)!,
      bytes: async path => new TextEncoder().encode(memPages.files.get(path)!),
      write: async () => false,
      move: async () => false,
      trash: async () => {},
    };
    const fakeUi = {
      here: null,
      host: dom.host,
      note: { get value() { return { path: currentNote, selected: false }; }, peek: () => ({ path: currentNote, selected: false }) },
      notes: {
        caret: (p: string) => Math.max(0, (memPages.files.get(p) ?? "").length - 1),
        picked: () => null,
        text: async (p: string) => memPages.files.get(p) ?? null,
        show: async () => "shown" as const,
        cursor: () => null,
      },
      stay: (signal: AbortSignal) => orbitRef.stay(orbitRef.me, signal),
      open: async (what: { id: string }, input?: unknown) => { opened.push({ id: what.id, input }); },
      pasting: (given: Pasting) => { pastings.push(given); return () => {}; },
    } as unknown as Screens;
    const base = origSetup();
    return { ...base, services: [...base.services!, offer(files, { for: () => vault }), offer(pages, memPages), offer(screens, { for: () => fakeUi })] };
  };

  await dev.open();
  orbitRef = dev.orbit;
  t.after(() => dev.close());
  await world.finish(dev.orbit.part("embed").start());
  await world.finish(dev.orbit.part("fakesearch").start());

  await world.finish(dev.orbit.me.call(openPicker, { path: "Plan.md" }));
  assert.deepEqual(opened, [{ id: "embed.picker", input: { path: "Plan.md" } }]);

  let pickerDraw: Draw | undefined;
  const stopDialogs = dev.orbit.me.items(dialogs, items => {
    pickerDraw = items.find(one => one.id === "embed.picker")?.code;
  });
  await world.run();
  stopDialogs();
  assert.ok(pickerDraw, "embed.picker dialog must be contributed");

  const stopCtrl = new AbortController();
  t.after(() => stopCtrl.abort());
  let closed = false;
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  await pickerDraw!({ el, host: dom.host, signal: stopCtrl.signal, input: { path: "Plan.md" }, title() {}, close() { closed = true; }, pressed: () => undefined }, dev.orbit.stay(dev.orbit.me, stopCtrl.signal));
  await world.run();
  dom.flushFrames();

  assert.deepEqual(seenScopes, ["shared"]);
  assert.ok(el.textContent?.includes("Ship release"), "picker dialog should list shared task");
  assert.ok(!el.textContent?.includes("Private Canary Task"), "picker dialog on shared note must omit private items");

  const optionEl = el.querySelector<HTMLElement>('[role="option"]');
  assert.ok(optionEl, "picker must render selectable option");
  optionEl.click();
  await world.finish(dev.orbit.still());
  await world.run();
  assert.deepEqual(dom.errors.map(String), []);
  assert.equal(closed, true);
  assert.equal(memPages.files.get("Plan.md"), "Work: [Ship release](obsidian://orbit?task=t1)\n");

  currentNote = "Private/Diary.md";
  const privEl = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(privEl);
  await pickerDraw!({ el: privEl, host: dom.host, signal: stopCtrl.signal, input: { path: "Private/Diary.md" }, title() {}, close() {}, pressed: () => undefined }, dev.orbit.stay(dev.orbit.me, stopCtrl.signal));
  await world.run();
  dom.flushFrames();
  assert.deepEqual(seenScopes, ["shared", "all"]);
  assert.ok(privEl.textContent?.includes("Private Canary Task"), "picker dialog on private note should include private items");

  assert.equal(pastings.length, 1);
  const pasting = pastings[0]!;
  const standalone: Pasted = { text: "obsidian://orbit?task=t1", path: "Plan.md", isAlone: true };
  assert.equal(pasting.instead?.(standalone), "[Ship release](obsidian://orbit?task=t1)");
  const offers = pasting.offers(standalone);
  assert.deepEqual(offers.map(o => o.id), ["embed.paste.link", "embed.paste.card", "embed.paste.block", "embed.paste.plain"]);
  let replaced = "";
  const at: PastedAt = { ...standalone, from: 0, to: 10, replace: next => { replaced = next; } };
  await offers.find(o => o.id === "embed.paste.card")!.onPress(at, { how: "key" } as never);
  assert.equal(replaced, '[Ship release](obsidian://orbit?task=t1 "card")');
  await offers.find(o => o.id === "embed.paste.block")!.onPress(at, { how: "key" } as never);
  checkBlock(replaced, "task:t1", "Ship release");
  await offers.find(o => o.id === "embed.paste.plain")!.onPress(at, { how: "key" } as never);
  assert.equal(replaced, "obsidian://orbit?task=t1");

  const inline: Pasted = { text: "obsidian://orbit?task=t1", path: "Plan.md", isAlone: false };
  assert.deepEqual(pasting.offers(inline).map(o => o.id), ["embed.paste.link", "embed.paste.plain"]);

  const privInShared: Pasted = { text: "obsidian://orbit?task=priv1", path: "Plan.md", isAlone: true };
  assert.equal(pasting.instead?.(privInShared), null, "pasting private item URL in shared note must not leak title");
  replaced = "";
  await pasting.offers(privInShared).find(o => o.id === "embed.paste.link")!.onPress({ ...privInShared, from: 0, to: 10, replace: next => { replaced = next; } }, { how: "key" } as never);
  assert.ok(!replaced.includes("Private Canary Task"), "link offer on shared note must never leak private title");

  const privInPrivate: Pasted = { text: "obsidian://orbit?task=priv1", path: "Private/Diary.md", isAlone: true };
  assert.equal(pasting.instead?.(privInPrivate), "[Private Canary Task](obsidian://orbit?task=priv1)");
});

test("embed.open-picker and embed.picker reject mismatched paths or missing carets on open and on selection", { tags: ["embed.insert"] }, async t => {
  const opened: { id: string; input: unknown }[] = [];
  const world = new World();
  const fakeSearch = contract({
    id: "fakecaret",
    name: { zh: "测试光标来源", en: "Fake caret source" },
    what: { zh: "测试", en: "Test" },
    gives: [
      give(itemSources, { id: "fakecaret.tasks", feature: "embed.insert", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check" } }),
      give(linkedKinds, { id: "fakecaret.task" as const, feature: "embed.link", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check", opens: (item: Key) => act(openHere, { path: item }, []) } }),
    ],
  });
  const fakeSearchMod: Module = {
    of: fakeSearch,
    load: async () => ({
      default: implement(fakeSearch, () => ({
        gives: {
          "fakecaret.tasks": {
            tables: [],
            entries: () => [{ item: "task:t1" as Key, title: "Ship release", state: { zh: "进行中", en: "In progress" } }],
            watch: () => () => {},
          },
          "fakecaret.task": {
            watch: (item: Key, _stay: unknown, show: (now: LinkedNow) => void) => {
              show(item === "task:t1"
                ? { is: "here", title: "Ship release", state: { words: { zh: "进行中", en: "In progress" }, mark: "in-progress" }, steps: [] }
                : { is: "unknown" });
              return () => {};
            },
          },
        },
      })),
    }),
  };

  const memPages = new MemoryPages();
  memPages.files.set("A.md", "Alpha: \n");
  memPages.files.set("B.md", "Beta: \n");
  let activePath: string | null = "A.md";
  const carets = new Map<string, number | null>([["A.md", 7], ["B.md", null]]);
  const dom = domHost();
  t.after(() => dom.dispose());

  let orbitRef!: Device["orbit"];
  const dev = new Device(world, [
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    fakeSearchMod,
  ], "ada");

  const origSetup = dev.setup.bind(dev);
  dev.setup = () => {
    const info = (path: string): FileInfo => ({ path, bytes: memPages.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...memPages.files.keys()].map(info),
      get: path => (memPages.files.has(path) ? info(path) : undefined),
      read: async path => memPages.files.get(path)!,
      bytes: async path => new TextEncoder().encode(memPages.files.get(path)!),
      write: async () => false,
      move: async () => false,
      trash: async () => {},
    };
    const fakeUi = {
      here: null,
      host: dom.host,
      note: {
        get value() { return activePath ? { path: activePath, selected: false } : null; },
        peek: () => (activePath ? { path: activePath, selected: false } : null),
      },
      notes: {
        caret: (p: string) => carets.get(p) ?? null,
        picked: () => null,
        text: async (p: string) => memPages.files.get(p) ?? null,
        show: async () => "shown" as const,
        cursor: () => null,
      },
      stay: (signal: AbortSignal) => orbitRef.stay(orbitRef.me, signal),
      open: async (what: { id: string }, input?: unknown) => { opened.push({ id: what.id, input }); },
      pasting: () => () => {},
    } as unknown as Screens;
    const base = origSetup();
    return { ...base, services: [...base.services!, offer(files, { for: () => vault }), offer(pages, memPages), offer(screens, { for: () => fakeUi })] };
  };

  await dev.open();
  orbitRef = dev.orbit;
  t.after(() => dev.close());
  await world.finish(dev.orbit.part("embed").start());
  await world.finish(dev.orbit.part("fakecaret").start());

  await assert.rejects(
    () => world.finish(dev.orbit.me.call(openPicker, { path: "B.md" })),
    (e: unknown) => e instanceof Refusal && e.code === "no-cursor",
  );
  assert.deepEqual(opened, []);
  assert.equal(memPages.files.get("B.md"), "Beta: \n");

  carets.set("A.md", null);
  await assert.rejects(
    () => world.finish(dev.orbit.me.call(openPicker, { path: "A.md" })),
    (e: unknown) => e instanceof Refusal && e.code === "no-cursor",
  );
  assert.deepEqual(opened, []);

  carets.set("A.md", 7);
  let pickerDraw: Draw | undefined;
  const stopDialogs = dev.orbit.me.items(dialogs, items => {
    pickerDraw = items.find(one => one.id === "embed.picker")?.code;
  });
  await world.run();
  stopDialogs();
  assert.ok(pickerDraw);

  const stopCtrl = new AbortController();
  t.after(() => stopCtrl.abort());
  let closed = false;
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  await pickerDraw!({ el, host: dom.host, signal: stopCtrl.signal, input: { path: "A.md" }, title() {}, close() { closed = true; }, pressed: () => undefined }, dev.orbit.stay(dev.orbit.me, stopCtrl.signal));
  await world.run();
  dom.flushFrames();

  activePath = "B.md";
  carets.set("B.md", 6);
  const opt1 = el.querySelector<HTMLElement>('[role="option"]');
  assert.ok(opt1);
  opt1.click();
  await world.finish(dev.orbit.still());
  await world.run();
  assert.equal(closed, false);
  assert.equal(memPages.files.get("A.md"), "Alpha: \n");
  assert.equal(memPages.files.get("B.md"), "Beta: \n");
  assert.ok(dom.errors.length > 0);
  dom.errors.length = 0;

  activePath = "A.md";
  carets.set("A.md", null);
  const el2 = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el2);
  let closed2 = false;
  carets.set("A.md", 7);
  await pickerDraw!({ el: el2, host: dom.host, signal: stopCtrl.signal, input: { path: "A.md" }, title() {}, close() { closed2 = true; }, pressed: () => undefined }, dev.orbit.stay(dev.orbit.me, stopCtrl.signal));
  await world.run();
  dom.flushFrames();
  carets.set("A.md", null);
  const opt2 = el2.querySelector<HTMLElement>('[role="option"]');
  assert.ok(opt2);
  opt2.click();
  await world.finish(dev.orbit.still());
  await world.run();
  assert.equal(closed2, false);
  assert.equal(memPages.files.get("A.md"), "Alpha: \n");
  assert.ok(dom.errors.length > 0);
  dom.errors.length = 0;

  carets.set("A.md", 7);
  const el3 = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el3);
  let closed3 = false;
  await pickerDraw!({ el: el3, host: dom.host, signal: stopCtrl.signal, input: { path: "A.md" }, title() {}, close() { closed3 = true; }, pressed: () => undefined }, dev.orbit.stay(dev.orbit.me, stopCtrl.signal));
  await world.run();
  dom.flushFrames();
  const opt3 = el3.querySelector<HTMLElement>('[role="option"]');
  assert.ok(opt3);
  opt3.click();
  await world.finish(dev.orbit.still());
  await world.run();
  assert.equal(closed3, true);
  assert.equal(memPages.files.get("A.md"), "Alpha: [Ship release](obsidian://orbit?task=t1)\n");
});

test("embed.update-titles and embed.stale-title never write or suggest private item titles in shared notes", { tags: ["embed.titles"] }, async t => {
  const world = new World();
  const snapshots: Stay[] = [];
  const events: string[] = [];
  const fakePriv = contract({
    id: "fakeprivtitle",
    name: { zh: "测试私密标题", en: "Fake private titles" },
    what: { zh: "测试", en: "Test" },
    gives: [
      give(kinds, { id: "fakeprivtitle.decision-block", feature: "embed.block", data: decisionBlockKind.data }),
      give(detailItems, { id: "fakeprivtitle.decision", feature: "detail.item", data: decisionItem }),
      give(linkedKinds, { id: "fakeprivtitle.task" as const, feature: "embed.link", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check", opens: (item: Key) => act(openHere, { path: item }, []) } }),
      give(detailItems, {
        id: "fakeprivtitle.review",
        feature: "detail.item",
        data: {
          kind: "review",
          name: { zh: "审阅", en: "Review" },
          icon: "eye",
          fields: { title: { name: { zh: "标题", en: "Title" }, type: { kind: "text" } as never, in: "title" } },
          sentences: [{ words: { zh: "{state}", en: "{state}" } }],
          parts: {},
        },
      }),
    ],
  });
  const fakePrivMod: Module = {
    of: fakePriv,
    load: async () => ({
      default: implement(fakePriv, () => ({
        gives: {
          "fakeprivtitle.decision-block": decisionKindCode,
          "fakeprivtitle.decision": {
            watch: (_item: Key, stay: Stay) => {
              snapshots.push(stay);
              let active = true;
              void Promise.all([Promise.resolve()]).then(() => {
                if (active) events.push("late refresh");
              });
              return () => { active = false; events.push("stopped"); };
            },
            parts: {},
            choices: () => [],
            nameOf: () => "",
          },
          "fakeprivtitle.task": {
            watch: (item: Key, stay: { readPrivate(): boolean }, show: (now: LinkedNow) => void) => {
              if (item === "task:t1") show({ is: "here", title: "Ship release", state: { words: { zh: "进行中", en: "In progress" }, mark: "in-progress" }, steps: [] });
              else if (item === "task:priv1" && stay.readPrivate()) show({ is: "here", title: "Private Canary Task", state: { words: { zh: "私密", en: "Private" }, mark: "in-progress" }, steps: [] });
              else show({ is: "unknown" });
              return () => {};
            },
          },
          "fakeprivtitle.review": {
            isPrivate: (item: Key) => item === "review:priv2",
            now: (item: Key) => item === "review:priv2"
              ? {
                  fate: "here" as const,
                  private: true as const,
                  item: { key: item, title: "Secret Review Title", revision: "r1" as never },
                  values: {},
                  texts: {},
                  path: [],
                  state: { words: { zh: "进行中", en: "Open" }, mark: "in-progress" as const },
                  lines: [],
                  steps: [],
                  mayNot: [],
                  open: [],
                }
              : { fate: "unknown" as const },
            watch: (_item: Key, _stay: unknown, show: (now: { fate: "unknown" }) => void) => { show({ fate: "unknown" }); return () => {}; },
            parts: {},
            choices: () => [],
            nameOf: () => "",
          },
        },
      })),
    }),
  };

  const memPages = new MemoryPages();
  const sharedBefore = "[Old shared](obsidian://orbit?task=t1) and [task:priv1](obsidian://orbit?task=priv1) and [review:priv2](obsidian://orbit?review=priv2)\n";
  const privBefore = "[Old shared](obsidian://orbit?task=t1) and [task:priv1](obsidian://orbit?task=priv1)\n";
  memPages.files.set("Plan.md", sharedBefore);
  memPages.files.set("Private/Diary.md", privBefore);

  const dev = new Device(world, [
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    fakePrivMod,
  ], "ada");

  const origSetup = dev.setup.bind(dev);
  dev.setup = () => {
    const info = (path: string): FileInfo => ({ path, bytes: memPages.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...memPages.files.keys()].map(info),
      get: path => (memPages.files.has(path) ? info(path) : undefined),
      read: async path => memPages.files.get(path)!,
      bytes: async path => new TextEncoder().encode(memPages.files.get(path)!),
      write: async () => false,
      move: async () => false,
      trash: async () => {},
    };
    const base = origSetup();
    return { ...base, services: [...base.services!, offer(files, { for: () => vault }), offer(pages, memPages)] };
  };

  await dev.open();
  t.after(() => dev.close());
  await world.finish(dev.orbit.part("embed").start());
  await world.finish(dev.orbit.part("fakeprivtitle").start());

  let rule: NoteRulesCode | undefined;
  const stopRules = dev.orbit.me.items(lintRules, items => {
    rule = items.find(one => one.id === "embed.rules")?.code;
  });
  await world.run();
  stopRules();
  assert.ok(rule);

  const paper = { path: "Paper.md", text: "```orbit\ndecision: Paper stock\nid: decision:d1\n```" };
  const ownEye: Eye = Object.create(dev.orbit.me, { may: { value: undefined }, call: { value: undefined } });
  await world.finish(Promise.resolve(rule.check(paper, ownEye)));
  assert.equal(snapshots[0]!.readPrivate(), false);
  assert.equal(snapshots[0]!.may(placeDecision).yes, false);
  assert.equal(snapshots[0]!.may(copyDecision).yes, false);
  assert.throws(() => snapshots[0]!.call(copyDecision, { decision: "decision:d1" }), { code: "read-only" });
  const authorized: Eye = Object.create(dev.orbit.me, {
    may: { value: function (this: Eye, operation: typeof copyDecision) {
      return { yes: this === authorized && operation === copyDecision };
    } },
  });
  await world.finish(Promise.resolve(rule.check(paper, authorized)));
  assert.equal(snapshots[1]!.may(placeDecision).yes, false);
  assert.equal(snapshots[1]!.may(copyDecision).yes, true);
  assert.deepEqual(events, ["late refresh", "stopped", "late refresh", "stopped"]);
  const sharedFindings = await rule!.check({ path: "Plan.md", text: sharedBefore }, dev.orbit.me);
  assert.equal(sharedFindings.length, 1);
  assert.ok(!JSON.stringify(sharedFindings).includes("Private Canary Task"));
  assert.ok(!JSON.stringify(sharedFindings).includes("Secret Review Title"));

  const nullPathFindings = await rule!.check({ path: null, text: sharedBefore }, dev.orbit.me);
  assert.equal(nullPathFindings.length, 1);
  assert.ok(!JSON.stringify(nullPathFindings).includes("Private Canary Task"));

  const { out: sharedUpdated } = await world.finish(dev.orbit.me.call(updateTitles, { file: "Plan.md" }));
  assert.equal(sharedUpdated.changed, 1);
  const sharedAfter = memPages.files.get("Plan.md")!;
  assert.ok(sharedAfter.includes("[Ship release](obsidian://orbit?task=t1)"));
  assert.ok(sharedAfter.includes("[task:priv1](obsidian://orbit?task=priv1)"));
  assert.ok(sharedAfter.includes("[review:priv2](obsidian://orbit?review=priv2)"));
  assert.ok(!sharedAfter.includes("Private Canary Task"));
  assert.ok(!sharedAfter.includes("Secret Review Title"));

  const privFindings = await rule!.check({ path: "Private/Diary.md", text: privBefore }, dev.orbit.me);
  assert.equal(privFindings.length, 2);
  assert.ok(JSON.stringify(privFindings).includes("Private Canary Task"));

  const { out: privUpdated } = await world.finish(dev.orbit.me.call(updateTitles, { file: "Private/Diary.md" }));
  assert.equal(privUpdated.changed, 2);
  assert.ok(memPages.files.get("Private/Diary.md")!.includes("[Private Canary Task](obsidian://orbit?task=priv1)"));
});

test("embed.picker rechecks scope and invalidates stale private rows when a note turns shared while open", { tags: ["embed.insert"] }, async t => {
  const world = new World();
  let notePrivacy: "private" | "shared" = "private";
  const watchers = new Set<() => void>();
  const fakeRegContract = contract({
    id: "fakereg",
    name: { zh: "测试登记", en: "Fake register" },
    what: { zh: "测试", en: "Test" },
    gives: [
      give(fileRegister, { id: "fakereg.register", feature: "document.move-tracking", data: {} }),
      give(itemSources, { id: "fakereg.tasks", feature: "embed.insert", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check" } }),
      give(linkedKinds, { id: "fakereg.task" as const, feature: "embed.link", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check", opens: (item: Key) => act(openHere, { path: item }, []) } }),
    ],
  });
  const fakeRegMod: Module = {
    of: fakeRegContract,
    load: async () => ({
      default: implement(fakeRegContract, () => {
        const reg: FileRegister = {
          privacy: (path, eye) => {
            if (path === "Switch.md") return notePrivacy === "private" && !eye.readPrivate() ? "unknown" : notePrivacy;
            return "shared";
          },
          keyOf: () => undefined,
          about: key => ({ is: "unknown", key }),
          canonical: key => key,
          keysOf: () => [],
          same: (a, b) => a === b,
          watch: listener => {
            watchers.add(listener);
            return () => { watchers.delete(listener); };
          },
        };
        return {
          gives: {
            "fakereg.register": reg,
            "fakereg.tasks": {
              tables: [],
              entries: (eye, scope) => {
                const shared = [{ item: "task:t1" as Key, title: "Ship release", state: { zh: "进行中", en: "In progress" } }];
                return scope === "all" && eye.readPrivate()
                  ? [...shared, { item: "task:priv1" as Key, title: "Private Canary Task", state: { zh: "私密", en: "Private" } }]
                  : shared;
              },
              watch: () => () => {},
            },
            "fakereg.task": {
              watch: (item: Key, stay: { readPrivate(): boolean }, show: (now: LinkedNow) => void) => {
                if (item === "task:t1") show({ is: "here", title: "Ship release", state: { words: { zh: "进行中", en: "In progress" }, mark: "in-progress" }, steps: [] });
                else if (item === "task:priv1" && stay.readPrivate()) show({ is: "here", title: "Private Canary Task", state: { words: { zh: "私密", en: "Private" }, mark: "in-progress" }, steps: [] });
                else show({ is: "unknown" });
                return () => {};
              },
            },
          },
        };
      }),
    }),
  };

  const memPages = new MemoryPages();
  memPages.files.set("Switch.md", "Note: \n");
  const dom = domHost();
  t.after(() => dom.dispose());

  let orbitRef!: Device["orbit"];
  const dev = new Device(world, [
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    fakeRegMod,
  ], "ada");

  const origSetup = dev.setup.bind(dev);
  dev.setup = () => {
    const info = (path: string): FileInfo => ({ path, bytes: memPages.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...memPages.files.keys()].map(info),
      get: path => (memPages.files.has(path) ? info(path) : undefined),
      read: async path => memPages.files.get(path)!,
      bytes: async path => new TextEncoder().encode(memPages.files.get(path)!),
      write: async () => false,
      move: async () => false,
      trash: async () => {},
    };
    const fakeUi = {
      here: null,
      host: dom.host,
      note: { value: { path: "Switch.md", selected: false }, peek: () => ({ path: "Switch.md", selected: false }) },
      notes: {
        caret: (p: string) => (p === "Switch.md" ? 6 : null),
        picked: () => null,
        text: async (p: string) => memPages.files.get(p) ?? null,
        show: async () => "shown" as const,
        cursor: () => null,
      },
      stay: (signal: AbortSignal) => orbitRef.stay(orbitRef.me, signal),
      open: async () => {},
      pasting: () => () => {},
    } as unknown as Screens;
    const base = origSetup();
    return { ...base, services: [...base.services!, offer(files, { for: () => vault }), offer(pages, memPages), offer(screens, { for: () => fakeUi })] };
  };

  await dev.open();
  orbitRef = dev.orbit;
  t.after(() => dev.close());
  await world.finish(dev.orbit.part("embed").start());
  await world.finish(dev.orbit.part("fakereg").start());

  let pickerDraw: Draw | undefined;
  const stopDialogs = dev.orbit.me.items(dialogs, items => {
    pickerDraw = items.find(one => one.id === "embed.picker")?.code;
  });
  await world.run();
  stopDialogs();
  assert.ok(pickerDraw);

  const stopCtrl = new AbortController();
  t.after(() => stopCtrl.abort());
  let closed = false;
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  await pickerDraw!({ el, host: dom.host, signal: stopCtrl.signal, input: { path: "Switch.md" }, title() {}, close() { closed = true; }, pressed: () => undefined }, dev.orbit.stay(dev.orbit.me, stopCtrl.signal));
  await world.run();
  dom.flushFrames();
  assert.ok(el.textContent?.includes("Private Canary Task"));

  notePrivacy = "shared";
  const privOption = [...el.querySelectorAll<HTMLElement>('[role="option"]')].find(node => node.textContent?.includes("Private Canary Task"));
  assert.ok(privOption);
  privOption.click();
  await world.finish(dev.orbit.still());
  await world.run();
  dom.flushFrames();

  assert.equal(closed, false);
  assert.equal(memPages.files.get("Switch.md"), "Note: \n");
  assert.ok(!memPages.files.get("Switch.md")!.includes("Private Canary Task"));
  assert.ok(!memPages.files.get("Switch.md")!.includes("task:priv1"));
  assert.ok(!el.textContent?.includes("Private Canary Task"));
  assert.ok(dom.errors.length > 0);
  dom.errors.length = 0;

  notePrivacy = "private";
  for (const w of watchers) w();
  await world.run();
  dom.flushFrames();
  const elWatch = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(elWatch);
  await pickerDraw!({ el: elWatch, host: dom.host, signal: stopCtrl.signal, input: { path: "Switch.md" }, title() {}, close() {}, pressed: () => undefined }, dev.orbit.stay(dev.orbit.me, stopCtrl.signal));
  await world.run();
  dom.flushFrames();
  assert.ok(elWatch.textContent?.includes("Private Canary Task"));

  notePrivacy = "shared";
  for (const w of watchers) w();
  await world.run();
  dom.flushFrames();
  assert.ok(!elWatch.textContent?.includes("Private Canary Task"));
  assert.ok(elWatch.textContent?.includes("Ship release"));
});

test("embed.get labels a decision created a moment ago by its question, not by its key", { tags: ["embed.read", "embed.link"] }, async t => {
  const world = new ActiveWorld(41), dev = new Device(world, allModules);
  const orbit = await dev.open(), { me } = orbit;
  t.after(() => dev.close());
  await world.finish(orbit.part("decision").start());
  await world.finish(orbit.part("embed").start());
  await world.finish(orbit.still());
  const question = "Which paper for the cover?";
  const created = await world.finish(me.call(createDecision, { question, options: [{ words: "Linen" }, { words: "Cotton" }] }, { press: orbit.press() }));
  const item = created.out.decisions[0]!;
  const { out } = await world.finish(me.call(getLink, { item, as: "link" }));
  assert.equal(out.title, question);
  assert.equal(out.markdown, writeItemMarkdown(item, question));
});

test("the line of an item in a note names a person and writes a day out, never as an ID, and follows the names", { tags: ["embed.link", "embed.read"] }, async () => {
  const line = { words: { zh: "{day}起等待 {person} 验收。", en: "Waiting for {person} to accept from {day}." }, with: { person: { person: "gh-bob" }, day: { day: "2031-01-07" } } };
  const now = {
    fate: "here", item: { key: "decision:d1", title: "Cover", revision: "r1" }, values: {}, texts: {}, path: [], lines: [line],
    state: { words: { zh: "待验收", en: "In review" }, mark: "in-review" }, steps: [], mayNot: [], open: [],
  } as unknown as ItemNow;
  const code = { watch: (_item: Key, _stay: Stay, show: (now: ItemNow) => void) => { show(now); return () => {}; }, parts: {}, choices: () => [], nameOf: () => "" };
  const byline = (name: string) => ({ byline: () => ({ you: false, name, person: "gh-bob", agent: null, sure: "known" }) });
  const identity: ((items: readonly unknown[]) => void)[] = [];
  let changed = () => {};
  const context = {
    signal: new AbortController().signal, me: "gh-ada", device: "d1", workspace: { kind: "team", name: "" },
    say: (words: { en: string }) => words.en, nameOf: (key: string) => key, defer: () => {},
    hear: (signal: unknown, heard: () => void) => { if (signal === identityChanged) changed = heard; },
    items(point: unknown, show: (items: readonly unknown[]) => void) {
      if (point === identityReads) identity.push(show);
      show(point === detailItems ? [{ data: decisionItem, code }] : []);
      return () => {};
    },
  } as unknown as Context;
  const known = new KnownItems(context), item = "decision:d1" as Key, says: (string | null)[] = [];
  known.watch(item, context as unknown as Stay, seen => says.push(known.describe(item, seen).says));
  await new Promise(done => setImmediate(done));
  assert.deepEqual(says, ["Waiting for Somebody not known yet to accept from Tue, Jan 7, 2031."]);
  for (const show of identity) show([{ code: byline("Bob Lee") }]);
  assert.equal(says.at(-1), "Waiting for Bob Lee to accept from Tue, Jan 7, 2031.");
  for (const show of identity) show([{ code: byline("Robert Lee") }]);
  says.length = 0;
  changed();
  assert.deepEqual(says, ["Waiting for Robert Lee to accept from Tue, Jan 7, 2031."]);
});

test("embed.get settles an unanswered item watch to unknown within a bound and stops it", { tags: ["embed.read"] }, async t => {
  const world = new ActiveWorld(43);
  let watches = 0, stops = 0;
  const fake = contract({
    id: "fakestuck",
    name: { zh: "测试等待", en: "Fake waiting items" },
    what: { zh: "测试", en: "Test" },
    gives: [give(detailItems, { id: "fakestuck.decision", feature: "detail.item", data: decisionItem })],
  });
  const fakeMod: Module = {
    of: fake,
    load: async () => ({
      default: implement(fake, () => ({
        gives: {
          "fakestuck.decision": {
            watch: () => { watches++; return () => { stops++; }; },
            parts: {}, choices: () => [], nameOf: () => "",
          },
        },
      })),
    }),
  };
  const dev = new Device(world, [
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    fakeMod,
  ], "ada");
  const orbit = await dev.open(), { me } = orbit;
  t.after(() => dev.close());
  await world.finish(orbit.part("embed").start());
  await world.finish(orbit.part("fakestuck").start());
  await world.finish(orbit.still());
  const item = "decision:stuck" as Key, before = world.now;
  const { out } = await world.finish(me.call(getLink, { item, as: "link" }));
  assert.equal(out.is, "unknown");
  assert.equal(out.markdown, writeItemMarkdown(item, item));
  assert.deepEqual([watches, stops], [1, 1]);
  assert.ok(world.now - before >= 150 && world.now - before <= 1000, `waited ${world.now - before} ms`);
});

test("embed.get keeps a private item returned by an asynchronous watch out of shared notes", { tags: ["embed.titles"] }, async t => {
  const world = new ActiveWorld(44);
  const secret = "Private question";
  const fake = contract({
    id: "fakeprivateasync",
    name: { zh: "测试私密", en: "Fake private items" },
    what: { zh: "测试", en: "Test" },
    gives: [give(detailItems, { id: "fakeprivateasync.decision", feature: "detail.item", data: decisionItem })],
  });
  const privateNow = (item: Key): ItemNow => ({
    fate: "here", private: true, item: { key: item, title: secret, revision: "r1" as never },
    values: {}, texts: {}, path: [], state: { words: { zh: "开放", en: "Open" }, mark: "todo" }, lines: [], steps: [], mayNot: [], open: [],
  });
  const fakeMod: Module = {
    of: fake,
    load: async () => ({
      default: implement(fake, () => ({
        gives: {
          "fakeprivateasync.decision": {
            watch: (item: Key, _stay: Stay, show: (now: ItemNow) => void) => {
              let active = true;
              void Promise.resolve().then(() => Promise.resolve()).then(() => { if (active) show(privateNow(item)); });
              return () => { active = false; };
            },
            parts: {}, choices: () => [], nameOf: () => "",
          },
        },
      })),
    }),
  };
  const dev = new Device(world, [
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: embedModule, load: () => import("../../../src/modules/embed/index.ts") },
    { of: componentModule, load: () => import("../../../src/modules/component/index.ts") },
    fakeMod,
  ], "ada");
  const orbit = await dev.open(), { me } = orbit;
  t.after(() => dev.close());
  await world.finish(orbit.part("embed").start());
  await world.finish(orbit.part("fakeprivateasync").start());
  await world.finish(orbit.still());
  let rule: NoteRulesCode | undefined;
  const stop = me.items(lintRules, items => { rule = items.find(one => one.id === "embed.rules")?.code; });
  await world.finish(orbit.still());
  stop();
  assert.ok(rule);
  const findings = await rule.check({ path: "Plan.md", text: "See [decision:priv](obsidian://orbit?decision=priv)." }, me);
  assert.deepEqual(findings, []);
  assert.ok(!JSON.stringify(findings).includes(secret));
});
