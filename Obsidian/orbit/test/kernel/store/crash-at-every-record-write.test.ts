import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";
import { Disk } from "./disk.ts";
import { page, id as oldId } from "./legacy.ts";

test("cut each disk step of reply, conversion, completion, import and image replacement", async t => {
  const disk = new Disk(), local = new Disk();
  let acknowledged = 0;
  const cuts: { step: string; disk: Disk; local: Disk; ack: number }[] = [];
  function cut(step: string) { cuts.push({ step, disk: disk.fork(), local: local.fork(), ack: acknowledged }); }
  const a = await open(1, { disk, local });
  for (const [where, fs] of [["shared", disk], ["local", local]] as const) {
    fs.hook = (kind, path) => { if (kind !== "read" && kind !== "list") cut(where + ":" + kind + ":" + path); };
  }
  const root = await a.post("root", undefined, { key: "root" });
  acknowledged++;
  const reply = await a.post("reply", root.out.id, { key: "reply" }, "helper");
  acknowledged++;
  const task = await a.convert(reply.out.id);
  acknowledged++;
  await a.edit(task.out.task, { status: "done" }, { key: "done" });
  acknowledged++;
  await a.still();
  await a.importTasks(page("old"));
  acknowledged++;
  await a.save();
  cut("complete");
  let checked = 0;
  for (const snapshot of cuts) {
    const { step, ack } = snapshot;
    for (const useCache of [false, true]) {
      const shared = snapshot.disk.fork(), cache = useCache ? snapshot.local.fork() : new Disk();
      for (const fs of [shared, cache]) for (const [name, data] of fs.data) {
        if (name.endsWith(".part")) fs.data.set(name, data.slice(0, Math.floor(data.length / 2)));
      }
      const b = await open(100 + checked, { disk: shared, local: cache });
      if (useCache) assert.equal(b.id, a.id, "lost device identity at " + step);
      const c = b.comment(reply.out.id), row = b.task(task.out.task);
      if (ack >= 1) assert.equal(b.comment(root.out.id)?.text, "root", step);
      if (ack >= 2) {
        assert.equal(c?.answers, root.out.id, step);
        assert.equal(c?.$.made.by.agent?.id, "helper", step);
      }
      assert.equal(c?.task ?? null, row?.id ?? null, "partial conversion at " + step);
      if (ack >= 3) assert.equal(row?.title, "reply", step);
      if (ack >= 4) assert.equal(row?.status, "done", step);
      if (ack >= 5) assert.equal(b.task(oldId)?.title, "old", step);
      if (b.comment(root.out.id)) {
        const again = await b.post("reply", root.out.id, { key: "reply" }, "helper");
        assert.equal(again.out.id, reply.out.id, step);
        assert.equal(b.comments().filter(r => r.answers === root.out.id).length, 1, step);
      }
      if (b.task(oldId)) assert.equal((await b.importTasks(page("old"))).out.taken, 0);
      checked++;
    }
  }
  t.diagnostic(JSON.stringify({ snapshots: cuts.length, restarts: checked }));
});
