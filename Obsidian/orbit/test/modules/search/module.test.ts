import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsTab, type SettingsTab } from "../../../src/contracts/config.ts";
import { noteScope } from "../../../src/contracts/document.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { closedFolders, find, rebuildIndex, searchModule, searchStatus } from "../../../src/contracts/search.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { agentEntry, contract, give, implement, offer, updateSettings, type Context } from "../../../src/kernel/index.ts";
import { modules as appModules } from "../../../src/modules/index.ts";
import searchImpl from "../../../src/modules/search/index.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import type { FromIndex, ToIndex } from "../../../src/shared/search/types.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const scopeContract = contract({
  id: "test-scope",
  name: { en: "Scope", zh: "范围" },
  gives: [
    give(noteScope, { id: "test-scope.notes", feature: "document.scan-scope", data: {} }),
  ],
});
const agentContract = contract({
  id: "tool",
  name: { en: "Tool", zh: "工具" },
  uses: [agentEntry],
});

async function setup(withScope = true) {
  const world = new World();
  let agents!: Context;
  let notifyScope: (() => void) | undefined;
  const excluded = new Set<string>();
  class SearchDevice extends Device {
    readonly kit = createTestServices({ clock: this.clock, omit: ["net"] });
    override setup() {
      this.kit.workers.register("index", worker => {
        const post = createIndex({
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
        services: [
          ...base.services!,
          offer(settingsTab, { device: { form: "computer" } } as unknown as SettingsTab),
        ],
      };
    }
    override async close() {
      await super.close();
      await this.kit.dispose();
    }
  }
  const modules = [
    ...appModules,
    { of: searchModule, load: async () => ({ default: searchImpl }) },
    { of: agentContract, load: async () => ({ default: implement(agentContract, context => { agents = context; return {}; }) }) },
    ...(withScope ? [{
      of: scopeContract,
      load: async () => ({
        default: implement(scopeContract, () => ({
          gives: {
            "test-scope.notes": {
              why: path => excluded.has(path) ? "excluded" : null,
              watch: listener => {
                notifyScope = listener;
                return () => { if (notifyScope === listener) notifyScope = undefined; };
              },
            },
          },
        })),
      }),
    }] : []),
  ];
  const device = new SearchDevice(world, modules, "ada");
  const orbit = await device.open();
  await world.finish(orbit.part("task").start());
  await world.finish(orbit.part("project").start());
  await world.finish(orbit.part("tool").start());
  if (withScope) await world.finish(orbit.part("test-scope").start());
  await world.finish(orbit.part("search").start());
  return {
    world,
    device,
    orbit,
    excluded,
    agents: () => agents,
    bumpScope: () => notifyScope?.(),
    async close() { await device.close(); },
  };
}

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

    v.excluded.add("Projects/Harbour.md");
    v.bumpScope();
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
