import assert from "node:assert/strict";
import { test } from "node:test";
import { oldVersions, type OldEvent } from "../../../../src/shared/old-journal.ts";
import { oldWriter, type OldKind } from "../../../../src/contracts/old-records.ts";
import { collection, contract, implement, key, operation, shape, text, writes, type Setup } from "../../../../src/kernel/index.ts";
import { recordMigrator } from "../../../../src/modules/transfer/records/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { oldStore } from "./source.ts";

const feature = "transfer.import-records", name = { en: "Take over", zh: "接管" };
const rows = collection({ id: "example.rows", feature, oldRights: {}, key: { key: key("entry") }, fields: { title: text(500) } });
const writer = oldWriter(rows, feature);
const read = operation({ id: "example.run", feature, name, what: name, does: "reach", imports: true, agent: "never", input: shape({}), says: () => "run" });
const edit = operation({ id: "example.edit", feature, name, what: name, does: "write", agent: "may", input: shape({ key: key("entry") }), says: () => "edit", writes: [writes(rows, { fields: ["title"] })] });
const of = contract({ id: "example", name, collections: [rows], operations: { importTeam: writer.team, importSolo: writer.solo, read, edit } });
const roots: OldKind<typeof rows> = {
  feature, writer, accepts: (_, event) => event === "comment",
  async *read(source) {
    for await (const file of source.files()) {
      const { entityId, parents, patch, actor, at } = JSON.parse(file.text);
      if (parents.length || patch.parentId) continue;
      yield { key: `entry:${entityId}`, record: { from: "team", place: file.path, at, by: { person: actor }, values: { title: patch.text } } };
    }
  },
};

async function setup(store: string, kind = roots) {
  const state = oldStore(store), { host, expected } = state, world = new World();
  let result: Awaited<ReturnType<ReturnType<typeof recordMigrator>>>;
  const device = new Device(world, [{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    importTeam: writer.take, importSolo: writer.take, edit(tx, { key }) { tx.change(rows, key, { title: "here" }); },
    read: { async run(_, turn) {
      result = await recordMigrator(host, turn, [kind])({ edition: expected.edition, missingFields: [], dryRun: false });
    } },
  } })) }) }]);
  device.setup = (): Setup => ({ workspace: { kind: host.workspace, name: "" }, environment: { role: "maintainer" } });
  await device.open();
  async function run() {
    await world.finish(device.orbit.me.call(read, {}, { press: device.orbit.press() }));
    return result;
  }
  return { ...state, device, world, run };
}

test("pack without index, or beside loose copies, gives each root once and names every undeclared kind", { tags: ["transfer.import-records"] }, async () => {
  for (const store of ["accident-pack-without-index", "accident-pack-beside-events"]) {
    const { expected, run, reports, files, device } = await setup(store);
    files.set("Collaboration/log/events/2026-09/99000000-0000-4000-8000-000000000099.json", Buffer.from(JSON.stringify({ schema: 1, id: "99000000-0000-4000-8000-000000000099", entity: "alien-kind", entityId: "alien-1", actor: "linwei", at: "2026-09-10T10:00:00Z", parents: [], patch: {} })));
    const result = await run();
    assert.equal(result.status, "partial");
    assert.equal(result.added.length, expected.collections.comments.length);
    assert.equal(reports[0]!.counts.find(row => row.kind === rows.id)?.seen, expected.collections.comments.length);
    assert.ok(reports[0]!.remarks.some(one => one.is === "unknown" && one.field === "alien-kind"));
    assert.ok(!reports[0]!.remarks.some(one => one.is === "unknown" && one.field === "decision"));
    for (const row of expected.collections.comments) assert.equal(device.orbit.me.get(rows, `entry:${row.oldId}`)?.title, row.text);
    assert.deepEqual((await run()).added, []);
    await device.close();
  }
});

const baseline = "90000000-0000-4000-8000-000000000001", orphan = "90000000-0000-4000-8000-000000000002", unresolved = "90000000-0000-4000-8000-000000000003";

async function decisions(only?: string) {
  const states = new Map<string, unknown>();
  const store = await setup("accident-pack-deletions-first", {
    ...roots, accepts: (_, event) => event === "decision",
    async *read(source) {
      const byId = new Map<string, OldEvent[]>();
      for await (const file of source.files()) {
        const event = JSON.parse(file.text);
        if (!byId.has(event.entityId)) byId.set(event.entityId, []);
        byId.get(event.entityId)!.push({ ...event, ...file });
      }
      states.clear();
      for (const [id, history] of byId) states.set(id, oldVersions(history)?.values.outcome);
    },
  });
  if (only) for (const [path, words] of store.files) {
    if (!path.includes("/events/") || JSON.parse(words.toString()).entityId !== only) store.files.delete(path);
  }
  const gaps = () => store.reports.at(-1)!.remarks.filter(row => row.field === "decision" && row.is === "missing-pack").map(row => row.id).sort();
  return { ...store, states, gaps };
}

test("when deletions outrun a pack, report the missing result and hold the orphan until the history arrives", { tags: ["transfer.import-records"] }, async t => {
  const { run, files, reads, device, states, gaps } = await decisions();
  t.after(() => device.close());
  await run();
  assert.deepEqual(gaps(), [orphan]);
  assert.equal(states.has(orphan), false);
  assert.equal(states.get(baseline), "");
  assert.equal(states.get(unresolved), "");
  const next = oldStore("accident-pack-deletions-first-stage2").files;
  const index = [...next.keys()].find(path => path.endsWith(".index.json"))!;
  files.set(index, next.get(index)!);
  await run();
  assert.deepEqual(gaps(), [orphan, unresolved]);
  assert.equal(states.has(unresolved), false);
  assert.equal(states.get(baseline), "");
  const body = index.replace(/\.index\.json$/, ".json");
  files.set(body, next.get(body)!);
  await run();
  assert.equal(reads.filter(path => path === index).length, 1);
  assert.deepEqual(gaps(), []);
  assert.equal(states.get(orphan), "a");
  assert.equal(states.get(unresolved), "x");
  assert.equal(states.get(baseline), "");
});

test("a damaged or unreadable pack holds an indexed early closure", { tags: ["transfer.import-records"] }, async t => {
  const { run, host, files, device, states, gaps } = await decisions(baseline);
  t.after(() => device.close());
  const pack = "Collaboration/log/packs/events/closed", body = pack + ".json";
  files.set(pack + ".index.json", Buffer.from(JSON.stringify({ schema: 1, topics: [{ kind: "decision", status: "closed", id: baseline }] })));
  const held = async (problem: "damaged" | "waiting") => {
    const result = await run();
    assert.equal(result.status, "partial");
    assert.ok(result.warnings.includes(problem));
    assert.deepEqual(gaps(), [baseline]);
    assert.equal(states.has(baseline), false);
  };
  files.set(body, Buffer.from('{"schema":1,"events":['));
  await held("damaged");
  host.paths = () => [...files.keys()].reverse();
  files.set(body, Buffer.from(JSON.stringify({ schema: 1, events: [null] })));
  await held("damaged");
  const read = host.read;
  host.read = path => path === body ? Promise.resolve(undefined) : read(path);
  await held("waiting");
  host.read = async path => {
    if (path === body) throw new Error("Cannot read pack");
    return read(path);
  };
  await held("waiting");
});

test("multiple decision roots are held together", { tags: ["transfer.import-records"] }, async t => {
  const { run, files, device, states, gaps } = await decisions(baseline);
  t.after(() => device.close());
  const root = JSON.parse([...files.values()][0]!.toString());
  const other = "Collaboration/log/events/other.json";
  files.set(other, Buffer.from(JSON.stringify({ ...root, id: "other" })));
  await run();
  assert.deepEqual(gaps(), [baseline, baseline]);
  assert.equal(states.has(baseline), false);
  files.delete(other);
  assert.equal((await run()).status, "done");
  assert.equal(states.get(baseline), "");
});

test("an intact open decision past its deadline imports without a warning", { tags: ["transfer.import-records"] }, async t => {
  const { run, device, states, gaps } = await decisions(unresolved);
  t.after(() => device.close());
  const result = await run();
  assert.deepEqual(gaps(), []);
  assert.equal(result.status, "done");
  assert.equal(states.get(unresolved), "");
});

test("a torn loose event is shown verbatim; removing it does not change its neighbour", { tags: ["transfer.import-records"] }, async () => {
  const { run, files, expected, device, reports } = await setup("accident-cut-file");
  const path = expected.expectedWarnings.find(one => one.path.includes("/events/"))!.path;
  assert.equal((await run()).added.length, 1);
  assert.equal(reports[0]!.remarks.find(one => one.path === path)?.words, files.get(path)!.toString());
  files.delete(path);
  assert.deepEqual((await run()).added, []);
  assert.equal(reports[1]!.remarks.some(one => one.path === path), false);
  await device.close();
});

test("the host does not open a store for a teammate, or Personal files before Sync settles", { tags: ["transfer.import-records"] }, async () => {
  for (const name of ["team-dev23", "personal-0.0.12"]) {
    const { host, run, device, reads } = await setup(name);
    Object.assign(host, { maintainer: false, settled: async () => false });
    assert.equal((await run()).status, "partial");
    assert.deepEqual(reads, []);
    await device.close();
  }
});

test("even a maintainer waits for Team Sync before reading", { tags: ["transfer.import-records"] }, async () => {
  const { host, run, device, reads } = await setup("team-dev23");
  host.settled = async () => false;
  assert.deepEqual((await run()).warnings, ["sync-pending"]);
  assert.deepEqual(reads, []);
  await device.close();
});

test("a missing source names each live record even when the entire file disappeared", { tags: ["transfer.import-records"] }, async () => {
  const { run, files, device, reports } = await setup("accident-cut-file");
  const [key] = (await run()).added;
  files.clear();
  const result = await run();
  assert.equal(result.status, "partial");
  assert.ok(reports.at(-1)!.remarks.some(row => row.is === "missing" && row.id === key && row.path));
  assert.equal(device.orbit.me.fate(rows, key as `entry:${string}`), "here");
  await device.close();
});

test("reading and settling can last several minutes while the person sees progress", { tags: ["transfer.import-records"] }, async () => {
  const { run, host, device, world, reports } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for (let n = 0; n < 1600; n++) await source.pause();
      yield* roots.read(source);
    },
  });
  host.pause = () => world.pause(5_000);
  assert.equal((await run()).added.length, 1);
  assert.equal(reports.length, 1);
  await device.close();
});

test("after a power cut and a week away the log resumes from the last confirmed record", { tags: ["transfer.import-records"] }, async () => {
  const { run, host, device, world, expected, reports } = await setup("accident-pack-without-index");
  const progress = host.progress;
  host.progress = row => {
    if (row.added !== 1) return;
    device.cut("power");
    throw new Error("power cut");
  };
  await assert.rejects(run(), /power cut/);
  assert.equal(reports.length, 1);
  assert.equal(reports[0]!.counts.find(row => row.kind === rows.id)!.added, 1);
  await world.run(world.now + 7 * 24 * 60 * 60 * 1000);
  host.progress = progress;
  await device.open();
  const result = await run();
  assert.equal(result.keys.length, expected.collections.comments.length);
  assert.equal(result.added.length, expected.collections.comments.length - 1);
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("unchanged deleted records stay quiet, but a later old edit is offered, never restored", { tags: ["transfer.import-records"] }, async () => {
  let late = false;
  const { run, device, reports, expected } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for await (const entry of roots.read(source)) if ("record" in entry) {
        if (late) yield { ...entry, record: { ...entry.record, at: "2026-12-02T00:00:00Z", values: { title: "late words from another device" } } };
        else yield { ...entry, deletedAt: "2026-12-01T00:00:00Z" };
      }
    },
  });
  const key = `entry:${expected.collections.comments[0]!.oldId}` as const;
  assert.deepEqual((await run()).added, [key]);
  assert.equal(device.orbit.me.fate(rows, key), "deleted");
  assert.deepEqual((await run()).added, []);
  assert.ok(!reports.at(-1)!.remarks.some(one => one.is === "deleted-here"));
  late = true;
  assert.deepEqual((await run()).added, []);
  assert.match(reports.at(-1)!.remarks.find(one => one.is === "deleted-here")!.words!, /late words/);
  assert.equal(device.orbit.me.fate(rows, key), "deleted");
  await device.close();
});

test("an edit and deletion between two imports still cover the first version after reopening", { tags: ["transfer.import-records"] }, async () => {
  let gone = false;
  const { run, device, expected } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for await (const entry of roots.read(source)) if ("record" in entry) {
        yield gone ? { ...entry, record: { ...entry.record, values: { title: "Last words" } }, deletedAt: "2026-12-01T00:00:00Z" } : entry;
      }
    },
  });
  const key = `entry:${expected.collections.comments[0]!.oldId}` as const;
  await run();
  gone = true;
  await run();
  await device.close();
  await device.open();
  await run();
  assert.equal(device.orbit.me.fate(rows, key), "deleted");
  assert.equal(device.orbit.store.lookUp.deleted(rows, key)?.title, "Last words");
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("a newer identical version still prevents intermediate edits and deletions from turning time back", { tags: ["transfer.import-records"] }, async () => {
  let rev = 1, title = "Current", deleted = false;
  const { run, device, expected } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for await (const item of roots.read(source)) if ("record" in item) yield {
        ...item, record: { ...item.record, rev, values: deleted ? null : { title } },
      };
    },
  });
  const key = `entry:${expected.collections.comments[0]!.oldId}` as const;
  await run();
  rev = 3;
  assert.deepEqual((await run()).added, []);
  rev = 2;
  title = "Middle";
  for (deleted of [false, true]) {
    assert.deepEqual((await run()).added, []);
    assert.equal(device.orbit.me.get(rows, key)?.title, "Current");
  }
  await device.close();
});

test("a return to the initial words is a new change, a different location alone is not", { tags: ["transfer.import-records"] }, async () => {
  let title = "todo", place = "one";
  const { run, device, expected } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for await (const entry of roots.read(source)) if ("record" in entry) yield { ...entry, record: { ...entry.record, place, values: { title } } };
    },
  });
  const key = `entry:${expected.collections.comments[0]!.oldId}` as const;
  for (title of ["todo", "done", "todo", "done", "next"]) {
    assert.deepEqual((await run()).added, [key]);
    const row = device.orbit.me.get(rows, key)!;
    assert.equal(row.title, title);
    assert.equal(row.$.open.length, 0);
    place += "x";
    assert.deepEqual((await run()).added, []);
  }
  await device.close();
});

test("when both programs edited the same title the choice survives a second reading", { tags: ["transfer.import-records"] }, async () => {
  let title: string | undefined;
  const { run, world, device, expected } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for await (const entry of roots.read(source)) if ("record" in entry) yield title ? { ...entry, record: { ...entry.record, values: { title } } } : entry;
    },
  });
  const key = `entry:${expected.collections.comments[0]!.oldId}` as const;
  await run();
  await world.finish(device.orbit.me.call(edit, { key }));
  title = "there";
  assert.deepEqual((await run()).added, [key]);
  assert.deepEqual((await run()).added, []);
  const rival = device.orbit.store.table(rows).rivals(key).find(r => r.field === "title");
  assert.ok(rival);
  assert.deepEqual([rival.value, device.orbit.me.get(rows, key)!.title], ["there", "here"]);
  await device.close();
});

test("only public words enter the shared log, seven unread rows count once each, paths resolve register first then moves", { tags: ["transfer.import-records"] }, async () => {
  const lookups: string[] = [];
  const { run, device, host, reports } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for (const path of ["today.md", "former.md", "former.md"]) assert.equal(source.file(path, "then"), "file:today");
      for (let n = 1; n <= 7; n++) yield { remark: { is: "damaged", says: name, words: "word " + n, line: n }, unread: true };
      for await (const item of roots.read(source)) if ("record" in item) yield { ...item, private: true };
    },
  });
  host.file = path => { lookups.push(path); return path === "today.md" ? "file:today" : null; };
  host.moved = (path, at) => { lookups.push(path + ":" + at); return "today.md"; };
  const result = await run(), report = reports[0]!;
  assert.equal(result.keys.length, 0);
  assert.deepEqual(lookups, ["today.md", "former.md", "former.md:then", "today.md"]);
  assert.deepEqual(report.counts.find(r => r.kind === rows.id), { kind: rows.id, seen: 7, here: 0, deleted: 0, added: 0, unread: 7, waiting: 0 });
  assert.equal(report.private?.counts.find(r => r.kind === rows.id)?.seen, 1);
  assert.ok(!result.warnings.includes("private"));
  assert.deepEqual(report.remarks.filter(r => r.line).map(r => r.words), Array.from({ length: 7 }, (_, i) => "word " + (i + 1)));
  assert.ok(!JSON.stringify(result).includes("word "));
  assert.equal([...device.orbit.me.all(rows)].length, 0);
  await device.close();
});

test("10,000 records yield to a person's edit while the import is still running", { tags: ["transfer.import-records"] }, async t => {
  const size = 10_000;
  const { run, host, device, world } = await setup("accident-cut-file", {
    ...roots, async *read(source) {
      for await (const row of roots.read(source)) if ("record" in row) for (let i = 0; i < size; i++) yield { ...row, key: `entry:${i}` };
    },
  });
  const start = performance.now(), before = process.memoryUsage(), editAt = Math.floor(size / 2);
  let seen = 0, edited = 0, turns = 0, previous = 0, peak = before.heapUsed;
  host.progress = row => { seen = row.seen; };
  host.pause = async () => {
    turns++;
    assert.ok(seen - previous <= 10, "more than one write batch before a pause: " + (seen - previous));
    previous = seen;
    peak = Math.max(peak, process.memoryUsage().heapUsed);
    if (!edited && seen >= editAt) {
      await device.orbit.me.call(edit, { key: "entry:0" });
      edited = seen;
    }
    await world.pause(1);
  };
  const result = await run();
  const end = performance.now();
  assert.equal(result.added.length, size);
  assert.ok(edited >= editAt && edited < size, "edit was saved at " + edited);
  assert.ok(turns >= Math.floor(size / 64), "scheduler yields: " + turns);
  assert.equal(device.orbit.me.get(rows, "entry:0")?.title, "here");
  assert.equal(device.orbit.me.get(rows, "entry:9999")?.title, device.orbit.me.get(rows, "entry:1")?.title);
  t.diagnostic(`${size} real writes in ${Math.round(end - start)} ms, ${turns} yields, edit after ${edited}; sampled heap rise ${Math.round((peak - before.heapUsed) / 1048576)} MiB, process max RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MiB`);
  await device.close();
});

test("a pack beside the same loose events chooses the same origin in either enumeration order", { tags: ["transfer.import-records"] }, async () => {
  const { run, host, files, device } = await setup("accident-pack-beside-events");
  await run();
  host.paths = () => [...files.keys()].reverse();
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("readers prepare project names once per store and consume the settled lookup without rereading their files", { tags: ["transfer.import-records"] }, async () => {
  const { run, device, files, reads } = await setup("team-dev23", {
    ...roots, accepts: path => path === "Page.md",
    async prepare(source, mention) {
      for await (const file of source.files()) mention(file.text);
      return function *(input) { assert.equal(input.project("Spring"), "project:spring"); };
    },
    async projects(source, texts) {
      assert.deepEqual([...texts], ["Spring"]);
      for await (const file of source.files(path => path === "Tools/obsidian/projects.json")) assert.equal(file.text, "Bindings");
      return text => texts.has(text) ? "project:spring" : null;
    },
    *read() { assert.fail("the prepared reader must run instead"); },
  });
  files.clear();
  files.set("Page.md", Buffer.from("Spring"));
  files.set("Tools/obsidian/projects.json", Buffer.from("Bindings"));
  await run();
  assert.deepEqual(reads.sort(), [...files.keys()].sort());
  await device.close();
});

test("project preparation sees unclaimed files without claiming their records", { tags: ["transfer.import-records"] }, async () => {
  let prepared = 0;
  const { run, reports, files, device } = await setup("accident-pack-beside-events", {
    ...roots,
    async projects(source) {
      for await (const file of source.files()) if (file.event === "decision") prepared++;
      assert.ok(prepared > 0);
      return text => text === "Spring" ? "project:spring" : null;
    },
    async *read(source) {
      assert.equal(source.project("Spring"), "project:spring");
      for await (const file of source.files()) assert.equal(file.event, "comment");
      yield* roots.read(source);
    },
  });
  files.set("Collaboration/log/events/2026-09/99000000-0000-4000-8000-000000000099.json", Buffer.from(JSON.stringify({ schema: 1, id: "99000000-0000-4000-8000-000000000099", entity: "alien-kind", entityId: "alien-1", actor: "linwei", at: "2026-09-10T10:00:00Z", parents: [], patch: {} })));
  await run();
  assert.ok(reports[0]!.remarks.some(row => row.is === "unknown" && row.field === "alien-kind"));
  assert.ok(!reports[0]!.remarks.some(row => row.is === "unknown" && row.field === "decision"));
  await device.close();
});

test("the shared journal fold retains both concurrent texts and rejects an incomplete or cyclic history", { tags: ["transfer.import-records"] }, () => {
  const { files, expected } = oldStore("accident-concurrent-same-field");
  const events: OldEvent[] = [];
  for (const [path, bytes] of files) if (path.includes("/log/events/")) {
    const text = bytes.toString(), event = JSON.parse(text);
    if (event.entity === "comment") events.push({ ...event, path, text });
  }
  const wanted = expected.collections.comments[0]!.fieldConflicts.text.map((one: { value: string }) => one.value);
  for (const order of [events, [...events].reverse()]) {
    const result = oldVersions(order)!;
    assert.deepEqual(result.conflicts.get("text")?.map(e => e.patch.text).sort(), [...wanted].sort());
    assert.equal(result.heads.length, 2);
    assert.equal(oldVersions(order.filter(e => e.parents.length)), null);
    assert.equal(oldVersions(order.map(e => e.parents.length ? { ...e, parents: [e.id] } : e)), null);
  }
});
