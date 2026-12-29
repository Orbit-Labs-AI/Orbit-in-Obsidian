import { ok } from "node:assert/strict";
import { test } from "node:test";
import { tasks } from "../../../src/contracts/task.ts";
import { Log } from "../../../src/kernel/store/log.ts";
import { decode } from "../../kernel/store/adapter.ts";
import { Disk, hash } from "../../kernel/store/disk.ts";
import { team } from "./erase-team.ts";

test("D: two joined files with a marker that is not approved do not keep the store busy for ever", async t => {
  const open = team(t), bob = await open("bob", { admin: "bob" }), ann = await open("ann", { admin: "bob" });
  const one = await ann.create("one", "task:one"), two = await ann.create("two", "task:two");
  await bob.receive(ann.files());
  for (const id of [one, two]) await bob.store.commit({ by: { person: "bob" }, op: "tasks.edit", via: "window", do: [bob.store.table(tasks).change(id, { status: "done" })] });
  await bob.erase(one); await bob.erase(two);
  const own = bob.files().filter(([n]) => n.includes(bob.store.device));
  const about = (id: string) => own.filter(f => decode(f).some(a => a.do.some(c => c.id === id)));
  const join = (files: typeof own) => { const raw = files.map(f => f[1]).join(""); return ["log/" + bob.store.device + "/joined." + hash(raw).slice(0, 20) + ".jsonl", raw] as [string, string]; };
  const disk = new Disk();
  for (const [n, raw] of [...ann.files(), join(about(one)), join(about(two))]) disk.data.set(n, raw);
  let looks = 0;
  const { look } = Log.prototype;
  Log.prototype.look = function (this: any, ...a: any[]) {
    if (++looks > 200) throw new Error("the log is read for ever");
    return (look as any).apply(this, a);
  } as any;
  await open("late", { admin: "someone-else", disk }).catch(() => {});
  ok(looks < 20, looks + " looks at the log");
});
