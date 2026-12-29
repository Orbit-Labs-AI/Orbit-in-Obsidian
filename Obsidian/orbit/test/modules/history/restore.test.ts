import assert from "node:assert/strict";
import { test } from "node:test";
import { undo } from "@codemirror/commands";
import { StateEffect } from "@codemirror/state";
import { docmodelModule, getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import {
  getVersion, historyModule, listVersions, noteVersions, restoreVersion,
  type NoteSource, type NoteVersions, type SourceId, type VersionText,
} from "../../../src/contracts/history.ts";
import {
  agentEntry, contract, files, filesChanged, implement, offer, pages, Refusal,
  type AgentEntry, type Context, type FileChange, type FileInfo, type Files, type Module, type Operation, type Setup,
} from "../../../src/kernel/index.ts";
import { textVersionOf } from "../../../src/modules/history/texts.ts";
import { personOnlyKeptSource } from "../../../src/platform/history/kept.ts";
import { createSignalBridge } from "../../../src/platform/services/index.ts";
import { noteLayer } from "../../../src/ui/note-layer/index.ts";
import { MemoryPages as EnginePages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

interface FakeVersion {
  readonly id: string;
  readonly path: string;
  readonly at?: string;
  readonly result: VersionText;
}

function makeSource(
  id: SourceId,
  versions: readonly FakeVersion[],
  beforeRead?: () => Promise<void> | void,
): NoteSource {
  return {
    id,
    async list(_path, ask) {
      const slice = versions.slice(0, ask.most);
      return {
        state: slice.length ? "ready" : "empty",
        versions: slice.map(v => ({
          id: v.id,
          at: v.at ?? "2026-12-29T09:00:00.000Z",
          path: v.path,
          by: null,
          message: null,
          isNew: false,
        })),
        next: null,
        mark: slice[0]?.id ?? null,
      };
    },
    async read(requested) {
      await beforeRead?.();
      const out = new Map<string, VersionText>();
      for (const req of requested) {
        const hit = versions.find(v => v.id === req.id && v.path === req.path);
        out.set(req.id, hit ? hit.result : { is: "gone" });
      }
      return out;
    },
  };
}

const agentHolder = contract({
  id: "agent",
  name: { en: "Agent", zh: "智能体" },
  what: { en: "Agent holder", zh: "智能体容器" },
  uses: [agentEntry],
});

async function startRestore(options: {
  readonly files: Readonly<Record<string, string>>;
  readonly sources: readonly NoteSource[];
  readonly agentSources?: readonly NoteSource[];
  readonly protection?: ConstructorParameters<typeof EnginePages>[0]["protection"];
  readonly beforeProcess?: (path: string) => void | Promise<void>;
}) {
  const world = new World();
  const bridge = createSignalBridge();
  let engine!: EnginePages;
  let agentCtx: Context | undefined;

  const mods: Module[] = [
    bridge.module,
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: historyModule, load: () => import("../../../src/modules/history/index.ts") },
    { of: agentHolder, load: async () => ({ default: implement(agentHolder, ctx => { agentCtx = ctx; return {}; }) }) },
  ];

  const personView: NoteVersions = { sources: options.sources };
  const agentView: NoteVersions = { sources: options.agentSources ?? options.sources };

  class RestoreDevice extends Device {
    override setup(): Setup {
      engine = new EnginePages({
        clock: this.clock,
        restMs: 10,
        ...(options.protection ? { protection: options.protection } : {}),
      });
      if (options.beforeProcess) engine.beforeProcess = options.beforeProcess;
      for (const [path, body] of Object.entries(options.files)) engine.seed(path, body);

      const vault: Files = {
        all: () => [...engine.files.entries()].map(([path, raw]): FileInfo => ({ path, bytes: raw.length, changed: 1, folder: false })),
        get: path => {
          const raw = engine.files.get(path);
          return raw === undefined ? undefined : { path, bytes: raw.length, changed: 1, folder: false };
        },
        read: async path => {
          const raw = engine.files.get(path);
          if (raw === undefined) throw new Error("ENOENT");
          return raw;
        },
        bytes: async path => new TextEncoder().encode(engine.files.get(path) ?? ""),
        write: async (path, seen, text) => {
          if (seen !== null || engine.files.has(path)) return false;
          engine.files.set(path, text);
          return true;
        },
        move: async () => false,
        trash: async () => {},
      };

      const base = super.setup();
      return {
        ...base,
        services: [
          ...base.services!,
          offer(files, { for: () => vault }),
          offer(pages, engine.service),
          offer(noteVersions, { for: ({ by }) => (by.agent ? agentView : personView) }),
        ],
      };
    }
  }

  const device = new RestoreDevice(world, mods, "ada");
  await device.open();
  for (const mod of mods) await world.finish(device.orbit.part(mod.of.id).start());
  await world.run();

  const openPane = (path: string, windowId: string) => {
    const pane = engine.openPane(path, windowId);
    pane.state = pane.state.update({ effects: StateEffect.appendConfig.of(noteLayer) }).state;
    return pane;
  };

  const emitFilesNow = (change: FileChange) => {
    bridge.emit(filesChanged, change);
  };
  const emitFiles = async (change: FileChange) => {
    bridge.emit(filesChanged, change);
    await world.run();
  };

  const entry: AgentEntry = agentCtx!.use(agentEntry);
  const openAgent = (allowed: readonly Operation<any, any>[]) => {
    const stop = new AbortController();
    const speaker = entry.open({
      from: device.orbit.me,
      agent: { id: "alphaino" },
      signal: stop.signal,
      bounds: asked => (allowed.includes(asked.operation)
        ? { yes: true }
        : { yes: false, code: "not-allowed", says: { en: asked.operation.id, zh: asked.operation.id } }),
    });
    return { stop, speaker };
  };

  return {
    world,
    device,
    engine,
    openPane,
    emitFiles,
    emitFilesNow,
    openAgent,
    close: () => device.close(),
  };
}

test("restore uses this note’s historical path when another note shares its Git commit", { tags: ["history.restore", "history.note-timeline"] }, async t => {
  const id = "git:both";
  const path = "Now.md";
  const old = "Former.md";
  const other = "Other.md";
  const files = { [path]: "current", [other]: "other current", "Unlisted.md": "unlisted current" };
  const git = makeSource("git", [
    { id, path: old, result: { is: "text", text: "correct" } },
    { id, path: other, result: { is: "text", text: "unrelated" } },
    { id, path: "Unlisted.md", result: { is: "text", text: "not in this note’s history" } },
  ]);
  const source: NoteSource = {
    ...git,
    async list(asked, ask, signal) {
      const page = await git.list(asked, ask, signal);
      return { ...page, versions: page.versions.filter(row => row.path === (asked === path ? old : asked === other ? other : null)) };
    },
  };
  const h = await startRestore({ files, sources: [source] });
  t.after(() => h.close());
  const me = h.device.orbit.me;
  for (const note of [path, other]) await h.world.finish(me.call(listVersions, { path: note }));
  await h.world.finish(me.call(restoreVersion, { path, version: id, since: textVersionOf("current") }));
  assert.equal(h.engine.files.get(path), "correct");
  assert.equal(h.engine.files.get(other), "other current");
  await assert.rejects(h.world.finish(me.call(getVersion, { path: "Unlisted.md", version: id })),
    (error: unknown) => error instanceof Refusal && error.code === "gone");
});

test("whole-note restore, duplicate-passage restore, and two open panes undo in one step", { tags: ["history.restore"] }, async t => {
  const path = "Projects/Delta.md";
  const current = "# Delta\n\nRepeat paragraph.\n\nMiddle.\n\nRepeat paragraph.\n";
  const earlier = "# Delta\n\nRepeat paragraph.\n\nMiddle.\n\nOriginal second.\n";

  const h = await startRestore({
    files: { [path]: current },
    sources: [makeSource("git", [{ id: "git:v1", path, result: { is: "text", text: earlier } }])],
  });
  t.after(() => h.close());

  const paneA = h.openPane(path, "w1");
  const paneB = h.openPane(path, "w2");

  const secondStart = current.lastIndexOf("Repeat paragraph.");
  const secondEnd = secondStart + "Repeat paragraph.".length;
  const oldStart = earlier.indexOf("Original second.");
  const oldEnd = oldStart + "Original second.".length;

  const passageRes = (await h.world.finish(h.device.orbit.me.call(restoreVersion, {
    path,
    version: "git:v1",
    since: textVersionOf(current),
    passage: {
      now: { from: secondStart, to: secondEnd },
      then: { from: oldStart, to: oldEnd },
    },
  }))).out;

  assert.equal(passageRes.version, textVersionOf(earlier));
  assert.equal(h.engine.readRaw(path), earlier);
  assert.equal(paneA.text, earlier);
  assert.equal(paneB.text, earlier);

  undo({ state: paneB.state, dispatch: tr => paneB.dispatch([tr]) });
  assert.equal(paneB.text, current);
  paneA.dispatch({ changes: { from: 0, to: paneA.text.length, insert: current } });
  await h.engine.engine.saveOpen(path);
  const afterUndo = (await h.world.finish(h.device.orbit.me.call(getBlocks, { file: path }))).out;
  assert.notEqual(afterUndo.version, textVersionOf(current));
  const wholeRes = (await h.world.finish(h.device.orbit.me.call(restoreVersion, {
    path,
    version: "git:v1",
    since: afterUndo.version,
  }))).out;
  assert.equal(wholeRes.version, textVersionOf(earlier) + "~2");
  assert.equal(h.engine.readRaw(path), earlier);
  assert.equal(paneA.text, earlier);
  assert.equal(paneB.text, earlier);
});

test("restore preserves CRLF and UTF-8 byte order mark", { tags: ["history.restore"] }, async t => {
  const path = "Projects/Win.md";
  const rawNow = "\uFEFF# Title\r\n\r\nNew body.\r\n\r\nFooter.\r\n";
  const oldLf = "# Title\n\nOld body.\n\nFooter.\n";
  const expectedRaw = "\uFEFF# Title\r\n\r\nOld body.\r\n\r\nFooter.\r\n";

  const h = await startRestore({
    files: { [path]: rawNow },
    sources: [makeSource("git", [{ id: "git:v1", path, result: { is: "text", text: oldLf } }])],
  });
  t.after(() => h.close());

  const res = (await h.world.finish(h.device.orbit.me.call(restoreVersion, {
    path,
    version: "git:v1",
    since: textVersionOf(rawNow),
  }))).out;

  assert.equal(res.version, textVersionOf(oldLf));
  assert.equal(h.engine.readRaw(path), expectedRaw);
});

test("restore refuses when a key is pressed, when note is renamed in between, or when old text exceeds 1 MB", { tags: ["history.restore"] }, async t => {
  const path = "Projects/Race.md";
  const renamed = "Projects/Moved.md";
  const before = "# Race\n\nBody one.\n";
  const edited = "# Race\n\nBody one!\n";
  const old = "# Race\n\nEarlier.\n";
  let onRead: (() => Promise<void> | void) | undefined;

  const h = await startRestore({
    files: { [path]: before },
    sources: [makeSource("git", [
      { id: "git:v1", path, result: { is: "text", text: old } },
      { id: "git:huge", path, result: { is: "too-large" } },
    ], () => onRead?.())],
  });
  t.after(() => h.close());

  const { file: key } = (await h.world.finish(h.device.orbit.me.call(ensureFile, { path }))).out;
  await h.world.finish(h.device.orbit.still());

  await assert.rejects(
    h.world.finish(h.device.orbit.me.call(restoreVersion, {
      path,
      version: "git:huge",
      since: textVersionOf(before),
    })),
    (err: unknown) => err instanceof Refusal && err.code === "too-large",
  );
  assert.equal(h.engine.readRaw(path), before);

  const pane = h.openPane(path, "w1");
  pane.type("!", before.indexOf("."), before.indexOf(".") + 1);
  await h.world.run(h.world.now + 50);
  await h.engine.engine.saveOpen(path);
  await assert.rejects(
    h.world.finish(h.device.orbit.me.call(restoreVersion, {
      path,
      version: "git:v1",
      since: textVersionOf(before),
    })),
    (err: unknown) => err instanceof Refusal && err.code === "changed",
  );
  assert.equal(h.engine.readRaw(path), edited);

  onRead = () => {
    h.engine.files.set(renamed, edited);
    h.engine.files.delete(path);
    h.emitFilesNow({ files: [], moved: [{ from: path, to: renamed, folder: false, origin: { is: "typed" } }] });
  };
  await assert.rejects(
    h.world.finish(h.device.orbit.me.call(restoreVersion, {
      path: key,
      version: "git:v1",
      since: textVersionOf(edited),
    })),
    (err: unknown) => err instanceof Refusal && (err.code === "changed" || err.code === "no-note"),
  );
  assert.equal(h.engine.readRaw(renamed), edited);
});

test("restore propagates excluded-folder guard sentence, kept-copy full refusal, and blocks unauthorized agents", { tags: ["history.restore"] }, async t => {
  const path = "Excluded/Locked.md";
  const current = "# Locked\n\nCurrent.\n";
  const old = "# Locked\n\nOld.\n";
  const guardSentence = { en: "This folder is excluded by Orbit guard.", zh: "这个文件夹已被 Orbit 保护规则排除。" };
  const fullSentence = { en: "No room left to keep a copy of the current note.", zh: "没有剩余空间保留当前笔记的副本。" };

  let blockMode: "excluded" | "full" | "none" = "excluded";
  const h = await startRestore({
    files: { [path]: current },
    sources: [
      makeSource("git", [{ id: "git:v1", path, result: { is: "text", text: old } }]),
      makeSource("kept", [{ id: "kept:k1", path, result: { is: "text", text: old } }]),
    ],
    agentSources: [
      makeSource("git", [{ id: "git:v1", path, result: { is: "text", text: old } }]),
      personOnlyKeptSource,
    ],
    protection: {
      check() {
        if (blockMode === "excluded") throw new Refusal("excluded", guardSentence);
      },
      excluded: () => blockMode === "excluded",
      async keep() {
        if (blockMode === "full") throw new Refusal("full", fullSentence);
      },
    },
    beforeProcess() {
      if (blockMode === "excluded") throw new Refusal("excluded", guardSentence);
      if (blockMode === "full") throw new Refusal("full", fullSentence);
    },
  });
  t.after(() => h.close());

  await assert.rejects(
    h.world.finish(h.device.orbit.me.call(restoreVersion, {
      path,
      version: "git:v1",
      since: textVersionOf(current),
    })),
    (err: unknown) => err instanceof Refusal && err.code === "excluded" && err.says.en === guardSentence.en,
  );
  assert.equal(h.engine.readRaw(path), current);

  blockMode = "full";
  await assert.rejects(
    h.world.finish(h.device.orbit.me.call(restoreVersion, {
      path,
      version: "git:v1",
      since: textVersionOf(current),
    })),
    (err: unknown) => err instanceof Refusal && err.code === "full" && err.says.en === fullSentence.en,
  );
  assert.equal(h.engine.readRaw(path), current);

  blockMode = "none";
  const deniedAgent = h.openAgent([getBlocks]);
  t.after(() => deniedAgent.stop.abort());
  await assert.rejects(
    h.world.finish(deniedAgent.speaker.call(restoreVersion, {
      path,
      version: "git:v1",
      since: textVersionOf(current),
    })),
    (err: unknown) => err instanceof Refusal && err.code === "not-allowed",
  );
  assert.equal(h.engine.readRaw(path), current);

  const allowedAgent = h.openAgent([getBlocks, patchNote, restoreVersion]);
  t.after(() => allowedAgent.stop.abort());
  await assert.rejects(
    h.world.finish(allowedAgent.speaker.call(restoreVersion, {
      path,
      version: "kept:k1",
      since: textVersionOf(current),
    })),
    (err: unknown) => err instanceof Refusal && err.code === "ask-first",
  );
  const dry = await h.world.finish(allowedAgent.speaker.call(restoreVersion, {
    path,
    version: "kept:k1",
    since: textVersionOf(current),
  }, { dry: true, key: "agent-kept-check" }));
  assert.ok(dry.plan?.seal);
  const press = h.device.orbit.press(dry.plan.seal);
  await assert.rejects(
    h.world.finish(allowedAgent.speaker.call(restoreVersion, {
      path,
      version: "kept:k1",
      since: textVersionOf(current),
    }, { key: "agent-kept-check", plan: dry.plan.seal, press })),
    (err: unknown) => err instanceof Refusal && err.code === "gone",
  );
  assert.equal(h.engine.readRaw(path), current);
});

test("restore waits up to 5 s for unsaved editor words to land on disk and refuses if still unsaved", { tags: ["history.restore"] }, async t => {
  const path = "Projects/Draft.md";
  const diskBefore = "# Draft\n\nOn disk.\n";
  const editorUnsaved = "# Draft\n\nTyped in editor.\n";
  const old = "# Draft\n\nEarlier version.\n";

  const h1 = await startRestore({
    files: { [path]: diskBefore },
    sources: [makeSource("git", [{ id: "git:v1", path, result: { is: "text", text: old } }])],
  });
  t.after(() => h1.close());

  const pane1 = h1.openPane(path, "w1");
  pane1.replace(0, pane1.text.length, editorUnsaved, true);

  const waiting1 = h1.device.orbit.me.call(restoreVersion, {
    path,
    version: "git:v1",
    since: textVersionOf(editorUnsaved),
  });
  await h1.world.run(h1.world.now + 1_500);
  assert.equal(h1.engine.readRaw(path), diskBefore);

  h1.engine.seed(path, editorUnsaved);
  await h1.emitFiles({ files: [{ path, is: "changed", origin: { is: "typed" } }], moved: [] });
  const done = (await h1.world.finish(waiting1)).out;
  assert.equal(done.version, textVersionOf(old));
  assert.equal(h1.engine.readRaw(path), old);

  const h2 = await startRestore({
    files: { [path]: diskBefore },
    sources: [makeSource("git", [{ id: "git:v1", path, result: { is: "text", text: old } }])],
  });
  t.after(() => h2.close());

  const pane2 = h2.openPane(path, "w1");
  pane2.replace(0, pane2.text.length, editorUnsaved, true);

  const waiting2 = h2.device.orbit.me.call(restoreVersion, {
    path,
    version: "git:v1",
    since: textVersionOf(editorUnsaved),
  });
  await assert.rejects(
    h2.world.finish(waiting2),
    (err: unknown) => err instanceof Refusal && err.code === "changed",
  );
  assert.equal(h2.engine.readRaw(path), diskBefore);
  assert.equal(pane2.text, editorUnsaved);
});
