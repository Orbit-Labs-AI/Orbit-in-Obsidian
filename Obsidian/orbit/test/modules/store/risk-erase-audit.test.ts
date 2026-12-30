import assert from "node:assert/strict";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { eraseNow } from "../../../src/contracts/erase.ts";
import {
  getVersion, getVersions, historyModule, listVersions, noteVersions, type NoteVersions,
} from "../../../src/contracts/history.ts";
import { storeInspection, storeModule, type StoreInspection } from "../../../src/contracts/store.ts";
import {
  agentEntry, collection, contract, files, give, implement, key, offer, Orbit, operation, pages,
  questions, shape, text, writes,
  type AgentEntry, type Context, type FileInfo, type Files, type Module,
} from "../../../src/kernel/index.ts";
import { textVersionOf } from "../../../src/modules/history/texts.ts";
import { gitSource } from "../../../src/platform/desktop/history/git.ts";
import { createSignalBridge } from "../../../src/platform/services/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";
import { lab } from "../../platform/desktop/git/lab.ts";

const agentHolder = contract({
  id: "agent",
  name: { en: "Agent", zh: "智能体" },
  what: { en: "Agent holder", zh: "智能体容器" },
  uses: [agentEntry],
});

test("shared agent run cannot read historical private versions of a note moved out of the private folder", {
  tags: ["history.git-source", "history.note-timeline"],
}, async (t: TestContext) => {
  const repo = await lab(t);
  const sharedBody = "Line 1 of the project note.\nLine 2 describing the schedule.\nLine 3 listing milestones.\nLine 4 with meeting notes.\nLine 5 with next steps.\n";
  const secretText = sharedBody + "TOP SECRET PRIVATE SALARY DATA 99481\n";
  const publicText = sharedBody + "Public summary after moving\n";

  await mkdir(join(repo.root, "Private"), { recursive: true });
  await mkdir(join(repo.root, "Public"), { recursive: true });
  await writeFile(join(repo.root, "Private", "secret.md"), secretText);
  await repo.commit("add private note");
  await rename(join(repo.root, "Private", "secret.md"), join(repo.root, "Public", "note.md"));
  await writeFile(join(repo.root, "Public", "note.md"), publicText);
  await repo.commit("move note to public");

  const source = gitSource(repo.root);
  t.after(() => source.dispose());

  const bridge = createSignalBridge();
  const memPages = new MemoryPages();
  memPages.files.set("Public/note.md", publicText);

  let agentCtx!: Context;
  const registerContract = contract({
    id: "fake-doc",
    name: { en: "Fake register", zh: "假登记" },
    what: { en: "Classifies Private/ as private and Public/ as shared.", zh: "区分私密和共享目录。" },
    gives: [give(fileRegister, { id: "fake-doc.register", feature: "document.files", data: {} })],
  });
  const fakeRegister: FileRegister = {
    privacy: path => path.startsWith("Private/") ? "private" : "shared",
    keyOf: () => undefined,
    about: key => ({ is: "unknown", key }),
    canonical: k => k,
    same: (a, b) => a === b,
    keysOf: () => [],
    watch: () => () => {},
  };

  const mods: Module[] = [
    bridge.module,
    { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
    { of: registerContract, load: async () => ({ default: implement(registerContract, () => ({ gives: { "fake-doc.register": fakeRegister } })) }) },
    { of: historyModule, load: () => import("../../../src/modules/history/index.ts") },
    { of: agentHolder, load: async () => ({ default: implement(agentHolder, ctx => { agentCtx = ctx; return {}; }) }) },
  ];

  const vault: Files = {
    all: () => [...memPages.files.entries()].map(([path, body]): FileInfo => ({ path, bytes: body.length, changed: 1, folder: false })),
    get: path => {
      const body = memPages.files.get(path);
      return body === undefined ? undefined : { path, bytes: body.length, changed: 1, folder: false };
    },
    read: async path => {
      const body = memPages.files.get(path);
      if (body === undefined) throw new Error("ENOENT");
      return body;
    },
    bytes: async path => new TextEncoder().encode(memPages.files.get(path) ?? ""),
    write: async () => false,
    move: async () => false,
    trash: async () => {},
  };
  const fakeScreens = {
    here: { host: { life: { ended: true } } },
    notes: { text: async (path: string) => memPages.files.get(path) ?? null },
    async open() {},
  } as unknown as Screens;
  const versionsService: NoteVersions = { sources: [source] };

  const disk = new Disk(), local = new Disk(), clock = new Time(), pick = random(31);
  const orbit = await Orbit.open({
    disk, local, clock,
    privacy: { tell() {} },
    hash: async data => hash(data),
    random: length => Array.from({ length }, () => pick(36).toString(36)).join(""),
  }, mods, {
    person: "ada",
    workspace: { kind: "team", name: "Team" },
    services: [
      offer(files, { for: () => vault }),
      offer(pages, memPages),
      offer(screens, fakeScreens),
      offer(noteVersions, { for: () => versionsService }),
    ],
  });
  t.after(() => orbit.close());
  await orbit.caughtUp();
  for (const mod of mods) await orbit.part(mod.of.id).start();

  const sharedRun = agentCtx.use(agentEntry).open({
    from: orbit.me,
    agent: { id: "helper", session: "shared-session" },
    answer: { at: "page:shared" },
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
  });

  const ownerListed = (await orbit.me.call(listVersions, { path: "Public/note.md" })).out;
  const realPrivate = ownerListed.versions.find(v => v.path === "Private/secret.md");
  assert.ok(realPrivate, "owner should see the Git rename history");

  const sharedListed = (await sharedRun.call(listVersions, { path: "Public/note.md" })).out;
  assert.deepEqual(sharedListed.versions.map(v => v.path), ["Public/note.md"]);
  const old = { path: "Public/note.md", version: realPrivate.id };
  assert.equal((await orbit.me.call(getVersion, old)).out.text, secretText);
  await assert.rejects(async () => sharedRun.call(getVersion, old), { code: "gone" });
  const batch = (await sharedRun.call(getVersions, {
    requests: [{ file: "Public/note.md", from: textVersionOf(secretText), to: textVersionOf(publicText), most: 10 }],
  })).out;

  assert.equal(JSON.stringify(batch).includes("TOP SECRET PRIVATE SALARY DATA"), false);
});

test("store.erase scrubs pending ops.questions plans on disk so erased private plaintext does not survive", {
  tags: ["store.erase-private", "store.erase-copies"],
}, async (t: TestContext) => {
  const itemKey = key("memo");
  const memos = collection({
    id: "memo.items",
    feature: "memo.items",
    key: { id: itemKey },
    shownAs: "title",
    fields: { title: text(200) },
  });
  const createMemo = operation({
    id: "memo.create",
    feature: "memo.items",
    does: "write",
    agent: "may",
    name: { en: "Create", zh: "创建" },
    what: { en: "Create", zh: "创建" },
    says: () => "Create",
    input: shape({ title: text(200) }),
    output: shape({ id: itemKey }),
    writes: [writes(memos, { create: true })],
  });
  const updateMemo = operation({
    id: "memo.update",
    feature: "memo.items",
    does: "write",
    agent: "asks",
    name: { en: "Update", zh: "更新" },
    what: { en: "Update", zh: "更新" },
    says: ({ title }) => "Update memo to " + title,
    input: shape({ id: itemKey, title: text(200) }),
    writes: [writes(memos, { fields: ["title"] })],
  });
  const memoContract = contract({
    id: "agent",
    name: { en: "Memo", zh: "备忘" },
    uses: [agentEntry],
    collections: [memos],
    operations: { createMemo, updateMemo },
  });
  let entry!: AgentEntry;
  const memoMod: Module = {
    of: memoContract,
    load: async () => ({
      default: implement(memoContract, ctx => {
        entry = ctx.use(agentEntry);
        return {
          operations: {
            createMemo: (tx, { title }) => ({ id: tx.create(memos, { title }, { private: true }) }),
            updateMemo: (tx, { id, title }) => tx.change(memos, id, { title }),
          },
        };
      }),
    }),
  };
  const stubInspection: StoreInspection = {
    async health() { return { aside: [], missing: [], unwritten: 0, held: [] }; },
    logStats() { return { files: 0, totalBytes: 0, largestBytes: 0, limitBytes: 1_000_000, carrierKind: "none" }; },
    collections() { return []; },
    async legacyFolders() { return []; },
    async readReadme() { return undefined; },
    async writeReadme() {},
  };

  const disk = new Disk(), local = new Disk(), clock = new Time(), pick = random(77);
  const open = () => Orbit.open({
    disk, local, clock,
    privacy: { tell() {} },
    hash: async data => hash(data),
    random: length => Array.from({ length }, () => pick(36).toString(36)).join(""),
  }, [memoMod, { of: storeModule, load: () => import("../../../src/modules/store/index.ts") }], {
    person: "ada",
    workspace: { kind: "solo", name: "Solo" },
    services: [offer(storeInspection, stubInspection)],
  });
  let orbit = await open();
  t.after(() => orbit.close());
  await orbit.caughtUp();
  await orbit.part("agent").start();
  await orbit.part("store").start();

  const secretPhrase = "UltraSecretQuestionPlaintext7721";
  const { out: { id } } = await orbit.me.call(createMemo, { title: "Before" });
  const beforeRev = orbit.me.get(memos, id)!.$.revision;
  const ownRun = entry.open({
    from: orbit.me,
    agent: { id: "helper", session: "own-session" },
    answer: { at: "own-chat" },
    signal: new AbortController().signal,
    bounds: () => ({ yes: true }),
  });
  await assert.rejects(async () => ownRun.call(updateMemo, { id, title: secretPhrase }, {
    key: "ask-key-1", expect: beforeRev,
  }), { code: "ask-first" });
  const { out: { id: other } } = await orbit.me.call(createMemo, { title: "Keep" });
  await assert.rejects(async () => ownRun.call(updateMemo, { id: other, title: "Keep this question" }, {
    key: "ask-key-2", expect: orbit.me.get(memos, other)!.$.revision,
  }), { code: "ask-first" });
  const questionsPrefix = "kernel/device." + questions.id + "/";
  const snapshotQuestions = () => [...local.data].filter(([path]) => path.startsWith(questionsPrefix) || path === "kernel/device.answers/" + questions.id).sort();
  const questionsFiles = snapshotQuestions();
  assert.ok(questionsFiles.map(([, value]) => value).join("").includes(secretPhrase), "precondition: ask-first plan was saved to device ops.questions");

  const revision = orbit.me.get(memos, id)!.$.revision;
  await orbit.me.call(eraseNow, {
    scope: "private",
    targets: [{ of: memos.id, key: id, revision }],
  }, { press: orbit.press() });

  const afterErase = snapshotQuestions();
  const afterText = afterErase.map(([, value]) => value).join("");
  assert.ok(afterText.includes("Keep this question"));
  assert.deepEqual([...orbit.me.all(questions)].map(row => row.plan.records[0]?.id), [other]);
  assert.equal(afterText.includes(secretPhrase), false);

  await orbit.close();
  for (const [path] of snapshotQuestions()) local.data.delete(path);
  for (const [path, value] of questionsFiles) local.data.set(path, value);
  orbit = await open();
  await orbit.caughtUp();
  assert.deepEqual(snapshotQuestions(), afterErase, "opening a stale device image must scrub the same approval");
});
