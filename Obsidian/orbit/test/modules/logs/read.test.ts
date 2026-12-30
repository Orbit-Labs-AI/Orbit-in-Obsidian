import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule, commentOf, comments, createComment } from "../../../src/contracts/comment.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { exportReport, getRun, listEntries, logsModule, recordIncident, recordRun } from "../../../src/contracts/logs.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import type { Act, Change, Context, Day, Event, Eye, Module, Moment, Words } from "../../../src/kernel/index.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { journal } from "../../../src/modules/logs/read.ts";
import { forged, join, SignedSeat, sync } from "../identity/signed-seats.ts";
import { taskModules } from "../task/fixture.ts";

test("a journal page, run and report show only the caller's records and strip content unless the owner includes it", { tags: ["logs.acts", "logs.runs", "logs.report", "logs.agent-read"] }, async () => {
  let own!: Context["own"];
  const logs: Module = { of: logsModule, load: async () => {
    const { default: start } = await import("../../../src/modules/logs/index.ts");
    return { default: (context, caller) => { own = context.own; return start(context, caller); } };
  } };
  const world = new World(225), device = new Device(world, [logs], "alex");
  const orbit = await device.open(), { me } = orbit;
  try {
    await world.finish(orbit.part("logs").start());
    const at = new Date(world.now).toISOString() as Moment, day = at.slice(0, 10) as Day;
    await world.finish(own.call(recordIncident, { kind: "job", at, code: "disk", message: "Report /Users/alex/Folder/note.md", where: "worker", person: "alex" }));
    await world.finish(own.call(recordRun, {
      run: "run:plan", request: "request:one", person: "alex", agent: "writer", started: at, outcome: "answered",
      ended: new Date(Date.parse(at) + 250).toISOString() as Moment, question: "Schedule Tuesday",
      read: [{ title: "Plan", at: "file:plan", private: true, kind: "note" }],
    }));
    const first = (await world.finish(me.call(listEntries, { day, limit: 1 }))).out;
    assert.ok(first.next);
    const second = (await world.finish(me.call(listEntries, { day, before: first.next }))).out;
    assert.equal(second.next, null);
    assert.deepEqual([first.entries[0]!.source, second.entries[0]!.source].sort(), ["incident", "run"]);
    const detail = (await world.finish(me.call(getRun, { request: "request:one" }))).out;
    assert.equal(detail.durationMs, 250);
    assert.equal(detail.read[0]?.title, "Plan");
    const outsider = orbit.as({ person: "sam" }, "cli");
    const hidden = (await world.finish(outsider.call(listEntries, { day }))).out;
    assert.deepEqual([hidden.entries.length, hidden.daysAvailable.length, hidden.droppedOnDay], [0, 0, 0]);
    await assert.rejects(world.finish(outsider.call(getRun, { run: "run:plan" })), { code: "not-found" });
    const input = { day, runs: ["run:plan" as const] };
    const clean = (await world.finish(me.call(exportReport, input))).out;
    assert.equal(clean.counts.entries, 2);
    assert.equal(clean.counts.runs, 1);
    assert.equal(clean.bytes, new TextEncoder().encode(clean.text).length);
    assert.doesNotMatch(clean.text, /alex|writer|Schedule|Tuesday|Plan|Folder|Users|Report/);
    const explicit = (await world.finish(me.call(exportReport, { ...input, includeContents: true, includeNames: true }))).out;
    assert.match(explicit.text, /Schedule Tuesday/);
    assert.doesNotMatch(explicit.text, /\/Users\/alex/);
    const agent = orbit.as({ person: "alex", agent: { id: "writer" } }, "agent");
    await assert.rejects(world.finish(agent.call(exportReport, { ...input, includeNames: true })), { code: "agent-unredacted" });
    orbit.report("worker", new Error("never write this prompt"));
    await world.finish(orbit.still());
    const failures = (await world.finish(me.call(listEntries, { day, kind: "failed" }))).out.entries;
    assert.equal(failures.length, 2);
    assert.ok(failures.some(one => one.private && one.reason === "failed"));
    assert.doesNotMatch(JSON.stringify(failures), /never write this prompt/);
  } finally { await device.close(); }
});


const OTHER: Words = { zh: "其他操作", en: "Another action" };

function fakeJournal(opts: {
  readonly ops?: readonly { readonly id: string; readonly name: Words }[];
  readonly acts: readonly { readonly op: string; readonly do: readonly { readonly in: string; readonly id: string; readonly set?: Record<string, unknown> }[]; readonly happened?: readonly { readonly event: { readonly id: string; readonly name: Words; readonly of?: unknown }; readonly index?: number }[] }[];
  readonly names?: Readonly<Record<string, string>>;
  readonly files?: Readonly<Record<string, { readonly path: string; readonly gone: boolean }>>;
  readonly comments?: Readonly<Record<string, { readonly thread: string }>>;
  readonly threads?: Readonly<Record<string, { readonly on: string }>>;
  readonly identity?: { readonly code: undefined; load(): Promise<IdentityReads> };
}) {
  const at = "2026-12-30T01:00:00.000Z";
  const ensureOp = { id: "document.ensure-key", name: { zh: "获取或分配文件编号", en: "Ensure file key" } };
  const ops = [...(opts.ops ?? [ensureOp])];
  const parts = [{ of: { id: "fake", operations: Object.fromEntries(ops.map(one => [one.id, one])), collections: [] } }];
  const context = {
    me: "alex", device: "dev-1", now: () => Date.parse(at), say: (words: Words) => words.zh, isOn: () => true,
    workspace: { kind: opts.identity ? "team" : "solo" }, isPrivateAct: () => false,
    defer: () => {}, items: (point: unknown, show: (items: readonly unknown[]) => void) => { show(point === identityReads && opts.identity ? [opts.identity] : []); return () => {}; },
    modules: (show: (parts: readonly unknown[]) => void) => { show(parts); return () => {}; },
  } as unknown as Context;
  const names = opts.names ?? {}, files = opts.files ?? {}, comments = opts.comments ?? {}, threads = opts.threads ?? {};
  const pastActs = opts.acts.map((one, n) => {
    const doList: Change[] = one.do.map(c => ({ in: c.in, id: c.id, set: c.set ?? {}, seen: [] }));
    const act = { v: 1 as const, act: "abcdef012345." + (n + 1), n: n + 1, at, by: { person: "alex" }, device: "dev-1", via: "ui", op: one.op, do: doList };
    const happened = (one.happened ?? []).map(h => ({
      event: { id: h.event.id, kind: "event" as const, feature: "task.act", name: h.event.name, of: h.event.of ?? { id: one.do[0]?.in ?? "task.tasks", shownAs: "title" }, is: "created" as const },
      change: doList[h.index ?? 0]!,
    }));
    return { act, fresh: false, stamp: { act: act.act, n: act.n, at, by: act.by, device: act.device }, happened: happened as never };
  });
  const eye = {
    by: { person: "alex" }, signal: new AbortController().signal, readPrivate: () => true,
    all: () => [], may: () => ({ yes: true }),
    get: (of: { id: string }, id: string) => {
      if (of.id === "document.files") return files[id];
      if (of.id === "comment.comments") return comments[id];
      if (of.id === "comment.threads") return threads[id];
      return undefined;
    },
    nameOf: (key: string) => names[key] ?? key,
    past: async () => ({ acts: pastActs, next: null, arrived: "", since: null }),
  } as unknown as Eye;
  return () => journal(context).listEntries({ day: at.slice(0, 10) as Day }, eye);
}

test("an act without an event takes its declared operation name, and an unknown old operation is another action, never its raw id", { tags: ["logs.acts"] }, async () => {
  const list = fakeJournal({
    acts: [
      { op: "document.ensure-key", do: [{ in: "document.files", id: "file:f1" }] },
      { op: "document.ensure-key", do: [] },
      { op: "retired.from-old", do: [{ in: "old.rows", id: "task:t9" }] },
    ],
    files: { "file:f1": { path: "Notes/Guide.md", gone: false } },
  });
  const { entries } = await list();
  assert.deepEqual(entries[2]!.title, { zh: "获取或分配文件编号 · Guide", en: "Ensure file key · Guide" });
  assert.deepEqual(entries[1]!.title, { zh: "获取或分配文件编号", en: "Ensure file key" });
  assert.deepEqual(entries[0]!.title, OTHER);
  for (const entry of entries) assert.ok(!entry.title.zh.includes(".") && !entry.title.en.includes(".key"), JSON.stringify(entry.title));
});

test("in a team an act counts for whom its proof names: what nobody has signed names nobody, also when it says it was me, and can’t be undone", { tags: ["logs.acts"] }, async t => {
  const world = new SigningWorld(4133), kit: Module[] = [
    { of: logsModule, load: () => import("../../../src/modules/logs/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
  ];
  const ann = await SignedSeat.at(world, "Ann", kit), bob = await SignedSeat.at(world, "Bob", kit), on = { item: "file:k7m2q9xd4p" as const };
  t.after(async () => { await ann.close(); await bob.close(); });
  await join(ann, bob);
  const { comment: mine } = await ann.call(createComment, { on, text: "By Ann" }), { comment: his } = await bob.call(createComment, { on, text: "By Bob" });
  await sync(ann, bob);
  const lie = (seat: SignedSeat, writer: string) => forged(seat, writer, createComment.id, { in: comments.id, id: commentOf(writer), made: true, seen: [], set: { said: { text: "Never said", names: [] } } });
  await ann.receive(lie(ann, "forgedforann"), lie(bob, "forgedforbob"));
  const made = (key: typeof mine) => ann.me.get(comments, key)!.$.made.act;
  const rows = async (more = {}) => new Map((await ann.call(listEntries, { ...more })).entries.filter(one => one.op === createComment.id).map(one => [one.act, [one.kind, one.by, one.canUndo]]));
  const byBob = [made(his), ["incoming", { person: bob.person, agent: null }, false]] as const, nobody = ["incoming", null, false];
  assert.deepEqual(await rows(), new Map<unknown, unknown>([[made(mine), ["mine", { person: ann.person, agent: null }, true]], byBob, ["forgedforann.1", nobody], ["forgedforbob.1", nobody]]));
  assert.deepEqual(await rows({ person: bob.person }), new Map([byBob]));
});

test("where nobody can say who wrote an act the log stays readable, names nobody and says so", { tags: ["logs.acts"] }, async () => {
  const { entries, missing, incomplete } = await fakeJournal({ acts: [{ op: "document.ensure-key", do: [] }], identity: { code: undefined, load: async () => { throw new Error("broken"); } } })();
  assert.deepEqual([entries.map(one => [one.kind, one.by, one.canUndo]), missing.map(one => one.source), incomplete], [[["incoming", null, false]], ["identity"], true]);
});

test("a row names what happened to which item from its standing readable title, and a gone or unreadable item leaves the event alone", { tags: ["logs.acts"] }, async () => {
  const created = { id: "task.created", name: { zh: "新任务", en: "New task" } };
  const list = fakeJournal({
    acts: [
      { op: "task.create", do: [{ in: "task.tasks", id: "task:a", set: { title: "Old words in the act" } }], happened: [{ event: created }] },
      { op: "task.create", do: [{ in: "task.tasks", id: "task:gone", set: { title: "Deleted task title" } }], happened: [{ event: created }] },
      { op: "task.create", do: [{ in: "task.tasks", id: "task:secret", set: { title: "Private secret title" } }], happened: [{ event: created }] },
    ],
    names: { "task:a": "写勺嘴鹬的图注" },
  });
  const { entries } = await list();
  const byItem = (id: string) => entries.find(one => one.item === id)!;
  assert.deepEqual(byItem("task:a").title, { zh: "新任务 · 写勺嘴鹬的图注", en: "New task · 写勺嘴鹬的图注" });
  assert.deepEqual(byItem("task:gone").title, { zh: "新任务", en: "New task" });
  assert.deepEqual(byItem("task:secret").title, { zh: "新任务", en: "New task" });
  assert.ok(!JSON.stringify(entries.map(one => one.title)).includes("Private secret title"));
  assert.ok(!JSON.stringify(entries.map(one => one.title)).includes("Deleted task title"));
});

test("a task row shows its title when drawn, and no title is written into a record or copied into a report unless names are ticked", { timeout: 45_000, tags: ["logs.acts", "logs.report"] }, async () => {
  const logs: Module = { of: logsModule, load: async () => ({ default: (await import("../../../src/modules/logs/index.ts")).default }) };
  const world = new World(226), device = new Device(world, [logs, ...taskModules], "alex");
  const orbit = await device.open();
  try {
    await world.finish(orbit.part("logs").start());
    const day = new Date(world.now).toISOString().slice(0, 10) as Day;
    const created = (await world.finish(orbit.me.call(createTask, { title: "Write the captions" }))).out;
    await world.finish(orbit.still());
    const page = (await world.finish(orbit.me.call(listEntries, { day, limit: 50 }))).out;
    const row = page.entries.find(one => one.source === "act" && one.item === created.tasks[0])!;
    assert.ok(row, JSON.stringify(page.entries.map(one => [one.source, one.title, one.item])));
    assert.equal(row.title.en, "New task · Write the captions");
    assert.equal(row.title.zh, "新任务 · Write the captions");
    const taskKey = created.tasks[0]!;
    const record = orbit.me.get(tasks, taskKey)!;
    assert.equal(record.title, "Write the captions");
    assert.ok(!Object.values(record).some(value => typeof value === "string" && value.includes(" · ")), JSON.stringify(record));
    const report = (await world.finish(orbit.me.call(exportReport, { day, includeState: false }))).out;
    assert.ok(!report.text.includes("Write the captions"), report.text);
    const named = (await world.finish(orbit.me.call(exportReport, { day, includeState: false, includeNames: true }))).out;
    assert.ok(named.text.includes("Write the captions"), named.text);
  } finally { await device.close(); }
});

test("a comment row names the note or thing its thread stands on through the reader's rights, and leaves the event alone when that is gone", { tags: ["logs.acts"] }, async () => {
  const written = { id: "comment.written", name: { zh: "有新评论", en: "A comment was written" } };
  const list = fakeJournal({
    acts: [
      { op: "comment.create", do: [{ in: "comment.comments", id: "comment:1" }], happened: [{ event: written }] },
      { op: "comment.reply", do: [{ in: "comment.comments", id: "comment:2" }], happened: [{ event: written }] },
    ],
    comments: { "comment:1": { thread: "thread:1" }, "comment:2": { thread: "thread:2" } },
    threads: { "thread:1": { on: "task:parent" }, "thread:2": { on: "task:gone-parent" } },
    names: { "task:parent": "核对潮位" },
  });
  const { entries } = await list();
  const c1 = entries.find(one => one.item === "comment:1") ?? entries.find(one => one.title.zh.includes("潮位"))!;
  const c2 = entries.find(one => one.item === "comment:2") ?? entries.find(one => one.title.zh === "有新评论")!;
  assert.deepEqual(c1.title, { zh: "有新评论 · 核对潮位", en: "A comment was written · 核对潮位" });
  assert.deepEqual(c2.title, { zh: "有新评论", en: "A comment was written" });
});
