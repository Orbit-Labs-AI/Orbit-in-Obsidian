import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { belowAnswer, BUILT_IN, drivers, requests } from "../../../src/contracts/agent.ts";
import { alphainoModule, getSources, readingOf, readings } from "../../../src/contracts/alphaino.ts";
import { anchorModule, anchors, type Anchors } from "../../../src/contracts/anchor.ts";
import { answers, drawsOnPrivate } from "../../../src/contracts/answer.ts";
import { commentModule, comments, createComment, deleteThread, replyTo, threads } from "../../../src/contracts/comment.ts";
import { checkSources, contextModule, privacy, type PrivacyClassifier, type Visibility } from "../../../src/contracts/context.ts";
import { detailModule, openItem } from "../../../src/contracts/detail.ts";
import { docmodelModule, getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { documentModule, ensureFile, registeredFiles, updateRegister, type FileKey } from "../../../src/contracts/document.ts";
import { editorModule, type FieldsService } from "../../../src/contracts/editor.ts";
import type { RequestKey } from "../../../src/contracts/mention.ts";
import { createProject, deleteProject, projectModule, projects, updateProject } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, taskModule, tasks, updateTask } from "../../../src/contracts/task.ts";
import {
  agentEntry, contract, digest, files, give, implement, key, offer, operation, Orbit, pages, shape, switchModule, writes,
  type AgentEntry, type FileInfo, type Files, type Guard, type Key, type Module, type Operation, type Options, type Screen, type Speaker, type Stay,
} from "../../../src/kernel/index.ts";
import { cite, linkFor, unmarked } from "../../../src/modules/alphaino/cite.ts";
import { placeLink } from "../../../src/contracts/mention.ts";
import { readLink } from "../../../src/contracts/links.ts";
import { fromLink } from "../../../src/shared/markdown/link.ts";
import { keepSources } from "../../../src/modules/alphaino/chats.ts";
import { summaryOf, type CheckedSource } from "../../../src/modules/alphaino/page/sources.ts";
import { blockAtOffset, noteTitleOf, privateNotice, usesOf } from "../../../src/modules/alphaino/page/use.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import type { Cursor, OpenNote, Picked } from "../../../src/ui/host.ts";
import { screens as screenService, state, type From, type Screens } from "../../../src/ui/index.ts";
import { createSurface } from "../../../src/ui/surface.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { MemoryPages } from "../docmodel/pages.ts";

const sourcesTags = { tags: ["alphaino.answer-sources", "context.freshness"] };

test("cite converts marks to links in English and Chinese while keeping code, formulas, HTML, comments, properties and escapes intact", sourcesTags, () => {
  const sources = [
    { n: 1, title: "Harbour [2025] Plan", address: "file:abc123/block1" },
    { n: 2, title: "潮汐表", address: "file:def456" },
    { n: 3, title: "Fix mooring", address: "task:t9" },
  ];
  const input = [
    "---",
    "note: ⟦1⟧",
    "---",
    "",
    "The fee rises at high tide ⟦1⟧ and the chart agrees⟦2⟧.",
    "中文说明在这里 ⟦2⟧，任务见 ⟦3⟧，未知标记 ⟦99⟧会消失。",
    "",
    "Inline code `val = ⟦1⟧` and math $x + ⟦2⟧ = y$ stay.",
    "",
    "$$",
    "a + ⟦1⟧ = b",
    "$$",
    "",
    "```ts",
    'const x = "⟦1⟧";',
    "```",
    "",
    "%% comment ⟦1⟧ %%",
    "<div>⟦2⟧</div>",
    "",
    String.raw`Escaped \⟦1⟧ stays, double escaped \\⟦1⟧ cites.`,
  ].join("\n");

  const result = cite(input, sources);
  assert.deepEqual(result.cited, [1, 2, 3]);
  assert.ok(result.words.includes("note: ⟦1⟧"), "YAML frontmatter stays intact");
  assert.ok(result.words.includes("The fee rises at high tide ([Harbour \\[2025\\] Plan](obsidian://orbit?block=file:abc123/block1&open=mention.place)) and the chart agrees ([潮汐表](obsidian://orbit?block=file:def456&open=mention.place))."));
  assert.ok(result.words.includes("中文说明在这里（[潮汐表](obsidian://orbit?block=file:def456&open=mention.place)），任务见（[Fix mooring](obsidian://orbit?task=task%3At9)），未知标记会消失。"));
  assert.ok(result.words.includes("Inline code `val = ⟦1⟧` and math $x + ⟦2⟧ = y$ stay."));
  assert.ok(result.words.includes("a + ⟦1⟧ = b"));
  assert.ok(result.words.includes('const x = "⟦1⟧";'));
  assert.ok(result.words.includes("%% comment ⟦1⟧ %%"));
  assert.ok(result.words.includes("<div>⟦2⟧</div>"));
  assert.ok(result.words.includes(String.raw`Escaped \⟦1⟧ stays, double escaped \\ ([Harbour \[2025\] Plan](obsidian://orbit?block=file:abc123/block1&open=mention.place)) cites.`));
  assert.equal(linkFor("https://example.com/a"), "https://example.com/a");
  const blockLink = linkFor("file:k1/b2");
  assert.deepEqual(readLink(placeLink, blockLink), { block: "file:k1/b2" });
  assert.equal(fromLink(blockLink, () => null)?.place, "file:k1/b2");
});

test("unmarked hides complete marks and holds back partial trailing marks while streaming", sourcesTags, () => {
  assert.equal(unmarked("Fee is 40 ⟦1⟧ crowns ⟦2⟧"), "Fee is 40 crowns");
  assert.equal(unmarked("Growing text ⟦"), "Growing text");
  assert.equal(unmarked("Growing text ⟦12"), "Growing text");
  assert.equal(unmarked("Growing text"), "Growing text");
});

test("summaryOf formats both languages accurately including the folded one-centre line", sourcesTags, () => {
  const mk = (n: number, address: string | null, state: CheckedSource["state"]): CheckedSource => ({
    n, cited: true, title: address ? `Note ${n}` : null, address, state,
  });
  assert.equal(summaryOf([]), null);
  assert.deepEqual(
    summaryOf([mk(1, "file:a", "same"), mk(2, "file:b", "changed"), mk(3, "file:c", "same"), mk(4, "file:d", "same")]),
    ["读了 4 篇笔记，其中 1 处已修改", "Read 4 notes, 1 has changed since"],
  );
  assert.deepEqual(
    summaryOf([mk(1, "file:a", "same")]),
    ["读了 1 篇笔记", "Read 1 note"],
  );
  assert.deepEqual(
    summaryOf([mk(1, "file:a", "gone"), mk(2, "task:t1", "same"), mk(3, null, "not-allowed")]),
    ["读了 3 处来源，其中 1 处已不在、1 处无法查看", "Read 3 sources, 1 is no longer there, 1 cannot be viewed now"],
  );
  assert.deepEqual(
    summaryOf([mk(1, "file:a", "same"), mk(2, "file:b", "same"), mk(3, null, "not-allowed")]),
    ["读了 3 处来源，其中 1 处无法查看", "Read 3 sources, 1 cannot be viewed now"],
  );
});

const stageRequest = operation({
  id: "agent.stage-below",
  feature: "agent.progress",
  name: { zh: "准备请求", en: "Stage a request" },
  what: { zh: "准备测试请求", en: "Stage a request for tests" },
  does: "write",
  silent: true,
  agent: "asks",
  input: shape({ request: key("request") }),
  writes: [writes(requests, { create: true })],
});

function vaultFiles(notes: MemoryPages): Files {
  const info = (path: string): FileInfo => ({ path, bytes: notes.files.get(path)!.length, changed: 1, folder: false });
  return {
    all: () => [...notes.files.keys()].map(info),
    get: path => notes.files.has(path) ? info(path)
      : [...notes.files.keys()].some(file => file.startsWith(path + "/")) ? { path, bytes: 0, changed: 1, folder: true } : undefined,
    read: async path => notes.files.get(path)!,
    bytes: async path => new TextEncoder().encode(notes.files.get(path)!),
    write: async (path, expected, content) => {
      if (expected === null && notes.files.has(path)) return false;
      notes.files.set(path, content);
      return true;
    },
    move: async () => false,
    trash: async path => { notes.files.delete(path); },
  };
}

interface EnvOptions {
  readonly workspace?: "solo" | "team";
  readonly classify?: (target: Key, path?: string) => Visibility;
  readonly guard?: Guard;
  readonly openNote?: OpenNote | null;
  readonly cursor?: () => Cursor | null;
  readonly picked?: () => Picked | null;
}

async function openEnv(t: TestContext, options: EnvOptions = {}) {
  const world = new World(42);
  const notes = new MemoryPages();
  const dom = domHost();
  t.after(() => dom.dispose());

  const shown: { path: string; span?: { from: number; to: number }; current?: ((text: string) => boolean) | undefined }[] = [];
  const openedItems: Key[] = [];
  const activeNote = state<OpenNote | null>(options.openNote ?? null);
  let anchorEngine: Anchors | undefined;
  let orbit!: Orbit;

  const ui: Screens = {
    host: dom.host,
    here: dom.ground,
    note: activeNote,
    notes: {
      picked: () => options.picked?.() ?? null,
      cursor: () => options.cursor?.() ?? null,
      text: async path => notes.panes(path)[0]?.state.doc.toString() ?? notes.files.get(path) ?? null,
      show: async (path, place, how) => {
        const span = place && ("from" in place ? place : place.span), current = typeof how === "function" ? how : how?.current;
        shown.push({ path, ...span && { span }, ...current && { current } });
      },
    },
    stay: signal => orbit.stay(orbit.me, signal),
    pressed: () => orbit.press(),
    open: async () => {},
    again() {},
    lines: () => [],
  };

  let entry!: AgentEntry;
  const agentStub = contract({
    id: "agent",
    uses: [agentEntry],
    collections: [requests, answers],
    operations: { stageRequest },
    points: [drivers, belowAnswer],
  });
  const extra: Module[] = [
    {
      of: agentStub,
      load: async () => ({
        default: implement(agentStub, context => {
          entry = context.use(agentEntry);
          return {
            operations: {
              stageRequest(tx, { request }) {
                if (!tx.get(requests, request)) {
                  tx.create(requests, { state: "working", run: "run:r1", on: [], digest: "", session: "here", until: "2099-01-01T00:00:00Z" }, { key: request });
                }
              },
            },
          };
        }),
      }),
    },
  ];
  if (options.classify) {
    const priv = contract({
      id: "test-privacy",
      gives: [give(privacy, { id: "test-privacy.c", feature: "context.privacy", data: {} })],
    });
    extra.push({
      of: priv,
      load: async () => ({
        default: implement(priv, () => ({
          gives: {
            "test-privacy.c": { classify: (k, p) => options.classify!(k, p) } satisfies PrivacyClassifier,
          },
        })),
      }),
    });
  }
  if (options.guard) {
    const guardContract = contract({ id: "test-guard", guards: true });
    extra.push({
      of: guardContract,
      load: async () => ({ default: implement(guardContract, () => ({ guard: options.guard! })) }),
    });
  }
  const detailStub = contract({ id: "detail", operations: { openItem } });
  extra.push({
    of: detailStub,
    load: async () => ({
      default: implement(detailStub, () => ({
        operations: {
          openItem({ item }) {
            openedItems.push(item);
            return { shown: "dialog" as const };
          },
        },
      })),
    }),
  });

  const modules: Module[] = [
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    {
      of: commentModule,
      load: async () => ({
        default: createCommentModule({
          privacy: () => "shared",
          anchors: () => anchorEngine,
        }),
      }),
    },
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: contextModule, load: () => import("../../../src/modules/context/index.ts") },
    { of: alphainoModule, load: () => import("../../../src/modules/alphaino/index.ts") },
    ...extra,
  ];
  class TestDevice extends Device {
    override host() {
      return { ...super.host(), privacy: { tell() {} } };
    }
    override setup() {
      const base = super.setup();
      return {
        ...base,
        workspace: { kind: options.workspace ?? "solo", name: options.workspace === "team" ? "Harbour" : "" },
        services: [
          ...base.services ?? [],
          offer(files, vaultFiles(notes)),
          offer(pages, notes),
          offer(screenService, ui),
        ],
      };
    }
  }
  const device = new TestDevice(world, modules, "ann");
  orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.caughtUp());
  for (const id of ["agent", "document", "docmodel", "anchor", "comment", "project", "task", "context", "alphaino"]) {
    await world.finish(orbit.part(id).start());
  }
  anchorEngine = await world.finish(new Promise<Anchors>(resolve => {
    let done = false;
    let stop: (() => void) | undefined;
    stop = orbit.me.items(anchors, ([item]) => {
      if (done || !item) return;
      done = true;
      stop?.();
      void item.load().then(resolve);
    });
    if (done) stop?.();
  }));
  const call = <I, O>(op: Operation<I, O, any>, input: I, opts?: Options) =>
    world.finish(orbit.me.call(op, input, opts));

  return { world, device, orbit, entry, notes, dom, ui, activeNote, shown, openedItems, call, anchorEngine };
}

test("a shared run sees neither private source details nor a difference between hidden and unknown sources", sourcesTags, async t => {
  const hidden = new Set<string>();
  let classified: string | undefined;
  const env = await openEnv(t, {
    classify: key => key === classified ? "private" : "shared",
    guard: {
      may: () => ({ yes: true }),
      sees: (by, _of, id) => !by.agent || !hidden.has(id),
    },
  });
  const path = "Notes/Harbour.md";
  const text = "The northern quay opens at dawn for twelve wooden boats every autumn.";
  env.notes.files.set(path, text);
  const { file } = (await env.call(ensureFile, { path })).out;
  const { version } = env.anchorEngine.see(file, text);
  const { thread, comment } = (await env.call(createComment, {
    on: { passages: [{ at: file, since: version, span: { from: 0, to: text.length } }] },
    text: "Check opening hour.",
  })).out;
  const anchor = env.orbit.me.get(threads, thread)!.anchors[0]!;
  const task = (await env.call(createTask, { title: "Paint pier" })).out.tasks[0]!;
  const { project } = (await env.call(createProject, { name: "Quay" })).out;
  const addresses = [file, anchor, task, project, thread, comment];
  const from = env.orbit.me;
  const run = { from, signal: from.signal, agent: { id: BUILT_IN }, bounds: () => ({ yes: true } as const) };
  const shared = env.entry.open(run);
  const personal = env.entry.open({ ...run, answer: { at: "own-chat" } });
  const check = async (as: Speaker, keys: string[]) => (await env.world.finish(as.call(checkSources, {
    sources: keys.map(address => ({ address, revision: "old" })),
  }))).out.sources;

  const visible = await check(personal, addresses);
  assert.deepEqual(visible.map(row => row.title), ["Harbour", "Harbour", "Paint pier", "Quay", "Thread", "Thread"]);
  assert.equal(env.entry.drew(personal), false);
  const denied = addresses.map(() => ({ title: null, state: "not-allowed" }));
  const absent = await check(shared, addresses.map(address => address.split(":")[0] + ":missing"));
  for (const key of addresses) hidden.add(key);
  const inaccessible = await check(shared, addresses);
  hidden.clear();

  const restricted = [];
  for (const [index, key] of addresses.entries()) {
    classified = key;
    restricted.push(...await check(shared, [key]));
    assert.deepEqual(await check(personal, [key]), [visible[index]]);
  }
  assert.deepEqual({ inaccessible, absent, restricted }, { inaccessible: denied, absent: denied, restricted: denied });
  assert.equal(env.entry.drew(personal), true);
  assert.equal(env.entry.drew(shared), false);
});

test("context.check-sources and alphaino.get-sources report same, changed, gone, not-here and not-allowed without leaking forbidden metadata", sourcesTags, async t => {
  const hidden = new Set<string>();
  const env = await openEnv(t, {
    classify: () => "shared",
    guard: {
      may: () => ({ yes: true }),
      sees: (by, _of, id) => !by.agent || !hidden.has(id),
    },
  });
  const noteA = "Notes/Harbour.md";
  const noteB = "Notes/Tide.md";
  const noteGone = "Notes/Old.md";
  const textA = "# Harbour\n\nFirst wooden pier paragraph stays untouched across every tide.\n\nSecond harbour mooring paragraph changes when the autumn ledger is updated.\n";
  env.notes.files.set(noteA, textA);
  env.notes.files.set(noteB, "# Tide\n\nHigh at noon.\n");
  env.notes.files.set(noteGone, "# Old\n\nSoon deleted.\n");

  const paneA = env.notes.open(noteA);
  const { file: fileA } = (await env.call(ensureFile, { path: noteA })).out as { file: FileKey };
  const { file: fileB } = (await env.call(ensureFile, { path: noteB })).out as { file: FileKey };
  const { file: fileGone } = (await env.call(ensureFile, { path: noteGone })).out as { file: FileKey };
  const { version: verA } = (await env.call(getBlocks, { file: fileA })).out as { version: string };
  const { version: verB } = (await env.call(getBlocks, { file: fileB })).out as { version: string };
  const { version: verGone } = (await env.call(getBlocks, { file: fileGone })).out as { version: string };

  const treeA = parse(textA);
  const placeFirst = placeOf(treeA, fileA, spotOf([treeA.roots[1]!]));
  const placeSecond = placeOf(treeA, fileA, spotOf([treeA.roots[2]!]));

  const taskKey = (await env.call(createTask, { title: "Paint pier" })).out.tasks[0]!;
  const { project: projectKey } = (await env.call(createProject, { name: "Quay" })).out as { project: Key<"project"> };
  const { thread: threadKey } = (await env.call(createComment, { on: { item: fileB }, text: "Check tide table." })).out as { thread: Key<"thread"> };

  const taskRev = digest(env.orbit.me.get(tasks, taskKey)!.$.revision);
  const projRev = digest(env.orbit.me.get(projects, projectKey)!.$.revision);
  const threadRow = env.orbit.me.get(threads, threadKey)!;
  const threadRev = digest(threadRow.$.revision);

  const initial = (await env.call(checkSources, {
    sources: [
      { address: fileA, revision: verA },
      { address: placeFirst, revision: verA },
      { address: placeSecond, revision: verA },
      { address: fileGone, revision: verGone },
      { address: taskKey, revision: taskRev },
      { address: projectKey, revision: projRev },
      { address: threadKey, revision: threadRev },
    ],
  })).out as { sources: readonly { title: string | null; state: string }[] };
  assert.deepEqual(initial.sources.map(s => s.state), ["same", "same", "same", "same", "same", "same", "same"]);
  assert.equal(initial.sources[0]!.title, "Harbour");
  assert.equal(initial.sources[4]!.title, "Paint pier");
  assert.equal(initial.sources[5]!.title, "Quay");

  const startSecond = paneA.text.indexOf("autumn ledger");
  paneA.type({ from: startSecond, to: startSecond + "autumn ledger".length, insert: "winter ledger" });
  env.notes.files.delete(noteGone);
  await env.call(updateRegister, { deleted: [noteGone] });
  await env.call(updateTask, { tasks: [taskKey], set: { title: "Paint pier blue" } }, { expect: env.orbit.me.get(tasks, taskKey)!.$.revision });
  await env.call(deleteProject, { project: projectKey }, { expect: env.orbit.me.get(projects, projectKey)!.$.revision });
  await env.call(replyTo, { thread: threadKey, text: "Updated with new tide." });

  const afterEdits = (await env.call(checkSources, {
    sources: [
      { address: fileA, revision: verA },
      { address: placeFirst, revision: verA },
      { address: placeSecond, revision: verA },
      { address: fileGone, revision: verGone },
      { address: taskKey, revision: taskRev },
      { address: projectKey, revision: projRev },
      { address: threadKey, revision: threadRev },
    ],
  })).out as { sources: readonly { title: string | null; state: string }[] };
  assert.deepEqual(
    afterEdits.sources,
    [
      { title: "Harbour", state: "changed" },
      { title: "Harbour", state: "same" },
      { title: "Harbour", state: "changed" },
      { title: "Old", state: "gone" },
      { title: "Paint pier blue", state: "changed" },
      { title: null, state: "gone" },
      { title: "Thread", state: "changed" },
    ],
  );

  const noteAway = "Notes/Away.md";
  const awayNotes = new MemoryPages();
  awayNotes.files.set(noteAway, "# Away\n\nArriving later.\n");
  class OtherDevice extends Device {
    override setup() {
      const base = super.setup();
      return { ...base, workspace: { kind: "solo" as const, name: "" }, services: [...base.services ?? [], offer(files, vaultFiles(awayNotes)), offer(pages, awayNotes)] };
    }
  }
  const other = new OtherDevice(env.world, [{ of: documentModule, load: () => import("../../../src/modules/document/index.ts") }], "ann");
  const otherOrbit = await other.open();
  t.after(() => other.close());
  await env.world.finish(otherOrbit.part("document").start());
  const { file: fileAway } = (await env.world.finish(otherOrbit.me.call(ensureFile, { path: noteAway }))).out;
  const hub = new Hub(env.world);
  for (const d of [other, env.device]) {
    await env.world.finish(hub.meet(d, "sync"));
    await env.world.finish(d.orbit.still());
  }
  const awayCheck = (await env.call(checkSources, { sources: [{ address: fileAway, revision: verB }] })).out as { sources: readonly { title: string | null; state: string }[] };
  assert.deepEqual(awayCheck.sources, [{ title: "Away", state: "not-here" }]);

  hidden.add(fileB);
  hidden.add(taskKey);
  const bot = env.orbit.as({ person: "ann", agent: { id: BUILT_IN } }, "agent");
  const botAway = await env.world.finish(bot.call(checkSources, { sources: [{ address: fileAway, revision: verB }] }));
  const botCheck = (await env.world.finish(bot.call(checkSources, {
    sources: [
      { address: fileB, revision: verB },
      { address: taskKey, revision: taskRev },
      { address: fileA, revision: verA },
    ],
  }))).out;
  assert.deepEqual(botCheck.sources, [
    { title: null, state: "not-allowed" },
    { title: null, state: "not-allowed" },
    { title: "Harbour", state: "changed" },
  ]);

  const request = "request:r1" as RequestKey;
  await env.call(stageRequest, { request });
  await env.world.finish(keepSources(env.orbit.me, {
    request,
    sources: [
      { n: 1, address: fileA, revision: verA, title: "Harbour", cited: true, private: true },
      { n: 2, address: fileB, revision: verB, title: "Tide", cited: true, private: false },
      { n: 3, address: fileGone, revision: verGone, title: "Old", cited: false, private: false },
    ],
    left: 1,
    earlier: 2,
  }));
  assert.ok(env.orbit.me.get(readings, readingOf(request)));

  const ownerSources = (await env.call(getSources, { request })).out as {
    sources: readonly { n: number; cited: boolean; title: string | null; address: string | null; state: string }[];
    left: number;
    earlier: number;
  };
  assert.deepEqual(ownerSources, {
    sources: [
      { n: 1, cited: true, title: "Harbour", address: fileA, state: "changed" },
      { n: 2, cited: true, title: "Tide", address: fileB, state: "same" },
      { n: 3, cited: false, title: "Old", address: fileGone, state: "gone" },
    ],
    left: 1,
    earlier: 2,
  });

  const botSources = (await env.world.finish(bot.call(getSources, { request }))).out;
  assert.deepEqual([botAway.out.sources[0], botSources.sources[0]], [
    { title: null, state: "not-allowed" },
    { n: 1, cited: true, title: null, address: null, state: "not-allowed" },
  ]);
  assert.deepEqual(botSources.sources[1], { n: 2, cited: true, title: null, address: null, state: "not-allowed" });

  const colleague = env.orbit.as({ person: "bob" }, "window");
  const colleagueSources = (await env.world.finish(colleague.call(getSources, { request }))).out;
  assert.deepEqual(colleagueSources, { sources: [], left: 0, earlier: 0 });
});

test("agent.below-answer renders one folded line, expands to links, hides forbidden details, and opens notes and items", sourcesTags, async t => {
  const hidden = new Set<string>();
  const env = await openEnv(t, {
    classify: () => "shared",
    guard: {
      may: () => ({ yes: true }),
      sees: (by, _of, id) => !by.agent || !hidden.has(id),
    },
  });
  const noteA = "Notes/Harbour.md";
  const noteB = "Notes/Secret.md";
  const textA = "# Harbour\n\nTwelve wooden fishing boats lie along the northern stone pier every autumn.\n";
  env.notes.files.set(noteA, textA);
  env.notes.files.set(noteB, "# Secret\n\nPrivate numbers.\n");
  const paneA = env.notes.open(noteA);
  const { file: fileA } = (await env.call(ensureFile, { path: noteA })).out as { file: FileKey };
  const { file: fileB } = (await env.call(ensureFile, { path: noteB })).out as { file: FileKey };
  const { version: verA } = (await env.call(getBlocks, { file: fileA })).out as { version: string };
  const { version: verB } = (await env.call(getBlocks, { file: fileB })).out as { version: string };
  const treeA = parse(textA);
  const placeA = placeOf(treeA, fileA, spotOf([treeA.roots[1]!]));
  const taskKey = (await env.call(createTask, { title: "Check mooring" })).out.tasks[0]!;
  const taskRev = digest(env.orbit.me.get(tasks, taskKey)!.$.revision);

  const request = "request:below1" as RequestKey;
  await env.call(stageRequest, { request });
  await env.world.finish(keepSources(env.orbit.me, {
    request,
    sources: [
      { n: 1, address: placeA, revision: verA, title: "Harbour", cited: true, private: false },
      { n: 2, address: fileB, revision: verB, title: "Secret", cited: true, private: false },
      { n: 3, address: taskKey, revision: taskRev, title: "Check mooring", cited: false, private: false },
    ],
    left: 0,
    earlier: 1,
  }));

  const pos = paneA.text.indexOf("Twelve");
  paneA.type({ from: pos, to: pos + 6, insert: "Fourteen" });
  hidden.add(fileB);

  const gift = await env.world.finish(new Promise<{ readonly draw: (screen: Screen, stay: Stay) => void }>(resolve => {
    let done = false;
    let stop: (() => void) | undefined;
    stop = env.orbit.me.items(belowAnswer, items => {
      const found = items.find(item => item.id === "alphaino.sources");
      if (done || !found) return;
      done = true;
      stop?.();
      void found.load().then(resolve);
    });
    if (done) stop?.();
  }));

  const el = env.dom.win.document.createElement("div");
  env.dom.win.document.body.append(el);
  const ac = new AbortController();
  t.after(() => ac.abort());
  const screen: Screen = {
    el,
    signal: ac.signal,
    input: { request },
    title() {},
    close() { ac.abort(); },
    pressed: () => env.orbit.press(),
    host: env.dom.host,
  };
  const botStay = env.orbit.stay(env.orbit.as({ person: "ann", agent: { id: BUILT_IN } }, "agent"), ac.signal);
  gift.draw(screen, botStay);
  await env.world.run();
  env.dom.flushFrames();

  const toggle = el.querySelector<HTMLButtonElement>("button[aria-expanded]");
  assert.ok(toggle, "renders Disclosure toggle");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.match(toggle.textContent ?? "", /Read 3 sources, 1 has changed since, 1 cannot be viewed now/);

  (env.dom.host.language as { value: "zh" | "en" }).value = "zh";
  await Promise.resolve();
  env.dom.flushFrames();
  assert.match(toggle.textContent ?? "", /读了 3 处来源，其中 1 处已修改、1 处无法查看/);

  (env.dom.host.language as { value: "zh" | "en" }).value = "en";
  toggle.click();
  await Promise.resolve();
  env.dom.flushFrames();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  const fullText = el.textContent ?? "";
  assert.match(fullText, /Harbour/);
  assert.match(fullText, /Changed since it was read/);
  assert.doesNotMatch(fullText, /·\s*Changed since it was read/);
  assert.match(fullText, /One source that you may not see now/);
  assert.doesNotMatch(fullText, /Secret/, "forbidden source title never appears in DOM");
  assert.doesNotMatch(fullText, new RegExp(fileB), "forbidden source address never appears in DOM");
  assert.match(fullText, /1 earlier entry was not given to the model/);

  const links = [...el.querySelectorAll<HTMLElement>('[role="link"]')];
  assert.equal(links.length, 2);
  links[0]!.click();
  links[1]!.click();
  await env.world.run();
  assert.equal(env.shown[0]?.path, noteA);
  assert.ok(env.shown[0]?.span, "jumps to the passage span in the note");
  assert.deepEqual(env.openedItems, [taskKey]);
});

test("usesOf inserts below the cursor paragraph with one undo step, posts as an anchored comment on a selection, creates a new note, and copies", { tags: ["alphaino.use-answer"] }, async t => {
  const notePath = "Notes/Harbour.md";
  const initialText = "# Harbour\n\nFirst paragraph here.\n\nSecond paragraph here.\n\nThird paragraph here.\n";
  let currentCursor: Cursor | null = null;
  let currentPicked: Picked | null = null;

  const env = await openEnv(t, {
    openNote: { path: notePath, selected: false },
    cursor: () => currentCursor,
    picked: () => currentPicked,
  });
  env.notes.files.set(notePath, initialText);
  const pane = env.notes.open(notePath);
  await env.call(ensureFile, { path: notePath });

  const cursorOffset = pane.text.indexOf("Second paragraph") + 5;
  currentCursor = { path: notePath, text: pane.text, offset: cursorOffset };

  const copied: string[] = [];
  (env.dom.win as unknown as { navigator: unknown }).navigator = {
    clipboard: { writeText: async (text: string) => { copied.push(text); } },
  };

  const ac = new AbortController();
  t.after(() => ac.abort());
  const box = env.dom.win.document.createElement("div");
  env.dom.win.document.body.append(box);
  const screen: Screen = { el: box, signal: ac.signal, input: {}, title() {}, close() { ac.abort(); }, pressed: () => env.orbit.press(), host: env.dom.host };
  const stay = env.orbit.stay(env.orbit.me, ac.signal);
  const surface = createSurface(screen, stay, env.dom.ground, env.dom.life);
  const around = {
    surface,
    screens: env.ui,
    fields: {} as FieldsService,
    box: state(null),
    passages: { mark: () => () => {} },
  };
  const from: From = { at: box, life: env.dom.life, ground: env.dom.ground, event: new env.dom.win.Event("click") };
  const answer = { turn: "turn:a1" as Key<"turn">, request: null, words: "## Harbour summary\n\nTwelve boats pay fees." };

  const actions = usesOf(around, answer);
  assert.deepEqual(actions.map(a => a.id), ["insert", "copy", "comment", "new-note"]);

  await env.world.finish(Promise.resolve(actions[0]!.onPress(from)));
  const afterInsert = pane.text;
  const idxSecond = afterInsert.indexOf("Second paragraph here.");
  const idxAnswer = afterInsert.indexOf("## Harbour summary");
  const idxThird = afterInsert.indexOf("Third paragraph here.");
  assert.ok(idxSecond < idxAnswer && idxAnswer < idxThird, `inserted between paragraph 2 and 3:\n${afterInsert}`);

  pane.undo();
  assert.equal(pane.text, initialText);

  await env.world.finish(Promise.resolve(actions[1]!.onPress(from)));
  assert.deepEqual(copied, [answer.words]);

  const selStart = pane.text.indexOf("First paragraph");
  const selEnd = selStart + "First paragraph".length;
  currentPicked = { path: notePath, text: pane.text, spans: [{ from: selStart, to: selEnd }] };
  env.activeNote.value = { path: notePath, selected: true };
  await env.world.finish(Promise.resolve(actions[2]!.onPress(from)));
  const allThreads = [...env.orbit.me.all(threads)];
  const allComments = [...env.orbit.me.all(comments)];
  assert.equal(allThreads.length, 1);
  assert.equal(allThreads[0]!.anchors.length, 1, "comment is anchored to the selection");
  assert.equal(allComments[0]!.said.text, answer.words);

  await env.world.finish(Promise.resolve(actions[3]!.onPress(from)));
  assert.equal(env.notes.files.get("Notes/Harbour summary.md"), answer.words);
  assert.equal(env.shown.at(-1)?.path, "Notes/Harbour summary.md");

  await env.world.finish(Promise.resolve(actions[3]!.onPress(from)));
  assert.equal(env.notes.files.get("Notes/Harbour summary 2.md"), answer.words);
});

test("usesOf shows drawsOnPrivate confirmation in a team workspace before writing to a shared place, and skips it for private destinations or solo workspaces", { tags: ["alphaino.use-answer"] }, async t => {
  const sharedPath = "Notes/Shared.md";
  const privatePath = "Private/Diary.md";
  const body = "# Shared\n\nLine one.\n";
  let currentCursor: Cursor | null = { path: sharedPath, text: body, offset: body.indexOf("Line") };

  const env = await openEnv(t, {
    workspace: "team",
    classify: () => "shared",
    openNote: { path: sharedPath, selected: false },
    cursor: () => currentCursor,
  });
  env.notes.files.set(sharedPath, body);
  env.notes.files.set(privatePath, "# Diary\n\nOwn note.\n");
  const pane = env.notes.open(sharedPath);

  const request = "request:priv1" as RequestKey;
  await env.call(stageRequest, { request });
  await env.world.finish(keepSources(env.orbit.me, {
    request,
    sources: [{ n: 1, address: "file:secret1", revision: "rev1", title: "Diary", cited: true, private: true }],
    left: 0,
    earlier: 0,
  }));

  const ac = new AbortController();
  t.after(() => ac.abort());
  const box = env.dom.win.document.createElement("div");
  env.dom.win.document.body.append(box);
  const screen: Screen = { el: box, signal: ac.signal, input: {}, title() {}, close() { ac.abort(); }, pressed: () => env.orbit.press(), host: env.dom.host };
  const stay = env.orbit.stay(env.orbit.me, ac.signal);

  assert.deepEqual(privateNotice(stay, request, sharedPath), [drawsOnPrivate.zh, drawsOnPrivate.en]);
  assert.equal(privateNotice(stay, request, privatePath), null, "private target needs no warning");

  const surface = createSurface(screen, stay, env.dom.ground, env.dom.life);
  const around = { surface, screens: env.ui, fields: {} as FieldsService, box: state(null), passages: { mark: () => () => {} } };
  const from: From = { at: box, life: env.dom.life, ground: env.dom.ground, event: new env.dom.win.Event("click") };
  const actions = usesOf(around, { turn: "turn:p1" as Key<"turn">, request, words: "Based on diary." });

  actions[0]!.onPress(from);
  env.dom.flushFrames();
  assert.equal(pane.text, body, "nothing written before confirming");
  const dialog = env.dom.win.document.querySelector('[role="alertdialog"]');
  assert.ok(dialog, "Confirm dialog opens for private source in team workspace");
  assert.match(dialog.textContent ?? "", new RegExp(drawsOnPrivate.en.replace(/[.*+?^$()|[\]\\]/g, "\\$&")));

  const buttons = [...dialog.querySelectorAll<HTMLButtonElement>("button")];
  const confirmButton = buttons.find(btn => btn.textContent?.includes("Put into the note"));
  assert.ok(confirmButton);
  confirmButton.click();
  await env.world.run();
  assert.match(pane.text, /Based on diary./);
});

test("blockAtOffset handles tables, lists and reading mode, and noteTitleOf strips markdown and illegal filename characters", { tags: ["alphaino.use-answer"] }, () => {
  const md = "# Title\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nAfter table.";
  const tableOffset = md.indexOf("| 1 |");
  const at = blockAtOffset(md, tableOffset);
  assert.ok(at && at.startsWith("/"), `table cell resolves to enclosing table place: ${at}`);
  assert.equal(blockAtOffset(md, null), null);
  assert.equal(noteTitleOf("## **Plan**: a/b?c*d...", "Fallback"), "Plan a b c d");
  assert.equal(noteTitleOf("CON", "Fallback"), "Fallback");
  assert.equal(noteTitleOf("   ", "Fallback"), "Fallback");
});

test("context.check-sources classifies moved notes by live path and reports ambiguous anchors as changed rather than gone", sourcesTags, async t => {
  const env = await openEnv(t, {
    classify: (_key, path) => (path?.startsWith("Private/") ? "private" : "shared"),
  });
  const sharedPath = "Notes/Moved.md";
  const privatePath = "Private/Secret.md";
  const body = "# Moved\n\nTwelve boats rest along the northern stone pier every autumn.\n";
  env.notes.files.set(sharedPath, body);
  const { file: movedFile } = (await env.call(ensureFile, { path: sharedPath })).out as { file: FileKey };
  const { version: movedVer } = (await env.call(getBlocks, { file: movedFile })).out as { version: string };

  env.notes.files.delete(sharedPath);
  env.notes.files.set(privatePath, body);
  await env.call(updateRegister, { privateMoves: [{ file: movedFile, to: privatePath }] });

  const colleague = env.orbit.as({ person: "bob" }, "window");
  const colleagueCheck = (await env.world.finish(colleague.call(checkSources, {
    sources: [{ address: movedFile, revision: movedVer }],
  }))).out;
  assert.deepEqual(colleagueCheck.sources, [{ title: null, state: "not-allowed" }]);

  const ownerCheck = (await env.call(checkSources, {
    sources: [{ address: movedFile, revision: movedVer }],
  })).out as { sources: readonly { title: string | null; state: string }[] };
  assert.deepEqual(ownerCheck.sources, [{ title: "Secret", state: "same" }]);

  const noteAnchor = "Notes/Anchor.md";
  const anchorText = "# Pier\n\nThe northern quay opens at dawn for twelve wooden boats every autumn.\n\nClosing line.\n";
  env.notes.files.set(noteAnchor, anchorText);
  const anchorPane = env.notes.open(noteAnchor);
  const { file: anchorFile } = (await env.call(ensureFile, { path: noteAnchor })).out as { file: FileKey };
  const start = anchorText.indexOf("The northern quay");
  const end = anchorText.indexOf("\n\nClosing");
  const { version: anchorVer } = env.anchorEngine.see(anchorFile, anchorText);
  const commentDone = (await env.call(createComment, {
    on: { passages: [{ at: anchorFile, since: anchorVer, span: { from: start, to: end } }] },
    text: "Check opening hour.",
  })).out as { thread: Key<"thread"> };
  const anchorKey = env.orbit.me.get(threads, commentDone.thread)!.anchors[0]!;

  const original = anchorText.slice(start, end);
  anchorPane.type({ from: end, to: end, insert: "\n\n" + original });
  const unsureCheck = (await env.call(checkSources, {
    sources: [{ address: anchorKey, revision: "rev-anchor" }],
  })).out as { sources: readonly { title: string | null; state: string }[] };
  assert.deepEqual(unsureCheck.sources, [{ title: "Anchor", state: "changed" }]);

  anchorPane.type({ from: 0, to: anchorPane.text.length, insert: "# Pier\n\nClosing line.\n" });
  const deletedCheck = (await env.call(checkSources, {
    sources: [{ address: anchorKey, revision: "rev-anchor" }],
  })).out as { sources: readonly { title: string | null; state: string }[] };
  assert.deepEqual(deletedCheck.sources, [{ title: "Anchor", state: "gone" }]);

  const shortNote = "Notes/Short.md";
  const shortText = "# Short\n\nTwelve wooden boats.\n\nClosing line.\n";
  env.notes.files.set(shortNote, shortText);
  const shortPane = env.notes.open(shortNote);
  const { file: shortFile } = (await env.call(ensureFile, { path: shortNote })).out as { file: FileKey };
  const { version: shortVer } = (await env.call(getBlocks, { file: shortFile })).out as { version: string };
  const shortTree = parse(shortText);
  const shortPlace = placeOf(shortTree, shortFile, spotOf([shortTree.roots[1]!]));
  const twAt = shortPane.text.indexOf("Twelve");
  shortPane.type({ from: twAt, to: twAt + "Twelve".length, insert: "Fourteen" });
  const shortCheck = (await env.call(checkSources, {
    sources: [{ address: shortPlace, revision: shortVer }],
  })).out as { sources: readonly { title: string | null; state: string }[] };
  assert.deepEqual(shortCheck.sources, [{ title: "Short", state: "changed" }]);
});

test("agent.below-answer normalizes CRLF note text when jumping to a passage", sourcesTags, async t => {
  const env = await openEnv(t);
  const notePath = "Notes/Windows.md";
  const lf = "# Windows\n\nFirst paragraph on CRLF disk.\n";
  const crlf = lf.replace(/\n/g, "\r\n");
  env.notes.files.set(notePath, crlf);
  const { file } = (await env.call(ensureFile, { path: notePath })).out as { file: FileKey };
  const { version } = (await env.call(getBlocks, { file })).out as { version: string };
  const tree = parse(lf);
  const place = placeOf(tree, file, spotOf([tree.roots[1]!]));

  const request = "request:crlf1" as RequestKey;
  await env.call(stageRequest, { request });
  await env.world.finish(keepSources(env.orbit.me, {
    request,
    sources: [{ n: 1, address: place, revision: version, title: "Windows", cited: true, private: false }],
    left: 0,
    earlier: 0,
  }));

  const gift = await env.world.finish(new Promise<{ readonly draw: (screen: Screen, stay: Stay) => void }>(resolve => {
    let done = false;
    let stop: (() => void) | undefined;
    stop = env.orbit.me.items(belowAnswer, items => {
      const found = items.find(one => one.id === "alphaino.sources");
      if (done || !found) return;
      done = true;
      stop?.();
      void found.load().then(resolve);
    });
    if (done) stop?.();
  }));
  const el = env.dom.win.document.createElement("div");
  env.dom.win.document.body.append(el);
  const ac = new AbortController();
  t.after(() => ac.abort());
  const screen: Screen = { el, signal: ac.signal, input: { request }, title() {}, close() { ac.abort(); }, pressed: () => env.orbit.press(), host: env.dom.host };
  gift.draw(screen, env.orbit.stay(env.orbit.me, ac.signal));
  await env.world.run();
  env.dom.flushFrames();

  el.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click();
  await Promise.resolve();
  env.dom.flushFrames();
  el.querySelector<HTMLElement>('[role="link"]')!.click();
  await env.world.run();

  assert.equal(env.shown[0]?.path, notePath);
  assert.ok(env.shown[0]?.span, "resolved passage span on CRLF note");
  assert.equal(env.shown[0]?.current?.(lf), true, "current predicate matches LF editor data");
});

test("usesOf guards stale Undo failures with an error toast and blocks comment action when comments are off", { tags: ["alphaino.use-answer"] }, async t => {
  const notePath = "Notes/Harbour.md";
  const initialText = "# Harbour\n\nFirst paragraph.\n\nSecond paragraph.\n";
  const env = await openEnv(t, {
    openNote: { path: notePath, selected: false },
    cursor: () => ({ path: notePath, text: pane.text, offset: pane.text.indexOf("First") + 2 }),
  });
  env.notes.files.set(notePath, initialText);
  const pane = env.notes.open(notePath);
  await env.call(ensureFile, { path: notePath });

  const ac = new AbortController();
  t.after(() => ac.abort());
  const box = env.dom.win.document.createElement("div");
  env.dom.win.document.body.append(box);
  const screen: Screen = { el: box, signal: ac.signal, input: {}, title() {}, close() { ac.abort(); }, pressed: () => env.orbit.press(), host: env.dom.host };
  const stay = env.orbit.stay(env.orbit.me, ac.signal);
  const surface = createSurface(screen, stay, env.dom.ground, env.dom.life);
  const around = { surface, screens: env.ui, fields: {} as FieldsService, box: state(null), passages: { mark: () => () => {} } };
  const from: From = { at: box, life: env.dom.life, ground: env.dom.ground, event: new env.dom.win.Event("click") };
  const answer = { turn: "turn:stale1" as Key<"turn">, request: null, words: "Inserted line." };

  const actions = usesOf(around, answer);
  await env.world.finish(Promise.resolve(actions[0]!.onPress(from)));
  env.dom.flushFrames();

  const insAt = pane.text.indexOf("Inserted line.");
  pane.type({ from: insAt, to: insAt + "Inserted line.".length, insert: "Edited by user after insert." });
  const undoBtn = [...env.dom.win.document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Undo"));
  assert.ok(undoBtn, "Undo toast button exists");

  let unhandled: unknown = null;
  const onUnhandled = (err: unknown) => { unhandled = err; };
  process.on("unhandledRejection", onUnhandled);
  t.after(() => process.off("unhandledRejection", onUnhandled));

  undoBtn.click();
  await env.world.run();
  env.dom.flushFrames();
  assert.equal(unhandled, null, "stale Undo refusal is caught instead of unhandled rejection");
  assert.match(env.dom.win.document.body.textContent ?? "", /That did not work|没有完成/);

  await env.call(switchModule, { module: "comment", on: false, for: "device" }, { press: env.orbit.press() });
  const afterOff = usesOf(around, answer);
  const commentAct = afterOff.find(a => a.id === "comment");
  assert.ok(commentAct?.blocked, "comment action is blocked when comment module is switched off");
});
