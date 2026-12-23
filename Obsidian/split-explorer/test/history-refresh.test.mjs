import test from "node:test";
import assert from "node:assert/strict";
import { createDevice, team, identityWith } from "./vault-device.mjs";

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

const journal = "2026-11-aaaaaaaa.jsonl";
const own = ".split-explorer-history/" + journal;
const moves = ["a", "b", "c"].map((id, index) => JSON.stringify({
  v: 1, device: "aaaaaaaa", id, time: "2026-11-20T0" + index + ":00:00.000Z", sequence: index, clock: index + 1, ...(index ? { refs: ["ab"[index - 1]] } : {}),
  type: "move", section: "agent", items: [], changes: [{ kind: "device", before: ["/A", "/B"].slice(0, index), after: ["/A", "/B", "/C"].slice(0, index + 1) }],
})).join("\n") + "\n";

async function alone(t, { early = false, ...options } = {}) {
  const d = await createDevice({ files: { [own]: moves, "Work/a.md": "a" }, settings: { rules: ["/A", "/B", "/C"] }, closed: true, ...options });
  t.after(() => d.dispose());
  await d.open({ early });
  const asked = op => d.disk.log.filter(entry => entry.op === op && (entry.path === own || entry.path === ".split-explorer-history")).length;
  return { d, asked };
}
const step = (before, after) => ({ type: "move", section: "human", items: [], changes: [{ kind: "device", before, after }] });

test("an entry recorded before the startup history load continues the clock and references the newest entry, so Undo last picks it", async t => {
  const { d } = await alone(t, { early: true });
  const recorded = await d.on(d.plugin.record(step(["/A", "/B", "/C"], ["/A", "/B"])));
  assert.equal(recorded.clock, 4);
  assert.deepEqual(recorded.refs, ["c"]);
  assert.equal((await d.history())[0].id, recorded.id);
});

test("the raw events of own appends keep the history that was read; a longer file than this device wrote is read again", async t => {
  const { d, asked } = await alone(t);
  await d.history();
  const raw = [];
  d.app.vault.on("raw", path => { if (path === own) raw.push(path); });
  const before = ["stat", "readdir", "readFile"].map(asked);
  const first = await d.on(d.plugin.record({ type: "snapshot", name: "First", state: {} }));
  const read = asked("readFile");
  const second = await d.on(d.plugin.record({ type: "snapshot", name: "Second", state: {} }));
  await d.settle();
  assert.deepEqual(d.plugin.historyCache.map(entry => entry.id), [second.id, first.id, "c", "b", "a"], "both stand in the list without a new read");
  assert.ok(raw.length >= 2);
  assert.equal(asked("stat"), before[0] + 2 + raw.length, "one look before each append and one for each event");
  assert.equal(asked("readdir"), before[1], "the folder is not listed again");
  assert.equal(asked("readFile"), read, "the end of the file is known after the first append");
  d.disk.outside.append(own, JSON.stringify({ v: 1, id: "other", device: "aaaaaaaa", time: "2026-11-20T09:30:00.000Z", clock: 9, type: "snapshot", state: {} }) + "\n");
  await d.settle();
  assert.ok((await d.history()).some(entry => entry.id === "other"));
});

test("old months of this device's history go in the way the edition removes shared files", async t => {
  const { d } = await alone(t), old = `.split-explorer-history/2026-01-${d.plugin.deviceId}.jsonl`, removed = [];
  d.disk.outside.write(old, JSON.stringify({ v: 1, id: "old", device: d.plugin.deviceId, time: "2026-01-20T10:00:00.000Z", clock: 1, type: "snapshot", state: {} }) + "\n");
  d.plugin.suite = { ...d.plugin.suite, removeHistory: async path => { removed.push(path); } };
  await d.on(d.plugin.history.pruneHistory("2026-06"));
  assert.deepEqual([removed, Boolean(d.disk.text(old))], [[old], true]);
  d.plugin.suite = null;
  await d.on(d.plugin.history.pruneHistory("2026-06"));
  assert.ok(!d.disk.text(old), "without an edition the file itself goes");
});

test("concurrent history loads share one read, and the start-up tidy prunes at most once a month", async t => {
  const { d, asked } = await alone(t);
  await d.settle();
  d.plugin.forgetHistory();
  const before = ["readdir", "readFile"].map(asked);
  const [first, second, third] = await d.on(Promise.all([d.plugin.loadHistory(), d.plugin.loadHistory(), d.plugin.loadHistory()]));
  assert.ok(first === second && second === third);
  assert.deepEqual(["readdir", "readFile"].map(asked), before.map(count => count + 1));
  let prunes = 0;
  const { history } = d.plugin;
  const prune = history.pruneHistory.bind(history);
  history.pruneHistory = since => { prunes += 1; return prune(since); };
  d.app.saveLocalStorage("split-explorer-history-pruned", null);
  await d.on(d.plugin.tidyHistory());
  await d.on(d.plugin.tidyHistory());
  assert.equal(prunes, 1);
  assert.equal(d.plugin.historyExists, true);
});
