import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsTab, type SettingsTab } from "../../../src/contracts/config.ts";
import { noteScope } from "../../../src/contracts/document.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { closedFolders, copyFound, deleteSearch, find, forgetSearches, keepRecent, listExcerpts, rebuildIndex, recentSearches, rememberSearch, savedSearches, saveSearch, searchStatus } from "../../../src/contracts/search.ts";
import { pdf, type Pdf } from "../../../src/contracts/services.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { agentEntry, contract, implement, offer, undo, updateSettings, type Context } from "../../../src/kernel/index.ts";
import { modules as appModules } from "../../../src/modules/index.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { FromIndex, ToIndex } from "../../../src/shared/search/types.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { noVectors } from "../../kit/vectors.ts";

const agentContract = contract({
  id: "tool",
  name: { en: "Tool", zh: "工具" },
  uses: [agentEntry],
});

async function setup(withScope = true, team = false, pdfReader?: Pdf) {
  const world = new World();
  let agents!: Context;
  const notices: string[] = [];
  class SearchDevice extends Device {
    readonly kit = createTestServices({ clock: this.clock, omit: ["net"] });
    override setup() {
      this.kit.workers.register("index", worker => {
        const post = createIndex({ store: noVectors(),
          readQuestion,
          sheetOf,
          placesOf,
          nameFit,
          scoreOf,
          send: worker.post,
          now: this.clock.now,
          later: (ms, run) => world.later(ms, run),
        });
        worker.onMessage(message => post(message as ToIndex));
      });
      const base = this.kit.setup(super.setup());
      return {
        ...base,
        workspace: { kind: team ? "team" as const : "solo" as const, name: "Harbour" },
        services: [
          ...base.services!,
          ...(pdfReader ? [offer(pdf, pdfReader)] : []),
          offer(settingsTab, { device: { form: "computer" } } as unknown as SettingsTab),
        ],
      };
    }
    override async close() {
      await super.close();
      await this.kit.dispose();
    }
  }
  for (const id of ["lifecycle", "search"]) {
    assert.equal(appModules.filter(module => module.of.id === id).length, 1, `the application registers ${id} exactly once`);
  }
  const modules = [
    ...appModules.filter(part => part.of.id !== agentContract.id).map(module => withScope || module.of.id !== "document" ? module : {
      ...module, of: { ...module.of, gives: module.of.gives?.filter(one => !("to" in one) || one.to !== noteScope) ?? [] },
    }),
    { of: agentContract, load: async () => ({ default: implement(agentContract, context => { agents = context; return {}; }) }) },
  ];
  const device = new SearchDevice(world, modules, "ada", team ? { privacy: { sharedSync: true, tell: words => notices.push(words.en) } } : {});
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("project").start());
  await world.finish(orbit.part("tool").start());
  await world.finish(orbit.part("search").start());
  return {
    world,
    device,
    orbit,
    notices,
    agents: () => agents,
    async close() { await device.close(); },
  };
}

test("a saved search stays private in a team, keeps relative days, refuses a stale deletion and can be restored", { tags: ["search.saved"] }, async () => {
  const v = await setup(true, true);
  try {
    const { orbit, world } = v, me = orbit.me;
    const question = { words: "港口", changed: { ref: "last-days", days: 7 } } as const;
    const { out: { search } } = await world.finish(me.call(saveSearch, { name: "本周", question }));
    const read = () => me.get(savedSearches, search);
    assert.equal(read()?.$.private, true);
    assert.equal(v.notices.length, 1);
    await assert.rejects(world.finish(me.call(deleteSearch, { search })), { code: "unseen" });
    assert.deepEqual(read()?.question.changed, { ref: "last-days", days: 7 });
    assert.equal([...me.all(savedSearches, "shared")].length, 0);
    const before = read()!.$.revision;
    await world.finish(me.call(saveSearch, { name: "本周港口", question, search }, { expect: before }));
    await assert.rejects(world.finish(me.call(deleteSearch, { search }, { expect: before })), { code: "changed" });
    const removed = await world.finish(me.call(deleteSearch, { search }, { expect: read()!.$.revision }));
    assert.equal(!!read(), false);
    await world.finish(me.call(undo, { act: removed.act! }, { press: orbit.press() }));
    assert.equal(read()?.name, "本周港口");
    assert.deepEqual(read()?.question.changed, { ref: "last-days", days: 7 });
  } finally { await v.close(); }
});

test("a press remembers only the selected search on this device, never while disabled; forgetting checks revisions", { tags: ["search.recent"] }, async () => {
  const v = await setup();
  try {
    const { orbit, world } = v, me = orbit.me;
    const remember = (words: string, press = orbit.press()) => world.finish(me.call(rememberSearch, { question: { words } }, { press }));
    const recent = () => [...me.all(recentSearches)];
    const once = orbit.press();
    await remember("port", once);
    await assert.rejects(remember("second", once), { code: "person-only" });
    await remember("port");
    await remember("harbour");
    assert.equal(recent().length, 2);
    await world.finish(me.call(updateSettings, { for: "device", set: { [keepRecent.id]: false } }));
    await remember("hidden");
    assert.equal(recent().length, 2);
    const one = recent().find(one => one.question.words === "port")!;
    await assert.rejects(world.finish(me.call(forgetSearches, { recent: one.recent }, { press: orbit.press() })), { code: "unseen" });
    await world.finish(me.call(forgetSearches, { recent: one.recent }, { press: orbit.press(), expect: one.$.revision }));
    assert.deepEqual(recent().map(one => one.question.words), ["harbour"]);
    await world.finish(me.call(forgetSearches, {}, { press: orbit.press(), expect: recent().map(one => one.$.revision) }));
    assert.equal(recent().length, 0);
  } finally { await v.close(); }
});

test("copy takes a single press and writes links for every visible page but no closed note", { tags: ["search.copy"] }, async () => {
  const v = await setup();
  try {
    const { orbit, world, device } = v;
    for (let index = 0; index < 201; ++index) device.kit.files.seed(`Notes/Harbour ${index}.md`, "harbour");
    device.kit.files.seed("Personal/Harbour.md", "harbour");
    await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [closedFolders.id]: ["Personal"] } }));
    const { out: { tasks } } = await world.finish(orbit.me.call(createTask, { title: "Harbour [today](x)" }));
    const run = v.agents().use(agentEntry).open({
      from: orbit.me, agent: { id: "assistant", session: "s2", model: "local" },
      bounds: () => ({ yes: true }), signal: new AbortController().signal,
    });
    await assert.rejects(world.finish(run.call(rememberSearch, { question: { words: "agent" } })), { code: "person-only" });
    const agent = (await world.finish(run.call(copyFound, { words: "harbour" }))).out;
    assert.equal(agent.copied, 0);
    assert.equal(agent.links?.length, 200);
    assert.ok(agent.next);
    assert.ok(!agent.links?.some(line => line.includes("Personal/")));
    assert.equal([...orbit.me.all(recentSearches)].length, 0);
    assert.equal(device.kit.clipboard.written.length, 0);
    const { out } = await world.finish(orbit.me.call(copyFound, { words: "harbour" }, { press: orbit.press() }));
    assert.equal(out.copied, 202);
    assert.equal(out.links, undefined);
    assert.equal(device.kit.clipboard.written.length, 1);
    const copied = device.kit.clipboard.written[0]!.text;
    assert.equal(copied.split("\n").length, 202);
    assert.match(copied, /\[\[Notes\/Harbour 200\.md\]\]/);
    assert.ok(copied.includes(encodeURIComponent(tasks[0]!)));
    assert.ok(!copied.includes("Personal/") && !copied.includes("[today](x)"));
  } finally { await v.close(); }
});

test("the joined search module uses the offered PDF reader for both excerpts and indexed matches", { tags: ["search.files"] }, async () => {
  const calls: string[] = [];
  const fakePdf: Pdf = {
    async *read(bytes) {
      const id = new TextDecoder().decode(bytes);
      calls.push(id);
      yield { page: 1, text: id === "A" ? "harbour" : "lighthouse" };
    },
  };
  const v = await setup(true, false, fakePdf);
  try {
    const { device, orbit, world } = v;
    device.kit.files.seed("Projects/report.pdf", "A");
    const { out } = await world.finish(orbit.me.call(listExcerpts, { file: "Projects/report.pdf" }));
    assert.deepEqual(out.excerpts, [{ at: "page=1", page: 1, text: "harbour" }]);
    assert.deepEqual(calls, ["A"]);
    device.kit.files.seed("Projects/plan.pdf", "B");
    const result = await world.finish(orbit.me.call(find, { words: "lighthouse", kinds: ["file"] }));
    assert.deepEqual(calls, ["A", "B"]);
    assert.deepEqual(result.out.found.map(row => [row.file, row.places[0]?.at]), [["Projects/plan.pdf", "page=1"]]);
  } finally { await v.close(); }
});

test("the joined search module can read text excerpts without a PDF service", { tags: ["search.files"] }, async () => {
  const v = await setup();
  try {
    v.device.kit.files.seed("Projects/report.txt", "harbour");
    const { out } = await v.world.finish(v.orbit.me.call(listExcerpts, { file: "Projects/report.txt" }));
    assert.equal(out.excerpts[0]?.text, "harbour");
  } finally { await v.close(); }
});

test("joined search module finds notes and items together on a cold worker, respects closed folders and rebuilds", async () => {
  const v = await setup(true);
  try {
    v.device.kit.files.seed("Projects/Harbour.md", "# Harbour Plan\n\nSediment core samples from 港口南岸.\n");
    v.device.kit.files.seed("PrivateNotes/Hidden.md", "Sediment core secret note.\n");
    await v.world.finish(v.orbit.me.call(createProject, { name: "Harbour Core" }));
    await v.world.finish(v.orbit.me.call(createTask, { title: "Inspect sediment core" }));
    await v.world.finish(v.orbit.me.call(updateSettings, { for: "person", set: { [closedFolders.id]: ["PrivateNotes"] } }));

    const first = (await v.world.finish(v.orbit.me.call(find, { words: "sediment core" }))).out;
    assert.equal(first.complete, true);
    assert.ok(first.found.some(row => row.kind === "note" && row.file === "Projects/Harbour.md"));
    assert.ok(first.found.some(row => row.kind === "task" && row.title === "Inspect sediment core"));
    assert.ok(!first.found.some(row => row.file === "PrivateNotes/Hidden.md"));

    const zh = (await v.world.finish(v.orbit.me.call(find, { words: "港口" }))).out;
    assert.ok(zh.found.some(row => row.file === "Projects/Harbour.md" && row.places.some(p => p.excerpt.includes("港口"))));

    const proj = (await v.world.finish(v.orbit.me.call(find, { words: "Harbour", kinds: ["project"] }))).out;
    assert.equal(proj.found.length, 1);
    assert.equal(proj.found[0]!.title, "Harbour Core");

    const status = (await v.world.finish(v.orbit.me.call(searchStatus, {}))).out;
    assert.equal(status.state, "ready");
    assert.equal(status.notes.read, 1);

    await v.world.finish(v.orbit.me.call(rebuildIndex, {}));
    const afterRebuild = (await v.world.finish(v.orbit.me.call(find, { words: "sediment core" }))).out;
    assert.ok(afterRebuild.found.some(row => row.kind === "task"));
    assert.ok(afterRebuild.found.some(row => row.file === "Projects/Harbour.md"));

    await v.world.finish(v.orbit.me.call(updateSettings, { for: "device", set: { "document.excluded-folders": ["Projects"] } }));
    await v.world.run(v.world.now + 20);
    const afterScope = (await v.world.finish(v.orbit.me.call(find, { words: "sediment core" }))).out;
    assert.ok(!afterScope.found.some(row => row.file === "Projects/Harbour.md"));
    assert.ok(afterScope.found.some(row => row.kind === "task"));
  } finally {
    await v.close();
  }
});

test("joined search module fails closed without noteScope and keeps agent shared runs clean", async () => {
  const closed = await setup(false);
  try {
    closed.device.kit.files.seed("Notes/Open.md", "Harbour note");
    const empty = (await closed.world.finish(closed.orbit.me.call(find, { words: "Harbour" }))).out;
    assert.deepEqual(empty.found, []);
    assert.equal(empty.complete, false);
    assert.ok(empty.left.some(item => item.why === "off"));
  } finally {
    await closed.close();
  }

  const v = await setup(true);
  try {
    v.device.kit.files.seed("Notes/Public.md", "Shared harbour log");
    await v.world.finish(v.orbit.me.call(createTask, { title: "Shared harbour task" }));
    const run = v.agents().use(agentEntry).open({
      from: v.orbit.me,
      agent: { id: "assistant", session: "s1", model: "local" },
      bounds: () => ({ yes: true }),
      signal: new AbortController().signal,
    });
    const ans = (await v.world.finish(run.call(find, { words: "harbour" }))).out;
    assert.ok(ans.found.some(row => row.file === "Notes/Public.md"));
    assert.ok(ans.found.some(row => row.kind === "task" && row.title === "Shared harbour task"));
    assert.ok(ans.left.some(item => item.why === "private"));
    await v.world.finish(run.call(createTask, { title: "Follow up after search" }));
  } finally {
    await v.close();
  }
});

test("workers/index.ts binds real self.onmessage and posts search answers", async () => {
  const posted: FromIndex[] = [];
  const fakeSelf = {
    postMessage(message: FromIndex) { posted.push(message); },
    onmessage: null as ((event: MessageEvent<ToIndex>) => void) | null,
  };
  const previous = (globalThis as { self?: unknown }).self;
  (globalThis as { self?: unknown }).self = fakeSelf;
  try {
    await import("../../../src/workers/index.ts");
    assert.equal(typeof fakeSelf.onmessage, "function");
    const send = (data: ToIndex) => fakeSelf.onmessage!({ data } as unknown as MessageEvent<ToIndex>);
    send({ do: "hold", room: 100_000, ahead: false });
    send({ do: "files", files: [{ path: "Notes/Alpha.md", bytes: 20, changed: 1000, created: 900 }], gone: [] });
    send({ do: "text", path: "Notes/Alpha.md", bytes: 20, changed: 1000, text: "# Alpha\n\nSediment sample" });
    send({
      do: "ask",
      ask: 1,
      input: { words: "sediment" },
      limits: { words: 2_000, kinds: 20, found: 200, usualFound: 20, places: 200, usualPlaces: 3, excerpt: 400, marks: 40, title: 300, path: 1_100, place: 2_000, folders: 200, recent: 50, name: 100, budget: 200_000, usualBudget: 12_000, excerpts: 2_000 },
      today: "2026-12-29",
      set: null,
    });
    await new Promise(resolve => setTimeout(resolve, 40));
    const found = posted.find((m): m is Extract<FromIndex, { is: "found" }> => m.is === "found" && m.last);
    assert.ok(found);
    assert.equal(found.answer.found.length, 1);
    assert.equal(found.answer.found[0]!.file, "Notes/Alpha.md");
  } finally {
    if (previous === undefined) delete (globalThis as { self?: unknown }).self;
    else (globalThis as { self?: unknown }).self = previous;
  }
});
