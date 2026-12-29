import test from "node:test";
import assert from "node:assert/strict";
import { Device, World } from "../../kit/world/world.ts";
import { modules } from "../../../src/modules/index.ts";
import { guardOldKinds, oldProtectedKind } from "../../../src/modules/guard/old.ts";
import { inspectOldGuard } from "../../../src/modules/guard/old-turn.ts";
import { protectedRules } from "../../../src/contracts/guard-team.ts";
import { recordRules } from "../../../src/contracts/access.ts";
import { guardStatus, privateFolder, transferGuard } from "../../../src/contracts/guard.ts";
import { settings, updateSettings } from "../../../src/kernel/index.ts";
import { sources } from "../../../src/modules/transfer/records/source.ts";
import { oldStore } from "../transfer/records/source.ts";

const root = "Tools/obsidian/";
const sync = root + "sync.json", protection = root + "protection.json", access = root + "access.json";
const key = Buffer.concat([Buffer.from("AAAAC3NzaC1lZDI1NTE5AAAAIA==", "base64"), Buffer.alloc(32, 0x42)]);
const manifest = id => JSON.stringify({ plugins: { [id]: { assets: { "main.js": "b".repeat(64) } } } });
const legacy = new Map([
  [sync, JSON.stringify({ schema: 1, maintainers: ["alice"] })],
  [protection, JSON.stringify({ schema: 1, paths: ["Tools/"], privateFolder: "Notebook/" })],
  [root + "allowed_signers", "alice@example.com ssh-ed25519 " + key.toString("base64")],
  [root + "collaboration-plugins.json", manifest("team-one")],
  [root + "team-plugins.json", manifest("team-two")],
]);
const paths = [...legacy.keys()];
const guard = modules.filter(m => m.of.id === "guard");

async function scanFiles(entries, kinds = guardOldKinds, edition = "team") {
  const { host, files, reads } = oldStore("team-dev23-device-overlay");
  files.clear();
  for (const [path, text] of entries) files.set(path, Buffer.from(text));
  const [scan] = await sources(host, edition, kinds, remark => assert.fail(remark.path), async () => {});
  const offered = [];
  for (const kind of scan.kinds) {
    const { input, read } = scan.source(kind);
    for await (const reading of read(input)) offered.push({ kind, reading });
  }
  return { offered, reads };
}

test("G2: team migration delivers each claimed legacy source to its reader once per scan", async t => {
  const a = await open(t, new World(240), "alice", true);
  for (const outcome of ["taken", "nothing-new"]) {
    const { offered, reads } = await scanFiles(legacy);
    assert.deepEqual(reads.sort(), [...paths].sort());
    assert.deepEqual(offered.map(({ reading }) => reading.record?.place).sort(), [...paths].sort());
    for (const { kind, reading } of offered) {
      const { key, record, later } = reading;
      assert.equal(later, undefined);
      assert.equal(await a.call(kind.writer.team, { key, record }), outcome, record.place);
    }
  }
});

test("G2: a damaged team file reaches the same reader and blocks takeover", async () => {
  const { offered, reads } = await scanFiles(paths.map(path => [path, "{"]));
  assert.deepEqual(reads.sort(), [...paths].sort());
  assert.deepEqual(offered.map(({ reading }) => reading.remark.path).sort(), [...paths].sort());
  for (const { reading } of offered) assert.equal(reading.unread, true);
});

test("team access goes to its registered reader without scanning other settings or personal stores", async () => {
  const reader = {
    accepts: path => path.startsWith(root),
    async *read(input) { for await (const file of input.files()) yield file; },
  };
  const entries = [[access, "{}"], [root + "preferences.json", "{}"], [root + ".sync.json", "{}"]];
  assert.deepEqual((await scanFiles(entries, [reader])).reads, [access]);
  assert.deepEqual((await scanFiles(entries, [reader], "personal")).reads, []);
  assert.deepEqual((await scanFiles(entries)).reads, []);
});

test("G2: the sleeping reader reports each truncated legacy file; absent files are not damage", async () => {
  for (const path of [null, ...paths]) {
    const files = { read: async p => p === path ? "{" : legacy.get(p) ?? null };
    const result = await inspectOldGuard({ workspace: "team", confirmedGitHubLogin: "alice", files });
    assert.equal(result.unread.length, path ? 1 : 0);
    if (path === sync) assert.equal(result.maintains, null);
  }
});

async function open(t, w, person, importer = false, files = []) {
  const dev = new Device(w, guard, person);
  for (const [path, bytes] of files) if (!path.startsWith(".git/")) dev.disk.put(path, bytes.toString());
  dev.setup = () => ({ person, workspace: { kind: "team", name: "Studio" }, ...(importer && { environment: { role: "maintainer" } }) });
  const o = await dev.open();
  t.after(() => dev.close());
  const call = async (op, input) => {
    const { out } = await w.finish(o.me.call(op, input, { press: o.press() }));
    await w.finish(o.still());
    return out;
  };
  async function take(kind, path, text = legacy.get(path)) {
    const input = { edition: "team", person: p => p, async *files() { yield { path, text }; } };
    for await (const item of kind.read(input)) {
      assert.ok(item.record);
      return call(kind.writer.team, { key: item.key, record: item.record });
    }
    assert.fail("missing legacy record " + path);
  }
  return { dev, o, call, take };
}

async function privacy(dev) {
  let guard;
  dev.orbit.me.items(transferGuard, items => { guard = items[0]?.code; });
  await dev.world.finish(dev.orbit.still());
  return guard.privacy("Notes/Notebook/private-draft.md", false);
}

test("G1: all shared guard records reject member edits, but the signer pin belongs to the device", async t => {
  const { o, dev } = await open(t, new World(244), "alice");
  await dev.world.finish(o.part("guard").start());
  let rules;
  o.me.items(recordRules, items => { rules = items.filter(item => item.module === "guard"); });
  await dev.world.finish(o.still());
  assert.deepEqual(rules.map(rule => rule.id).sort(), ["guard.approved-builds", "guard.maintainers", "guard.protected", "guard.signers"]);
  for (const rule of rules) {
    const change = { is: "delete" };
    assert.equal(rule.code(change, { solo: false, maintains: false }).yes, false, rule.id);
    assert.equal(rule.code(change, { solo: false, maintains: true }).yes, rule.id !== "guard.maintainers", rule.id);
  }
});

test("before takeover a dev.23 team has not confirmed a private folder", async t => {
  const a = await open(t, new World(241), "alice", false, oldStore("team-dev23").files);
  assert.equal(await privacy(a.dev), "unknown");
  assert.equal((await a.call(guardStatus, {})).setup.role, "maintainer");
});

test("a proven dev.23 list with no additional folder confirms none", async t => {
  const a = await open(t, new World(241), "alice", true);
  assert.equal(await a.take(oldProtectedKind, protection, '{"schema":1}'), "taken");
  assert.equal(a.o.me.get(protectedRules, "rule:team").privateFolder, "");
  assert.equal(await privacy(a.dev), "shared");
  assert.equal((await a.call(guardStatus, {})).setup, null);
});

test("Rule 3: a readable custom folder is retained by the guard import, not left pending", async t => {
  const w = new World(242), a = await open(t, w, "alice", true);
  assert.equal(await a.take(oldProtectedKind, protection), "taken");
  const rules = a.o.me.get(protectedRules, "rule:team");
  assert.deepEqual([...rules.paths], ["Tools/"]);
  const choice = a.o.me.get(settings, "guard")?.values[privateFolder.id] ?? rules.privateFolder ?? privateFolder.normal;
  assert.equal(choice, "Notebook");
  assert.equal(await privacy(a.dev), "private");
  await a.dev.close();
  const reopened = await a.dev.open();
  assert.equal(await privacy(a.dev), "private");
  await w.finish(reopened.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  assert.equal(await privacy(a.dev), "shared");
  await w.finish(reopened.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: null } }));
  assert.equal(await privacy(a.dev), "private");
});
