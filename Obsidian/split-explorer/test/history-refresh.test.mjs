import test from "node:test";
import assert from "node:assert/strict";
import { team, identityWith } from "./vault-device.mjs";

const other = "Collaboration/log/explorer/2099-01/cccccccc.jsonl";
const line = (id, from = "P", to = "Q") => JSON.stringify({
  device: "cccccccc", type: "rename", v: 1, id, time: "2099-01-01T00:00:00.000Z", from, to, clock: 12,
}) + "\n";

test("one torn line is reported once and does not disable a later undo on another device", async t => {
  const { d } = await team(t, { files: { [other]: line("before") + '{"v":1,"id":' } });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  d.plugin.forgetHistory();
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal(d.notices().filter(message => message.includes(other)).length, 1);
  assert.equal((await d.history()).some(e => e.id === "before"), true);
  assert.ok(d.text(other).endsWith('{"v":1,"id":'));
});

test("a drop during a history reload is still first for Undo last", async t => {
  const { d } = await team(t, { files: { "Work/second.md": "second", [other]: line("before") } });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  await d.settle();
  const adapter = d.app.vault.adapter;
  const read = adapter.read;
  const pause = Promise.withResolvers();
  const reached = Promise.withResolvers();
  adapter.read = async path => {
    const text = await read(path);
    if (path.endsWith("aaaaaaaa.jsonl")) {
      adapter.read = read;
      reached.resolve();
      await pause.promise;
    }
    return text;
  };
  d.plugin.forgetHistory();
  const pending = d.plugin.loadHistory();
  await d.on(reached.promise);
  const moving = d.plugin.moveToFolder(d.items("Work/second.md"), d.item("Other"));
  await d.clock.advance(100);
  pause.resolve();
  await d.on(Promise.all([pending, moving]));
  await d.on(d.plugin.undoLast());
  assert.equal(d.text("Work/second.md"), "second");
  assert.equal(d.text("Other/a.md"), "a");
});

test("a pull invalidates a read in flight, including for the next reader", async t => {
  const { d } = await team(t, { files: { [other]: line("before") } });
  const hold = d.faults.hold("readFile", { path: other });
  d.plugin.forgetHistory();
  const pending = d.plugin.loadHistory();
  await d.on(hold.reached);
  const extra = other.replace("cccccccc", "dddddddd");
  await d.pull({ [extra]: line("after") }, { settle: false });
  await d.on(d.plugin.onHistoryRaw(extra));
  const second = d.plugin.loadHistory();
  hold.release();
  for (const entries of await d.on(Promise.all([pending, second]))) assert.ok(entries.some(e => e.id === "after"));
  assert.ok(d.plugin.history.historyHeads.includes("after"));
});

test("a pulled entry names a folder for its next rename and precedes that rename even on a fast clock", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "maint" }) });
  await d.pull({ [other]: line("remote", "Old/a.md", "Work/a.md") });
  await d.on(d.app.fileManager.renameFile(d.item("Work"), "Done"));
  const [entry] = await d.history();
  assert.equal(entry.from, "Work");
  assert.ok(entry.refs?.includes("remote"));
  assert.equal(entry.clock, 13);
});
