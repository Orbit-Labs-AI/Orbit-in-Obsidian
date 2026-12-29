import assert from "node:assert/strict";
import { test } from "node:test";
import { versionHistory, type VersionsNeed } from "../../../src/contracts/anchor.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile, registerChanged } from "../../../src/contracts/document.ts";
import {
  getAuthors, getVersion, getVersions, historyModule, historyView, keepLook, listVersions, looks, noteVersions, openHistory, sourceSays,
  type LineAuthor, type NoteSource, type NoteVersions, type SourceId, type SourceList, type SourceState, type VersionInfo, type VersionText,
} from "../../../src/contracts/history.ts";
import { syncChanged } from "../../../src/contracts/sync.ts";
import {
  agentEntry, contract, files, filesChanged, implement, offer, pages, Refusal,
  type AgentEntry, type Context, type FileChange, type FileInfo, type Files, type Module, type Setup,
} from "../../../src/kernel/index.ts";
import { TextCache, textVersionOf } from "../../../src/modules/history/texts.ts";
import { createSignalBridge } from "../../../src/platform/services/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Pages } from "../../ui/shell/pages.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Device, World } from "../../kit/world/world.ts";

interface FakeEntry {
  readonly id: string;
  readonly at: string;
  readonly path: string;
  readonly note?: string;
  readonly by?: VersionInfo["by"];
  readonly message?: string | null;
  readonly text?: string;
  readonly rawResult?: VersionText;
  readonly arrivedAfter?: string;
}

function fakeSource(
  id: SourceId,
  options: {
    readonly state?: SourceState;
    readonly entries?: readonly FakeEntry[];
    readonly failList?: boolean;
    readonly failRead?: boolean;
    readonly authors?: (lines: ReadonlyMap<string, readonly number[]>) => ReadonlyMap<string, readonly LineAuthor[]>;
    readonly onRead?: (versions: readonly { readonly id: string; readonly path: string }[]) => void;
    readonly onAuthors?: (lines: ReadonlyMap<string, readonly number[]>) => void;
  } = {},
): NoteSource {
  const state = options.state ?? "ready";
  const entries = options.entries ?? [];
  return {
    id,
    async list(path, ask) {
      if (options.failList) throw new Error("source down");
      if (state !== "ready" && state !== "partial") {
        return { state, versions: [], next: null, mark: null };
      }
      const matching = entries.filter(entry => (entry.note ?? entry.path) === path);
      const skip = ask.after ? Number(ask.after) : 0;
      const slice = matching.slice(skip, skip + ask.most);
      const next = skip + slice.length < matching.length ? String(skip + slice.length) : null;
      const mark = matching[0]?.id ?? null;
      return {
        state: slice.length === 0 && skip === 0 ? "empty" : state,
        versions: slice.map(entry => ({
          id: entry.id,
          at: entry.at,
          path: entry.path,
          by: entry.by ?? null,
          message: entry.message ?? null,
          isNew: ask.since !== null && entry.arrivedAfter === ask.since,
        })),
        next,
        mark,
      };
    },
    async read(versions) {
      options.onRead?.(versions);
      if (options.failRead) throw new Error("read failed");
      const out = new Map<string, VersionText>();
      for (const req of versions) {
        const hit = entries.find(entry => entry.id === req.id && entry.path === req.path);
        if (!hit) {
          out.set(req.id, { is: "gone" });
        } else if (hit.rawResult) {
          out.set(req.id, hit.rawResult);
        } else if (hit.text !== undefined) {
          out.set(req.id, { is: "text", text: hit.text });
        } else {
          out.set(req.id, { is: "deleted" });
        }
      }
      return out;
    },
    ...(options.authors ? {
      async authors(lines: ReadonlyMap<string, readonly number[]>) {
        options.onAuthors?.(lines);
        return options.authors!(lines);
      },
    } : {}),
  };
}

const agentHolder = contract({
  id: "agent",
  name: { en: "Agent", zh: "智能体" },
  what: { en: "Agent holder", zh: "智能体容器" },
  uses: [agentEntry],
});

async function startHistory(options: {
  readonly sources: readonly NoteSource[];
  readonly agentSources?: readonly NoteSource[];
  readonly noteFiles?: Readonly<Record<string, string>>;
  readonly workspace?: Setup["workspace"];
  readonly onArrival?: (tell: () => void) => () => void;
}) {
  const world = new World();
  const bridge = createSignalBridge();
  const memPages = new MemoryPages();
  for (const [path, body] of Object.entries(options.noteFiles ?? {})) {
    memPages.files.set(path, body);
  }
  const opened: { readonly view: string; readonly input: unknown }[] = [];
  const fakeScreens = {
    here: { host: { life: { ended: true } } },
    notes: { text: async (path: string) => memPages.files.get(path) ?? null },
    async open(what: { readonly id: string }, input?: unknown) {
      opened.push({ view: what.id, input });
    },
  } as unknown as Screens;

  const personView: NoteVersions = options.onArrival
    ? { sources: options.sources, onArrival: options.onArrival }
    : { sources: options.sources };
  const agentView: NoteVersions = options.onArrival
    ? { sources: options.agentSources ?? options.sources, onArrival: options.onArrival }
    : { sources: options.agentSources ?? options.sources };

  let agentCtx: Context | undefined;
  const mods: Module[] = [
    bridge.module,
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: historyModule, load: () => import("../../../src/modules/history/index.ts") },
    { of: agentHolder, load: async () => ({ default: implement(agentHolder, ctx => { agentCtx = ctx; return {}; }) }) },
  ];

  const vault: Files = {
    all: () => [...memPages.files.entries()].map(([path, text]): FileInfo => ({ path, bytes: text.length, changed: 1, folder: false })),
    get: path => {
      const text = memPages.files.get(path);
      return text === undefined ? undefined : { path, bytes: text.length, changed: 1, folder: false };
    },
    read: async path => {
      const text = memPages.files.get(path);
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    bytes: async path => new TextEncoder().encode(memPages.files.get(path) ?? ""),
    write: async (path, _seen, text) => { memPages.files.set(path, text); return true; },
    move: async (from, to) => {
      const body = memPages.files.get(from);
      if (body === undefined) return false;
      memPages.files.delete(from);
      memPages.files.set(to, body);
      return true;
    },
    trash: async path => { memPages.files.delete(path); },
  };

  class HistoryDevice extends Device {
    override setup(): Setup {
      const base = super.setup();
      return {
        ...base,
        workspace: options.workspace ?? { kind: "solo", name: "" },
        services: [
          ...base.services!,
          offer(files, { for: () => vault }),
          offer(pages, memPages),
          offer(screens, fakeScreens),
          offer(noteVersions, { for: ({ by }) => (by.agent ? agentView : personView) }),
        ],
      };
    }
  }

  const device = new HistoryDevice(world, mods, "ada");
  await device.open();
  for (const mod of mods) await world.finish(device.orbit.part(mod.of.id).start());
  await world.run();

  let provider: VersionsNeed | undefined;
  const stopProvider = device.orbit.me.items(versionHistory, items => {
    provider = items[0]?.code;
  });
  await world.run();

  const entry: AgentEntry = agentCtx!.use(agentEntry);
  const openAgent = (shared: boolean) => {
    const stop = new AbortController();
    const speaker = entry.open({
      from: device.orbit.me,
      agent: { id: "alphaino" },
      signal: stop.signal,
      bounds: () => ({ yes: true }),
      ...(shared ? { answer: { at: "comment:shared" } } : {}),
    });
    return { stop, speaker };
  };

  const emitFiles = async (change: FileChange) => {
    bridge.emit(filesChanged, change);
    await world.run();
  };
  const emitSync = async () => {
    bridge.emit(syncChanged, null);
    await world.run();
  };
  const emitRegister = async () => {
    bridge.emit(registerChanged, { moved: [], keys: [] });
    await world.run();
  };

  const close = async () => {
    stopProvider();
    await device.close();
  };

  return {
    world,
    device,
    memPages,
    opened,
    provider: () => provider,
    openAgent,
    emitFiles,
    emitSync,
    emitRegister,
    close,
  };
}

test("open-history mounts the note timeline with the current note and restore control", { tags: ["history.note-timeline", "history.restore"] }, async t => {
  const path = "Projects/Notes/History.md";
  const git = fakeSource("git", {
    entries: [{ id: "git:shown", at: "2026-12-29T10:00:00.000Z", path, note: path, text: "Earlier" }],
  });
  const h = await startHistory({ sources: [git], noteFiles: { [path]: "Current" } });
  const ui = domHost();
  const orbit = h.device.orbit, pages = new Pages(orbit, ui.host);
  t.after(async () => { pages.end(); await h.close(); ui.dispose(); });
  await h.world.finish(orbit.me.call(openHistory, { path, version: "git:shown" }));
  assert.equal(h.opened[0]?.view, historyView.id);
  const el = ui.win.document.createElement("div");
  ui.win.document.body.appendChild(el);
  pages.open(el, historyModule, historyView, { input: h.opened[0]!.input });
  await h.world.run();
  ui.flushFrames();
  assert.equal(ui.errors.length, 0, String(ui.errors[0]));
  assert.match(el.textContent ?? "", /Earlier/);
  assert.match(el.textContent ?? "", /Restore this version/);
  assert.equal(el.querySelector(".orbit-page")?.hasAttribute("data-wide"), false);
  assert.equal(el.querySelector(".orbit-page-title")?.firstChild?.textContent, "History");
  assert.equal(el.querySelector(".orbit-page-beside")?.textContent, "Projects/Notes");
  assert.doesNotMatch(el.textContent ?? "", /Hide property-only/);
});

test("K-way merge across four sources pages cleanly with immutable cursors and bilingual source states", { tags: ["history.note-timeline"] }, async t => {
  const git = fakeSource("git", {
    entries: [
      { id: "git:c4", at: "2026-12-29T10:00:00.000Z", path: "Notes/Delta.md", by: { name: "Ada", email: "ada@orbit.test" }, message: "fourth", text: "v4" },
      { id: "git:c2", at: "2026-12-29T08:00:00.000Z", path: "Notes/Delta.md", by: { name: "Ada", email: "ada@orbit.test" }, message: "second", text: "v2" },
      { id: "git:c1", at: "2026-12-29T06:00:00.000Z", path: "Notes/Delta.md", by: { name: "Bo", email: "bo@orbit.test" }, message: "first", text: "v1" },
    ],
  });
  const sync = fakeSource("obsidian-sync", {
    entries: [
      { id: "obsidian-sync:3", at: "2026-12-29T09:00:00.000Z", path: "Notes/Delta.md", text: "v3" },
      { id: "obsidian-sync:1", at: "2026-12-29T07:00:00.000Z", path: "Notes/Delta.md", text: "v1b" },
    ],
  });
  const recovery = fakeSource("recovery", { failList: true });
  const kept = fakeSource("kept", { state: "person-only" });

  const h = await startHistory({
    sources: [git, sync, recovery, kept],
    noteFiles: { "Notes/Delta.md": "v4" },
  });
  t.after(() => h.close());

  const page1 = (await h.world.finish(h.device.orbit.me.call(listVersions, { path: "Notes/Delta.md", most: 3 }))).out;
  assert.deepEqual(page1.versions.map(v => v.id), ["git:c4", "obsidian-sync:3", "git:c2"]);
  assert.ok(page1.next);
  assert.deepEqual(page1.sources, [
    { source: "git", state: "ready", says: null },
    { source: "obsidian-sync", state: "ready", says: null },
    { source: "recovery", state: "unreadable", says: sourceSays.recovery.unreadable },
    { source: "kept", state: "person-only", says: sourceSays.kept["person-only"] },
  ]);

  const page2a = (await h.world.finish(h.device.orbit.me.call(listVersions, { path: "Notes/Delta.md", most: 3, after: page1.next }))).out;
  const page2b = (await h.world.finish(h.device.orbit.me.call(listVersions, { path: "Notes/Delta.md", most: 3, after: page1.next }))).out;
  assert.deepEqual(page2a.versions.map(v => v.id), ["obsidian-sync:1", "git:c1"]);
  assert.equal(page2a.next, null);
  assert.deepEqual(page2b.versions, page2a.versions);

  const onlyGit = (await h.world.finish(h.device.orbit.me.call(listVersions, { path: "Notes/Delta.md", from: ["git"], most: 10 }))).out;
  assert.deepEqual(onlyGit.versions.map(v => v.id), ["git:c4", "git:c2", "git:c1"]);
  assert.equal(onlyGit.sources.length, 1);
});

test("a partial Git source shows wording that allows a failed backup alongside a shallow clone", { tags: ["history.note-timeline"] }, async t => {
  const path = "Notes/Partial.md";
  const git = fakeSource("git", {
    state: "partial",
    entries: [{ id: "git:head", at: "2026-12-29T10:00:00.000Z", path, text: "current" }],
  });
  const h = await startHistory({ sources: [git], noteFiles: { [path]: "current" } });
  t.after(() => h.close());
  const page = (await h.world.finish(h.device.orbit.me.call(listVersions, { path }))).out;
  assert.deepEqual(page.versions.map(v => v.id), ["git:head"]);
  assert.deepEqual(page.sources, [{ source: "git", state: "partial", says: sourceSays.git.partial }]);
  assert.match(sourceSays.git.partial.zh, /只有 Git 的部分历史/);
  assert.match(sourceSays.git.partial.zh, /备份读取失败/);
  assert.match(sourceSays.git.partial.en, /Only part of Git’s history/);
  assert.match(sourceSays.git.partial.en, /backup couldn’t be read/);
});

test("pre-rename getVersion tracks historical path and TextCache enforces byte budget", { tags: ["history.note-timeline"] }, async t => {
  const seenReads: { readonly id: string; readonly path: string }[] = [];
  const git = fakeSource("git", {
    entries: [
      { id: "git:new", at: "2026-12-29T10:00:00.000Z", path: "Notes/Renamed.md", note: "Notes/Renamed.md", text: "Current body" },
      { id: "git:old", at: "2026-12-29T08:00:00.000Z", path: "Notes/Original.md", note: "Notes/Renamed.md", text: "Before rename" },
      { id: "git:huge", at: "2026-12-29T07:00:00.000Z", path: "Notes/Original.md", note: "Notes/Renamed.md", rawResult: { is: "too-large" } },
    ],
    onRead: batch => { seenReads.push(...batch); },
  });

  const h = await startHistory({
    sources: [git],
    noteFiles: { "Notes/Renamed.md": "Current body" },
  });
  t.after(() => h.close());

  const cold = (await h.world.finish(h.device.orbit.me.call(getVersion, { path: "Notes/Renamed.md", version: "git:old" }))).out;
  assert.equal(cold.text, "Before rename");
  assert.equal(cold.version, textVersionOf("Before rename"));
  assert.ok(seenReads.some(item => item.id === "git:old" && item.path === "Notes/Original.md"));

  const countBeforeCached = seenReads.length;
  const cached = (await h.world.finish(h.device.orbit.me.call(getVersion, { path: "Notes/Renamed.md", version: "git:old" }))).out;
  assert.equal(cached.text, "Before rename");
  assert.equal(seenReads.length, countBeforeCached);

  await assert.rejects(
    h.world.finish(h.device.orbit.me.call(getVersion, { path: "Notes/Renamed.md", version: "git:huge" })),
    (err: unknown) => err instanceof Refusal && err.code === "too-large",
  );
  await assert.rejects(
    h.world.finish(h.device.orbit.me.call(getVersion, { path: "Notes/Missing.md", version: "git:old" })),
    (err: unknown) => err instanceof Refusal && err.code === "no-note",
  );

  const bounded = new TextCache(100);
  bounded.set("git", "git:1", "A.md", "a".repeat(30));
  bounded.set("git", "git:2", "A.md", "b".repeat(30));
  assert.ok(bounded.bytes <= 100);
  assert.equal(bounded.get("git", "git:1", "A.md"), undefined);
  assert.equal(bounded.get("git", "git:2", "A.md")?.text, "b".repeat(30));
});

test("since-last-look marks survive rename via fileRegister and filesChanged without listVersions mutating looks", { tags: ["history.since-last-look"] }, async t => {
  const git = fakeSource("git", {
    entries: [
      { id: "git:late", at: "2026-12-28T09:00:00.000Z", path: "Notes/After.md", note: "Notes/After.md", text: "offline late", arrivedAfter: "git:seen" },
      { id: "git:seen", at: "2026-12-29T10:00:00.000Z", path: "Notes/Before.md", note: "Notes/After.md", text: "seen" },
      { id: "git:seen", at: "2026-12-29T10:00:00.000Z", path: "Notes/Before.md", note: "Notes/Before.md", text: "seen" },
      { id: "git:late", at: "2026-12-28T09:00:00.000Z", path: "Notes/UnregNew.md", note: "Notes/UnregNew.md", text: "offline late", arrivedAfter: "git:seen" },
    ],
  });

  const h = await startHistory({
    sources: [git],
    noteFiles: { "Notes/Before.md": "seen", "Notes/UnregOld.md": "seen" },
  });
  t.after(() => h.close());

  const { file } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: "Notes/Before.md" }))).out;
  await h.world.finish(h.device.orbit.still());

  await h.world.finish(h.device.orbit.me.call(listVersions, { path: "Notes/Before.md" }));
  assert.equal([...h.device.orbit.me.all(looks)].length, 0);

  await h.world.finish(h.device.orbit.me.call(keepLook, {
    path: "Notes/Before.md",
    marks: [{ source: "git", mark: "git:seen" }],
  }, { press: h.device.orbit.press() }));
  assert.ok(h.device.orbit.me.get(looks, file));

  h.memPages.files.set("Notes/After.md", h.memPages.files.get("Notes/Before.md")!);
  h.memPages.files.delete("Notes/Before.md");
  await h.emitFiles({ files: [], moved: [{ from: "Notes/Before.md", to: "Notes/After.md", folder: false, origin: { is: "typed" } }] });

  const afterRename = (await h.world.finish(h.device.orbit.me.call(listVersions, { path: "Notes/After.md" }))).out;
  const late = afterRename.versions.find(v => v.id === "git:late");
  const seen = afterRename.versions.find(v => v.id === "git:seen");
  assert.equal(late?.isNew, true);
  assert.equal(seen?.isNew, false);

  await h.world.finish(h.device.orbit.me.call(keepLook, {
    path: "Notes/UnregOld.md",
    marks: [{ source: "git", mark: "git:seen" }],
  }, { press: h.device.orbit.press() }));
  h.memPages.files.set("Notes/UnregNew.md", "seen");
  h.memPages.files.delete("Notes/UnregOld.md");
  await h.emitFiles({ files: [], moved: [{ from: "Notes/UnregOld.md", to: "Notes/UnregNew.md", folder: false, origin: { is: "typed" } }] });
  const unregAfter = (await h.world.finish(h.device.orbit.me.call(listVersions, { path: "Notes/UnregNew.md" }))).out;
  assert.equal(unregAfter.versions.find(v => v.id === "git:late")?.isNew, true);
});

test("get-versions and anchor.version-history share one batched read per source, thin evenly with both ends, and fire onArrival", { tags: ["history.note-timeline", "anchor.follow-versions"] }, async t => {
  const textsA = ["A0", "A1", "A2", "A3", "A4", "A5", "A6"];
  const textsB = ["B0", "B1"];
  let gitReads = 0;
  let syncReads = 0;
  let triggerSourceArrival: (() => void) | undefined;

  const git = fakeSource("git", {
    entries: [
      { id: "git:shared", at: "2026-12-29T05:00:00.000Z", path: "Notes/A.md", text: textsA[5]! },
      { id: "git:shared", at: "2026-12-29T05:00:00.000Z", path: "Notes/B.md", text: textsB[1]! },
      { id: "git:a4", at: "2026-12-29T04:00:00.000Z", path: "Notes/A.md", text: textsA[4]! },
      { id: "git:a2", at: "2026-12-29T02:00:00.000Z", path: "Notes/A.md", text: textsA[2]! },
      { id: "git:a0", at: "2026-12-29T00:00:00.000Z", path: "Notes/A.md", text: textsA[0]! },
      { id: "git:b0", at: "2026-12-29T00:00:00.000Z", path: "Notes/B.md", text: textsB[0]! },
    ],
    onRead: () => { gitReads++; },
  });
  const sync = fakeSource("obsidian-sync", {
    entries: [
      { id: "obsidian-sync:a3", at: "2026-12-29T03:00:00.000Z", path: "Notes/A.md", text: textsA[3]! },
      { id: "obsidian-sync:a1", at: "2026-12-29T01:00:00.000Z", path: "Notes/A.md", text: textsA[1]! },
    ],
    onRead: () => { syncReads++; },
  });

  const h = await startHistory({
    sources: [git, sync],
    noteFiles: { "Notes/A.md": textsA[6]!, "Notes/B.md": textsB[1]! },
    onArrival: tell => {
      triggerSourceArrival = tell;
      return () => { triggerSourceArrival = undefined; };
    },
  });
  t.after(() => h.close());

  const { file: keyA } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: "Notes/A.md" }))).out;
  const { file: keyB } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path: "Notes/B.md" }))).out;
  await h.world.finish(h.device.orbit.still());

  const { answers } = (await h.world.finish(h.device.orbit.me.call(getVersions, {
    requests: [
      { file: keyA, from: textVersionOf(textsA[0]!), to: textVersionOf(textsA[6]!), most: 4 },
      { file: "Notes/B.md", from: textVersionOf(textsB[0]!), to: textVersionOf(textsB[1]!), most: 4 },
    ],
  }))).out;

  assert.equal(syncReads, 1);
  assert.ok(gitReads <= 2);

  const ansA = answers[0]!;
  assert.equal(ansA.is, "versions");
  assert.equal(ansA.texts.length, 4);
  assert.equal(ansA.texts[0]!.text, "A0");
  assert.equal(ansA.texts[3]!.text, "A6");
  assert.equal(ansA.texts[0]!.more, true);
  assert.equal(ansA.texts[3]!.more, false);

  const ansB = answers[1]!;
  assert.equal(ansB.is, "versions");
  assert.deepEqual(ansB.texts.map(x => x.text), ["B0", "B1"]);

  const provider = h.provider();
  assert.ok(provider);
  const fromAnchor = await provider.getVersions(
    [{ file: keyB, from: textVersionOf(textsB[0]!), to: textVersionOf(textsB[1]!), most: 4 }],
    new AbortController().signal,
  );
  assert.equal(fromAnchor[0]!.is, "versions");
  assert.deepEqual(fromAnchor[0]!.texts.map(x => x.text), ["B0", "B1"]);

  let arrivals = 0;
  const off = provider.onArrival!(() => { arrivals++; });
  await h.emitFiles({ files: [{ path: "Notes/A.md", is: "changed", origin: { is: "other" } }], moved: [] });
  await h.emitSync();
  await h.emitRegister();
  triggerSourceArrival?.();
  assert.equal(arrivals, 4);
  off();
  await h.emitSync();
  assert.equal(arrivals, 4);
});

test("get-authors never guesses on stale version, answers no-source on mobile, and open-history handles person vs agent", { tags: ["history.git-source", "history.note-timeline"] }, async t => {
  const body = "Line one\nLine two\nLine three";
  let authorCalls = 0;
  const git = fakeSource("git", {
    entries: [{ id: "git:head", at: "2026-12-29T10:00:00.000Z", path: "Shared/Doc.md", text: body }],
    authors: lines => {
      const out = new Map<string, readonly LineAuthor[]>();
      for (const [path, nums] of lines) {
        out.set(path, nums.map(line => ({
          line,
          by: line <= 2 ? { name: "Ada", email: "ada@orbit.test" } : null,
          at: line <= 2 ? "2026-12-29T10:00:00.000Z" : null,
        })));
      }
      return out;
    },
    onAuthors: () => { authorCalls++; },
  });

  const h = await startHistory({
    sources: [git],
    noteFiles: { "Shared/Doc.md": body },
  });
  t.after(() => h.close());
  await h.world.finish(h.device.orbit.still());
  h.memPages.files.set("Private/Secret.md", "secret");

  const { answers } = (await h.world.finish(h.device.orbit.me.call(getAuthors, {
    requests: [
      { file: "Shared/Doc.md", version: textVersionOf(body), from: 1, to: 3 },
      { file: "Shared/Doc.md", version: textVersionOf("uncommitted"), from: 1, to: 2 },
    ],
  }))).out;
  assert.equal(authorCalls, 1);
  assert.equal(answers[0]!.is, "authors");
  assert.equal(answers[0]!.lines[0]!.by?.name, "Ada");
  assert.equal(answers[0]!.lines[2]!.by, null);
  assert.equal(answers[1]!.is, "not-here-yet");

  const personOpen = (await h.world.finish(h.device.orbit.me.call(openHistory, { path: "Shared/Doc.md", version: "git:head" }))).out;
  assert.equal(personOpen.shown, "here");
  assert.equal(h.opened.length, 1);

  const sharedAgent = h.openAgent(true);
  t.after(() => sharedAgent.stop.abort());
  const agentOpen = (await h.world.finish(sharedAgent.speaker.call(openHistory, { path: "Shared/Doc.md" }))).out;
  assert.equal(agentOpen.shown, "offered");
  assert.equal(h.opened.length, 1);

  await assert.rejects(
    h.world.finish(sharedAgent.speaker.call(listVersions, { path: "Private/Secret.md" })),
    (err: unknown) => err instanceof Refusal && err.code === "no-note",
  );

  const mobile = await startHistory({
    sources: [fakeSource("git", { state: "not-here" })],
    noteFiles: { "Shared/Doc.md": body },
  });
  t.after(() => mobile.close());
  const mobileAuthors = (await mobile.world.finish(mobile.device.orbit.me.call(getAuthors, {
    requests: [{ file: "Shared/Doc.md", version: textVersionOf(body), from: 1, to: 1 }],
  }))).out;
  assert.equal(mobileAuthors.answers[0]!.is, "no-source");
});
