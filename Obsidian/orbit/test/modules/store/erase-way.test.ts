import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { chats } from "../../../src/contracts/alphaino.ts";
import { eraseMenu, eraseStatus, erased, openErase } from "../../../src/contracts/erase.ts";
import { storeLayout, storeModule, storeStatus } from "../../../src/contracts/store.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { contract, implement, offer, Orbit, ways as waysPoint, type Module, type Screen, type Stay } from "../../../src/kernel/index.ts";
import { arrange } from "../../../src/ui/parts/menu/lines.ts";
import { linesOf, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { screens, state } from "../../../src/ui/index.ts";
import type { Screens } from "../../../src/ui/host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { showStoreDiagnostics } from "../../../src/modules/store/screen.ts";
import { formatEraseStatusSays } from "../../../src/modules/store/erase/status.ts";
import { team } from "./erase-team.ts";

const records = contract({
  id: "records",
  name: { zh: "记录", en: "Records" },
  what: { zh: "测试用记录集", en: "Test collections" },
  collections: [tasks, chats],
});
const recordsModule: Module = { of: records, load: async () => ({ default: implement(records, () => ({})) }) };
const storeModuleEntry: Module = { of: storeModule, load: () => import("../../../src/modules/store/index.ts") };
const taskFields = { status: "todo", priority: "none", rank: "", archived: false };

function allWays(orbit: Orbit): readonly AnyWay[] {
  let all: readonly AnyWay[] = [];
  orbit.me.items(waysPoint, items => { all = items; });
  return all;
}

function offersOf(orbit: Orbit): Offers {
  return { orbit, dialogs: [], open: async () => {} };
}

function logsOf(device: Device) {
  const snapshot = (disk: Device["disk"]) => [...disk.names("log/"), ...disk.names("private/log/")].map(name => [name, disk.peek(name)] as const);
  return [...snapshot(device.disk), ...snapshot(device.local)];
}

async function openSolo(t: TestContext) {
  const world = new World(17), dom = domHost(), device = new Device(world, [recordsModule, storeModuleEntry], "ann");
  let orbit!: Orbit;
  const ui = {
    host: dom.host,
    get here() { return dom.ground; },
    note: state(null),
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => "shown" as const },
    stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
    pressed: () => orbit.press(),
    again() {},
    open: async () => {},
    lines: () => [],
  } as unknown as Screens;
  orbit = await world.finish(Orbit.open(device.host(), device.modules, {
    ...device.setup(), workspace: { kind: "solo", name: "Solo" }, person: "ann",
    services: [...device.setup().services ?? [], offer(screens, ui)],
  }));
  await world.finish(orbit.caughtUp());
  await world.finish(orbit.still());
  await world.finish(orbit.store.load(tasks));
  await world.finish(orbit.store.load(chats));
  t.after(async () => { await world.finish(orbit.close()); dom.dispose(); });
  const taskId = "task:one", chatId = "chat:one";
  await world.finish(orbit.store.commit({ by: { person: "ann" }, op: "tasks.create", via: "window", words: "Secret task", do: [
    orbit.store.table(tasks).change(taskId, { title: "Secret task", ...taskFields }, true),
  ] }, undefined, undefined, true));
  await world.finish(orbit.store.commit({ by: { person: "ann" }, op: "alphaino.create-question", via: "window", do: [
    orbit.store.table(chats).change(chatId, { title: "Secret chat" }, true),
  ] }, undefined, undefined, true));
  await world.finish(orbit.still());
  return { world, dom, device, orbit, ui, taskId, chatId };
}

test("the erase entry is contributed to a task and a conversation, last apart from Delete, with the brief's label", { tags: ["store.erase-dialog"] }, async t => {
  const { orbit, taskId, chatId } = await openSolo(t);
  const ways = allWays(orbit), offers = offersOf(orbit), press = async () => {};
  const onTask = linesOf(offers, ways, "item", { item: taskId }, press);
  const entry = onTask.find(line => line.id === eraseMenu.id);
  ok(entry, "task detail menu carries the store entry");
  deepStrictEqual(entry!.label, ["彻底抹除…", "Erase for good…"]);
  ok(linesOf(offers, ways, "alphaino.chat", { item: chatId }, press).some(line => line.id === eraseMenu.id), "conversation row carries the store entry");
  const arranged = arrange([
    { id: "detail.copy-link-menu", label: ["复制链接", "Copy link"] as [string, string], section: "share", onPress: () => {} },
    { id: "detail.place", label: ["移到别处", "Move elsewhere"] as [string, string], section: "other", onPress: () => {} },
    ...onTask,
    { id: "detail.delete", label: ["删除", "Delete"] as [string, string], section: "danger", onPress: () => {} },
  ]).flat().map(line => line.id);
  deepStrictEqual(arranged.slice(-2), [eraseMenu.id, "detail.delete"]);
});

test("where somebody may see a shared task but not erase it, the entry is absent and opening it is refused", { tags: ["store.erase-dialog"] }, async t => {
  const open = team(t);
  const author = await open("ann", { admin: "admin" });
  const admin = await open("admin", { admin: "admin" });
  const viewer = await open("cy", { admin: "admin" });
  const id = await author.create("shared words");
  for (const device of [admin, viewer]) await device.receive(author.files());
  const shown = (device: typeof author) => linesOf(offersOf(device.orbit), allWays(device.orbit), "item", { item: id }, async () => {}).some(line => line.id === eraseMenu.id);
  strictEqual(shown(author), true, "the author may erase");
  strictEqual(shown(admin), true, "a verified maintainer may erase");
  strictEqual(shown(viewer), false, "somebody who may only see it does not get the entry");
  await rejects(Promise.resolve(viewer.orbit.me.call(openErase, { item: id }, { press: viewer.orbit.press() })), { code: "not-allowed" });
});

test("Cancel writes nothing; the dialog names the item and unreachable places, then one person press erases it", { tags: ["store.erase-dialog"] }, async t => {
  const { world, dom, device, orbit, taskId } = await openSolo(t);
  const before = logsOf(device);
  await world.finish(orbit.me.call(openErase, { item: taskId }, { press: orbit.press() }));
  dom.flushFrames();
  const text = dom.win.document.body.textContent ?? "";
  ok(text.includes("Secret task"), "the dialog names what goes");
  ok(text.includes("trash") && text.includes("undone"), "the dialog says how it differs from Delete");
  ok(text.includes("external backups"), "the dialog names the places it cannot reach");
  const cancel = [...dom.win.document.querySelectorAll("button")].find(button => button.textContent?.includes("Cancel"));
  ok(cancel, "Cancel is offered");
  cancel.click();
  dom.flushFrames();
  await world.run();
  deepStrictEqual(logsOf(device), before, "Cancel leaves every log file as it was");
  strictEqual(orbit.store.isErased(tasks.id, taskId), false);
  strictEqual(orbit.store.table(tasks).get(taskId)?.title, "Secret task");

  const notices: unknown[] = [];
  orbit.me.on(erased, notice => { notices.push(notice); });
  await world.finish(orbit.me.call(openErase, { item: taskId }, { press: orbit.press() }));
  dom.flushFrames();
  const act = [...dom.win.document.querySelectorAll("button")].find(button => button.textContent?.includes("Erase for good"));
  ok(act, "Erase for good is offered");
  act.click();
  dom.flushFrames();
  await world.run();
  dom.flushFrames();
  await world.run();
  strictEqual(orbit.store.isErased(tasks.id, taskId), true, "the press reaches store.erase");
  ok(notices.length === 1, "one erase happened");
  ok(!logsOf(device).some(([, body]) => (body ?? "").includes("Secret task")), "the words are gone from every log file");
});

test("agents, CLIs and a call without a press find no way in", { tags: ["store.erase-dialog"] }, async t => {
  const { orbit, taskId } = await openSolo(t);
  const agent = orbit.as({ person: "ann", agent: { id: "helper" } }, "agent");
  const cli = orbit.as({ person: "ann" }, "cli");
  await rejects(Promise.resolve(agent.call(openErase, { item: taskId }, { press: orbit.press() })), { code: "person-only" });
  await rejects(Promise.resolve(cli.call(openErase, { item: taskId }, { press: orbit.press() })), { code: "person-only" });
  await rejects(Promise.resolve(orbit.me.call(openErase, { item: taskId })), { code: "person-only" });
});

test("erase status names the scope, files and time for a device that has not followed", { tags: ["store.erase-status"] }, () => {
  const says = formatEraseStatusSays({
    pendingOwnRemovals: 0,
    restoredBackupFiles: 0,
    scheduled: 0,
    pendingDevices: [{ device: "peer-device", scope: "shared", files: 3, since: "2026-12-29T12:00:00.000Z" }],
  });
  ok(says);
  ok(says.en.includes("3 shared log files"));
  ok(says.en.includes("peer-device"));
  ok(says.en.includes("2026-12-29"));
  ok(says.zh.includes("3 个共享记录文件"));
  ok(says.zh.includes("peer-device"));
  ok(says.zh.includes("2026-12-29"));
  strictEqual(formatEraseStatusSays({ pendingOwnRemovals: 0, restoredBackupFiles: 0, scheduled: 0, pendingDevices: [] }), null);
});

test("the store page shows one line for the device that has not followed", { tags: ["store.erase-status"] }, async () => {
  const dom = domHost(), abort = new AbortController(), pendingDevices = [{ device: "peer-device", scope: "shared" as const, files: 3, since: "2026-12-29T12:00:00.000Z" }];
  const word = (en: string) => ({ en, zh: en });
  const calls: string[] = [];
  const answers: ReadonlyMap<string, unknown> = new Map([
    [storeStatus.id, { healthy: true, aside: [], missing: [], held: [], unwritten: 0, summary: word("Store is healthy."), capacity: { level: "ok", summary: word("Capacity is fine."), totalBytes: 0, largestBytes: 0, utilizationPercent: 0 }, unopenedCollections: [] }],
    [storeLayout.id, { folder: "Orbit-Ob", readiness: { ready: 1, total: 1 }, legacyFolders: [], catalog: [] }],
    [eraseStatus.id, { erasedRecords: 1, pendingOwnRemovals: 0, restoredBackupFiles: 0, scheduled: 0, pendingDevices, says: formatEraseStatusSays({ pendingOwnRemovals: 0, restoredBackupFiles: 0, scheduled: 0, pendingDevices }) }],
  ]);
  const stay = {
    signal: abort.signal, leaving() {}, on() {}, set() {},
    call: async (operation: { readonly id: string }) => { calls.push(operation.id); return { out: answers.get(operation.id) }; },
  } as unknown as Stay;
  const el = dom.win.document.createElement("div");
  dom.win.document.body.append(el);
  const screen = { host: dom.host, el, signal: abort.signal, input: undefined, title() {}, close() {}, pressed: () => undefined } as unknown as Screen;
  showStoreDiagnostics(screen, stay);
  for (let i = 0; i < 20; i++) { await Promise.resolve(); dom.flushFrames(); }
  ok(calls.includes(eraseStatus.id), "the store page asks erase status");
  ok(el.textContent?.includes("peer-device"), "the line names the device that has not followed");
  ok(el.textContent?.includes("3 shared log files"), "the line says for what");
  ok(el.textContent?.includes("2026-12-29"), "the line says since when");
  abort.abort();
  dom.dispose();
});
