import test from "node:test";
import assert from "node:assert/strict";
import { createDevice, RECORDS, SPLIT_VIEW } from "./helpers/files-device.mjs";

const WAITING = "---\nstatus: review\n---\nText\n";
const STEP = '[data-step="approved"]';
const open = (t, options) => createDevice(t, { plugins: [RECORDS, SPLIT_VIEW], ...options });
const listOf = d => {
  d.splitView.suite.setReview(d.view("upper"), true);
  return () => [...d.view("upper").containerEl.querySelectorAll(".split-explorer-review-row")];
};
const pathsOf = rows => rows.map(row => row.dataset.path);

test("the review list shows every page that Board shows, also one in a folder that only the Agent section lists", async t => {
  const d = await open(t, { files: { "Work/a.md": WAITING, "Logs/AGENTS.md": WAITING, "top.md": WAITING } });
  const rows = listOf(d);
  assert.deepEqual(pathsOf(rows()).sort(), d.records.api.reviews.list().map(row => row.path).sort());
  assert.match(d.view("upper").containerEl.querySelector(".split-explorer-review-button").getAttribute("aria-label"), /3/);
});

test("a double click on Approve approves the page under the pointer and no other one", async t => {
  const d = await open(t, { files: { "Work/a.md": WAITING, "Work/b.md": WAITING, "Work/c.md": WAITING } });
  const rows = listOf(d), [first, second] = pathsOf(rows());
  const { transition } = d.records.reviewService;
  let steps = 0;
  d.records.reviewService.transition = function (...args) { steps += 1; return transition.apply(this, args); };
  d.dom.doubleClick(rows()[0].querySelector(STEP));
  await d.settle();
  assert.deepEqual([steps, d.notices()], [1, []]);
  assert.equal(d.properties(first).orbit_review, "approved");
  const next = rows()[0].querySelector(STEP);
  next.dispatchEvent(new d.dom.window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
  await d.settle();
  assert.equal(d.text(second), WAITING);
});

const archiveItem = (d, ...paths) => {
  const items = [];
  const item = { setSection: () => item, setTitle: title => { item.title = title; return item; }, setIcon: () => item, onClick: run => { item.run = run; return item; }, setChecked: () => item };
  const menu = { addItem(fill) { const made = Object.create(item); for (const key of ["setSection", "setIcon", "setChecked"]) made[key] = () => made;
    made.setTitle = title => { made.title = title; return made; }; made.onClick = run => { made.run = run; return made; }; items.push(made); fill(made); return menu; }, addSeparator: () => menu, items };
  d.splitView.suite.addLifecycleMenu(menu, paths.map(path => d.item(path)));
  return items[0];
};

test("Archive safely says how many notes went into the archive, and names what stayed", async t => {
  const d = await open(t, { files: { "Work/a.md": "a", "Work/b.md": "b", "Work/c.md": "c" }, language: "zh-CN" });
  await d.on(archiveItem(d, "Work/a.md").run());
  d.faults.fail("rename", { path: "Work/b.md", code: "EBUSY" });
  await d.on(archiveItem(d, "Work/b.md", "Work/c.md").run());
  assert.deepEqual(d.notices(), ["已归档 1 个文件。", "已归档 1 个文件。\n未能归档：Work/b.md"]);
});

const ENTRY = (n, type = "snapshot") => JSON.stringify({ v: 1, id: `e${n}`, time: `2026-11-0${n}T00:00:00.000Z`, device: "aaaaaaaa", type, state: { vault: null, device: [], properties: {} } });
const OLD_PLACE = ".split-explorer-history/2026-11-aaaaaaaa.jsonl", NEW_PLACE = "Orbit/data/explorer/2026-11/aaaaaaaa.jsonl";
const STORE = JSON.stringify({ schema: 2, store: "orbit-personal", layout: 1 });

const heldOnce = (owner, name, { after = false } = {}) => {
  const run = owner[name], hold = {};
  hold.reached = new Promise(resolve => { hold.reach = resolve; });
  const released = new Promise(resolve => { hold.release = resolve; });
  owner[name] = async function (...args) {
    owner[name] = run;
    const found = after ? await run.apply(this, args) : null;
    hold.reach();
    await released;
    return after ? found : run.apply(this, args);
  };
  return hold;
};
const bringStore = d => {
  d.disk.outside.write("Orbit/store.json", STORE);
  d.app.workspace.trigger("orbit-store:changed");
};

test("the change history moves into the store when the store arrives while Split View still tidies its history", async t => {
  const d = await createDevice(t, { plugins: [SPLIT_VIEW], files: { "Orbit/store.json": "{}", [OLD_PLACE]: ENTRY(1) + "\n" } });
  const { splitView } = d, tidying = heldOnce(splitView.history, "pruneHistory"), following = heldOnce(splitView, "hasHistory");
  d.app.saveLocalStorage("split-explorer-history-pruned", "2020-01");
  splitView.tidying = splitView.tidyHistory();
  await d.on(tidying.reached);
  bringStore(d);
  await d.on(following.reached);
  tidying.release();
  await d.settle();
  following.release();
  await d.settle();
  assert.equal(d.text(OLD_PLACE), null);
  assert.equal(JSON.parse(d.text(NEW_PLACE)).id, "e1");
});

test("the history shows what is in the store as soon as the store is there, although an earlier reading is still under way", async t => {
  const d = await createDevice(t, { plugins: [SPLIT_VIEW], files: { "Orbit/store.json": "{}", [NEW_PLACE]: ENTRY(1) + "\n" } });
  const { splitView } = d, reading = heldOnce(splitView.history, "historyFiles", { after: true });
  splitView.forgetHistory();
  const first = splitView.loadHistory();
  await d.on(reading.reached);
  bringStore(d);
  await d.settle();
  reading.release();
  await d.on(first);
  assert.deepEqual((await d.on(splitView.loadHistory())).map(entry => entry.id), ["e1"]);
});

test("a damaged line moves into the store with the rest of the history", async t => {
  const d = await open(t, { files: { [OLD_PLACE]: `${ENTRY(1)}\n{"v":1,"id":"cut\n${ENTRY(2)}\n` } });
  assert.equal(d.text(OLD_PLACE), null);
  assert.deepEqual(d.text(NEW_PLACE).trim().split("\n").map(line => line.slice(0, 16)), [ENTRY(1).slice(0, 16), '{"v":1,"id":"cut', ENTRY(2).slice(0, 16)]);
});

const RULES = "/Work/Specs\n/Tools\n";
const items = (d, ...paths) => paths.map(path => d.item(path));

test("an archived folder comes back with Undo as it was: its links, its rule and the links to it", async t => {
  const files = { ".split-explorer": RULES, "Work/Specs/n.md": "[k](../keep.md#part) ![[../sea.png]]", "Work/keep.md": "k", "Work/sea.png": "sea", "Work/Index.md": "[[n]] [n](Specs/n.md)" };
  const d = await open(t, { files });
  await d.on(d.splitView.archiveItems(items(d, "Work/Specs")));
  await d.settle();
  assert.equal(d.text("Archive/Work/Specs/n.md"), "[k](../../../Work/keep.md#part) ![[../../../Work/sea.png]]");
  await d.on(d.splitView.undoLast());
  await d.settle();
  assert.deepEqual(Object.fromEntries(d.paths().map(path => [path, d.text(path)])), files);
});

test("a quit in the middle of a drop keeps the rule with the moved folder, and Undo takes it back", async t => {
  const d = await open(t, { files: { ".split-explorer": RULES, "Work/Specs/n.md": "n", "Work/a.md": "a", "Other/b.md": "b" }, language: "zh-CN" });
  const hold = d.faults.hold("rename", { path: "Work/a.md" });
  d.splitView.moveToFolder(items(d, "Work/Specs", "Work/a.md"), d.item("Other")).catch(() => {});
  await d.on(hold.reached);
  await d.restart();
  assert.deepEqual([d.text(".split-explorer"), d.text("Work/a.md")], ["/Other/Specs\n/Tools\n", "a"]);
  assert.deepEqual(d.notices(), ["已补记上次中断前完成的移动，其余项目仍留在原处。"]);
  await d.on(d.splitView.undoLast());
  await d.settle();
  assert.deepEqual([d.text(".split-explorer"), d.text("Work/Specs/n.md")], [RULES, "n"]);
});
