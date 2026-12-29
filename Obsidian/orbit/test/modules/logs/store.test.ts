import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  clearIncidents, clearRuns, incidentDays, logLimits, logsModule, recordIncident, recordRun, runs,
} from "../../../src/contracts/logs.ts";
import {
  collection, contract, implement, key, operation, Refusal, shape, text, writes, type Context, type Module, type Orbit,
} from "../../../src/kernel/index.ts";
import { modules as registeredModules } from "../../../src/modules/index.ts";
import { clip, normalizeAddress } from "../../../src/modules/logs/sanitize.ts";
import { stripSecrets } from "../../../src/shared/secret.ts";
import { Device, World } from "../../kit/world/world.ts";

let own!: Context["own"], neighbour!: Context["own"];
const logs: Module = { of: logsModule, load: async () => {
  const { default: start } = await import("../../../src/modules/logs/index.ts");
  return { default: (context, caller) => { own = context.own; return start(context, caller); } };
} };

const notesCol = collection({
  id: "demo.notes",
  feature: "demo.notes",
  name: { zh: "测试记录", en: "Demo notes" },
  key: { id: key("note") },
  fields: { title: text(200) },
});
const createDemoNote = operation({
  id: "demo.create-note",
  feature: "demo.notes",
  does: "write",
  agent: "may",
  name: { zh: "新建测试记录", en: "Create demo note" },
  what: { zh: "用于验证日志守卫不干扰其他模块且清空本机日志不影响工作空间记录。", en: "Verifies logs guard does not interfere with other modules and local clearing leaves workspace records intact." },
  input: shape({ title: text(200) }),
  output: shape({ id: key("note") }),
  writes: [writes(notesCol, { create: true })],
  says: () => "demo",
});
const demoContract = contract({
  id: "demo",
  name: { zh: "测试模块", en: "Demo module" },
  what: { zh: "伴随测试模块。", en: "Companion test module." },
  collections: [notesCol],
  operations: { createDemoNote },
});
const demo: Module = {
  of: demoContract,
  load: async () => ({
    default: implement(demoContract, context => {
      neighbour = context.own;
      return { operations: { createDemoNote: (tx, { title }) => ({ id: tx.create(notesCol, { title }) }) } };
    }),
  }),
};

async function openWithLog(world: World, device: Device): Promise<Orbit> {
  const orbit = await device.open();
  await world.finish(orbit.part("logs").start());
  return orbit;
}

const makeDayIso = (offsetDays: number): string => {
  const ms = Date.UTC(2026, 11, 10, 9, 0, 0) + offsetDays * 86_400_000;
  return new Date(ms).toISOString();
};

test("logs module is registered in src/modules/index.ts", { tags: ["logs.incidents"] }, () => {
  ok(registeredModules.some(entry => entry.of === logsModule));
});

test("only the module itself writes the log: the window, an agent, the command line, another module and another person are refused, and other modules are left alone", { tags: ["logs.incidents", "logs.runs"] }, async () => {
  const world = new World();
  const device = new Device(world, [logs, demo], "ada");
  const orbit = await openWithLog(world, device);
  await world.finish(orbit.part("demo").start());

  const offered = orbit.offered({ person: "ada", agent: { id: "alphaino" } }, "agent");
  for (const op of [recordIncident, recordRun, clearIncidents, clearRuns]) {
    strictEqual(offered.some(item => item.id === op.id), false);
  }
  strictEqual(offered.some(item => item.id === createDemoNote.id), true);

  const strangers = [
    ["another module", neighbour],
    ["something automatic", orbit.as({ person: "ada" }, "automatic")],
    ["the command line", orbit.as({ person: "ada" }, "cli")],
    ["whoever calls himself the module", orbit.as({ person: "ada" }, "module")],
    ["an agent", orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent")],
    ["an agent that calls itself the module", orbit.as({ person: "ada", agent: { id: "alphaino" } }, "module")],
    ["another person", orbit.as({ person: "bob" }, "window")],
  ] as const;
  for (const [who, speaker, press] of [["the window", orbit.me, undefined] as const, ...strangers.flatMap(([who, speaker]) => [[who, speaker, undefined], [who, speaker, orbit.press()], [who, speaker, orbit.press()]] as const)]) {
    const refused = (error: unknown) => error instanceof Refusal && ["not-allowed", "person-only"].includes(error.code);
    await rejects(() => world.finish(speaker.call(recordIncident, { kind: "error", where: "sync", code: "offline", message: "no net" }, { press })), refused, who);
    await rejects(() => world.finish(speaker.call(recordRun, {
      run: "run:r1", request: "request:q1", agent: "alphaino", person: "ada", started: "2026-12-29T03:00:00.000Z", outcome: "running", question: "hello",
    }, { press })), refused, who);
  }
  deepStrictEqual([[...orbit.me.all(incidentDays)].length, [...orbit.me.all(runs)].length], [0, 0]);

  const { out } = await world.finish(own.call(recordIncident, {
    at: "2026-12-29T03:05:00.000Z",
    kind: "refused",
    where: "task",
    code: "unseen",
    op: "task.delete",
    person: "ada",
    item: "file:Projects\\Q1\\Plan.md",
    message: "Failed with sk-ant-api03-SECRET1234567890 and https://api.example.test/?token=abc12345",
  }));

  strictEqual(out.day, "day:2026-12-29");
  strictEqual(out.trimmed, 0);
  strictEqual(orbit.store.log.files.size, 0);

  const row = orbit.me.get(incidentDays, "day:2026-12-29");
  ok(row);
  strictEqual(row.date, "2026-12-29");
  const saved = row.entries[out.id];
  ok(saved);
  strictEqual(saved.item, "file:Projects/Q1/Plan.md");
  strictEqual(saved.message.includes("SECRET"), false);
  strictEqual(saved.message.includes("abc12345"), false);
  ok(saved.message.includes("[redacted]"));

  const bob = orbit.stay(orbit.as({ person: "bob" }, "window"), new AbortController().signal);

  const created = await world.finish(orbit.as({ person: "bob" }, "window").call(createDemoNote, { title: "Shared note" }));
  strictEqual(bob.get(notesCol, created.out.id)?.title, "Shared note");
});

test("secret stripping, Windows path normalization and surrogate-safe clipping cover all common token formats", { tags: ["logs.incidents"] }, () => {
  // Put together here, because the check of the repository refuses whatever looks like a real key.
  const sample = [
    "ant=sk-ant-api03-ABCDEF1234567890",
    "oa=sk-proj-1234567890abcdef123456",
    "gh=ghp_" + "1234567890abcdefghij1234567890",
    "pat=github_pat_1234567890abcdefghij123456",
    "aws=AKIA" + "IOSFODNN7EXAMPLE",
    "jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF1234567890",
    "hdr=Bearer superSecretTokenValue12345",
    "url=https://alice:hunter2@api.example.test/v1?api_key=xyz999&keep=ok",
    "-----BEGIN RSA " + "PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
  ].join(" ");
  const cleaned = stripSecrets(sample);
  for (const leaked of ["ABCDEF1234567890", "1234567890abcdef", "ghp_", "github_pat_", "AKIA", "IOSFODNN7EXAMPLE", "eyJhbGci", "superSecretTokenValue12345", "hunter2", "xyz999", "MIIEowIBAAKCAQEA"]) {
    strictEqual(cleaned.includes(leaked), false, `secret leaked: ${leaked}`);
  }
  ok(cleaned.includes("keep=ok"));
  strictEqual(normalizeAddress("file:Work\\Docs\\Spec.md#^s1", 200), "file:Work/Docs/Spec.md#^s1");
  strictEqual(normalizeAddress("task:12345", 200), "task:12345");
  const clipped = clip("😀".repeat(20), 5);
  strictEqual(clipped.isWellFormed(), true);
  ok(clipped.length <= 5);
});

test("error storm trims oldest entries deterministically and increments dropped without too-many", { tags: ["logs.incidents"] }, async () => {
  const world = new World();
  const device = new Device(world, [logs], "ada");
  const orbit = await openWithLog(world, device);
  await world.run();

  const total = logLimits.incidentsPerDay + 15;
  for (let i = 0; i < total; i++) {
    const sec = String(i % 60).padStart(2, "0");
    const min = String(Math.floor(i / 60)).padStart(2, "0");
    await world.finish(own.call(recordIncident, {
      at: `2026-12-29T04:${min}:${sec}.000Z`,
      kind: "error",
      where: "sync",
      code: `err-${i}`,
      message: `incident #${i}`,
    }));
  }

  const row = orbit.me.get(incidentDays, "day:2026-12-29");
  ok(row);
  strictEqual(Object.keys(row.entries).length, logLimits.incidentsPerDay);
  strictEqual(row.dropped, 15);
  const codes = new Set(Object.values(row.entries).map(e => e.code));
  strictEqual(codes.has("err-0"), false);
  strictEqual(codes.has("err-14"), false);
  strictEqual(codes.has("err-15"), true);
  strictEqual(codes.has(`err-${total - 1}`), true);

  // Identical millisecond bursts produce distinct IDs without overwriting earlier entries.
  const a = await world.finish(own.call(recordIncident, {
    at: "2026-12-29T05:00:00.000Z", kind: "error", where: "sync", code: "same", message: "dup",
  }));
  const b = await world.finish(own.call(recordIncident, {
    at: "2026-12-29T05:00:00.000Z", kind: "error", where: "sync", code: "same", message: "dup",
  }));
  strictEqual(a.out.id !== b.out.id, true);
});

test("device collection evicts days beyond 14 and survives abrupt kill/reopen on local disk", { tags: ["logs.incidents"] }, async () => {
  const world = new World();
  const device = new Device(world, [logs], "ada");
  let orbit = await openWithLog(world, device);
  await world.run();

  for (let d = 0; d < logLimits.incidentDays + 4; d++) {
    await world.finish(own.call(recordIncident, {
      at: makeDayIso(d),
      kind: "job",
      where: "search",
      code: "timeout",
      message: `day ${d}`,
    }));
  }

  const kept = [...orbit.me.all(incidentDays)];
  strictEqual(kept.length, logLimits.incidentDays);
  strictEqual(orbit.me.get(incidentDays, "day:2026-12-10"), undefined);
  strictEqual(orbit.me.get(incidentDays, "day:2026-12-13"), undefined);
  ok(orbit.me.get(incidentDays, "day:2026-12-14"));
  ok(orbit.me.get(incidentDays, "day:2026-12-27"));

  device.cut("killed");
  orbit = await openWithLog(world, device);
  await world.run();
  strictEqual([...orbit.me.all(incidentDays)].length, logLimits.incidentDays);
  ok(orbit.me.get(incidentDays, "day:2026-12-27"));
});

test("run trace upserts start/checkpoint/end with sticky privacy, bounded refs and Windows path normalization", { tags: ["logs.runs"] }, async () => {
  const world = new World();
  const device = new Device(world, [logs], "ada");
  const orbit = await openWithLog(world, device);
  await world.run();

  const tooManyReads = Array.from({ length: logLimits.readRefs + 1 }, (_, i) => ({
    at: `file:Doc-${i}.md`, kind: "note", title: `Doc ${i}`, private: false,
  }));
  await rejects(
    () => world.finish(own.call(recordRun, {
      run: "run:over", request: "request:over", agent: "alphaino", person: "ada",
      started: "2026-12-29T05:00:00.000Z", outcome: "running", question: "over", read: tooManyReads,
    })),
    (err: unknown) => err instanceof Refusal && err.code === "invalid",
  );

  const maxReads = Array.from({ length: logLimits.readRefs }, (_, i) => ({
    at: `file:Private\\Doc-${i}.md`,
    kind: "note",
    title: `Secret ${i} sk-1234567890abcdefghij`,
    private: i === 0,
  }));

  await world.finish(own.call(recordRun, {
    run: "run:abc",
    request: "request:req1",
    agent: "alphaino",
    person: "ada",
    started: "2026-12-29T05:00:00.000Z",
    outcome: "running",
    question: "Check secret sk-1234567890abcdefghij in Q1",
    read: maxReads,
    steps: 2,
  }));

  let row = orbit.me.get(runs, "run:abc");
  ok(row);
  strictEqual(row.private, true);
  strictEqual(row.read.length, logLimits.readRefs);
  strictEqual(row.read[0]!.at, "file:Private/Doc-0.md");
  strictEqual(row.read[0]!.title.includes("1234567890"), false);
  strictEqual(row.question.includes("1234567890"), false);

  await world.finish(own.call(recordRun, {
    run: "run:abc",
    request: "request:req1",
    agent: "alphaino",
    person: "ada",
    started: "2026-12-29T05:00:00.000Z",
    ended: "2026-12-29T05:00:04.500Z",
    outcome: "answered",
    model: "anthropic/claude-opus-5-6",
    question: "",
    changed: [{ act: "dev123456789.1", op: "task.update", item: "file:Tasks\\Ship.md", title: "Ship" }],
    steps: 1,
    private: false,
  }));

  row = orbit.me.get(runs, "run:abc");
  ok(row);
  strictEqual(row.outcome, "answered");
  strictEqual(row.ended, "2026-12-29T05:00:04.500Z");
  strictEqual(row.steps, 2);
  strictEqual(row.private, true);
  ok(row.question.includes("[redacted]"));
  deepStrictEqual(row.changed, [{ act: "dev123456789.1", op: "task.update", item: "file:Tasks/Ship.md", title: "Ship" }]);

  strictEqual(orbit.store.log.files.size, 0);
});

test("clearIncidents and clearRuns require human press and revisions, isolate each local store and leave workspace records intact", { tags: ["logs.incidents", "logs.runs"] }, async () => {
  const world = new World();
  const device = new Device(world, [logs, demo], "ada");
  const orbit = await openWithLog(world, device);
  await world.run();
  const auto = orbit.as({ person: "ada" }, "automatic");

  const workspaceNote = await world.finish(orbit.me.call(createDemoNote, { title: "Keep me" }));

  await world.finish(own.call(recordIncident, {
    at: "2026-12-29T06:00:00.000Z", kind: "sync", code: "offline", where: "sync", message: "offline",
  }));
  await world.finish(own.call(recordRun, {
    run: "run:r9", request: "request:q9", agent: "alphaino", person: "ada",
    started: "2026-12-29T06:01:00.000Z", outcome: "answered", question: "status",
  }));

  const dayRow = orbit.me.get(incidentDays, "day:2026-12-29")!;
  const runRow = orbit.me.get(runs, "run:r9")!;

  await rejects(
    () => world.finish(auto.call(clearIncidents, {}, { expect: [dayRow.$.revision] })),
    (err: unknown) => err instanceof Refusal && err.code === "person-only",
  );
  await rejects(
    () => world.finish(orbit.me.call(clearIncidents, {}, { expect: [dayRow.$.revision] })),
    (err: unknown) => err instanceof Refusal && err.code === "person-only",
  );
  await rejects(
    () => world.finish(orbit.me.call(clearIncidents, {}, { press: orbit.press() })),
    (err: unknown) => err instanceof Refusal && err.code === "unseen",
  );

  await world.finish(own.call(recordIncident, {
    at: "2026-12-29T06:02:00.000Z", kind: "error", code: "boom", where: "task", message: "boom",
  }));
  await rejects(
    () => world.finish(orbit.me.call(clearIncidents, {}, { press: orbit.press(), expect: [dayRow.$.revision] })),
    (err: unknown) => err instanceof Refusal && err.code === "changed",
  );

  const latestDay = orbit.me.get(incidentDays, "day:2026-12-29")!;
  const clearedInc = await world.finish(orbit.me.call(clearIncidents, {}, {
    press: orbit.press(),
    expect: [latestDay.$.revision],
  }));
  strictEqual(clearedInc.out.clearedDays, 1);
  strictEqual(clearedInc.out.clearedEntries, 2);
  strictEqual([...orbit.me.all(incidentDays)].length, 0);
  strictEqual([...orbit.me.all(runs)].length, 1);

  const clearedRun = await world.finish(orbit.me.call(clearRuns, {}, {
    press: orbit.press(),
    expect: [runRow.$.revision],
  }));
  strictEqual(clearedRun.out.cleared, 1);
  strictEqual([...orbit.me.all(runs)].length, 0);

  strictEqual(orbit.me.get(notesCol, workspaceNote.out.id)?.title, "Keep me");
  strictEqual(orbit.store.log.files.size, 1);
});

test("when the log can't start, everything else goes on", { tags: ["logs.incidents"] }, async () => {
  const world = new World();
  const device = new Device(world, [{ of: logsModule, load: async () => { throw new Error("no log here"); } }, demo], "ada");
  const orbit = await device.open();
  const { out: { id } } = await world.finish(orbit.me.call(createDemoNote, { title: "Still here" }));
  strictEqual(orbit.me.get(notesCol, id)?.title, "Still here");
  await device.close();
});
