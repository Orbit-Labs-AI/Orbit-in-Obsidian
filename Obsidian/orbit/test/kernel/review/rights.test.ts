import { test } from "node:test";
import assert from "node:assert/strict";
import { agree, stopWaiting, byPerson, collection, contract, questions, setting, settings, flag, implement, list, maybe, operation, resolveConflict, shape, text, undo, updateSettings, writes, type Module } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { accept, add, base, count, desk, deskModule, drive, erase, finish, notes, rename, settle, stamp, start, title, trash, vote, words } from "./desk.ts";

const helper = { person: "ada", agent: { id: "helper" } };
const guard = (rule: { may?: (asked: any) => any; sees?: (by: any, of: any, key: string) => boolean }): Module => {
  const of = contract({ id: "access", name: words("access"), guards: true });
  return drive(of, () => ({ guard: { may: rule.may ?? (() => ({ yes: true })), sees: rule.sees ?? (() => true) } }));
};

test("R10 config.update lets agents change safe settings while conflicts and guarded settings still need a person's yes", async () => {
  assert.equal(updateSettings.agent, "may");
  assert.equal(resolveConflict.agent, "asks");
});

test("R10b an agent cannot change a setting of the team by itself", async () => {
  const { world, orbit } = await start();
  assert.equal(await settle(world, orbit.as(helper, "mcp").call(updateSettings, { set: { "desk.size": 7 }, for: "team" }, { key: "k" })), "ask-first");
});

test("device settings cannot enter a shared layer and an agent needs consent even on this device", { tags: ["config.per-person-device"] }, async () => {
  const local = setting({ id: "screen.large", name: words("large"), what: words("large"), feature: "screen.large", for: "device", level: "main", type: flag(), agent: "asks", normal: false });
  const screen = contract({ id: "screen", name: words("screen"), settings: [local] });
  const { world, orbit, me, device } = await start([drive(screen, () => ({}))]);
  const set = { [local.id]: true }, agent = orbit.as(helper, "agent");
  for (const layer of ["team", "person"] as const) {
    await assert.rejects(world.finish(me.call(updateSettings, { set, for: layer })), { code: "invalid" });
    await assert.rejects(world.finish(agent.call(updateSettings, { set, for: layer }, { key: layer })), { code: "invalid" });
  }
  const input = { set, for: "device" as const };
  const clear = { set: { [local.id]: null }, for: "device" as const }, before = device.disk.names("log/");
  assert.equal((await world.finish(me.call(updateSettings, clear, { key: "empty" }))).act, undefined);
  assert.deepEqual(device.disk.names("log/"), before);
  await assert.rejects(world.finish(agent.call(updateSettings, input, { key: "screen" })), { code: "ask-first" });
  assert.equal(me.setting(local), false);
  const question = [...me.all(questions)][0]!;
  await world.finish(me.call(agree, { questions: [question.key] }, { press: orbit.press() }));
  const log = device.disk.names("log/"), key = "screen";
  const approved = await world.finish(agent.call(updateSettings, input, { key, plan: question.plan.seal }));
  assert.equal(approved.act, undefined);
  assert.equal(me.setting(local), true);
  const reset = { set: { [local.id]: false }, for: "device" as const };
  await world.finish(me.call(updateSettings, input, { key: "already set" }));
  await world.finish(me.call(updateSettings, reset, { key }));
  assert.equal(me.setting(local), false);
  assert.deepEqual(device.disk.names("log/"), log);
  await device.close();
  const again = await device.open(), helperAgain = again.as(helper, "agent");
  assert.deepEqual(await world.finish(helperAgain.became(updateSettings, key)), { is: "done", act: null, out: undefined });
  assert.equal((await world.finish(helperAgain.call(updateSettings, input, { key }))).again, true);
  assert.equal((await world.finish(again.me.call(updateSettings, input, { key: "already set" }))).again, true);
  assert.equal((await world.finish(again.me.call(updateSettings, clear, { key: "empty" }))).again, true);
  await assert.rejects(world.finish(helperAgain.call(updateSettings, reset, { key })), { code: "reused" });
  assert.equal(again.me.setting(local), false);
  assert.deepEqual(device.disk.names("log/"), log);
  assert.equal([...again.me.all(settings)].some(row => local.id in row.values), false);
  await world.finish(again.store.commit({ by: { person: "other" }, via: "window", op: updateSettings.id,
    do: [again.store.table(settings).change(screen.id, { ["values/" + local.id]: true }, true)] }));
  await world.finish(again.me.call(updateSettings, { set: { [local.id]: null }, for: "team" }));
  assert.equal(again.me.get(settings, screen.id)?.values[local.id], undefined);
});

test("R11 a note cannot start an operation that does not allow it, nor without a click", async () => {
  const { world, orbit, make } = await start(), key = await make();
  await settle(world, orbit.as({ person: "ada" }, "note").call(rename, { id: key, title: "from a synced note" }));
  assert.equal(title(orbit, key), "first");
});

test("R12 a refusal does not tell the values of a record that the caller may not see", async () => {
  const { world, orbit, make } = await start([guard({ sees: by => !by.agent, may: ({ by, changes }) => by.agent && changes ? { yes: false, code: "not-allowed", says: words("no") } : { yes: true } })]);
  const key = await make("the secret title");
  let refusal: any;
  await settle(world, orbit.as(helper, "mcp").call(rename, { id: key, title: "x" }, { expect: { ["desk.notes/" + key]: { title: "guess" } } }).then(undefined, (error: any) => { refusal = error; }));
  assert.ok(refusal);
  assert.doesNotMatch(refusal.message + JSON.stringify(refusal.detail), /secret/);
});

test("an agent allowed to edit but not see a task gets missing, including a nested write, and the whole act stays unsaved", async () => {
  const move = operation({ ...base("move"), id: "board.move", does: "write", agent: "may", says: () => "move", input: shape({ visible: text(100), hidden: text(100) }), writes: [], with: [rename] });
  const board = contract({ id: "board", needs: [desk], operations: { move } });
  let hidden = "";
  const { world, orbit, me, make } = await start([
    guard({ sees: (by, _, key) => !by.agent || key !== hidden }),
    { of: board, load: async () => ({ default: implement(board, () => ({ operations: {
      move(tx, { visible, hidden }) { for (const id of [visible, hidden]) tx.do(rename, { id, title: "changed" }); },
    } })) }) },
  ]);
  hidden = await make("secret");
  const visible = await make(), agent = orbit.as(helper, "agent");
  const expect = [visible, hidden].map(id => me.get(notes, id)!.$.revision);
  assert.ok(agent.may(rename).yes);
  await assert.rejects(world.finish(agent.call(rename, { id: hidden, title: "changed" }, { expect })), { code: "missing" });
  await assert.rejects(world.finish(agent.call(move, { hidden, visible }, { expect })), { code: "missing" });
  assert.deepEqual([title(orbit, visible), title(orbit, hidden)], ["first", "secret"]);
});

test("a hidden record, a correct guess and an absent record give the same refusal, also for undo and choice", { tags: ["ops.check-access"] }, async () => {
  let hidden = "";
  const { world, orbit, me, make } = await start([guard({ sees: (by, _, id) => !by.agent || id !== hidden })]);
  hidden = await make("secret");
  const agent = orbit.as(helper, "agent"), row = me.get(notes, hidden)!;
  for (const id of [hidden, "absent"]) {
    const missing = { code: "missing", message: "The record is not here.", detail: null };
    for (const saw of [{}, { title: "secret" }])
      await assert.rejects(world.finish(agent.call(add, { title: "visible" }, { expect: { [notes.id + "/" + id]: saw } })), missing);
    for (const title of ["secret", "wrong"])
      await assert.rejects(world.finish(agent.call(rename, { id, title })), missing);
    const act = id === hidden ? row.$.made.act : "absentrecord.1";
    await assert.rejects(world.finish(agent.call(undo, { act })), missing);
    await assert.rejects(world.finish(agent.call(resolveConflict, { of: notes.id, key: id, field: "title", take: "shown" }, { expect: row.$.revision })), missing);
  }
});

test("a decision sees only the caller's parents but can still check all records for cycles", { tags: ["ops.check-access"] }, async () => {
  const choose = operation({ ...base("choose"), id: "board.choose", does: "write", agent: "may", says: () => "choose", input: shape({}), output: list(text(100), 10), writes: [] });
  const board = contract({ id: "board", needs: [desk], reads: [notes], operations: { choose } });
  let hidden = "";
  const { world, orbit, make } = await start([
    guard({ sees: (by, _, key) => !by.agent || key !== hidden }),
    { of: board, load: async () => ({ default: implement(board, () => ({ operations: {
      choose(tx) {
        const look = tx.visible;
        assert.equal(look.by.agent?.id, helper.agent.id);
        assert.equal(look.get(notes, hidden), undefined);
        assert.equal(look.wrote(notes, hidden, "title"), null);
        assert.equal(look.fate(notes, hidden), "unknown");
        assert.equal([...tx.all(notes)].length, 2);
        return [...look.all(notes)].map(row => row.title);
      },
    } })) }) },
  ]);
  hidden = await make("secret");
  await make("parent");
  const life = new AbortController(), dialog = orbit.stay(orbit.as(helper, "agent"), life.signal);
  const call = dialog.call(choose, {}, { key: "parent" });
  life.abort();
  assert.deepEqual((await world.finish(call)).out, ["parent"]);
});

test("only the owner can enumerate trash and only for records the caller may see", { tags: ["store.deletion-receipts"] }, async () => {
  let hidden = "";
  const { world, orbit, me, make } = await start([guard({ sees: (by, _, key) => !by.agent || key !== hidden })]);
  hidden = await make("secret");
  const visible = await make("visible");
  await make("live");
  for (const id of [hidden, visible]) await world.finish(me.call(erase, { id }, { expect: me.get(notes, id)!.$.revision }));
  assert.deepEqual([...me.deletedOf(notes)], []);
  assert.deepEqual((await world.finish(me.call(trash, {}))).out, ["secret", "visible"]);
  assert.deepEqual((await world.finish(orbit.as(helper, "agent").call(trash, {}))).out, ["visible"]);
});

test("undo skips a team-only deletion when a local deletion is available", { tags: ["ops.undo"] }, async () => {
  const rows = collection({ id: "memo.rows", feature: "memo.add", key: { id: text(100) }, fields: { title: text(100) } });
  const common = { feature: "memo.add", name: words("memo"), what: words("memo"), says: () => "memo", agent: "may", does: "write" } as const;
  const create = operation({ ...common, id: "memo.create", input: shape({ title: text(100) }), writes: [writes(rows, { create: true })] });
  const remove = operation({ ...common, id: "memo.remove", input: shape({ id: text(100) }), writes: [writes(rows, { delete: true })] });
  const team = operation({ ...remove, id: "memo.team", when: { workspace: "team" } });
  const of = contract({ id: "memo", collections: [rows], operations: { create, team, remove } });
  const { world, device, me } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    create(tx, input) { tx.create(rows, input); },
    remove(tx, { id }) { tx.delete(rows, id); },
    team(tx, { id }) { tx.delete(rows, id); },
  } })) }) }]);
  const { act } = await world.finish(me.call(create, { title: "local" }));
  assert.equal(me.may(team).yes, false);
  assert.equal((await world.finish(me.call(undo, { act: act! }))).out.undone, 1);
  assert.equal([...me.all(rows)].length, 0);
  await device.close();
});

test("R13 finishing by mistake can be undone", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  const { act } = await world.finish(me.call(finish, { id: key }));
  assert.equal(await settle(world, me.call(undo, { act: act! })), "done");
  assert.equal(orbit.me.get(notes, key)!.status, "open");
});

test("R13b an agent that undoes cannot bring an acceptance back", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  await world.finish(me.call(accept, { id: key }, { press: orbit.press() }));
  await assert.rejects(world.finish(orbit.as(helper, "mcp").call(finish, { id: key })), { code: "person-only" });
  const { act } = await world.finish(me.call(finish, { id: key }));
  await settle(world, orbit.as(helper, "mcp").call(undo, { act: act! }));
  assert.notEqual(orbit.me.get(notes, key)!.status, "accepted");
});

async function pendingStamps(count: number) {
  const desk = await start(), { world, make, orbit, me } = desk, agent = orbit.as(helper, "mcp");
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = await make("memo " + i);
    ids.push(id);
    await assert.rejects(world.finish(agent.call(stamp, { id }, { key: id })), { code: "ask-first" });
  }
  const pending = ids.map(id => [...me.all(questions)].find(row => row.plan.records.some(record => record.id === id))!);
  return { ...desk, ids, pending, keys: pending.map(row => row.key), agent };
}

test("one question keeps its act and stale refusal; a call cannot also carry a group", { tags: ["ops.dispatch"] }, async () => {
  const { world, orbit, me, keys, ids, pending, agent, device } = await pendingStamps(2);
  const single = { question: keys[0]! };
  assert.equal(agree.input.check({ ...single, questions: keys }).ok, false);
  assert.equal(agree.input.check({}).ok, false);
  const approval = await world.finish(me.call(agree, single, { press: orbit.press() }));
  assert.ok(approval.act);
  const id = ids[0]!;
  const done = await world.finish(agent.call(stamp, { id }, { key: id, plan: pending[0]!.plan.seal }));
  assert.equal((await world.finish(orbit.store.log.find(done.act!)))?.cause, approval.act);
  await assert.rejects(world.finish(me.call(agree, single, { press: orbit.press() })), { code: "plan-changed" });
  await world.finish(me.call(rename, { id: ids[1]!, title: "changed" }));
  await assert.rejects(world.finish(me.call(agree, { question: keys[1]! }, { press: orbit.press() })), { code: "plan-changed" });
  assert.equal([...me.all(questions)].length, 1);
  await device.close();
});

test("one press approves two questions as distinct causes and is spent once", { tags: ["ops.dispatch"] }, async () => {
  const { world, orbit, me, keys, ids, pending, agent, device } = await pendingStamps(2);
  const input = { questions: keys }, press = orbit.press();
  const { out } = await world.finish(me.call(agree, input, { press }));
  assert.deepEqual(out.answers.map(answer => answer.status), ["approved", "approved"]);
  assert.notEqual(out.answers[0]!.act, out.answers[1]!.act);
  for (const [i, answer] of out.answers.entries()) {
    assert.equal(answer.question, keys[i]);
    assert.ok(answer.act);
    const id = ids[i]!, plan = pending[i]!.plan.seal;
    const done = await world.finish(agent.call(stamp, { id }, { key: id, plan }));
    assert.equal((await world.finish(orbit.store.log.find(done.act!)))?.cause, answer.act);
  }
  await assert.rejects(world.finish(me.call(agree, input, { press })), { code: "person-only" });
  await device.close();
});

test("an edited target in the middle does not approve a changed plan or block either neighbour", { tags: ["ops.dispatch"] }, async () => {
  const { world, orbit, me, keys, ids, device } = await pendingStamps(3);
  await world.finish(me.call(rename, { id: ids[1]!, title: "edited after the question" }));
  const { out } = await world.finish(me.call(agree, { questions: keys }, { press: orbit.press() }));
  assert.deepEqual(out.answers.map(answer => answer.status), ["approved", "plan-changed", "approved"]);
  assert.equal(out.answers[1]!.act, null);
  assert.deepEqual([...me.all(questions)].map(row => row.key), [keys[1]]);
  await device.close();
});

test("a repeated question spends one approval and a concurrent press cannot repeat the act", { tags: ["ops.dispatch"] }, async () => {
  const { world, orbit, me, keys, device } = await pendingStamps(1);
  const input = { questions: [...keys, ...keys] };
  const both = await world.finish(Promise.all([1, 2].map(() => me.call(agree, input, { press: orbit.press() }))));
  const answers = both.flatMap(done => done.out.answers);
  assert.deepEqual(answers.map(answer => answer.status).sort(), ["approved", "duplicate", "duplicate", "plan-changed"]);
  assert.equal(answers.filter(answer => answer.act).length, 1);
  await device.close();
});

test("only the person in the window can approve their own waiting questions", { tags: ["ops.dispatch"] }, async () => {
  const { world, orbit, me, keys, device } = await pendingStamps(1);
  const input = { questions: keys };
  const other = orbit.as({ person: "bob" }, "window");
  const result = await world.finish(other.call(agree, input, { press: orbit.press() }));
  assert.deepEqual(result.out.answers, [{ question: keys[0], status: "plan-changed", act: null }]);
  await assert.rejects(world.finish(orbit.as(me.by, "note").call(agree, input, { press: orbit.press() })), { code: "not-allowed" });
  await assert.rejects(world.finish(me.call(agree, input)), { code: "person-only" });
  for (const size of [0, 51]) await assert.rejects(world.finish(me.call(agree, { questions: Array(size).fill(keys[0]) }, { press: orbit.press() })), { code: "invalid" });
  assert.equal([...me.all(questions)].length, 1);
  await device.close();
});

test("a yes is for one agent, request and plan, and the resulting act names it", async () => {
  const { world, orbit, me, make } = await start(), id = await make(), agent = orbit.as(helper, "mcp");
  await assert.rejects(world.finish(agent.call(stamp, { id }, { key: "here" })), { code: "ask-first" });
  const question = [...me.all(questions)][0]!;
  assert.equal(question.by.agent?.id, helper.agent.id);
  const yes = (await world.finish(me.call(agree, { questions: [question.key] }, { press: orbit.press() }))).out.answers[0]!;
  assert.ok(yes.act);
  await world.run(world.now + 10_000);
  const options = { key: "here", plan: question.plan.seal };
  const other = orbit.as({ person: helper.person, agent: { id: "other" } }, "mcp");
  await assert.rejects(world.finish(other.call(stamp, { id }, options)), { code: "plan-changed" });
  await assert.rejects(world.finish(agent.call(stamp, { id }, { ...options, key: "there" })), { code: "plan-changed" });
  const done = await world.finish(agent.call(stamp, { id }, options));
  assert.equal((await world.finish(orbit.store.log.find(done.act!)))!.cause, yes.act);
  assert.equal(me.get(notes, id)!.at, question.at);
  assert.equal([...me.all(questions)].length, 0);
  assert.equal((await world.finish(me.call(agree, { questions: [question.key] }, { press: orbit.press() }))).out.answers[0]!.status, "plan-changed");
});

test("an unanswered plan is private to this person and disappears after one hour", async () => {
  const { world, device, orbit, me, make } = await start(), id = await make();
  const agent = orbit.as(helper, "agent");
  await assert.rejects(world.finish(agent.call(stamp, { id }, { key: "day" })), { code: "ask-first" });
  const question = [...me.all(questions)][0]!;
  const other = orbit.stay(orbit.as({ person: "bob" }, "window"), new AbortController().signal);
  assert.equal(other.get(questions, question.key), undefined);
  device.skew += 3_600_000;
  assert.equal([...me.all(questions)].length, 0);
  assert.equal((await world.finish(me.call(agree, { questions: [question.key] }, { press: orbit.press() }))).out.answers[0]!.status, "plan-changed");
});

test("undo keeps a later title when its missing predecessor has been skipped", { tags: ["store.stop-waiting"] }, async () => {
  assert.equal(stopWaiting.feature, "store.stop-waiting");
  const { world, orbit, me, make } = await start(), id = await make(), missing = "missingtitle.1";
  const later = await world.finish(orbit.store.commit({ by: me.by, via: "window", op: rename.id,
    do: [{ in: notes.id, id, seen: [missing], over: { title: [missing] }, set: { title: "Monday" } }] }));
  await world.finish(me.call(stopWaiting, { of: notes.id, key: id }));
  const result = await world.finish(me.call(undo, { act: later.act }));
  assert.deepEqual(result.out, { undone: 0, kept: [`${notes.id}/${id}/title`] });
  assert.equal(result.act, undefined);
  assert.ok(orbit.store.table(notes).heads(id, "title").some(h => h.value === "Monday"));
});

test("undo cannot collapse a settlement into the first of two rival titles; both can be chosen again", async () => {
  const { world, orbit, me, make } = await start(), id = await make(), first = me.get(notes, id)!.$.last.act;
  const write = (title: string) => world.finish(orbit.store.commit({ by: me.by, via: "window", op: rename.id,
    do: [{ in: notes.id, id, seen: [first], over: { title: [first] }, set: { title } }] }));
  const monday = await write("Monday"), friday = await write("Friday");
  const choose = (take: string) => world.finish(me.call(resolveConflict, { of: notes.id, key: id, field: "title", take }, { expect: me.get(notes, id)!.$.revision }));
  const settled = await choose(friday.act);
  const result = await world.finish(me.call(undo, { act: settled.act! }));
  assert.deepEqual(result.out, { undone: 0, kept: [`${notes.id}/${id}/title`] });
  assert.ok(result.plan!.says.en.includes(`${notes.id}/${id}/title`));
  assert.ok(result.plan!.says.en.includes(monday.act));
  assert.ok(result.plan!.says.en.includes(friday.act));
  assert.doesNotMatch(result.plan!.says.en, /Monday|Friday/);
  assert.doesNotMatch(result.plan!.says.zh, /Monday|Friday/);
  assert.equal(me.get(notes, id)!.title, "Friday");
  await choose(monday.act);
  assert.equal(me.get(notes, id)!.title, "Monday");
});

test("undoing a resolution over rival paths in a team never writes a now-private path into the shared log", { tags: ["ops.undo"] }, async () => {
  const rules = collection({
    id: "rules.paths", feature: "rules.paths", key: { id: text(40) },
    fields: { path: text(300), note: maybe(text(300)) },
  });
  const setRule = operation({
    id: "rules.set", feature: "rules.paths", does: "write", agent: "may", name: words("set"), what: words("set"),
    input: shape({ path: text(300), note: maybe(text(300)) }), writes: [writes(rules, { create: true, fields: ["path", "note"] })],
    says: () => "set",
  });
  const of = contract({ id: "rules", name: words("rules"), collections: [rules], operations: { setRule } });
  const privatePaths = new Set<string>();
  const mod = drive(of, () => ({ operations: {
    setRule: {
      checkUndo: async (act: any) => {
        for (const c of act.do) if (typeof c.set.path === "string" && privatePaths.has(c.set.path)) throw new Error("private");
      },
      do(tx: any, { path, note }: { path: string; note?: string }) {
        const set = { path, ...(note !== undefined && { note }) };
        if (tx.get(rules, "default")) tx.change(rules, "default", set);
        else tx.create(rules, set, { key: "default" });
      },
    },
  } }));
  const world = new World(2026), hub = new Hub(world), team = { kind: "team" as const, name: "Studio" };
  const ann = new Device(world, [deskModule, mod], "ann"), ben = new Device(world, [deskModule, mod], "ben");
  for (const device of [ann, ben]) { const setup = device.setup(); device.setup = () => ({ ...setup, workspace: team }); await device.open(); }
  const meet = async () => {
    for (const d of [ann, ben, ann, ben]) {
      await world.finish(hub.meet(d, "git"));
      await world.finish(d.orbit.still());
    }
  };
  const logAfter = (dev: Device) => {
    const before = new Map(dev.disk.names("log/").map(name => [name, dev.disk.peek(name) ?? ""]));
    return () => dev.disk.names("log/").map(name => (dev.disk.peek(name) ?? "").slice((before.get(name) ?? "").length)).join("");
  };
  await world.finish(ann.orbit.me.call(setRule, { path: "Notes/brief.md" }));
  await meet();
  const annRival = await world.finish(ann.orbit.me.call(setRule, { path: "Design/secret.md" }));
  const benRival = await world.finish(ben.orbit.me.call(setRule, { path: "Contracts/public.md" }));
  await meet();
  privatePaths.add("Design/secret.md");
  const retired = await world.finish(ann.orbit.me.call(setRule, { path: "Notes/resolved.md", note: "retired" }, { expect: ann.orbit.me.get(rules, "default")!.$.revision }));
  await meet();
  const annAdded = logAfter(ann), benAdded = logAfter(ben);
  const result = await world.finish(ann.orbit.me.call(undo, { act: retired.act! }));
  await meet();
  assert.deepEqual(result.out, { undone: 1, kept: ["rules.paths/default/path"] });
  const writtenAnn = annAdded(), writtenBen = benAdded();
  assert.equal(writtenAnn.includes("Design/secret.md"), false);
  assert.equal(writtenAnn.includes("Contracts/public.md"), false);
  assert.equal(writtenBen.includes("Design/secret.md"), false);
  assert.equal(writtenBen.includes("Contracts/public.md"), false);
  const undoAct = await world.finish(ann.orbit.store.log.find(result.act!));
  assert.ok(undoAct?.words?.includes("rules.paths/default/path"));
  assert.ok(undoAct?.words?.includes(annRival.act!));
  assert.ok(undoAct?.words?.includes(benRival.act!));
  assert.equal(undoAct?.words?.includes("Design/secret.md"), false);
  assert.equal(undoAct?.words?.includes("Contracts/public.md"), false);
});

test("choosing a rival needs both the right to leave the finished state and the right to enter the chosen one", { tags: ["ops.check-access"] }, async () => {
  const of = collection({ id: "case.rows", feature: "case.change", key: { id: text(30) }, fields: { status: text(30) } });
  const action = (id: string, agent: "never" | "asks" | "may", status: string, takes?: string) => operation({
    ...base(id), id: "case." + id, does: "write", agent, input: shape({}), says: () => id,
    writes: [writes(of, { only: { status: [status] }, ...(takes && { takes: { status: [takes] } }) })],
  });
  const submit = action("submit", "may", "review"), close = action("close", "never", "done"), reopen = action("reopen", "asks", "open", "done");
  const cases = contract({ id: "case", collections: [of], operations: { submit, close, reopen } });
  let canReopen = false;
  const { world, orbit, me } = await start([
    { of: cases, load: async () => ({ default: implement(cases, () => ({ operations: {
      submit: tx => tx.change(of, "item", { status: "review" }), close: tx => tx.change(of, "item", { status: "done" }),
      reopen: tx => tx.change(of, "item", { status: "open" }),
    } })) }) },
    guard({ may: ({ operation }) => operation === reopen && !canReopen ? { yes: false, code: "not-allowed", says: words("closed") } : { yes: true } }),
  ]);
  await world.finish(orbit.part("case").start());
  const write = (op: string, status: string) => world.finish(orbit.store.commit({ by: me.by, via: "window", op,
    do: [{ in: of.id, id: "item", made: true, seen: [], set: { status } }] }));
  const review = await write(submit.id, "review"), done = await write(close.id, "done");
  const row = () => me.get(of, "item")!, agent = orbit.as(helper, "agent");
  const pick = (take: string) => ({ of: of.id, key: "item", field: "status", take });
  const input = pick(review.act), options = { key: "choice", expect: row().$.revision };
  assert.equal(row().status, "done");
  await assert.rejects(world.finish(me.call(resolveConflict, input, options)), { code: "not-allowed" });
  canReopen = true;
  await assert.rejects(world.finish(agent.call(resolveConflict, input, options)), { code: "ask-first" });
  const plan = [...me.all(questions)][0]!.plan.seal;
  await world.finish(agent.call(resolveConflict, input, { ...options, plan, press: orbit.press(plan) }));
  assert.equal(row().status, "review");
  await assert.rejects(world.finish(agent.call(resolveConflict, pick(done.act), { expect: row().$.revision })), { code: "person-only" });
});

test("R14 a rule that answers later is no yes", async () => {
  const of = contract({ id: "access", name: words("access"), guards: true });
  const { world, orbit, me } = await start([{ of, load: async () => ({ default: implement(of, () => ({ guard: { sees: () => true, may: (async () => ({ yes: false, code: "forbidden", says: words("denied") })) as any } })) }) }]);
  assert.notEqual(await settle(world, me.call(add, { title: "x" })), "done");
});

test("R15 only the rights of what was really done are asked", async () => {
  const both = operation({ ...base("both"), id: "index.both", does: "write", agent: "may", says: () => "both", input: shape({ title: text(300) }), writes: [], with: [add, erase] });
  const of = contract({ id: "index", name: words("index"), needs: [desk], operations: { both } });
  const { world, me } = await start([
    drive(of, () => ({ operations: { both: (tx: any, { title }: any) => { tx.do(add, { title }); } } })),
    guard({ may: ({ operation }) => operation.id === "desk.erase" ? { yes: false, code: "not-allowed", says: words("only a maintainer deletes") } : { yes: true } }),
  ]);
  assert.equal(await settle(world, me.call(both, { title: "x" })), "done");
});

test("an agent sees the human version it replaces, but can revise its own title", async () => {
  const { world, orbit, make, me } = await start(), id = await make(), agent = orbit.as(helper, "agent");
  const expect = me.get(notes, id)!.$.revision;
  await assert.rejects(world.finish(agent.call(rename, { id, title: "blind" })), { code: "unseen" });
  await world.finish(me.call(rename, { id, title: "human" }));
  await assert.rejects(world.finish(agent.call(rename, { id, title: "stale" }, { expect })), { code: "changed" });
  await world.finish(agent.call(rename, { id, title: "agent" }, { expect: me.get(notes, id)!.$.revision }));
  await world.finish(agent.call(rename, { id, title: "second" }));
  assert.equal(me.get(notes, id)!.title, "second");
});

test("undo asks the guard about the reversal, not about finishing an already finished task", async () => {
  const checked: string[] = [];
  let done = false;
  const { world, me, make } = await start([guard({ may: ({ operation, changes }) => {
    if (done && operation === finish) return { yes: false, code: "not-allowed", says: words("already done") };
    if (done && changes?.length) checked.push(operation.id + ":" + changes[0].set.status);
    return { yes: true };
  } })]);
  const id = await make(), result = await world.finish(me.call(finish, { id }));
  done = true;
  await world.finish(me.call(undo, { act: result.act! }));
  assert.deepEqual(checked, ["ops.undo:open"]);
});

test("undoing keep cannot turn a stale deletion into one covering a concurrent edit", async () => {
  const { world, orbit, me, make } = await start(), id = await make(), first = me.get(notes, id)!.$;
  await world.finish(me.call(erase, { id }, { expect: first.revision }));
  await world.finish(orbit.store.commit({ by: { person: "bob" }, via: "window", op: rename.id,
    do: [{ in: notes.id, id, seen: [first.last.act], over: { title: [first.last.act] }, set: { title: "Bob's edit" } }] }));
  const kept = await world.finish(me.call(resolveConflict, { of: notes.id, key: id, take: "keep" }, { expect: me.get(notes, id)!.$.revision }));
  const result = await world.finish(me.call(undo, { act: kept.act! }));
  assert.deepEqual(result.out, { undone: 0, kept: [`${notes.id}/${id}/$gone`] });
  assert.equal(me.get(notes, id)!.title, "Bob's edit");
});

test("a team writer cannot hide an available solo writer or stand in for a personal or unavailable one", async () => {
  const fields = { title: text(40), accepted: maybe(flag()), voted: maybe(flag()) };
  const rows = collection({ id: "job.rows", feature: "job.add", key: { id: text(40) }, fields });
  const base = { feature: "job.add", name: words("job"), what: words("job"), says: () => "job", does: "write", input: shape(fields) } as const;
  const create = operation({ ...base, id: "job.create", agent: "may", writes: [writes(rows, { create: true })] });
  const team = operation({ ...base, id: "job.team", agent: "may", when: { workspace: "team" }, writes: [writes(rows, { fields: ["title", "accepted", "voted"] })] });
  const title = operation({ ...base, id: "job.title", agent: "may", writes: [writes(rows, { fields: ["title"] })] });
  const accept = operation({ ...base, id: "job.accept", agent: "never", writes: [writes(rows, { fields: ["accepted"] })] });
  const of = contract({ id: "job", collections: [rows], operations: { create, team, title, accept } });
  const { world, orbit } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    create(tx, input) { tx.create(rows, input); },
    team() {}, title() {}, accept() {},
  } })) }) }]);
  const agent = orbit.as(helper, "agent");
  await world.finish(agent.call(create, { title: "Mine" }));
  await assert.rejects(world.finish(agent.call(create, { title: "Final", accepted: true })), { code: /^(?:person-only|off)$/ });
  await assert.rejects(world.finish(agent.call(create, { title: "Vote", voted: true })), { code: "off" });
  assert.deepEqual([...orbit.me.all(rows)].map(row => row.title), ["Mine"]);
});

test("a new record may start with defaults that need approval to restore, but never a personal value", async () => {
  const rows = collection({ id: "job.rows", feature: "job.add", key: { id: text(40) }, fields: { archived: flag() } });
  const base = { feature: "job.add", name: words("job"), what: words("job"), says: () => "job", does: "write", input: shape({ archived: flag() }) } as const;
  const create = operation({ ...base, id: "job.create", agent: "may", writes: [writes(rows, { create: true })] });
  const restore = operation({ ...base, id: "job.restore", agent: "asks", writes: [writes(rows, { only: { archived: [false] } })] });
  const archive = operation({ ...base, id: "job.archive", agent: "never", writes: [writes(rows, { only: { archived: [true] } })] });
  const of = contract({ id: "job", collections: [rows], operations: { create, archive, restore } });
  const { world, orbit } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    create(tx, { archived }) { tx.create(rows, { archived }); },
    restore() {}, archive() {},
  } })) }) }]);
  const caller = orbit.as(helper, "agent");
  await world.finish(caller.call(create, { archived: false }));
  await assert.rejects(world.finish(caller.call(create, { archived: true })), { code: "person-only" });
  assert.equal([...orbit.me.all(rows)].length, 1);
});

test("only a declared withdrawal can reply and clear a judgement without a revision", async () => {
  const id = text(50), threads = collection({ id: "talk.threads", feature: "talk.reply", key: { id },
    fields: { last: text(100), resolved: maybe(flag()) }, countsFor: { resolved: ["last"] }, quiet: ["last"] });
  const base = { feature: "talk.reply", name: words("reply"), what: words("reply"), says: () => "reply", does: "write", agent: "may" } as const;
  const create = operation({ ...base, id: "talk.create", input: shape({ id }), writes: [writes(threads, { create: true })] });
  const reply = operation({ ...base, id: "talk.reply", input: shape({ id, last: text(100) }), writes: [writes(threads, { fields: ["resolved", "last"], only: { resolved: [null] } })] });
  const judge = operation({ ...base, id: "talk.judge", input: shape({ id, done: flag() }), writes: [writes(threads, { fields: ["resolved"] })] });
  const of = contract({ id: "talk", collections: [threads], operations: { create, reply, judge } });
  const { world, orbit, me } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    create(tx, { id }) { tx.create(threads, { last: "first" }, { key: id }); },
    judge(tx, { id, done }) { tx.change(threads, id, { resolved: done ? true : null }); },
    reply(tx, { id, last }) { tx.change(threads, id, { last, resolved: null }); },
  } })) }) }]);
  const one = { id: "a" };
  await world.finish(me.call(create, one));
  await assert.rejects(world.finish(me.call(judge, { ...one, done: false })), { code: "unseen" });
  for (const caller of [me, orbit.as(helper, "cli")]) {
    await world.finish(me.call(judge, { ...one, done: true }, { expect: me.get(threads, one.id)!.$.revision }));
    await world.finish(caller.call(reply, { ...one, last: caller.via }));
    assert.equal(me.get(threads, one.id)!.resolved, null);
    assert.equal(me.get(threads, one.id)!.last, caller.via);
  }
});

test("one drag judges the card and both subtasks with one press, or names the stale subtask and writes none", async () => {
  const id = text(50), card = collection({ id: "card.items", feature: "card.drag", key: { id }, fields: { title: text(50), done: maybe(flag()) }, countsFor: { done: ["title"] } });
  const base = { feature: "card.drag", name: words("card"), what: words("card"), says: () => "card", does: "write" } as const;
  const put = operation({ ...base, id: "card.put", input: shape({ id, title: text(50) }), agent: "may", writes: [writes(card, { create: true, fields: ["title"] })] });
  const judge = operation({ ...base, id: "card.judge", input: shape({ id }), agent: "never", writes: [writes(card, { fields: ["done"] })] });
  const move = operation({ ...base, id: "board.move", input: shape({ ids: list(id, 10) }), agent: "never", writes: [], with: [judge] });
  const owner = contract({ id: "card", collections: [card], operations: { put, judge } });
  const board = contract({ id: "board", needs: [owner], operations: { move } });
  const { world, orbit, me } = await start([
    { of: owner, load: async () => ({ default: implement(owner, () => ({ operations: {
      put(tx, { id, title }) { if (tx.get(card, id)) tx.change(card, id, { title }); else tx.create(card, { title }, { key: id }); },
      judge(tx, { id }) { tx.change(card, id, { done: true }); },
    } })) }) },
    { of: board, load: async () => ({ default: implement(board, () => ({ operations: {
      move(tx, { ids }) { for (const id of ids) tx.do(judge, { id }); },
    } })) }) },
  ]);
  const ids = ["parent", "first", "second"];
  for (const id of ids) await world.finish(me.call(put, { id, title: id }));
  const drawn = () => ids.map(id => me.get(card, id)!.$.revision);
  const expect = drawn();
  await world.finish(me.call(put, { id: "second", title: "edited" }));
  await assert.rejects(world.finish(me.call(move, { ids }, { press: orbit.press() })), { code: "unseen" });
  await assert.rejects(world.finish(me.call(move, { ids }, { expect: expect.slice(0, 2), press: orbit.press() })), { code: "unseen" });
  await assert.rejects(world.finish(me.call(move, { ids }, { expect, press: orbit.press() })), (e: any) => e.code === "changed" && JSON.stringify(e.detail).includes("second"));
  assert.ok(ids.every(id => !me.get(card, id)!.done));
  await world.finish(me.call(move, { ids }, { expect: drawn(), press: orbit.press() }));
  assert.ok(ids.every(id => me.get(card, id)!.done));
});

test("only takeOver can carry another person's vote and the import gives no authorship", { tags: ["store.late-files"] }, async () => {
  const ballots = collection({ id: "poll.ballots", feature: "poll.vote", key: { id: text(40) }, fields: { votes: byPerson(flag()) } });
  const bring = operation({ ...base("bring"), id: "poll.bring", does: "write", agent: "never", input: shape({ old: flag() }),
    writes: [writes(ballots, { create: true, fields: ["votes"] })], says: () => "bring" });
  const of = contract({ id: "poll", collections: [ballots], operations: { bring } });
  const { world, orbit, me } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    bring(tx, { old }) {
      const values = { votes: { ada: true } };
      if (old) tx.takeOver(ballots, "old", { from: "team", place: "poll", values });
      else tx.create(ballots, values, { key: "new" });
    },
  } })) }) }], "bob");
  const call = (old: boolean) => world.finish(me.call(bring, { old }, { press: orbit.press() }));
  await call(true);
  assert.equal(me.get(ballots, "old")!.votes.ada, true);
  const vote = me.wrote(ballots, "old", "votes", "ada")!;
  assert.equal(vote.old?.broughtBy?.person, "bob");
  assert.equal(vote.by, undefined);
  await assert.rejects(call(false), { code: "forbidden" });
});

test("R19 what one device takes from a colleague's vote, the other takes too", async () => {
  const world = new World(), ada = await start([], "ada", world), bob = await start([], "bob", world);
  const carry = async (from: Device, to: Device) => { for (const name of from.disk.names("log/")) to.disk.put(name, from.disk.peek(name)!); await world.run(); };
  const key = await ada.make();
  const cast = await world.finish(ada.me.call(vote, { id: key, value: "yes" }));
  await carry(ada.device, bob.device);
  const result = await settle(world, bob.me.call(undo, { act: cast.act! }), 500);
  await carry(bob.device, ada.device);
  assert.deepEqual(ada.orbit.me.get(notes, key)!.votes, bob.orbit.me.get(notes, key)!.votes, result);
});

test("R20 a person has time to read the plan before he says yes", async () => {
  const { world, orbit, make } = await start(), key = await make(), agent = orbit.as(helper, "mcp");
  let plan: any;
  await settle(world, agent.call(stamp, { id: key }, { key: "k" }).then(undefined, (error: any) => { plan = error.detail; }));
  await world.run(world.now + 5000);
  assert.equal(await settle(world, agent.call(stamp, { id: key }, { key: "k", plan: plan.seal, press: orbit.press(plan.seal) })), "done");
});
