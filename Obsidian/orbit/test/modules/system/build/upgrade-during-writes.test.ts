import { equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { BuildFile, Release } from "../../../../src/contracts/system-build.ts";
import { BuildMemory, type BuildStorage, type Restoring, type Snapshot } from "../../../../src/platform/services/build-memory.ts";
import { commentToTask } from "../../../kit/world/contracts/comments.ts";
import { open } from "../../../kernel/store/adapter.ts";
import { Disk } from "../../../kernel/store/disk.ts";

const order: readonly BuildFile[] = ["main.js", "manifest.json", "styles.css"];

function build(version: string) {
  const manifest = { id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0" };
  const contents: Record<BuildFile, string> = {
    "main.js": "registered " + version,
    "manifest.json": JSON.stringify(manifest),
    "styles.css": "style " + version,
  };
  const files = Object.fromEntries(order.map(name => [name, {
    size: Buffer.byteLength(contents[name]), sha256: createHash("sha256").update(contents[name]).digest("hex"),
  }])) as Release["files"];
  return { contents, receipt: { version, minAppVersion: manifest.minAppVersion, files } };
}

const good = build("0.1.0-dev.24"), bad = build("0.1.0-dev.25");

interface Journal { saved?: Snapshot | undefined; restoring?: Restoring | undefined }

function buildStorage(disk: Disk, journal: Journal): BuildStorage {
  return {
    load: async () => journal.saved && structuredClone(journal.saved),
    save: async value => { journal.saved = structuredClone(value); },
    loadRestoring: async () => journal.restoring && structuredClone(journal.restoring),
    saveRestoring: async value => { journal.restoring = value === undefined ? undefined : structuredClone(value); },
    async read(name) {
      const text = await disk.read(name);
      if (text === undefined) throw Error("missing " + name);
      return text;
    },
    async stage(name, content) {
      const part = name + ".part";
      if (disk.data.get(part) !== undefined) throw Object.assign(Error("stale"), { code: "stale" });
      await disk.write(part, content);
    },
    async commit(name, before, after) {
      const part = name + ".part";
      if (disk.data.get(part) !== after) throw Error("staged changed");
      if (disk.data.get(name) !== before) throw Error("file changed");
      await disk.rename(part, name);
    },
    async discard(name) {
      const part = name + ".part";
      if (disk.data.get(part) !== undefined) await disk.remove(part);
    },
    supports: version => version === "1.15.0",
    async wait() {},
  };
}

function install(disk: Disk, set: Snapshot) {
  for (const name of order) disk.data.set(name, set.contents[name]);
}

function later() {
  let open!: () => void;
  const promise = new Promise<void>(resolve => { open = resolve; });
  return { promise, open };
}

type Writing = "none" | "comment" | "answer" | "convert" | "done";
type Cut = { step: string; disk: Disk; local: Disk; journal: Journal; ack: number; writing: Writing; inside: boolean; committed: number };

test("an update cut off mid-write during record writes leaves one whole build and keeps every confirmed record", {
  tags: ["system.build-rollback", "store.atomic-staging", "store.task-event-log"],
}, async t => {
  const disk = new Disk(), local = new Disk(), journal: Journal = {};
  const storage = buildStorage(disk, journal);
  await storage.save(good);
  install(disk, bad);
  const a = await open(1, { disk, local });

  let acknowledged = 0, commits = 0, writing: Writing = "none", exchanging = false, recording = true;
  let rootId = "", replyId = "", taskId = "";
  const cuts: Cut[] = [];
  const hook = (where: string) => (kind: string, path: string) => {
    if (!recording || kind === "read" || kind === "list") return;
    cuts.push({
      step: where + ":" + kind + ":" + path, disk: disk.fork(), local: local.fork(), journal: structuredClone(journal),
      ack: acknowledged, writing, inside: exchanging, committed: commits,
    });
  };
  disk.hook = hook("shared");
  local.hook = hook("local");

  const reached = [later(), later()], batch = [later(), later()];
  const commit = storage.commit;
  storage.commit = async (name, before, after) => {
    await commit(name, before, after);
    const at = commits++;
    if (at < 2) { reached[at]!.open(); await batch[at]!.promise; }
  };
  const memory = new BuildMemory(storage);

  writing = "comment";
  const root = await a.post("comment", undefined, { key: "comment" });
  rootId = root.out.id;
  acknowledged = 1;
  writing = "none";

  exchanging = true;
  const restore = (async () => { try { await memory.restore(bad, 2); } finally { exchanging = false; } })();
  const writes = (async () => {
    await reached[0]!.promise;
    writing = "answer";
    const reply = await a.post("answer", rootId, { key: "answer" }, "helper");
    replyId = reply.out.id;
    acknowledged = 2;
    writing = "none";
    batch[0]!.open();
    await reached[1]!.promise;
    writing = "convert";
    const converted = await a.me.call(commentToTask, { id: replyId }, { key: "convert" });
    taskId = converted.out.task;
    acknowledged = 3;
    writing = "none";
    batch[1]!.open();
  })();
  await Promise.all([restore, writes]);

  writing = "done";
  await a.edit(taskId, { status: "done" }, { key: "done" });
  acknowledged = 4;
  writing = "none";
  recording = false;
  equal(acknowledged, 4);
  for (const name of order) equal(disk.data.get(name), good.contents[name], "the full restore left " + name);

  const inside = cuts.filter(c => c.inside);
  ok(inside.length >= 10, "only " + inside.length + " cuts lie inside the build exchange, expected at least 10");
  ok(inside.some(c => c.committed === 1), "no cut fell between the first and second build file");
  ok(inside.some(c => c.committed === 2), "no cut fell between the second and third build file");

  let checked = 0;
  for (const cut of cuts) {
    for (const useLocal of [false, true]) {
      const at = cut.step + (useLocal ? " with local image" : " without local image");
      const shared = cut.disk.fork(), cache = useLocal ? cut.local.fork() : new Disk();
      for (const fs of [shared, cache]) for (const [name, data] of fs.data) {
        if (name.endsWith(".part")) fs.data.set(name, data.slice(0, Math.floor(data.length / 2)));
      }
      const recovered = new BuildMemory(buildStorage(shared, structuredClone(cut.journal)));
      await recovered.recover();
      const isGood = order.every(name => shared.data.get(name) === good.contents[name]);
      const isBad = order.every(name => shared.data.get(name) === bad.contents[name]);
      ok(isGood || isBad, at + ": recovery left a mixed build: " + order.map(name => name + "=" + (shared.data.get(name) === good.contents[name] ? "old" : shared.data.get(name) === bad.contents[name] ? "new" : "other")).join(", "));

      const b = await open(200 + checked, { disk: shared, local: cache }).catch(error => {
        throw new Error(at + ": store could not open", { cause: error });
      });

      const root = b.comment(rootId);
      if (cut.ack >= 1) ok(root, at + ": confirmed comment is missing");
      if (root) {
        equal(root.text, "comment", at + ": comment words");
        equal(root.on, "note", at + ": comment target");
        equal(root.$.made.by?.person, "ann", at + ": comment author");
        equal(root.answers ?? null, null, at + ": comment must not be an answer");
      }
      equal(b.comments().filter(row => row.text === "comment").length, root ? 1 : 0, at + ": comment copies");

      const reply = b.comment(replyId);
      if (cut.ack >= 2) ok(reply, at + ": confirmed answer is missing");
      if (reply) {
        equal(reply.text, "answer", at + ": answer words");
        equal(reply.answers, rootId, at + ": answer link to comment");
        equal(reply.$.made.by?.person, "ann", at + ": answer person");
        equal(reply.$.made.by?.agent?.id, "helper", at + ": answer author");
        ok(root, at + ": answer without its comment");
      }
      equal(b.comments().filter(row => row.answers === rootId).length, reply ? 1 : 0, at + ": answer copies");

      const task = b.task(taskId), answer = b.comment(replyId);
      if (cut.ack >= 3) {
        ok(task, at + ": confirmed task is missing");
        ok(answer, at + ": answer disappeared after its task was made");
        equal(answer.task, taskId, at + ": answer lost its task link");
      }
      equal(answer?.task ?? null, task?.id ?? null, at + ": partial conversion");
      if (task) {
        equal(task.title, "answer", at + ": task title");
        equal(task.$.made.by?.person, "ann", at + ": task author");
        ok(task.status === "open" || task.status === "done", at + ": task has status " + task.status);
        ok(answer, at + ": task without its answer");
      }
      equal(b.tasks().filter(row => row.title === "answer").length, task ? 1 : 0, at + ": task copies");
      if (cut.ack >= 4) {
        ok(task, at + ": completed task is missing");
        equal(task.status, "done", at + ": completed task status");
      }

      const fresh = await b.post("afterwards", undefined, { key: "after-confirm" });
      equal(b.comment(fresh.out.id)?.text, "afterwards", at + ": a new write was not accepted");
      equal(b.comments().filter(row => row.text === "afterwards").length, 1, at + ": new write copies");

      if (cut.writing === "comment") {
        const again = await b.post("comment", undefined, { key: "comment" });
        equal(again.out.id, rootId, at + ": redone comment id");
        equal(b.comment(rootId)?.text, "comment", at + ": redone comment words");
        equal(b.comment(rootId)?.$.made.by?.person, "ann", at + ": redone comment author");
        equal(b.comments().filter(row => row.text === "comment").length, 1, at + ": redone comment copies");
      } else if (cut.writing === "answer") {
        const again = await b.post("answer", rootId, { key: "answer" }, "helper");
        equal(again.out.id, replyId, at + ": redone answer id");
        equal(b.comment(replyId)?.answers, rootId, at + ": redone answer link");
        equal(b.comment(replyId)?.$.made.by?.agent?.id, "helper", at + ": redone answer author");
        equal(b.comments().filter(row => row.answers === rootId).length, 1, at + ": redone answer copies");
      } else if (cut.writing === "convert") {
        const again = await b.me.call(commentToTask, { id: replyId }, { key: "convert" });
        equal(again.out.task, taskId, at + ": redone conversion id");
        equal(b.comment(replyId)?.task, taskId, at + ": redone conversion link");
        equal(b.tasks().filter(row => row.title === "answer").length, 1, at + ": redone conversion copies");
      } else if (cut.writing === "done") {
        await b.edit(taskId, { status: "done" }, { key: "done" });
        equal(b.task(taskId)?.status, "done", at + ": redone completion");
        equal(b.tasks().filter(row => row.title === "answer").length, 1, at + ": redone completion copies");
      }
      checked++;
    }
  }
  t.diagnostic(JSON.stringify({ cuts: cuts.length, inside: inside.length, restarts: checked }));
});
