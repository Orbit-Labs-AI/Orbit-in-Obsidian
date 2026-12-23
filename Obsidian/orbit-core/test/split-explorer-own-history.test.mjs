import test from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";

const { OwnHistory, teamPart } = loader.createSandbox({}).source("orbit-core/split-explorer/own-history.js");
const isOwn = path => path.startsWith("私有/");
const entry = (id, more = {}) => ({ v: 1, id, time: "2026-12-23T00:00:00.000Z", device: "aaaaaaaa", type: "drop", ...more });
const move = (from, to) => ({ kind: "path", from, to, folder: false });
const plain = value => JSON.parse(JSON.stringify(value));

function storage() {
  const kept = new Map();
  return { kept, loadLocalStorage: key => JSON.parse(kept.get(key) ?? "null"), saveLocalStorage: (key, value) => kept.set(key, JSON.stringify(value)) };
}

test("an entry without a private place is given to the team as it is", () => {
  const drop = entry("a", { target: "Other", items: [{ path: "a.md", to: "Other/a.md" }], changes: [move("a.md", "Other/a.md")] });
  assert.ok(teamPart(drop, isOwn) === drop);
});

test("a change of the shared rules that came with a private move is told as a change of the rules", () => {
  const rules = { kind: "vault", before: "/a\n", after: "" };
  const drop = entry("a", { target: "私有/Plans", section: "agent", items: [{ path: "a.md", to: "私有/Plans/a.md" }], changes: [move("a.md", "私有/Plans/a.md"), rules] });
  assert.deepEqual(plain(teamPart(drop, isOwn)), entry("a", { type: "rules", section: "agent", changes: [rules] }));
});

test("the undo of a mixed move stays an undo for the team, with what it has", () => {
  const undo = entry("b", { type: "undo", undoes: "a", changes: [move("Other/a.md", "a.md"), move("Other/b.md", "私有/b.md")] });
  assert.deepEqual(plain(teamPart(undo, isOwn)), entry("b", { type: "undo", undoes: "a", changes: [move("Other/a.md", "a.md")] }));
});

test("the text of a link to a private page is left out, also when it is encoded or relative", () => {
  const links = ["../私有/b.md", encodeURI("../../私有/b.md#Part"), "/私有/b", "../c.md"].map((after, at) => ({ path: `Other/${at}.md`, targets: [[at, "c.md", after]] }));
  const drop = entry("a", { target: "Other", items: [], changes: [move("a.md", "Other/a.md")], links });
  assert.deepEqual(plain(teamPart(drop, isOwn)).links.map(link => link.path), ["Other/3.md"]);
});

test("lines of the device's rules that name a private place are left out of every entry", () => {
  const lines = ["/Work", "!/私有/b", "record: /私有/c/"];
  const change = (before, after) => entry("a", { type: "rules", changes: [{ kind: "device", before, after }] });
  assert.deepEqual(plain(teamPart(change(lines, []), isOwn)).changes, [{ kind: "device", before: ["/Work"], after: [] }]);
  assert.equal(teamPart(change(lines, ["/Work"]), isOwn), null);
});

test("the device keeps the newest entries within its room, the last one always, and saved splits with a name beyond the months", () => {
  const app = storage(), own = new OwnHistory(app);
  const long = "x".repeat(150_000);
  for (const id of ["a", "b", "c"]) own.keep(entry(id, { name: long }));
  assert.deepEqual(own.list().map(e => e.id), ["c", "b"]);
  own.keep(entry("d", { name: long.repeat(4) }));
  assert.deepEqual(own.list().map(e => e.id), ["d"]);
  own.keep(entry("e", { type: "snapshot", name: "Mine" }));
  own.prune("2027-01");
  assert.deepEqual(own.list().map(e => e.id), ["e"]);
  app.kept.set("split-explorer-own-history", "{");
  assert.equal(own.list().length, 0);
});
