import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, pageWithId, startDevice } from "./helpers/lifecycle-devices.mjs";

const path = "Notes/plan.md", copy = "Archive/day/plan.md";
const forks = async device => (await device.service.scan()).findings.filter(f => f.type === "forked").map(f => [f.path, f.copy, f.live]);
const archive = device => device.service.apply({ action: "archive", paths: [path], to: copy });
const sha = number => String(number).padStart(40, "0");

test("both devices report a rewritten live page with a task that went into the archive with its other copy", async t => {
  const todo = "- [ ] Call the vendor @bob\n", files = { [path]: "Original plan\n" + todo };
  const team = { members: [{ id: "alice" }, { id: "bob" }] };
  const alice = await startDevice(t, files, team), bob = await startDevice(t, files, { ...team, login: "bob" });
  const sync = connect(alice, bob);
  await archive(alice);
  bob.put(path, "A completely rewritten plan\n" + todo);
  sync();
  for (const d of [alice, bob]) {
    await d.settle();
    assert.deepEqual(await forks(d), [[path, copy, path]]);
    assert.ok(d.has(copy) && d.has(path));
  }
});

test("a page that survived the archive in Git is a fork but a later addition or an uncommitted replacement is not", async t => {
  const source = await startDevice(t, { [path]: "first version" });
  await archive(source);
  const files = { ...Object.fromEntries(source.paths().map(p => [p, source.textOf(p)])), [path]: "rewritten completely" };
  for (const situation of ["merge", "new", "untracked", "separate add and delete"]) {
    const history = [
      [{ status: "A", path, newBlob: sha(7) }],
      situation === "separate add and delete" ? [{ status: "D", path, oldPath: path, oldBlob: sha(7) }, { status: "A", path: copy, newBlob: sha(8) }]
        : [{ status: "R", path: copy, oldPath: path, oldBlob: sha(7), newBlob: sha(7) }],
      situation === "new" ? [{ status: "A", path, newBlob: sha(9) }] : [],
    ].map((changes, i) => ({ sha: sha(i + 1), login: "alice", email: "", at: 1000 + i, changes }));
    const git = {
      available: async () => true, head: async () => sha(3), changes: async () => history,
      blobs: async list => new Map(list.map(spec => [spec, { present: spec === sha(3) + ":" + copy || (spec === sha(3) + ":" + path && situation !== "untracked") }])),
    };
    const device = await startDevice(t, files, { git });
    assert.deepEqual(await forks(device), ["merge", "separate add and delete"].includes(situation) ? [[path, copy, path]] : [], situation);
  }
});

test("a new page with its own ID, an unrelated page or a replaced archive is not a fork", async t => {
  const device = await startDevice(t, { [path]: pageWithId(1, "original") });
  await archive(device);
  device.put(path, pageWithId(2, "original"));
  assert.deepEqual(await forks(device), []);
  device.put(path, "unrelated");
  assert.deepEqual(await forks(device), []);
  device.put(path, pageWithId(1, "new text"));
  assert.deepEqual(await forks(device), [[path, copy, path]]);
  device.put(copy, pageWithId(3, "another archive"));
  assert.deepEqual(await forks(device), []);
});
