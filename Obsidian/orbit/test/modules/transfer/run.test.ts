import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { link, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { oldKinds, oldWriter, type OldKind } from "../../../src/contracts/old-records.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { surroundings } from "../../../src/contracts/services.ts";
import { transport } from "../../../src/contracts/sync.ts";
import { modules } from "../../../src/modules/index.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { legacyVault } from "../../../src/platform/services/transfer.ts";
import { listRemarks, oldVersion, start, transferModule, transferStatus, updateRemark, type OldVersion } from "../../../src/contracts/transfer.ts";
import { collection, contract, give, implement, key, offer, text, updateSettings } from "../../../src/kernel/index.ts";
import { sources } from "../../../src/modules/transfer/records/source.ts";
import { trackMoves } from "../../../src/modules/transfer/records/moves.ts";
import { Device, World } from "../../kit/world/world.ts";

const feature = "transfer.import-records", name = { zh: "原记录", en: "Previous records" };
const rows = collection({ id: "sample.entries", feature, oldRights: {}, key: { entry: key("entry") }, fields: { title: text(200) } });
const writer = oldWriter(rows, feature);
const sample = contract({ id: "sample", name, collections: [rows], operations: { team: writer.team, solo: writer.solo },
  gives: [give(oldKinds, { id: "sample.old", feature, data: { feature } })] });
const one: OldKind<typeof rows> = {
  feature, writer, accepts: path => path === "Orbit/data/a.json",
  async *read(source) {
    for await (const file of source.files()) {
      yield { key: "entry:a", record: { from: "personal", place: file.path, values: { title: file.text } } };
    }
  },
};

test("an explicit import preserves the source, retries once per record and keeps the text of an unreadable neighbour locally", { tags: ["transfer.import-records", "transfer.quarantine-unreadable-note"] }, async t => {
  const world = new World(), device = new Device(world, [
    { of: transferModule, load: () => import("../../../src/modules/transfer/index.ts") },
    { of: sample, load: async () => ({ default: implement(sample, () => ({
      operations: { team: writer.take, solo: writer.take }, gives: { "sample.old": one },
    })) }) },
  ]);
  const source = new Map([["Orbit/data/a.json", "我的记录"], ["Orbit/data/unknown.json", "not a record"]]);
  device.setup = () => ({ person: "me", workspace: { kind: "solo", name: "Test" }, services: [offer(oldVersion, {
    async records() { return { store: "personal" as const, host: { paths: () => source.keys(), roster: [], read: async path => source.get(path) } }; },
    read: async path => source.get(path) ?? null, devices: async () => [],
  })] });
  const orbit = await device.open();
  t.after(() => device.close());
  await rejects(world.finish(orbit.me.call(start, {})), { code: "person-only" });
  const run = (trial = false) => world.finish(orbit.me.call(start, { trial }, { press: orbit.press() }));
  equal((await run(true)).out.run, null);
  equal(orbit.me.get(rows, "entry:a"), undefined);
  equal((await run()).out.counts.find(row => row.kind === rows.id)?.added, 1);
  equal((await run()).out.counts.find(row => row.kind === rows.id)?.added, 0);
  equal(orbit.me.get(rows, "entry:a")?.title, "我的记录");
  const result = (await world.finish(orbit.me.call(listRemarks, {}))).out;
  deepStrictEqual(result.remarks.map(row => row.words), ["not a record"]);
  await world.finish(orbit.me.call(updateRemark, { remark: result.remarks[0]!.remark }));
  equal((await world.finish(orbit.me.call(transferStatus, {}))).out.looks, 0);
  ok(!device.disk.names().some(path => device.disk.peek(path)?.includes("not a record")));
  deepStrictEqual([...source.values()], ["我的记录", "not a record"]);
});

test("an old task on line zero and later damaged records survive transfer and retry with one-based locations", { tags: ["transfer.quarantine-unreadable-note"] }, async t => {
  const world = new World();
  const taskId = "44444444-4444-4444-8444-444444444444", event = "55555555-5555-4555-8555-555555555555";
  const path = `Collaboration/log/events/${event}.json`, damaged = "Collaboration/log/events/damaged.json", policy = "Collaboration/tasks-db/log.jsonl";
  const source = new Map([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }] })],
    [path, JSON.stringify({
      schema: 1, id: event, actor: "ada", at: "2026-09-01T11:00:00Z", entity: "task", entityId: taskId, parents: [],
      patch: { owner: "ada", title: "Review spec", status: "todo", cycle: "Sprint 1" },
    })],
    [damaged, "{not valid json"],
    [policy, "{first\n{second"],
  ]);
  const device = new Device(world, modules.filter(({ of }) => ["transfer", "sync", "guard", "docmodel", "task", "project", "anchor", "detail", "editor"].includes(of.id)), "gh-ada");
  device.setup = () => ({
    person: "gh-ada", workspace: { kind: "team", name: "TeamVault" }, environment: { device: "computer", role: "maintainer" },
    services: [
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, {
        state: { phase: "settled", waiting: 0, since: "2026-12-29T10:00:00.000Z", says: null, cause: null },
        watch: () => () => {}, held: () => [], choices: () => null, choose: async () => false, keepBranch: async () => false,
        followAgain: async () => false, place: () => null, use() {}, nudge() {}, suspend() {}, async drained() {}, async now() {},
      }),
      offer(oldVersion, {
        async records() { return { store: "team" as const, host: { paths: () => source.keys(), roster: [{ login: "ada" }], read: async path => source.get(path) } }; },
        read: async path => source.get(path) ?? null, devices: async () => [],
      }),
    ],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("sync").start());
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  for (let attempt = 0; attempt < 2; attempt++) {
    const moved = (await world.finish(orbit.me.call(start, {}, { press: orbit.press() }))).out;
    equal(moved.whole, false);
    equal(moved.looks > 0, true);
    const status = (await world.finish(orbit.me.call(transferStatus, {}))).out;
    equal(status.is, "stopped");
    equal(status.first?.ended, undefined);
    const { remarks } = (await world.finish(orbit.me.call(listRemarks, {}))).out;
    const task = remarks.find(row => row.path === path && row.kind === "cycle");
    deepStrictEqual([task?.line, task?.endLine], [1, 1]);
    deepStrictEqual(remarks.filter(row => row.path === policy && row.words).map(row => [row.line, row.words]).sort(), [[1, "{first"], [2, "{second"]]);
    ok(remarks.some(row => row.path === damaged && row.line === undefined));
  }
});

test("AU-01/AU-03: partial imports never report done, clean dry checks stay whole, and a later clean retry earns done", { tags: ["transfer.import-records", "transfer.quarantine-unreadable-note"] }, async t => {
  const world = new World(), source = new Map([["Orbit/data/a.json", "first"]]);
  const device = new Device(world, [
    { of: transferModule, load: () => import("../../../src/modules/transfer/index.ts") },
    { of: sample, load: async () => ({ default: implement(sample, () => ({
      operations: { team: writer.take, solo: writer.take }, gives: { "sample.old": one },
    })) }) },
  ]);
  device.setup = () => ({ person: "me", workspace: { kind: "solo", name: "Test" }, services: [offer(oldVersion, {
    async records() { return { store: "personal" as const, host: { paths: () => source.keys(), roster: [], read: async path => source.get(path) } }; },
    read: async path => source.get(path) ?? null, devices: async () => [],
  })] });
  const orbit = await device.open();
  t.after(() => device.close());

  source.set("Orbit/data/broken.json", "{broken");
  const dryDamaged = (await world.finish(orbit.me.call(start, { trial: true }, { press: orbit.press() }))).out;
  equal(dryDamaged.whole, false);
  equal(dryDamaged.run, null);
  equal((await world.finish(orbit.me.call(transferStatus, {}))).out.is, "waits");

  source.delete("Orbit/data/broken.json");
  const dryClean = (await world.finish(orbit.me.call(start, { trial: true }, { press: orbit.press() }))).out;
  equal(dryClean.whole, true);
  equal((await world.finish(orbit.me.call(transferStatus, {}))).out.is, "waits");

  source.set("Orbit/data/unknown.json", "unclaimed words");
  const partial = (await world.finish(orbit.me.call(start, {}, { press: orbit.press() }))).out;
  equal(partial.whole, false);
  const partialStatus = (await world.finish(orbit.me.call(transferStatus, {}))).out;
  equal(partialStatus.is, "stopped");
  equal(partialStatus.later[0]?.ended ?? partialStatus.first?.ended, undefined);

  source.delete("Orbit/data/unknown.json");
  const retried = (await world.finish(orbit.me.call(start, {}, { press: orbit.press() }))).out;
  equal(retried.whole, true);
  const doneStatus = (await world.finish(orbit.me.call(transferStatus, {}))).out;
  equal(doneStatus.is, "done");

  source.set("Orbit/data/late-unknown.json", "late unclaimed");
  const laterPartial = (await world.finish(orbit.me.call(start, {}, { press: orbit.press() }))).out;
  equal(laterPartial.whole, false);
  equal((await world.finish(orbit.me.call(transferStatus, {}))).out.is, "stopped");
});

test("a damaged draft does not hide a readable neighbour in this vault or import another account", { tags: ["transfer.plugin-takeover"] }, t => {
  const entries = { "here-orbit-ui-draft:bad": "{", "here-orbit-ui-draft:ok": '{"text":"untouched"}',
    "other-orbit-ui-draft:notice": '{"text":"other vault"}', "here-orbit-decisions-drafts:ada2": '{"version":1}' };
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { ...entries, getItem: (key: keyof typeof entries) => entries[key] } });
  const app = { appId: "here", vault: { configDir: ".obsidian", adapter: {} } } as unknown as Parameters<typeof legacyVault>[0];
  const [, [, provider]] = legacyVault(app, () => ({ me: "gh-ada", team: true }));
  const device = provider as import("../../../src/contracts/old-records.ts").OldDevice;
  deepStrictEqual({ ...device.entries("orbit-ui-draft:") }, { "orbit-ui-draft:bad": undefined, "orbit-ui-draft:ok": { text: "untouched" } });
  deepStrictEqual(Object.keys(device.entries("orbit-decisions-drafts:ada")), []);
});

test("the old reader never scans Orbit-Ob notes, even in a mixed vault with an old Personal store", { tags: ["transfer.import-records"] }, async () => {
  const files = new Map([
    ["Orbit/store.json", JSON.stringify({ schema: 1, layout: 1, store: "orbit-personal" })],
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Orbit/任务.md", "previous"], ["Plan.md", "notes"],
    ["Orbit-Ob/README.md", "current"], ["Orbit-Ob/Tasks.md", "current tasks"],
    ["ORBIT-OB/private/Plan.md", "private"], ["Config/plugins/notes.md", "not a note"],
  ]);
  const app = { vault: { configDir: "Config", getFiles: () => [...files.keys()].map(path => ({ path })), adapter: {
    stat: async (path: string) => files.has(path) ? { type: "file", size: files.get(path)!.length } : null,
    read: async (path: string) => files.get(path), exists: async (path: string) => files.has(path),
  } } } as unknown as Parameters<typeof legacyVault>[0];
  const [[, provider]] = legacyVault(app, () => ({ me: "gh-ada", team: true }));
  const source = await (provider as OldVersion).records(new AbortController().signal);
  const paths: string[] = [];
  for await (const path of source!.host.paths()) paths.push(path);
  deepStrictEqual(paths, ["Collaboration/store.json", "Orbit/任务.md", "Plan.md"]);
  equal(await source!.host.read("Orbit/任务.md"), "previous");
  await rejects(source!.host.read("Orbit-Ob/Tasks.md"), { code: "forbidden" });
  await rejects(source!.host.read("Config/plugins/notes.md"), { code: "forbidden" });
});

test("a phone reads the old store without desktop code; a computer still refuses a file that also lies elsewhere", { tags: ["transfer.import-records"] }, async t => {
  const folder = await mkdtemp(join(tmpdir(), "orbit-old-reader-")), path = "Orbit/store.json";
  t.after(() => rm(folder, { recursive: true, force: true }));
  const marker = JSON.stringify({ schema: 1, layout: 1, store: "orbit-personal" });
  await mkdir(join(folder, "Orbit"));
  await writeFile(join(folder, path), marker);
  await link(join(folder, path), join(folder, "twin.json"));
  let asked = 0;
  const app = { vault: { configDir: ".obsidian", adapter: {
    getBasePath: () => { asked++; return folder; },
    stat: async () => ({ type: "file", size: marker.length }), read: async () => marker,
  } } } as unknown as Parameters<typeof legacyVault>[0];
  const reader = (desktop: boolean) => legacyVault(app, () => ({ me: "me", team: false }), desktop)[0]![1] as OldVersion;
  equal(await reader(false).read(path), marker);
  equal(asked, 0);
  await rejects(reader(true).read(path), { code: "forbidden" });
  await rm(join(folder, "twin.json"));
  equal(await reader(true).read(path), marker);
});

test("a mixed vault reads Personal notification data only for the recognized source, never from arbitrary plugin paths", { tags: ["transfer.personal-device-id"] }, async () => {
  const teamId = "99999999-9999-9999-9999-999999999999", soloId = "88888888-8888-8888-8888-888888888888";
  const here: Record<string, string> = { "orbit-identity-device": teamId, "orbit-personal-device": soloId };
  const files = new Map([
    ["Orbit/store.json", JSON.stringify({ schema: 1, layout: 1, store: "orbit-personal" })],
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    [".obsidian/plugins/orbit-notify/data.json", "earlier-notices"],
    [`.obsidian/plugins/orbit-notify/activity/${soloId}/log.jsonl`, "local changes"],
    [`.obsidian/plugins/orbit-notify/activity/${soloId}/stats/days.json`, "daily words"],
  ]);
  const app = { loadLocalStorage: (key: string) => here[key], vault: { configDir: ".obsidian", adapter: {
    stat: async (path: string) => files.has(path) ? { type: "file", size: files.get(path)!.length } : null,
    read: async (path: string) => files.get(path), exists: async (path: string) => files.has(path),
  } } } as unknown as Parameters<typeof legacyVault>[0];
  const [[, provider]] = legacyVault(app, () => ({ me: "gh-ada", team: true }));
  const source = provider as OldVersion;
  const mixed = (await source.records(new AbortController().signal))!.host.device!;
  equal(mixed.edition, "mixed");
  deepStrictEqual(mixed.ids, [teamId, soloId]);
  const devices = async () => (await source.devices()).map(({ device, login }) => [device, login]);
  deepStrictEqual(await devices(), [[teamId, "ada"], [soloId, null]]);
  await rejects(mixed.file("orbit-sync", "device.json"), { code: "forbidden" });
  await rejects(mixed.file("orbit-sync", "../signers-pin.json"), { code: "forbidden" });
  equal(await mixed.file("orbit-notify", "data.json"), "earlier-notices");
  await rejects(mixed.file("orbit-identity", "data.json"), { code: "forbidden" });
  await rejects(mixed.file("orbit-notify", "../data.json"), { code: "forbidden" });
  equal(await mixed.file("orbit-notify", `activity/${soloId}/log.jsonl`), "local changes");
  equal(await mixed.file("orbit-notify", `activity/${soloId}/stats/days.json`), "daily words");
  for (const name of [`activity/${teamId}/log.jsonl`, `activity/${soloId}/snapshot.json`, `activity/${soloId}/../log.jsonl`, "activity/device/stats/days.json"]) {
    await rejects(mixed.file("orbit-notify", name), { code: "forbidden" });
  }
  await rejects(mixed.list("orbit-notify", "activity"), { code: "forbidden" });
  await rejects(mixed.file("orbit-identity", `activity/${soloId}/stats/days.json`), { code: "forbidden" });
  files.delete("Orbit/store.json");
  const team = (await source.records(new AbortController().signal))!.host.device!;
  deepStrictEqual(team.ids, [teamId]);
  deepStrictEqual(await devices(), [[teamId, "ada"]]);
  await rejects(team.file("orbit-notify", "data.json"), { code: "forbidden" });
  await rejects(team.file("orbit-notify", `activity/${soloId}/log.jsonl`), { code: "forbidden" });
});

test("old move chains follow the original document, not the new note at its former path", { tags: ["document.move-tracking"] }, async () => {
  const files = new Map([["A", "B", "one"], ["B", "C", "one"], ["A", "D", "two"]].map(([from, to, doc], index) =>
    [`Collaboration/log/documents/${index}.json`, JSON.stringify({ schema: 1, id: String(index), documentId: doc,
      event: "moved", path: from + ".md", to: to + ".md", by: "mira", at: `2026-09-0${index + 2}T10:00:00Z` })]));
  const original = files.get("Collaboration/log/documents/0.json")!;
  files.set("Collaboration/documents/0.json", JSON.stringify(JSON.parse(original), null, 2));
  const trail = trackMoves({ paths: () => files.keys(), read: async path => files.get(path) });
  const paths = [];
  for await (const path of trail.paths()) paths.push(path);
  deepStrictEqual(paths, [...files.keys()]);
  equal(trail.moved("A.md", "2026-09-01T00:00:00Z"), "C.md");
  equal(trail.moved("A.md", "2026-09-04T00:00:00Z"), "D.md");
  equal(trail.moved("A.md", "2026-09-05T00:00:00Z", false), "D.md");
  const host = { paths: () => files.keys(), read: async (path: string) => files.get(path) };
  const scans = await sources({
    ...host, ...trackMoves(host), workspace: "team", maintainer: true, roster: [], settled: async () => true, pause: async () => {},
    progress() {}, report() {},
    person: (login, edition) => edition === "personal" ? "self" : "gh-" + login, private: path => path === "C.md", file: path => path === "C.md" ? "file:secret" as const : path === "D.md" ? "file:later" as const : path === "A.md" ? "file:reused" as const : null,
  }, "mixed", [one], () => {}, async () => {});
  const { input } = scans[0]!.source(one);
  equal(input.person("me"), "gh-me");
  equal(scans[1]!.source(one).input.person("me"), "self");
  equal(input.private("A.md"), true);
  equal(input.file("A.md", "2026-09-01T00:00:00Z"), "file:secret");
  equal(input.file("A.md", "2026-09-04T00:00:00Z"), "file:later");
  equal(input.file("A.md", "2026-09-05T00:00:00Z"), "file:reused");
  files.set("Collaboration/log/documents/2.json", JSON.stringify({ schema: 1, id: "2", documentId: "two", event: "deleted", path: "A.md", to: "", by: "mira", at: "2026-09-04T10:00:00Z" }));
  const deleted = trackMoves(host);
  const remaining = [];
  for await (const path of deleted.paths()) remaining.push(path);
  deepStrictEqual(remaining, [...files.keys()]);
  equal(deleted.moved("A.md", "2026-09-05T00:00:00Z", false), null);
});
