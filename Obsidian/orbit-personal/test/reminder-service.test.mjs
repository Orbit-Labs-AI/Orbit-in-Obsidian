import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { DEVICE_ID, memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { ReminderService } = require("../plugins/orbit-personal/src/reminders.js");
const { place } = require("../core/store-layout.js");

const DAY = 86400000;
const pad = value => String(value).padStart(2, "0");
const today = () => { const now = new Date(); return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; };

async function reminders(entries = {}) {
  const app = memoryApp(), task = { id: "33333333-3333-4333-8333-333333333333", nativeKind: "task", values: { title: "Pay", due: today(), status: "todo" }, source: { path: "" } };
  app.put(`${place("state")}/personal--${DEVICE_ID}.json`, JSON.stringify({ schema: 1, device: DEVICE_ID, namespace: "personal", entries }));
  const shown = [], plugin = Object.assign(recordPlugin(app), { api: { list: kind => (kind === "task" ? [task] : []) }, settings: { remindersEnabled: true } });
  const service = new ReminderService(plugin);
  service.stateStore();
  await service.storeLoad;
  Object.assign(service, { started: true, status: { setText: text => shown.push(text), setAttribute() {}, remove() {} } });
  return { app, plugin, service, shown };
}

describe("reminders when their marks cannot be written", () => {
  it("still count what is due, in the status bar and for agents", async () => {
    const { service, shown, plugin } = await reminders();
    service.store.enterReadOnly("full");
    await service.refresh();
    assert.equal(service.list().length, 1);
    assert.match(shown.at(-1), /1/);
    assert.ok(plugin.warnings.some(({ event }) => event === "reminders.shown-failed"));
    service.dispose();
  });

  it("still list a reminder whose old mark would be renewed", async () => {
    const { service } = await reminders(), [row] = service.list();
    service.store.setMany({ [`reminder.shown:${row.id}`]: 1 }, Date.now() - 70 * DAY);
    service.store.enterReadOnly("full");
    service.keepAlive(service.list());
    assert.equal(service.list().length, 1);
    service.dispose();
  });
});
