import { test } from "node:test";
import assert from "node:assert/strict";

import path from "node:path";
import { fileURLToPath } from "node:url";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { connect, createDevice, decisionAbout, startDevice, uuid, whileWaitingForSync } from "./helpers/lifecycle-devices.mjs";

const FIRST = "Notes/a.md", SECOND = "Notes/Sub/会议 纪要.md", LOCKED = "Pages/locked.md";
const TEXTS = new Map([[FIRST, "alpha text\n"], [SECOND, "中文内容\r\n第二行\r\n"]]), PAGES = [...TEXTS.keys()], DECISIONS = new Map(PAGES.map((path, at) => [path, uuid(at + 1)]));
const settingsOf = (device, path) => { const { permission, priority } = device.documents.readDocument(device.app, path); return permission + "/" + priority; };
const RESTRICTED = "owner/high", OPEN = "team/none";

async function restrict(device, paths) {
  for (const path of paths) await device.documents.taskStoreOf(device.app).saveDocument(path, { permission: "owner", priority: "high" });
}

for (const action of ["archive", "delete"]) test("a folder that came back in part after " + (action === "archive" ? "an archive" : "a deletion") + " returns what belongs to the pages that are there, and the rest with the page that follows", async t => {
  const states = ["same", "edited", "missing"];
  for (const first of states) for (const second of states) {
    const device = await startDevice(t, { ...Object.fromEntries(TEXTS), "Notes/table.pdf": "pdf" }, { admins: ["alice"] }), wanted = new Map([[FIRST, first], [SECOND, second]]), label = first + ", " + second;
    await restrict(device, PAGES);
    for (const [path, id] of DECISIONS) await device.journal.mutate("decision", id, decisionAbout(path));
    const { operation } = await device.service.apply({ action, paths: ["Notes"], choices: Object.fromEntries([...DECISIONS.values()].map(id => ["decision:" + id, action])) });
    const folder = operation.documents[0].to || "Notes", placeOf = path => folder + path.slice("Notes".length), missing = PAGES.filter(path => wanted.get(path) === "missing");
    for (const [path, state] of wanted) {
      if (state === "missing" && action === "archive") device.drop(placeOf(path));
      if (state === "edited" || (state === "same" && action === "delete")) device.put(placeOf(path), TEXTS.get(path) + (state === "edited" ? "one more line\n" : ""));
    }
    await device.settle();
    if (missing.length < PAGES.length && device.service.restorable(folder)) {
      const shown = await device.service.restoreOffer({ path: folder }).catch(({ message }) => { assert.ok(missing.length && missing.every(path => message.includes(path)), label + ": " + message); });
      if (shown) {
        const { left } = await device.service.restore({ path: folder, shown });
        assert.deepEqual([shown.missing, left.map(row => row.path)], [missing, missing], label);
        assert.equal(shown.items.some(item => missing.some(path => DECISIONS.get(path) === item.id)), false, label);
      }
    }
    for (const [path, id] of DECISIONS) assert.equal(device.shows("decision", id), !missing.includes(path), label + ": the decision of " + path);
    for (const path of missing.length < PAGES.length && action === "delete" ? missing : []) {
      device.put(path, "a new page\n");
      assert.equal(settingsOf(device, path), OPEN, label + ": a new page at " + path);
      device.drop(path);
    }
    for (const path of missing) device.put(path, TEXTS.get(path));
    await device.settle();
    for (const [path, id] of DECISIONS) {
      assert.equal(device.shows("decision", id), true, label + ": the decision of " + path + " at the end");
      if (action === "delete") assert.equal(settingsOf(device, path), RESTRICTED, label + ": the settings of " + path + " at the end");
    }
  }
});

test("the restore dialog counts the pages that are in place, names the ones that are missing and says whose settings apply again", async t => {
  const device = await startDevice(t, Object.fromEntries(TEXTS), { admins: ["alice"] }), host = createObsidian();
  t.after(() => host.dispose());
  await restrict(device, PAGES);
  await device.service.apply({ action: "delete", paths: ["Notes"] });
  device.put(FIRST, "alpha text, edited\n");
  await device.settle();
  const { openRestoreDialog } = host.sandbox().require(path.join(path.dirname(fileURLToPath(import.meta.url)), "../lifecycle-dialog.js"));
  const textOf = async at => { void openRestoreDialog(device.service, { path: at, plan: await device.service.restoreOffer({ path: at }) }); return [...host.modals].pop().contentEl.textContent; };
  const folder = await textOf("Notes"), page = await textOf(FIRST);
  for (const text of [folder, page]) assert.match(text, /1 page\(s\) already in place.*the earlier permission and priority of Notes\/a\.md apply again.*Restore 1 page\(s\)/s);
  assert.deepEqual([folder.includes("Restore " + SECOND + " from the trash"), page.includes(SECOND)], [true, false]);
});

for (const when of ["before the retry", "while the retry waits for Orbit Sync"]) {
  test("trying a deletion again keeps the settings of a page that another device restored, when its receipt arrives " + when, async t => {
    const files = { [FIRST]: TEXTS.get(FIRST), [LOCKED]: "locked\n" }, [here, there] = ["alice-1", "alice-2"].map(device => createDevice({ login: "alice", device, admins: ["alice"], files }));
    t.after(() => { here.dispose(); there.dispose(); });
    await here.start();
    await there.start();
    const exchange = connect(here, there), receive = async device => { exchange(); await device.documents.taskStoreOf(device.app).reload(); };
    await restrict(here, [FIRST]);
    here.gate.faults.fail("trash", { path: LOCKED, code: "EBUSY" });
    const { operation } = await here.service.apply({ action: "delete", paths: ["Notes", LOCKED] });
    await receive(there);
    there.put(FIRST, TEXTS.get(FIRST));
    await there.settle();
    if (when === "before the retry") await receive(here); else whileWaitingForSync(here, () => receive(here));
    await here.service.retry(operation.id);
    for (const device of [there, here]) {
      await receive(device);
      await device.settle();
      assert.deepEqual([device.has(LOCKED), device.has(FIRST), settingsOf(device, FIRST)], [false, true, RESTRICTED], device.device);
    }
  });
}
