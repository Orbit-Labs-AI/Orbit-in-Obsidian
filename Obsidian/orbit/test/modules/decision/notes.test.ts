import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecision, decisionModule, decisions, getDecision, decisionPlaces, keepPlacements, placeDecision, quickDecision, undoPlacement } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createTask, getTask, taskModule } from "../../../src/contracts/task.ts";
import { desk, DELTA, Desk } from "../docmodel/desk.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Clock } from "./fixture.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { contract, implement, offer, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { syncModule, transport, type Transport } from "../../../src/contracts/sync.ts";
import { blockText, locations } from "../../../src/modules/decision/placement.ts";

const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
];
const before = "Which paper?\r\n- Smooth\r\n- Rough\r\n\r\nKeep these words.\r\n";
async function setup(raw = before) {
  const one = await desk({ [DELTA]: raw }, true, modules);
  await one.world.finish(one.orbit.part("document").start());
  await one.world.finish(one.orbit.part("decision").start());
  await one.world.run();
  const read = () => one.read({ file: DELTA });
  const make = async () => (await one.finish(one.orbit.me.call(createDecision, { question: "Which paper?" }))).decisions[0]!;
  return { one, read, make, me: one.orbit.me, text: () => one.pages.files.get(DELTA)! };
}

test("related tasks and decisions name one another without changing the other record, with all five priorities and rich background", { tags: ["decision.relations", "decision.priority", "decision.background"] }, async () => {
  const { one, me, make } = await setup();
  const other = await make(), task = (await one.finish(me.call(createTask, { title: "Paper" }))).tasks[0]!;
  const background = "**Why**\n\n" + "稿".repeat(10_000 - "**Why**\n\n".length);
  for (const priority of ["none", "low", "medium", "high", "urgent"] as const) {
    const key = (await one.finish(me.call(createDecision, { question: "Which paper?", related: [other, task], priority, background }))).decisions[0]!;
    const row = await one.finish(me.call(getDecision, { decision: key }));
    assert.equal(row.priority, priority);
    assert.equal(row.background, background);
    assert.ok((await one.finish(me.call(getDecision, { decision: other }))).related.some(link => link.key === key));
    assert.ok((await one.finish(me.call(getTask, { task }))).related.rows.some(link => link.key === key));
  }
});

test("a decision placed in a note follows its file key through a rename and restoration", { tags: ["decision.place", "decision.places"] }, async () => {
  const { one, read, make, me, text } = await setup();
  const decision = await make(), since = (await read()).version;
  const result = await one.finish(me.call(placeDecision, { path: DELTA, decision, at: 4, since }));
  assert.equal(locations(text())[0]?.decision, decision);
  assert.ok(result.block.startsWith("\x60\x60\x60orbit\n"));
  const places = async () => (await one.finish(me.call(decisionPlaces, { decision }))).places;
  assert.deepEqual((await places()).map(one => one.path), [DELTA]);
  await one.move(DELTA, "New.md");
  assert.deepEqual((await places()).map(one => one.path), ["New.md"]);
  await one.move("New.md", "Archive/New.md");
  assert.equal((await one.finish(me.call(getDecision, { decision }))).archived, true);
  assert.equal((await places())[0]!.state, "archived");
  await one.move("Archive/New.md", DELTA);
  assert.equal((await one.finish(me.call(getDecision, { decision }))).archived, false);
});

test("two offline devices can place the same decision, and only the last closed note archives it across restart", { tags: ["decision.places"] }, async () => {
  const world = new Clock(817), hub = new Hub(world);
  class Team extends Desk {
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Print" } }; }
  }
  const start = async (one: Team) => {
    await one.open();
    for (const id of ["guard", "document", "decision"]) await world.finish(one.orbit.part(id).start());
    await world.finish(one.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Diary" } }));
    await world.run();
  };
  const guarded = [...modules, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }];
  const a = new Team(world, undefined, true, guarded), b = new Team(world, undefined, true, guarded);
  const first = "A.md", other = "B.md";
  for (const one of [a, b]) {
    one.pages.files.set(first, "One");
    one.pages.files.set(other, "Two");
    await start(one);
  }
  const { decisions: [decision] } = await a.finish(a.orbit.me.call(createDecision, { question: "Which press?" }));
  assert.ok(decision);
  const meet = async () => {
    for (const device of [a, b, a, b]) await world.finish(hub.meet(device, "git"));
    await world.run();
  };
  await meet();
  const place = async (one: Team, path: string) => {
    const since = (await one.read({ file: path })).version;
    await one.finish(one.orbit.me.call(placeDecision, { decision, path, since, at: 0 }));
  };
  await place(a, first);
  await place(b, other);
  await meet();
  for (const [one, source, path] of [[a, b, other], [b, a, first]] as const) {
    one.pages.files.set(path, source.pages.files.get(path)!);
    await one.fileChanged(path);
  }
  await meet();
  const places = (one: Team) => one.finish(one.orbit.me.call(decisionPlaces, { decision }));
  for (const one of [a, b]) assert.deepEqual((await places(one)).places.map(item => item.path).sort(), [first, other]);
  const current = a.pages.files.get(first)!;
  a.pages.files.delete(first);
  await a.fileChanged(first, "deleted");
  await world.run();
  assert.equal((await places(a)).archived, false);
  a.pages.files.delete(other);
  await a.fileChanged(other, "deleted");
  await world.run();
  assert.equal((await places(a)).archived, true);
  await a.close();
  await start(a);
  assert.equal((await places(a)).archived, true);
  a.pages.files.set(first, current);
  await a.fileChanged(first, "created");
  await world.run();
  assert.equal((await places(a)).archived, false);
  await a.close();
  await b.close();
});

test("turning a selected list into a decision and one Undo restores all original bytes", { tags: ["decision.quick"] }, async () => {
  const { one, me, text, read } = await setup();
  const since = (await read()).version;
  const normalized = before.replaceAll("\r\n", "\n");
  const made = await one.finish(me.call(quickDecision, { path: DELTA, at: normalized.indexOf("- Smooth"), end: normalized.indexOf("\n\n"), since }));
  assert.equal(made.shown, "placed");
  assert.equal(locations(text()).length, 1);
  const row = me.get(decisions, made.decision!)!;
  assert.equal(row.question, "Which paper?");
  assert.deepEqual(row.options.map(one => one.words), ["Smooth", "Rough"]);
  assert.equal(row.asked, null);
  await one.finish(me.call(undoPlacement, { receipt: made.receipt! }));
  assert.equal(text(), before);
  assert.equal(me.get(decisions, made.decision!), undefined);
});

test("an outdated location or a protected block never creates an orphan", { tags: ["decision.place", "decision.quick"] }, async () => {
  const { one, read, me, text } = await setup("~~~js\nconst x = 1\n~~~");
  const since = (await read()).version;
  const input = { path: DELTA, at: 10, since, question: "Is this safe?", options: ["Yes", "No"] };
  await assert.rejects(one.finish(me.call(quickDecision, input)), { code: "unsafe-place" });
  one.pages.files.set(DELTA, "New words");
  await one.fileChanged(DELTA);
  await assert.rejects(one.finish(me.call(quickDecision, input)), { code: "changed" });
  assert.equal(text(), "New words");
  assert.equal([...me.all(decisions)].length, 0);
});

test("a sync-held note refuses placement and quick conversion without creating a decision or changing the note", { tags: ["decision.place", "decision.quick"] }, async () => {
  const world = new Clock(903);
  const road: Transport = {
    state: { phase: "stopped", waiting: 1, since: null, says: null, cause: "held" },
    held: () => [[DELTA, "clash"] as const],
    place: file => file === DELTA ? { at: "held-back", why: "clash" } : null,
    choices: () => null, choose: async () => false, keepBranch: async () => false, followAgain: async () => false, watch: () => () => {}, use() {}, nudge() {}, async now() {}, suspend() {}, async drained() {},
  };
  class HeldDesk extends Desk {
    override setup() { return { ...super.setup(), services: [...super.setup().services!, offer(transport, road)] }; }
  }
  const one = new HeldDesk(world, undefined, true, [...modules, { of: syncModule, load: () => import("../../../src/modules/sync/index.ts") }]);
  one.pages.files.set(DELTA, before);
  await one.open();
  for (const id of ["document", "decision"]) await world.finish(one.orbit.part(id).start());
  await world.run();
  const since = (await one.read({ file: DELTA })).version;
  const normalized = before.replaceAll("\r\n", "\n");
  await assert.rejects(one.finish(one.orbit.me.call(quickDecision, { path: DELTA, at: normalized.indexOf("- Smooth"), end: normalized.indexOf("\n\n"), since })), { code: "held-back" });
  assert.equal([...one.orbit.me.all(decisions)].length, 0);
  assert.equal(one.pages.files.get(DELTA), before);
  const decision = (await one.finish(one.orbit.me.call(createDecision, { question: "Which paper?" }))).decisions[0]!;
  await assert.rejects(one.finish(one.orbit.me.call(placeDecision, { path: DELTA, decision, at: 0, since })), { code: "held-back" });
  assert.equal(one.pages.files.get(DELTA), before);
  await one.close();
});

test("a Team quick conversion opens the vote in one reversible act and leaves no draft if Undo runs or write fails", { tags: ["decision.quick"] }, async () => {
  const world = new Clock(904);
  let holdAfter = Infinity, checks = 0;
  const road: Transport = {
    state: { phase: "settled", waiting: 0, since: null, says: null, cause: null },
    held: () => checks >= holdAfter ? [[DELTA, "clash"] as const] : [],
    place: file => file === DELTA ? (++checks > holdAfter ? { at: "held-back", why: "clash" } : { at: "here", why: null }) : null,
    choices: () => null, choose: async () => false, keepBranch: async () => false, followAgain: async () => false, watch: () => () => {}, use() {}, nudge() {}, async now() {}, suspend() {}, async drained() {},
  };
  class TeamHeldDesk extends Desk {
    override setup() {
      const base = super.setup();
      return { ...base, person: "ada", workspace: { kind: "team" as const, name: "Press" }, services: [...base.services!, offer(transport, road)] };
    }
  }
  const guarded = [...modules, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }, { of: syncModule, load: () => import("../../../src/modules/sync/index.ts") }];
  const one = new TeamHeldDesk(world, undefined, true, guarded);
  const initial = "Which cover?\n- Linen\n- Paper\n## Delivery";
  one.pages.files.set(DELTA, initial);
  const start = async () => {
    await one.open();
    for (const id of ["guard", "document", "decision"]) await world.finish(one.orbit.part(id).start());
    await world.finish(one.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Diary" } }));
    await world.run();
  };
  await start();
  const since = (await one.read({ file: DELTA })).version;
  const made = await one.finish(one.orbit.me.call(quickDecision, { path: DELTA, at: initial.indexOf("- Linen"), end: initial.indexOf("## Delivery"), since }));
  assert.equal(made.shown, "placed");
  assert.ok(one.pages.files.get(DELTA)!.endsWith("\n## Delivery"));
  assert.ok(one.orbit.me.get(decisions, made.decision!)!.asked);
  await one.finish(one.orbit.me.call(undoPlacement, { receipt: made.receipt! }));
  assert.equal(one.pages.files.get(DELTA), initial);
  await one.close();
  await start();
  assert.equal([...one.orbit.me.all(decisions)].length, 0);
  checks = 0;
  holdAfter = 1;
  const retrySince = (await one.read({ file: DELTA })).version;
  await assert.rejects(one.finish(one.orbit.me.call(quickDecision, { path: DELTA, at: initial.indexOf("- Linen"), end: initial.indexOf("## Delivery"), since: retrySince })), { code: "held-back" });
  assert.equal(one.pages.files.get(DELTA), initial);
  await one.close();
  await start();
  assert.equal([...one.orbit.me.all(decisions)].length, 0);
  await one.close();
});

test("quick conversion preflights the 500-card index limit and rolls back note text if indexing fails after writing", { tags: ["decision.quick", "decision.places"] }, async () => {
  const fullCards = Array.from({ length: 500 }, (_, n) => blockText(`decision:d${String(n).padStart(4, "0")}`, `Card ${n}`)).join("\n\n");
  const fullNote = `${fullCards}\n\nWhich paper?\n- Smooth\n- Rough\n`;
  assert.equal(locations(fullNote).length, 500);
  const { one, read, me, text } = await setup(fullNote);
  const since = (await read()).version;
  await assert.rejects(one.finish(me.call(quickDecision, {
    path: DELTA, at: fullNote.indexOf("- Smooth"), end: fullNote.length, since,
  })), { code: "too-many" });
  assert.equal([...me.all(decisions)].length, 0);
  assert.equal(text(), fullNote);
  await one.close();

  const blockIndex = contract({ id: "access", name: { en: "Access", zh: "权限" }, what: { en: "Blocks indexing", zh: "阻止索引" }, guards: true });
  const guard: Module = {
    of: blockIndex,
    load: async () => ({ default: implement(blockIndex, () => ({ guard: {
      sees: () => true,
      may: ({ operation }) => operation === keepPlacements ? { yes: false, code: "failed", says: { en: "Index unavailable", zh: "索引不可用" } } : { yes: true },
    } })) }),
  };
  const second = await desk({ [DELTA]: before }, true, [...modules, guard]);
  await second.world.finish(second.orbit.part("document").start());
  await second.world.finish(second.orbit.part("decision").start());
  await second.world.run();
  const secondSince = (await second.read({ file: DELTA })).version;
  const norm = before.replaceAll("\r\n", "\n");
  await assert.rejects(second.finish(second.orbit.me.call(quickDecision, {
    path: DELTA, at: norm.indexOf("- Smooth"), end: norm.indexOf("\n\n"), since: secondSince,
  })), { code: "failed" });
  assert.equal([...second.orbit.me.all(decisions)].length, 0);
  assert.equal(second.pages.files.get(DELTA), before);
  await second.close();
});
