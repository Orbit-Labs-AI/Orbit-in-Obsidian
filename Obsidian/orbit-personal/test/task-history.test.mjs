import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { DEVICE_ID, memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { HistoryStore } = require("../plugins/orbit-personal/src/history-store.js");
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const { place } = require("../core/store-layout.js");

const TASK = "33333333-3333-4333-8333-333333333333", OTHER_DEVICE = "22222222-2222-4222-8222-222222222222";
const busy = () => Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
const line = (title, at = "2026-12-20T10:00:00.000Z") => ({ v: 1, at, id: TASK, event: "changed", after: { title } });
const text = (...lines) => lines.map(entry => `${JSON.stringify(entry)}\n`).join("");
const fileFor = (device, month = "2026-12") => `${place("history")}/${month}/${device}.jsonl`;
const shown = lines => lines.map(entry => entry.after.title);

function store(files = {}) {
  const app = memoryApp();
  for (const [path, content] of Object.entries(files)) app.put(path, content);
  return { app, history: new HistoryStore(app.vault.adapter, { device: () => DEVICE_ID }) };
}

describe("the task history", () => {
  it("shows the other files when one cannot be read, and that one again as soon as it can", async () => {
    const { app, history } = store({ [fileFor(DEVICE_ID)]: text(line("Mine")), [fileFor(OTHER_DEVICE)]: text(line("Theirs", "2026-12-21T10:00:00.000Z")) }), { read } = app.vault.adapter;
    app.vault.adapter.read = async path => { if (path.includes(OTHER_DEVICE)) throw busy(); return read(path); };
    assert.deepEqual(shown(await history.query(TASK)), ["Mine"]);
    app.vault.adapter.read = read;
    assert.deepEqual(shown(await history.query(TASK)), ["Theirs", "Mine"]);
  });

  it("shows the changes of a device whose file arrives later", async () => {
    const { app, history } = store({ [fileFor(DEVICE_ID)]: text(line("Mine")) });
    await history.query(TASK);
    app.put(fileFor(OTHER_DEVICE), text(line("Theirs", "2026-12-21T10:00:00.000Z")));
    assert.deepEqual(shown(await history.query(TASK)), ["Theirs", "Mine"]);
  });

  it("keeps the next change after a line that was cut off", async () => {
    const { history } = store({ [fileFor(DEVICE_ID)]: `${text(line("Before"))}{"v":1,"at":"2026` });
    await history.append([line("After", "2026-12-21T10:00:00.000Z")]);
    assert.deepEqual(shown(await history.query(TASK)), ["After", "Before"]);
  });

  it("writes a change that could not be written a little later", async t => {
    const { app, history } = store(), { write } = app.vault.adapter;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    app.vault.adapter.write = async () => { throw busy(); };
    await assert.rejects(history.append([line("Kept")]), { code: "EBUSY" });
    app.vault.adapter.write = write;
    t.mock.timers.tick(2000);
    await history.lock;
    assert.deepEqual(shown(await history.query(TASK)), ["Kept"]);
    await history.append([line("Next", "2026-12-21T10:00:00.000Z")]);
    assert.deepEqual(shown(await history.query(TASK)), ["Next", "Kept"], "nothing is written twice");
  });

  it("removes this device's files after 24 months, never another device's, and never by a wrong clock", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2039-01-01T00:00:00Z") });
    const { app, history } = store(Object.fromEntries([["2026-12", DEVICE_ID], ["2026-11", DEVICE_ID], ["2024-12", DEVICE_ID], ["2024-11", DEVICE_ID], ["2024-11", OTHER_DEVICE]].map(([month, device]) => [fileFor(device, month), text(line("x"))])));
    await history.prune();
    assert.deepEqual([...app.files.keys()].sort(), [fileFor(DEVICE_ID, "2024-12"), fileFor(DEVICE_ID, "2026-11"), fileFor(DEVICE_ID, "2026-12"), fileFor(OTHER_DEVICE, "2024-11")].sort());
  });

  it("keeps the real months after a change was saved while a clock was years or months ahead, also once the clock is right again", async t => {
    t.mock.timers.enable({ apis: ["Date"] });
    for (const wrong of ["2039-01", "2027-12"]) {
      const months = ["2026-12", "2026-11", "2025-01", "2024-12"], ahead = wrong === "2039-01" ? OTHER_DEVICE : DEVICE_ID;
      const { app, history } = store(Object.fromEntries([...months.map(month => [month, DEVICE_ID]), [wrong, ahead], ["2024-10", DEVICE_ID]].map(([month, device]) => [fileFor(device, month), text(line("x"))])));
      t.mock.timers.setTime(Date.parse(`${wrong}-15T00:00:00Z`));
      await history.prune();
      assert.ok(app.files.has(fileFor(DEVICE_ID, "2024-10")), "no month counts that does not follow on another one");
      t.mock.timers.setTime(Date.parse("2026-12-20T00:00:00Z"));
      await history.prune();
      assert.deepEqual([...app.files.keys()].sort(), [...months.map(month => fileFor(DEVICE_ID, month)), fileFor(ahead, wrong)].sort());
    }
  });

  it("names the fields that a change changed and not the file that the task is stored in", async () => {
    const app = memoryApp(), service = new WorkspaceService(recordPlugin(app));
    await service.start();
    await service.createTask({ title: "Read" }, TASK);
    await service.updateTask(TASK, { status: "done" });
    await service.historyStore.lock;
    await service.loadDb();
    service.rebuild();
    await service.updateTask(TASK, { priority: "high" });
    const [last, middle, first] = await service.history(TASK);
    assert.deepEqual([last.before, last.after], [{ priority: "none" }, { priority: "high" }]);
    assert.deepEqual([middle.before, middle.after], [{ status: "todo" }, { status: "done" }]);
    assert.equal(first.after.path, undefined);
  });
});
