import assert from "node:assert/strict";
import test from "node:test";
import { comments, type CommentKey } from "../../../src/contracts/comment.ts";
import { keepDecisionDraft, listDecisionDrafts, type DecisionDraftKey } from "../../../src/contracts/decision-drafts.ts";
import { createTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import type { Change } from "../../../src/kernel/index.ts";
import { team, type Desk } from "./team.ts";

async function fill(desk: Desk, act: string, collection: string, total: number) {
  const { world, orbit: { store } } = desk;
  const sample = (await world.finish(store.log.find(act)))!;
  const change = sample.do.find(one => one.in === collection)!;
  for (let first = 1; first < total; first += 100) {
    const batch: Change[] = [];
    for (let n = first; n < Math.min(first + 100, total); n++) {
      const id = change.id.split(":")[0] + ":" + String(n).padStart(16, "0");
      const field = collection === tasks.id ? { title: `Task ${n}` } : { said: { text: `Reply ${n}`, names: [] } };
      batch.push({ ...change, id, set: { ...change.set, ...field } });
    }
    await world.finish(store.commit({ by: sample.by, via: sample.via, op: sample.op, do: batch }));
  }
}

test("a day arrives over 5,000 tasks and 20,000 comments without blocking typing or rereading the vault", async t => {
  const { world, desks, file, meet, hub, close } = await team(25_000, 2);
  const ann = desks[0]!, bob = desks[1]!;
  const { orbit: { me, store }, disk } = ann;
  const visible = 16, incoming = 24;
  try {
    const task = await world.finish(me.call(createTask, { title: "First" }));
    const root = await world.finish(ann.comment(file, "Ready?"));
    await fill(ann, task.act!, tasks.id, 5_000);
    await fill(ann, root.act!, comments.id, 20_000);
    assert.equal(store.table(tasks).rows.size, 5_000);
    assert.equal(store.table(comments).rows.size, 20_000);
    const remote: CommentKey[] = [], newTasks: TaskKey[] = [];
    for (let n = 0; n < incoming; n++) {
      if (n % 4 === 0) {
        const created = await world.finish(bob.orbit.me.call(createTask, { title: `Incoming task ${n}` }));
        newTasks.push(created.out.tasks[0]!);
      } else remote.push((await world.finish(bob.comment(file, `Incoming ${n}`))).out.comment);
    }
    await meet(bob, "git");
    let reads = 0;
    const windows = [4, visible].map(limit => ({ limit, events: 0, drawn: 0, full: 0 }));
    const pages = [tasks, comments].map(of => {
      const table = store.table(of), get = table.get.bind(table);
      const stops = windows.map(page => me.live(of, {
        limit: page.limit, order: (a, b) => (b.$.made.at ?? "").localeCompare(a.$.made.at ?? ""),
      }, (rows, change) => {
        page.events++;
        page.drawn += rows.length;
        if (change.all) page.full++;
      }));
      table.get = id => { reads++; return get(id); };
      return () => { table.get = get; for (const stop of stops) stop(); };
    });
    await world.run();
    for (const page of windows) {
      assert.equal(page.drawn, 2 * page.limit);
      page.events = page.drawn = page.full = 0;
    }
    reads = 0;
    const before = disk.count.read;
    const read = disk.read.bind(disk), release = Promise.withResolvers<void>();
    let held = false;
    disk.read = async path => {
      if (!held && path.startsWith("log/")) {
        held = true;
        await release.promise;
      }
      return read(path);
    };
    await world.finish(hub.meet(ann, "git"));
    assert.ok(held, "the incoming day must be in flight");
    const text = "My unfinished question";
    let saved = 0;
    const draft = (async () => {
      let key: DecisionDraftKey | undefined;
      for (const question of ["My", "My unfinished", text]) {
        key = (await me.call(keepDecisionDraft, { question, ...key && { draft: key } }, { press: ann.orbit.press() })).out.draft;
        saved++;
      }
    })();
    await world.run();
    const beforeArrival = saved;
    release.resolve();
    await world.finish(draft);
    await world.finish(ann.orbit.still());
    disk.read = read;
    for (const stop of pages) stop();
    const readFiles = disk.count.read - before;
    t.diagnostic(JSON.stringify({ beforeArrival, reads, readFiles, windows }));
    assert.equal(beforeArrival, 3, "typing waited for the stalled download");
    assert.equal((await world.finish(me.call(listDecisionDrafts, {}, { press: ann.orbit.press() }))).out.drafts[0]?.question, text);
    assert.equal(store.table(comments).rows.size, 20_000 + remote.length);
    assert.equal(store.table(tasks).rows.size, 5_000 + newTasks.length);
    for (const key of newTasks) assert.equal(me.get(tasks, key)?.$.made.by?.person, bob.person);
    for (const key of remote) assert.equal(me.get(comments, key)?.$.made.by?.person, bob.person);
    assert.ok(readFiles <= 2 * incoming && reads <= 10 * (visible + incoming), "a small arrival rescanned the old vault");
    for (const page of windows) {
      assert.equal(page.full, 0, "an incremental arrival must not reset the page");
      assert.ok(page.events >= 2 && page.events < incoming, "batched changes must share draws");
      assert.equal(page.drawn, page.events * page.limit);
    }
  } finally {
    await close();
  }
});
