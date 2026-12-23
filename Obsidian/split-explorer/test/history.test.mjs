import assert from "node:assert/strict";
import test from "node:test";
import { withTimeZone } from "../../orbit-testkit/clock.mjs";
import { loadModules } from "./modules.mjs";

const { core } = loadModules();
const {
  parseHistory, sortEntries, historyFile, undoneIds, revertLines, revertText, laterNames,
  entriesNewerThan, actionableEntry, planRevert, planSnapshot, describeEntry, lineCounts, formatTime,
} = core("history");
const { STRINGS } = core("strings-core");

const agent = { key: "workspace", value: "agent" };
const human = { key: "workspace", value: "human" };

let minute = 0;
function entry(fields) {
  minute += 1;
  const time = new Date(Date.UTC(2026, 9, 18, 10, minute)).toISOString();
  return { v: 1, id: `id${String(minute).padStart(3, "0")}`, time, device: "aaaaaa", ...fields };
}

function state({ vault = "", device = [], notes = {}, key = "workspace" } = {}) {
  return {
    key,
    vault,
    device,
    property: (path) => (path in notes ? notes[path] : undefined),
    notes: () => Object.keys(notes).filter((path) => notes[path]),
  };
}

const changesOf = (plan) => plan.changes.map((change) => ({ ...change }));

test("history files hold one entry per line, and lines that cannot be read are skipped", () => {
  const good = entry({ type: "move" });
  const text = [
    JSON.stringify(good),
    "",
    "{ not json",
    JSON.stringify({ v: 1, id: "x" }),
    "<<<<<<< HEAD",
    JSON.stringify({ ...good, id: "later", v: 2 }),
  ].join("\n");
  assert.deepEqual(parseHistory(text).map((item) => item.id), [good.id, "later"]);
  assert.deepEqual(parseHistory(null), []);
});

test("incomplete snapshots remain readable but cannot reset the current split", () => {
  const complete = { vault: null, device: [], properties: { "a.md": null } };
  assert.equal(actionableEntry(entry({ type: "snapshot", state: complete })), true);
  const now = state({ vault: "/Keep\n", device: ["/Keep"], notes: { "a.md": agent } });
  for (const [label, saved] of [
    ["missing state", undefined],
    ["null state", null],
    ["empty state", {}],
    ["missing vault", { device: [], properties: {} }],
    ["missing device", { vault: "", properties: {} }],
    ["missing properties", { vault: "", device: [] }],
    ["array properties", { ...complete, properties: [] }],
    ["invalid device lines", { ...complete, device: [null] }],
  ]) {
    const snapshot = entry({ type: "snapshot", state: saved });
    assert.equal(actionableEntry(snapshot), false, label);
    assert.deepEqual(parseHistory(JSON.stringify(snapshot)).map((item) => item.id), [snapshot.id], label);
    assert.deepEqual(planSnapshot(snapshot, [], now), { changes: [], skipped: [], blocked: true }, label);
  }
});

test("property history requires complete safe records while retaining raw values", () => {
  const change = { kind: "property", path: "a.md", before: null, after: agent };
  for (const value of [null, agent, { key: "workspace", value: null }, { key: "workspace", value: "custom" }, { key: "workspace", value: ["agent"] }]) {
    assert.equal(actionableEntry(entry({ type: "move", changes: [{ ...change, before: value }] })), true);
  }
  for (const value of [undefined, "agent", [], {}, { value: "agent" }, { key: "workspace" },
    { key: "", value: "agent" }, { key: "__proto__", value: "agent" },
    { key: "constructor", value: "agent" }, { key: "prototype", value: "agent" }]) {
    for (const field of ["before", "after"]) {
      const move = entry({ type: "move", changes: [{ ...change, [field]: value }] });
      assert.equal(actionableEntry(move), false, `${field}: ${JSON.stringify(value)}`);
      assert.deepEqual(planRevert([move], new Set([move.id]), state({ notes: { "a.md": agent } })),
        { changes: [], skipped: [], blocked: true });
    }
    const snapshot = entry({ type: "snapshot", state: { vault: "", device: [], properties: { "a.md": value } } });
    assert.equal(actionableEntry(snapshot), false, `snapshot: ${JSON.stringify(value)}`);
  }
  assert.equal(actionableEntry(entry({ type: "move", changes: [{ ...change, path: "../a.md" }] })), false);
});

test("unknown history versions stay visible and block undo and restore across them", () => {
  const move = entry({ type: "move", changes: [{ kind: "property", path: "a.md", before: null, after: agent }] });
  const future = entry({ type: "rules", v: 2, changes: [{ kind: "vault", before: "", after: "/Future\n" }] });
  const snapshot = entry({ type: "snapshot", state: { vault: "", device: [], properties: {} } });
  const now = state({ vault: "/Future\n", notes: { "a.md": agent } });
  const blocked = { changes: [], skipped: [], blocked: true };
  assert.deepEqual(parseHistory(JSON.stringify(future)), [future]);
  assert.equal(actionableEntry(future), false);
  for (const force of [false, true]) {
    assert.deepEqual(planRevert([future, move], new Set([move.id]), now, { force }), blocked);
  }
  assert.deepEqual(planSnapshot({ ...snapshot, v: 2 }, [], now), blocked);
  assert.deepEqual(planSnapshot(snapshot, [future], now), blocked);
});

test("entries sort newest first, each once, and go to one file per device and month", () => {
  const a = entry({}), b = entry({}), c = entry({ time: "2026-11-01T00:00:00.000Z" });
  assert.deepEqual(sortEntries([a, c, b, a]).map((item) => item.id), [c.id, b.id, a.id]);
  assert.deepEqual(sortEntries([a, b]).map((item) => item.id), [b.id, a.id]);
  assert.deepEqual(sortEntries([b, a]).map((item) => item.id), [b.id, a.id]);
  assert.equal(historyFile(c), ".split-explorer-history/2026-11-aaaaaa.jsonl");
});

test("same-time entries order base-36 sequence IDs numerically across z to 10", () => {
  const time = "2026-10-18T10:00:00.000Z";
  const prefix = `${Date.parse(time).toString(36)}-aaaaaa`;
  for (const explicit of [false, true]) {
    const a = entry({ time, id: `${prefix}-z`, ...(explicit ? { sequence: 35 } : {}) });
    const b = entry({ time, id: `${prefix}-10`, ...(explicit ? { sequence: 36 } : {}) });
    assert.deepEqual(sortEntries([a, b, a]).map((item) => item.id), [b.id, a.id]);
    assert.deepEqual(sortEntries([b, a]).map((item) => item.id), [b.id, a.id]);
    assert.deepEqual(sortEntries([a, a]).map((item) => item.id), [a.id]);
  }
});

test("an entry that names another as its parent is newer, also when its device's clock is behind", () => {
  const parent = entry({ id: "parent", time: "2026-11-10T10:05:00.000Z", clock: 5, device: "devA" });
  const child = entry({ id: "child", time: "2026-11-10T10:00:00.000Z", clock: 6, refs: ["parent"], device: "devB" });
  for (const entries of [[parent, child], [child, parent]]) {
    const sorted = sortEntries(entries);
    assert.deepEqual(sorted.map((item) => item.id), ["child", "parent"]);
    assert.deepEqual(entriesNewerThan(sorted, parent).map((item) => item.id), ["child"]);
  }
});

test("an undo marks its entry undone, unless the undo was itself undone", () => {
  const move = entry({ type: "move" });
  const undo = entry({ type: "undo", undoes: move.id });
  const redo = entry({ type: "undo", undoes: undo.id });
  assert.deepEqual([...undoneIds([undo, move])], [move.id]);
  assert.deepEqual([...undoneIds([redo, undo, move])], [undo.id]);
});

test("rule lines revert exactly when nothing changed since, and line by line otherwise", () => {
  assert.deepEqual(revertLines(["a", "/X"], ["a"], ["a", "/X"]), ["a"]);
  assert.deepEqual(revertLines(["a", "/X", "/Y"], ["a"], ["a", "/X"]), ["a", "/Y"], "a later line stays");
  assert.deepEqual(revertLines(["a", "/Y"], ["a", "!/X"], ["a"]), ["a", "!/X", "/Y"], "a removed line returns after its anchor, before later additions");
  assert.deepEqual(revertLines(["a"], ["a"], ["a", "/X"]), ["a"], "an added line already gone");
  assert.equal(revertText("# rules\r\n/X\r\n", "# rules\r\n", "# rules\r\n/X\r\n"), "# rules\r\n");
  assert.equal(revertText("# rules\r\n/X\r\n/Y\r\n", "# rules\r\n", "# rules\r\n/X\r\n"), "# rules\r\n/Y\r\n", "line endings kept");
  assert.equal(revertText("/X\n", null, "/X\n"), "", "a file that did not exist ends up empty");
});

test("reversing a rule reorder preserves precedence and unrelated later lines", () => {
  const before = ["# rules", "/X", "!/X", "/Tail"];
  const after = ["# rules", "!/X", "/X", "/Tail"];
  const current = ["/Earlier", ...after, "/Later"];
  const expected = ["/Earlier", ...before, "/Later"];
  const text = (lines) => `${lines.join("\r\n")}\r\n`;
  assert.deepEqual(revertLines(after, before, after), before, "a reorder is a change even with identical line counts");
  assert.deepEqual(revertLines(current, before, after), expected);
  assert.equal(revertText(text(current), text(before), text(after)), text(expected));
  const rules = entry({ type: "rules", changes: [
    { kind: "vault", before: text(before), after: text(after) },
    { kind: "device", before, after },
  ] });
  const plan = planRevert([rules], new Set([rules.id]), state({ vault: text(current), device: current }), { device: "aaaaaa" });
  assert.deepEqual(changesOf(plan), [
    { kind: "vault", before: text(current), after: text(expected) },
    { kind: "device", before: current, after: expected },
  ]);
  assert.deepEqual(plan.skipped, []);
});

test("ambiguous anchors and overlapping later rule edits are skipped instead of guessed", () => {
  const before = ["a", "!/X", "b"];
  const after = ["a", "b"];
  const text = (lines) => `${lines.join("\n")}\n`;
  const rules = entry({ type: "rules", changes: [
    { kind: "vault", before: text(before), after: text(after) },
    { kind: "device", before, after },
  ] });
  for (const current of [["a", "b", "a", "b"], ["a", "/Later", "b"]]) {
    assert.equal(revertLines(current, before, after), null);
    assert.equal(revertText(text(current), text(before), text(after)), null);
    const plan = planRevert([rules], new Set([rules.id]), state({ vault: text(current), device: current }), { device: "aaaaaa" });
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(plan.skipped, [
      { path: ".split-explorer", reason: "changed" },
      { path: "device rules", reason: "changed" },
    ]);
  }
  assert.equal(revertLines(["/Later"], ["!/X"], []), null, "no anchor means no safe insertion point");
});

test("later renames carry paths, rule texts and rule lines forward", () => {
  const later = laterNames([{ from: "A", to: "B" }, { from: "B/C", to: "D" }]);
  assert.equal(later.path("A"), "B");
  assert.equal(later.path("A/C/x.md"), "D/x.md");
  assert.equal(later.path("Other/A"), "Other/A");
  assert.equal(later.text("# keep\n/A\n!/A/C\n"), "# keep\n/B\n!/D\n");
  assert.deepEqual(later.lines(["/A/C/E"]), ["/D/E"]);
  assert.equal(later.text(null), "");
});

test("undoing a note's move restores its property exactly", () => {
  const move = entry({ type: "move", changes: [{ kind: "property", path: "Inbox/idea.md", before: { key: "Workspace", value: "Human" }, after: agent }] });
  const plan = planRevert([move], new Set([move.id]), state({ notes: { "Inbox/idea.md": agent } }));
  assert.deepEqual(changesOf(plan), [{ kind: "property", path: "Inbox/idea.md", before: agent, after: { key: "Workspace", value: "Human" } }]);
  assert.deepEqual(plan.skipped, []);
});

test("undo restores raw null, unknown and array property values without normalizing them", () => {
  for (const value of [null, "unassigned", ["agent", "human"], " Agent "]) {
    const raw = { key: "Workspace", value };
    const move = entry({ type: "move", changes: [{ kind: "property", path: "a.md", before: raw, after: agent }] });
    const restored = planRevert([move], new Set([move.id]), state({ notes: { "a.md": { ...agent } } }));
    assert.deepEqual(changesOf(restored), [{ kind: "property", path: "a.md", before: agent, after: raw }]);
    assert.deepEqual(restored.skipped, []);
    const undo = entry({ type: "undo", undoes: move.id, changes: restored.changes });
    const redone = planRevert([undo, move], new Set([undo.id]), state({ notes: { "a.md": JSON.parse(JSON.stringify(raw)) } }));
    assert.deepEqual(changesOf(redone), [{ kind: "property", path: "a.md", before: raw, after: agent }]);
    assert.deepEqual(redone.skipped, []);
  }
});

test("undo requires the exact raw after-value, not just the same interpreted section", () => {
  const removed = entry({ type: "move", changes: [{ kind: "property", path: "a.md", before: agent, after: null }] });
  const absent = planRevert([removed], new Set([removed.id]), state({ notes: { "a.md": null } }));
  assert.deepEqual(changesOf(absent), [{ kind: "property", path: "a.md", before: null, after: agent }]);
  for (const value of [null, "unassigned", []]) {
    const now = state({ notes: { "a.md": { key: "workspace", value } } });
    const plan = planRevert([removed], new Set([removed.id]), now);
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(plan.skipped, [{ path: "a.md", reason: "changed" }]);
  }
  const moved = entry({ type: "move", changes: [{ kind: "property", path: "a.md", before: null, after: agent }] });
  for (const raw of [{ key: "workspace", value: "Agent" }, { key: "Workspace", value: "agent" }, { key: "workspace", value: ["agent"] }]) {
    const plan = planRevert([moved], new Set([moved.id]), state({ notes: { "a.md": raw } }));
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(plan.skipped, [{ path: "a.md", reason: "changed" }]);
  }
});

test("a different configured property key prevents undo, even when forced", () => {
  for (const [before, after] of [[null, agent], [agent, null]]) {
    const move = entry({ type: "move", changes: [{ kind: "property", path: "a.md", before, after }] });
    const now = state({ key: "audience", notes: { "a.md": after === null ? null : { key: "audience", value: "agent" } } });
    for (const force of [false, true]) {
      const plan = planRevert([move], new Set([move.id]), now, { force });
      assert.deepEqual(plan.changes, []);
      assert.deepEqual(plan.skipped, [{ path: "a.md", reason: "changed" }]);
    }
    const compatible = planRevert([move], new Set([move.id]), state({ key: "WORKSPACE", notes: { "a.md": after } }));
    assert.deepEqual(changesOf(compatible), [{ kind: "property", path: "a.md", before: after, after: before }]);
    assert.deepEqual(compatible.skipped, []);
  }
});

test("a note changed or deleted since is skipped, unless a restore forces it", () => {
  const move = entry({ type: "move", changes: [
    { kind: "property", path: "a.md", before: null, after: agent },
    { kind: "property", path: "gone.md", before: null, after: agent },
  ] });
  const now = state({ notes: { "a.md": human } });
  const undo = planRevert([move], new Set([move.id]), now);
  assert.deepEqual(undo.changes, []);
  assert.deepEqual(undo.skipped, [{ path: "a.md", reason: "changed" }, { path: "gone.md", reason: "missing" }]);
  const restore = planRevert([move], new Set([move.id]), now, { force: true });
  assert.deepEqual(changesOf(restore), [{ kind: "property", path: "a.md", before: human, after: null }]);
  assert.deepEqual(restore.skipped, [{ path: "gone.md", reason: "missing" }]);
});

test("undoing an older move keeps later changes to the vault's rules", () => {
  const first = entry({ type: "move", changes: [{ kind: "vault", before: "# rules\n", after: "# rules\n/Specs\n" }] });
  const second = entry({ type: "move", changes: [{ kind: "vault", before: "# rules\n/Specs\n", after: "# rules\n/Specs\n/Logs\n" }] });
  const plan = planRevert([second, first], new Set([first.id]), state({ vault: "# rules\n/Specs\n/Logs\n" }));
  assert.deepEqual(changesOf(plan), [{ kind: "vault", before: "# rules\n/Specs\n/Logs\n", after: "# rules\n/Logs\n" }]);
});

test("going back to before an entry undoes it and every later one", () => {
  const first = entry({ type: "move", changes: [
    { kind: "vault", before: null, after: "/Specs\n" },
    { kind: "property", path: "a.md", before: null, after: agent },
  ] });
  const second = entry({ type: "move", changes: [{ kind: "property", path: "a.md", before: agent, after: human }] });
  const third = entry({ type: "rules", changes: [{ kind: "vault", before: "/Specs\n", after: "/Specs\n/Logs\n" }] });
  const entries = [third, second, first];
  const plan = planRevert(entries, new Set(entries.map((item) => item.id)), state({ vault: "/Specs\n/Logs\n", notes: { "a.md": human } }), { force: true });
  assert.deepEqual(changesOf(plan), [
    { kind: "vault", before: "/Specs\n/Logs\n", after: "" },
    { kind: "property", path: "a.md", before: human, after: null },
  ]);
});

test("renames recorded after an entry lead its undo to the items' new paths", () => {
  const move = entry({ type: "move", changes: [
    { kind: "vault", before: "/Notes\n", after: "/Notes\n/Specs\n" },
    { kind: "property", path: "Specs/plan.md", before: null, after: agent },
  ] });
  const rename = entry({ type: "rename", from: "Specs", to: "Docs/Specs" });
  const now = state({ vault: "/Notes\n/Docs/Specs\n", notes: { "Docs/Specs/plan.md": agent } });
  const plan = planRevert([rename, move], new Set([move.id]), now);
  assert.deepEqual(changesOf(plan), [
    { kind: "vault", before: "/Notes\n/Docs/Specs\n", after: "/Notes\n" },
    { kind: "property", path: "Docs/Specs/plan.md", before: agent, after: null },
  ]);
});

test("only this device's own rule lines are undone", () => {
  const mine = entry({ type: "move", changes: [{ kind: "device", before: ["AGENTS.md"], after: ["AGENTS.md", "/X"] }] });
  const theirs = entry({ type: "move", device: "bbbbbb", changes: [{ kind: "device", before: [], after: ["/Y"] }] });
  const now = state({ device: ["AGENTS.md", "/X"] });
  assert.deepEqual(changesOf(planRevert([mine], new Set([mine.id]), now, { device: "aaaaaa" })),
    [{ kind: "device", before: ["AGENTS.md", "/X"], after: ["AGENTS.md"] }]);
  assert.deepEqual(planRevert([theirs], new Set([theirs.id]), now, { device: "aaaaaa" }).changes, []);
});

test("undoing an undo applies the change again", () => {
  const move = entry({ type: "move", changes: [{ kind: "property", path: "a.md", before: null, after: agent }] });
  const undo = entry({ type: "undo", undoes: move.id, changes: [{ kind: "property", path: "a.md", before: agent, after: null }] });
  const plan = planRevert([undo, move], new Set([undo.id]), state({ notes: { "a.md": null } }));
  assert.deepEqual(changesOf(plan), [{ kind: "property", path: "a.md", before: null, after: agent }]);
});

test("restoring a sparse saved split resets rules and only the recorded notes", () => {
  const snapshot = entry({ type: "snapshot", name: "Before", state: {
    vault: "/Specs\n", device: ["AGENTS.md"], properties: { "a.md": agent, "Specs/b.md": human, "gone.md": agent },
  } });
  const rename = entry({ type: "rename", from: "Specs", to: "Docs" });
  const now = state({ vault: "/Docs\n/Logs\n", device: ["AGENTS.md", "/X"], notes: { "a.md": null, "Docs/b.md": human, "c.md": agent } });
  const mine = planSnapshot(snapshot, [rename], now, { device: "aaaaaa" });
  assert.deepEqual(changesOf(mine), [
    { kind: "vault", before: "/Docs\n/Logs\n", after: "/Docs\n" },
    { kind: "device", before: ["AGENTS.md", "/X"], after: ["AGENTS.md"] },
    { kind: "property", path: "a.md", before: null, after: agent },
  ]);
  assert.deepEqual(mine.skipped, [{ path: "gone.md", reason: "missing" }]);
  const elsewhere = planSnapshot(snapshot, [rename], now, { device: "bbbbbb" });
  assert.equal(elsewhere.changes.some((change) => change.kind === "device"), false, "another device's rules stay");
});

test("explicit nulls in a snapshot clear observed notes but leave unobserved paths alone", () => {
  const snapshot = entry({ type: "snapshot", state: {
    property: "workspace", vault: "", device: [], properties: { "a.md": null, "Specs/b.md": null },
  } });
  const rename = entry({ type: "rename", from: "Specs", to: "Docs" });
  const now = state({ notes: { "a.md": agent, "Docs/b.md": human, "c.md": agent } });
  const plan = planSnapshot(snapshot, [rename], now);
  assert.deepEqual(changesOf(plan), [
    { kind: "property", path: "a.md", before: agent, after: null },
    { kind: "property", path: "Docs/b.md", before: human, after: null },
  ]);
  assert.deepEqual(plan.skipped, []);
});

test("entries are described in the reader's language", () => {
  const move = entry({ type: "move", section: "agent", items: [{ path: "A" }, { path: "B" }, { path: "C" }, { path: "D" }] });
  const rules = entry({ type: "rules", changes: [{ kind: "vault", before: "# x\n/A\n", after: "# x\n/B\n/C\n\n" }] });
  const device = entry({ type: "rules", device: "bbbbbb", changes: [{ kind: "device", before: [], after: ["/X"] }] });
  const undo = entry({ type: "undo", undoes: move.id });
  const redo = entry({ type: "undo", undoes: undo.id });
  const snapshot = entry({ type: "snapshot", name: "Before" });
  const restore = entry({ type: "restore", snapshot: snapshot.id });
  const first = entry({ type: "snapshot", auto: "first" });
  const future = entry({ type: "merge", v: 2 });
  const byId = new Map([move, undo, snapshot].map((item) => [item.id, item]));
  assert.equal(describeEntry(move, byId), "Moved to Agent: A, B, C and 1 more");
  assert.equal(describeEntry(rules, byId), "Edited this vault’s rules (+2 −1)");
  assert.equal(describeEntry(device, byId, "aaaaaa"), "Edited that device’s rules (+1 −0)");
  assert.equal(describeEntry(undo, byId), "Undid: Moved to Agent: A, B, C and 1 more");
  assert.equal(describeEntry(redo, byId), "Redid: Moved to Agent: A, B, C and 1 more");
  assert.equal(describeEntry(restore, byId), "Restored the saved split “Before”");
  assert.equal(describeEntry(first, byId), "The split before the first recorded change");
  assert.equal(describeEntry(future, byId), "A change from a newer version of Orbit Split View");

  const chinese = loadModules({ locale: "zh" }).core("history");
  assert.equal(chinese.describeEntry(move, byId), "移到 智能体 区：A、B、C 等 4 项");
  assert.equal(chinese.describeEntry(device, byId, "bbbbbb"), "编辑了本设备的规则（+1 −0）");
});

test("cyclic undo references produce bounded descriptions instead of recursing forever", () => {
  for (const length of [1, 2, 3]) {
    const cycle = Array.from({ length }, () => entry({ type: "undo" }));
    cycle.forEach((item, index) => { item.undoes = cycle[(index + 1) % length].id; });
    const byId = new Map(cycle.map((item) => [item.id, item]));
    const expected = `${"Redid: ".repeat(length === 2 ? 1 : length)}${STRINGS.en.entry.unknown}`;
    for (const item of cycle) assert.equal(describeEntry(item, byId), expected);
  }
});

test("rules changes count added and removed lines, blank lines aside", () => {
  assert.deepEqual(lineCounts({ before: "/A\n\n/B\n", after: "/B\n/C\n/D\n" }), [2, 1]);
  assert.deepEqual(lineCounts({ before: ["/A"], after: [] }), [0, 1]);
  assert.deepEqual(lineCounts(undefined), [0, 0]);
});

test("times are shown in the local time zone, to the minute", async () => {
  for (const [zone, shown] of [["Asia/Shanghai", "2026-10-18 18:03"], ["America/New_York", "2026-10-18 06:03"]]) {
    await withTimeZone(zone, () => assert.equal(formatTime("2026-10-18T10:03:00.000Z"), shown));
  }
  assert.equal(formatTime("not a time"), "not a time");
});
