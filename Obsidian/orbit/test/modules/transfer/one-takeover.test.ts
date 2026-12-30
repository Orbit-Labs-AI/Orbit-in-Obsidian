import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { places } from "../../../src/contracts/access.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { messages } from "../../../src/contracts/message.ts";
import { evaluateReview, reviews } from "../../../src/contracts/review.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { digest, type Orbit } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { readStore } from "../../../../orbit-testkit/old-stores/index.mjs";
import { Hub } from "../../kit/world/carriers.ts";
import { World, type Device } from "../../kit/world/world.ts";
import { openTeamTransfer } from "./team.ts";

const secret = "Private/Unpublished.md";
const plan = "Docs/季度方案.md";
const ann = "gh-linwei", bob = "gh-chenmo";
const imported = [...new Set(modules.flatMap(m => m.of.collections ?? []))].filter(of => of.oldRights || of.oldStates);

function teamFiles() {
  const files = new Map([...readStore("team-dev23").files].map(([path, bytes]) => [path, bytes.toString("utf8")]));
  const reviewId = "40000000-0000-4000-8000-000000000009";
  const waitingId = "40000000-0000-4000-8000-000000000010";
  const event = (name: string, entity: string, entityId: string, actor: string, at: string, patch: object, parents: string[] = []) =>
    files.set("Collaboration/log/events/2026-09/" + name + ".json", JSON.stringify({ schema: 1, id: name, entity, entityId, actor, at, parents, patch }));
  files.set("Docs/Review.md", "---\nReviewer: [chenmo]\n---\n> [!success|orbit-review-" + reviewId + "] Agent 撰写 · chenmo 已审阅通过\n");
  event("00000017-0000-4000-8000-000000000040", "decision", reviewId, "linwei", "2026-09-03T11:00:00.000Z", {
    title: "审阅：Review", status: "open", eligible: ["chenmo"], owner: "linwei", allowOther: false,
    options: [{ id: "approve", label: "同意" }, { id: "revise", label: "要求修改" }], rationale: "审阅 [[Docs/Review|Review]]",
  });
  event("00000017-0000-4000-8000-000000000041", "ballot", reviewId + "--chenmo", "chenmo", "2026-09-04T12:00:00.000Z", { decisionId: reviewId, choices: ["approve"], withdrawn: false });
  event("00000017-0000-4000-8000-000000000042", "decision", reviewId, "chenmo", "2026-09-04T12:00:00.000Z", { status: "closed", outcome: "approve" }, ["00000017-0000-4000-8000-000000000040"]);
  files.set("Docs/AskReview.md", "---\nReviewer: [chenmo]\n---\n> [!warning|orbit-review-" + waitingId + "] Agent 撰写 · 待 chenmo 审阅\n");
  event("00000017-0000-4000-8000-000000000043", "decision", waitingId, "linwei", "2026-09-03T11:00:00.000Z", {
    title: "审阅：AskReview", status: "open", eligible: ["chenmo"], owner: "linwei", allowOther: false,
    options: [{ id: "approve", label: "同意" }, { id: "revise", label: "要求修改" }], rationale: "审阅 [[Docs/AskReview|AskReview]]",
  });

  files.set("Tools/obsidian/projects.json", JSON.stringify({ schema: 1, projects: [{ id: "docs-site", name: "Docs site", repo: "orbit-labs/docs-site", folder: "Docs", branch: "main", docs: "Docs" }] }));
  files.set("Tools/obsidian/protection.json", JSON.stringify({ schema: 1, privateFolder: "Private", paths: [], allow: [], topLevel: false, gitHook: false }));
  files.set(secret, "---\norigin: agent\norbit_reviewers: [chenmo]\norbit_review: pending\n---\n");
  return files;
}

function snapshot(orbit: Orbit) {
  const rows = new Map<string, string>();
  for (const of of imported) {
    const field = Object.keys(of.key)[0]!;
    for (const row of [...orbit.store.lookUp.all(of), ...orbit.store.lookUp.deletedOf(of)]) {
      const { $, ...values } = row;
      if (!$.made.old || $.private) continue;
      const key = of.id + " " + values[field];
      rows.set(key, JSON.stringify([values, $.made.by, $.made.at, $.last.by, $.last.at, $.open]));
    }
  }
  return rows;
}

function checkFiles(orbit: Orbit) {
  const files = new Map<string, string>();
  for (const row of orbit.me.all(registeredFiles)) {
    if (row.$.private) continue;
    assert.ok(!files.has(row.path), "second key for " + row.path);
    files.set(row.path, row.file);
  }
  assert.ok(files.has(plan));
  assert.deepEqual([...orbit.me.all(places)].filter(r => r.path === plan).map(r => r.note), [files.get(plan)]);
  const rows = [...orbit.me.all(reviews)].filter(r => !r.$.private);
  assert.deepEqual(rows.map(row => evaluateReview(row, "current").state).sort(), ["approved", "waiting"]);
  assert.ok(rows.every(row => row.asked.includes(bob)));
  const root = orbit.me.get(comments, `comment:${digest("50000000-0000-4000-8000-000000000001")}`);
  assert.equal(root?.said.text, "请确认这段正文位移后评论锚点仍能定位 📍");
  assert.equal(root?.$.made.by?.person, "linwei");
  assert.equal(orbit.me.get(tasks, "task:30000000-0000-4000-8000-000000000003")?.status, "done");

  assert.equal(orbit.store.lookUp.get(messages, "message:70000000-0000-4000-8000-000000000001")?.said.text, "请两位同事在周五前查看季度方案并完成投票。");
  return files;
}

function privateKey(device: Device) {
  const rows = [...device.orbit.me.all(registeredFiles)].filter(r => r.path === secret);
  assert.equal(rows.length, 1);
  const note = rows[0]!;
  assert.equal(note.$.private, true);
  assert.ok([...device.orbit.me.all(reviews)].some(r => r.file === note.file && r.$.private));
  const shared = device.disk.names("log/").map(path => device.disk.peek(path)).join("");
  assert.ok(shared.includes(plan));
  assert.ok(!shared.includes(secret) && !shared.includes(note.file));
  return note.file;
}

async function pair(t: TestContext, seed: number, files = teamFiles()) {
  const world = new World(seed), hub = new Hub(world);
  world.now = Date.parse("2026-09-15T12:00:00.000Z");
  const open = (person: string) => openTeamTransfer(t, Object.fromEntries(files), "Private", {}, "team", { world, person });
  const a = await open(ann), b = await open(bob);
  const sync = async (...devices: Device[]) => {
    for (const device of devices) {
      await world.finish(hub.meet(device, "git"));
      await world.finish(device.orbit.still());
    }
  };
  return { a, b, sync, world };
}

for (const reverse of [false, true]) {
  test("independent dev.23 takeovers match one copy" + (reverse ? " after restart and reverse sync" : ""), { tags: ["transfer.import-records", "document.move-tracking"] }, async t => {
    const files = teamFiles();
    files.delete("Tools/obsidian/sync.json");
    files.delete("Collaboration/log/lifecycle/2026-09/74000000-0000-4000-8000-000000000004.json");
    files.delete("Collaboration/log/lifecycle/2026-09/11111111-1111-4111-8111-000000000001.actions.jsonl");
    const { a, b, sync } = await pair(t, reverse ? 7 : 3, files);
    assert.equal((await a.runTransfer()).out.whole, true);
    const reference = snapshot(a.device.orbit), keys = checkFiles(a.device.orbit);
    if (reverse) await a.restart();
    assert.equal((await b.runTransfer()).out.whole, true);
    const first = privateKey(a.device), second = privateKey(b.device);
    assert.notEqual(first, second);
    assert.deepEqual(checkFiles(b.device.orbit), keys);
    const order = reverse ? [b.device, a.device] : [a.device, b.device];
    await sync(...order, ...order);
    if (reverse) { await a.restart(); await b.restart(); }
    assert.equal(privateKey(a.device), first);
    assert.equal(privateKey(b.device), second);
    for (const device of order) {
      const got = snapshot(device.orbit);
      const changed = [...new Set([...reference.keys(), ...got.keys()])].filter(key => reference.get(key) !== got.get(key));
      assert.deepEqual(checkFiles(device.orbit), keys);
      assert.deepEqual(changed, []);
    }
  });
}

test("a later takeover keeps a pre-existing key even when an unfinished archive needs review", { tags: ["transfer.import-records", "document.move-tracking"] }, async t => {
  const { a, b, sync, world } = await pair(t, 4);
  const first = (await world.finish(a.orbit.me.call(ensureFile, { path: plan }))).out.file;
  await a.runTransfer();
  await sync(a.device, b.device);
  await b.runTransfer();
  await sync(b.device, a.device);
  assert.equal(checkFiles(a.orbit).get(plan), first);
  assert.equal(checkFiles(b.orbit).get(plan), first);
});

test("ordinary team note registration outside an import still assigns independent keys", { tags: ["document.move-tracking"] }, async t => {
  const { a, b, world } = await pair(t, 5);
  const key = async (orbit: Orbit) => (await world.finish(orbit.me.call(ensureFile, { path: plan }))).out.file;
  assert.notEqual(await key(a.orbit), await key(b.orbit));
});
