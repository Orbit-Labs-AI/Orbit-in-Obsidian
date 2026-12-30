import assert from "node:assert/strict";
import { test } from "node:test";
import { agentEntry, contract, flag, give, implement, key, maybe, operation, shape, text, writes, type Context } from "../../../src/kernel/index.ts";
import { projects } from "../../../src/contracts/project.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { find, itemSources, type Answer, type Findable } from "../../../src/contracts/search.ts";
import { SearchItems } from "../../../src/modules/search/items.ts";
import { foundTasks } from "../../../src/modules/task/found.ts";
import type { ToIndex } from "../../../src/shared/search/types.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

type Packet = Extract<ToIndex, { do: "items" }>;
const name = { en: "Tasks", zh: "任务" };
const add = operation({
  id: "task.add", feature: "task.add", does: "write", agent: "may", name, what: name,
  input: shape({ title: text(100), private: maybe(flag()) }), output: shape({ item: key("task") }),
  writes: [writes(tasks, { create: true })], says: () => "add",
});
const finish = operation({
  id: "task.finish", feature: "task.add", does: "write", agent: "may", name, what: name,
  input: shape({ item: key("task") }), writes: [writes(tasks, { fields: ["status"] })], says: () => "done",
});
const task = contract({ id: "task", name, collections: [tasks], reads: [projects], operations: { add, finish }, gives: [
  give(itemSources, { id: "task.found", feature: "search.items", data: { kind: "task", name, icon: "check" } }),
] });
const search = contract({ id: "search", name, operations: { find }, points: [itemSources] });
const agent = contract({ id: "agent", name, uses: [agentEntry] });

async function setup() {
  const world = new World();
  const sent: Packet[] = [], sets = new Map<string, Findable[]>();
  let items!: SearchItems, agents!: Context;
  class TestDevice extends Device {
    readonly kit = createTestServices({ clock: this.clock, omit: ["net"] });
    override setup() { return this.kit.setup(super.setup()); }
    override async close() { await super.close(); await this.kit.dispose(); }
  }
  const device = new TestDevice(world, [
    { of: task, load: async () => ({ default: implement(task, context => ({
      operations: {
        add(tx, input) {
          const item = tx.create(tasks, { title: input.title, description: "Details of " + input.title, priority: "none", status: "todo", rank: "a", archived: false }, { private: !!input.private });
          return { item };
        },
        finish(tx, { item }) { tx.change(tasks, item, { status: "done" }); },
      },
      gives: { "task.found": foundTasks(context) },
    })) }) },
    { of: search, load: async () => ({ default: implement(search, async context => {
      items = new SearchItems(context, {
        closed: () => false, isMeant: () => false,
        sendItems(message) {
          sent.push(message);
          if (!message.items) { sets.delete(message.set); return; }
          const previous = message.begins ? [] : sets.get(message.set)!;
          sets.set(message.set, previous.concat(message.items));
        },
        changed() {},
      });
      return { operations: {
        find: (input, eye) => items.find(input, eye, async function* (set): AsyncGenerator<Answer, Answer> {
          const rows = set ? sets.get(set) ?? [] : [];
          const found = rows.filter(row => row.title.includes(input.words)).map(row => ({
            title: row.title, item: row.item, kind: "task", file: null, where: null, changed: null, version: null, matches: 1, places: [], state: row.state ?? null, reached: null,
          }));
          return { found, all: { found: found.length, matches: found.length }, left: [], next: null, looked: { notes: 0, of: 0 }, complete: true };
        }),
      } };
    }) }) },
    { of: agent, load: async () => ({ default: implement(agent, context => { agents = context; return {}; }) }) },
  ], "ada");
  const orbit = await device.open();
  await world.finish(orbit.part("agent").start());
  await world.finish(orbit.part("search").start());
  const run = (own: boolean) => agents.use(agentEntry).open({
    from: orbit.me, agent: { id: "assistant", session: "first", model: "local" }, bounds: () => ({ yes: true }),
    signal: new AbortController().signal, ...(own ? { answer: { at: "own-chat" as const } } : {}),
  });
  const create = async (title: string, hidden = false) => (await world.finish(orbit.me.call(add, { title, private: hidden }))).out.item;
  return { world, orbit, create, run, items, sent, sets, device };
}

test("the default agent search gives no hint of a private task and leaves an own-chat run free to write for everyone", { tags: ["search.agent-find"] }, async () => {
  const v = await setup();
  const run = v.run(true), other = v.run(false);
  const outside = v.orbit.as({ person: "bea", agent: { id: "reader", session: "second" } }, "tool");
  const without = (await v.world.finish(outside.call(find, { words: "secret", private: true }))).out;
  const before = (await v.world.finish(other.call(find, { words: "secret", private: true }))).out;
  const hidden = await v.create("secret task", true);
  await v.create("sediment");
  const after = (await v.world.finish(other.call(find, { words: "secret", private: true }))).out;
  assert.deepEqual(after, before);
  assert.deepEqual((await v.world.finish(outside.call(find, { words: "secret", private: true }))).out, without);
  const visible = (await v.world.finish(run.call(find, { words: "sediment" }))).out;
  assert.deepEqual(visible.found.map(hit => hit.title), ["sediment"]);
  assert.equal(visible.left.find(item => item.why === "private")?.count, null);
  assert.ok(!JSON.stringify(v.sent).includes(hidden));
  assert.ok(!JSON.stringify(v.sent).includes("secret"));
  assert.ok(JSON.stringify(v.sent).includes("Details of sediment"));
  assert.equal(v.sets.size, 0);
  await v.world.finish(run.call(add, { title: "for everyone" }));
  const mine = (await v.world.finish(run.call(find, { words: "secret", private: true }))).out;
  assert.equal(mine.found[0]?.item, hidden);
  assert.equal(v.sets.size, 0);
  await assert.rejects(v.world.finish(run.call(add, { title: "not for everyone" })), { code: "private" });
  await v.device.close();
});

test("a warm private set belongs to its owner and scope, never an agent or another person", { tags: ["search.agent-find"] }, async () => {
  const v = await setup(), view = new AbortController();
  const item = await v.create("secret", true);
  await v.create("public");
  v.items.open(view.signal, v.orbit.stay(v.orbit.me, view.signal));
  const ask = { words: "secret", private: true };
  assert.equal((await v.world.finish(v.orbit.me.call(find, ask))).out.found[0]?.item, item);
  const before = v.sent.length;
  const other = v.orbit.as({ person: "bea" }, "window");
  for (const caller of [other, v.run(false)]) {
    const packets = v.sent.length;
    assert.equal((await v.world.finish(caller.call(find, ask))).out.found.length, 0);
    assert.equal(v.sent.length - packets, 2);
    assert.equal(v.sets.size, 1);
  }
  assert.equal((await v.world.finish(v.orbit.me.call(find, { words: "secret" }))).out.found.length, 0);
  assert.ok(!JSON.stringify(v.sent.slice(before)).includes(item));
  assert.equal(v.sets.size, 2);
  const own = v.run(true), fresh = v.sent.length;
  assert.equal((await v.world.finish(own.call(find, ask))).out.found[0]?.item, item);
  assert.equal(v.sent.length - fresh, 2);
  await assert.rejects(v.world.finish(own.call(add, { title: "cannot share" })), { code: "private" });
  assert.equal(v.sets.size, 2);
  view.abort();
  await v.device.close();
});

test("typing reuses the open view's set until a change; completing a task refreshes its state and closing forgets it", async () => {
  const v = await setup(), view = new AbortController();
  const item = await v.create("Delta");
  v.items.open(view.signal, v.orbit.stay(v.orbit.me, view.signal));
  const first = await v.world.finish(v.orbit.me.call(find, { words: "De" }));
  assert.equal(first.out.found[0]?.state?.en, "Todo");
  const count = v.sent.length;
  await v.world.finish(v.orbit.me.call(find, { words: "Delta" }));
  assert.equal(v.sent.length, count);
  await v.world.finish(v.orbit.me.call(finish, { item }));
  const last = await v.world.finish(v.orbit.me.call(find, { words: "Delta" }));
  assert.equal(last.out.found[0]?.state?.en, "Done");
  assert.equal(last.out.found[0]?.state?.zh, "已完成");
  assert.equal(v.sets.size, 1);
  view.abort();
  assert.equal(v.sets.size, 0);
  await v.device.close();
});
