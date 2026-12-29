import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import type { App } from "obsidian";
import { ensureFile } from "../../../src/contracts/document.ts";
import { createTask, listTasks } from "../../../src/contracts/task.ts";
import { copyOf, readNote, readTaskLogs, settle } from "../../../src/modules/task/old/index.ts";
import { createObsidianFiles } from "../../../src/platform/services/files.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { taskModules } from "./fixture.ts";

const kit = new URL("../../../../orbit-testkit/old-stores/index.mjs", import.meta.url);
const hasKit = existsSync(kit);

interface Kit {
  readStore(name: string): { files: Map<string, Buffer> };
  readExpected(name: string): {
    edition: "team" | "personal";
    collections: { tasks?: Record<string, unknown>[] };
  };
}

test("core-08: conflict-copy Markdown notes never duplicate tasks in live Orbit or legacy import", { tags: ["task.query", "task.legacy-records"] }, async t => {
  const world = new World(801);
  const device = new VaultDevice(world, taskModules);
  device.vault.seed("Docs/季度方案.md", "- [ ] 核对事故样例中的有效待办\n");
  device.vault.seed("Docs/季度方案 (Conflict 2026-09-12).md", "- [ ] 核对事故样例中的有效待办\n");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.me.call(createTask, { title: "核对事故样例中的有效待办" }));
  const listed = (await world.finish(orbit.me.call(listTasks, {}))).out.tasks;
  assert.equal(listed.length, 1);
  assert.equal(copyOf("Docs/季度方案 (Conflict 2026-09-12).md", p => p === "Docs/季度方案.md"), "Docs/季度方案.md");
  if (hasKit) {
    const { readStore, readExpected }: Kit = await import(kit.href);
    const files = [...readStore("accident-cloud-conflict-copies").files].map(([path, bytes]) => ({ path, text: bytes.toString("utf8") }));
    const { edition, collections: { tasks: expected = [] } } = readExpected("accident-cloud-conflict-copies");
    const paths = new Set(files.map(one => one.path));
    const pages = files.filter(one => one.path.endsWith(".md") && !one.path.startsWith(".")).map(one => readNote(one.path, one.text, edition, p => paths.has(p)));
    const boxes = pages.filter(page => page.copyOf === null).flatMap(page => page.boxes);
    assert.equal(boxes.length, expected.length);
    assert.equal(pages.some(page => page.path === "Docs/季度方案 (Conflict 2026-09-12).md" && page.copyOf === "Docs/季度方案.md"), true);
  }
});

test("core-09: NFC and NFD sibling notes stay distinct in file index, live tasks, and legacy import", { tags: ["task.query", "task.legacy-records"] }, async t => {
  const nfc = "Docs/caf\u00e9.md";
  const nfd = "Docs/cafe\u0301.md";
  assert.notEqual(nfc, nfd);
  const world = new World(901);
  const clock = new Device(world, []).clock;
  const loaded = [
    { path: nfc, stat: { size: 20, mtime: 10, ctime: 1 } },
    { path: nfd, stat: { size: 22, mtime: 11, ctime: 2 } },
  ];
  const app = {
    workspace: { onLayoutReady(ready: () => void) { ready(); } },
    vault: { getAllLoadedFiles: () => loaded, on() { return {}; }, offref() {} },
  } as unknown as App;
  const ctrl = createObsidianFiles({
    app,
    clock,
    signal: t.signal,
    emit() {},
    protection: { check() {}, async keep() {} },
  });
  t.after(() => ctrl.dispose());
  const allPaths = [...ctrl.service.all()].map(f => f.path);
  assert.equal(allPaths.includes(nfc), true);
  assert.equal(allPaths.includes(nfd), true);
  assert.equal(ctrl.service.get(nfc)?.bytes, 20);
  assert.equal(ctrl.service.get(nfd)?.bytes, 22);

  const device = new VaultDevice(world, taskModules);
  device.vault.seed(nfc, "# NFC\n");
  device.vault.seed(nfd, "# NFD\n");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.me.call(createTask, { title: "NFC cafe task" }));
  await world.finish(orbit.me.call(createTask, { title: "NFD cafe task" }));
  const titles = (await world.finish(orbit.me.call(listTasks, {}))).out.tasks.map(row => row.title).sort();
  assert.deepEqual(titles, ["NFC cafe task", "NFD cafe task"]);

  if (hasKit) {
    const { readStore, readExpected }: Kit = await import(kit.href);
    const files = [...readStore("accident-case-unicode-names").files].map(([path, bytes]) => ({ path, text: bytes.toString("utf8") }));
    const { edition, collections: { tasks: expected = [] } } = readExpected("accident-case-unicode-names");
    const paths = new Set(files.map(one => one.path));
    const pages = files.filter(one => one.path.endsWith(".md") && !one.path.startsWith(".")).map(one => readNote(one.path, one.text, edition, p => paths.has(p)));
    const boxes = pages.filter(page => page.copyOf === null).flatMap(page => page.boxes.map(box => ({ path: page.path, id: box.id ?? box.former })));
    assert.equal(boxes.length, expected.length);
    assert.equal(boxes.some(box => box.path === nfc), true);
    assert.equal(boxes.some(box => box.path === nfd), true);
  }
});

test("core-10: more than 5,000 notes and a >1 MiB note still show all tasks in live Orbit and legacy reader", { tags: ["task.query", "document.move-tracking"] }, async t => {
  const world = new World(1001);
  const device = new VaultDevice(world, taskModules);
  for (let i = 0; i < 5_005; i++) {
    device.vault.seedMeta(`Notes/n-${i}.md`, 32, 100 + i);
  }
  const bigBody = "# Big note\n\n" + "x".repeat(1_200_000) + "\n- [ ] Task inside large note\n";
  device.vault.seed("Notes/Large.md", bigBody);
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.me.call(ensureFile, { path: "Notes/Large.md" }));
  await world.finish(orbit.me.call(createTask, { title: "Survives past 5000 notes" }));
  await world.finish(orbit.me.call(createTask, { title: "Survives beside 1.2 MiB note" }));
  const titles = (await world.finish(orbit.me.call(listTasks, {}))).out.tasks.map(row => row.title).sort();
  assert.deepEqual(titles, ["Survives beside 1.2 MiB note", "Survives past 5000 notes"]);

  const bigPage = readNote("Notes/Large.md", bigBody, "team", () => false);
  const { tasks: settled } = settle([bigPage], readTaskLogs([]));
  assert.equal(bigPage.boxes.length, 1);
  assert.equal(bigPage.boxes[0]?.title, "Task inside large note");
  assert.equal(settled.length, 0);
});
