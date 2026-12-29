import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSnapshot, deviceRules, followPaths, importRules, inspectPath, markKind, moveDeviceRulesToVault,
  panes, places, restoreSnapshot, switchSection, updatePane, updateRules, vaultRules,
} from "../../../src/contracts/split.ts";
import { undo } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { openSplit } from "./kit.ts";

const team = { kind: "team", name: "Studio" } as const;
const secret = "Unpublished", mine = secret + "/brief.md", publicNote = "Notes/brief.md";
const folder = (path: string) => ({ path, icon: "folder" });
const rule = (path: string) => ({ pattern: "/" + path, target: "agent" as const, negated: false, foldersOnly: false });
const log = (dev: Device) => dev.disk.names("log/").map(path => dev.disk.peek(path)).join("");

async function pair(actual = false, legacy?: string) {
  const world = new World(917), hub = new Hub(world);
  const blocked = new Set([secret]);
  const privacy = (path: string) => blocked.has(path.split("/")[0]!) ? "private" as const : "shared" as const;
  const open = (person: string) => openSplit({
    world, person, workspace: team, privacy: actual ? "actual" : privacy,
    files: { [publicNote]: "", [mine]: "", ...person === "ann" && legacy && { ".split-explorer": legacy } },
  });
  const ann = await open("ann"), ben = await open("ben");
  const meet = async () => {
    await world.finish(ann.orbit.still());
    for (const d of [ann.dev, ben.dev, ann.dev, ben.dev]) await world.finish(hub.meet(d, "git"));
    await world.finish(Promise.all([ann.orbit.still(), ben.orbit.still()]));
  };
  const clean = async () => {
    await meet();
    for (const d of [ann, ben]) assert.ok(!log(d.dev).includes(secret), d.orbit.me.me + ": private file in shared log");
  };
  const move = async (from: string, to: string, origin: "carrier" | "other" = "other") => {
    ann.emitFilesChanged({ files: [], moved: [{ from, to, folder: true, origin: { is: origin } }] });
    await world.run(world.now + 500);
    await world.finish(ann.orbit.still());
  };
  const at = async (d: typeof ann, path: string) => (await world.finish(d.orbit.me.call(inspectPath, { path }))).out;
  return { world, ann, ben, call: ann.orbit.me.call, blocked, clean, meet, move, at };
}

function changesAfter(device: Device) {
  const before = new Map(device.disk.names("log/").map(name => [name, device.disk.peek(name) ?? ""]));
  return () => device.disk.names("log/").map(name => {
    const old = before.get(name) ?? "", current = device.disk.peek(name)!;
    assert.ok(current.startsWith(old), "old shared bytes must remain unchanged");
    return current.slice(old.length);
  }).join("");
}

test("without a sharing answer a team switch and mark are device-only, even in a keyed batch", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { world, ann, ben, call, clean, at } = await pair(true);
  await world.finish(call(switchSection, { paths: [mine, publicNote], section: "agent", scope: "vault" }, { key: "selection" }));
  await world.finish(call(markKind, { paths: [mine], kind: "audit" }));
  await clean();
  assert.equal((await at(ann, mine)).kind, "audit");
  assert.equal((await at(ann, mine)).section, "agent");
  assert.equal((await at(ben, mine)).kind, null);
  assert.equal((await at(ben, publicNote)).section, "human");
  assert.equal([...ann.orbit.me.all(places)].length, 0);
});

for (const action of ["pane", "exact", "glob", "hidden", "import", "promotion"] as const) {
  test("no private path reaches another person via " + action, { tags: ["split.section-rules", "split.move-section"] }, async () => {
    const { world, ann, ben, call, clean, at } = await pair();
    if (action === "pane") await world.finish(call(updatePane, { action: "create", folders: [folder(secret)] }));
    else if (action === "import") await world.finish(call(importRules, { scope: "vault", patterns: [rule(mine)] }));
    else if (action === "promotion") {
      await world.finish(call(updateRules, { scope: "device", patterns: [], hiddenExceptions: ["!/" + mine] }));
      await world.finish(call(moveDeviceRulesToVault, {}));
    } else {
      await world.finish(call(updateRules, {
        scope: "vault", patterns: action === "glob" ? [rule(secret + "/**")] : [],
        ...action === "hidden" && { hiddenExceptions: ["!/" + mine] },
        ...action === "exact" && { places: { [mine]: { section: "agent" } } },
      }));
    }
    await clean();
    const dRec = [...ann.orbit.me.all(deviceRules)][0]!;
    if (action === "pane") assert.ok(Object.values(dRec.paneFolders).flat().some(f => f.path === secret));
    if (action === "exact" || action === "glob" || action === "import") {
      assert.equal((await at(ann, mine)).section, "agent");
      assert.equal((await at(ben, mine)).section, "human");
    }
    if (action === "hidden" || action === "promotion") assert.deepEqual(dRec.hiddenExceptions, ["!/" + mine]);
  });
}

test("startup separates private legacy lines from public ones, without editing the old file", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const legacy = "/" + mine + "\n/" + publicNote;
  const { ann, ben, at, clean } = await pair(false, legacy);
  await clean();
  assert.equal((await at(ann, mine)).section, "agent");
  assert.equal((await at(ben, mine)).section, "human");
  assert.equal((await at(ben, publicNote)).section, "agent");
  assert.equal(ann.mem.map.get(".split-explorer"), legacy);
});

test("a move into an ignored folder drops the shared origin and keeps the assignment on the moving device", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { world, ann, ben, call, clean, move, at } = await pair();
  await world.finish(call(switchSection, { paths: [publicNote], section: "agent" }));
  await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [folder("Notes")] }));
  await world.finish(call(updateRules, { scope: "vault", patterns: [rule("Notes/other.md")] }));
  await clean();
  assert.equal((await at(ben, publicNote)).section, "agent");
  await move("Notes", secret);
  await clean();
  assert.equal((await at(ann, mine)).section, "agent");
  assert.equal((await at(ben, publicNote)).section, "human");
  assert.equal((await at(ben, mine)).section, "human");
  assert.deepEqual(ben.orbit.me.get(panes, "default")!.panes[0]!.folders, []);
  assert.deepEqual(ben.orbit.me.get(vaultRules, "default")!.patterns, []);
  await move(secret, "Open");
  await clean();
  assert.equal((await at(ben, "Open/brief.md")).section, "human");
});

test("an observed private origin is not written as the original spelling of a legacy rule", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { ann, clean, move, world, call } = await pair(false, "/" + mine);
  await move(secret, "Open");
  await world.finish(call(followPaths, { scope: "vault", moves: [{ from: secret, to: "Open" }] }));
  await clean();
  assert.ok(!JSON.stringify(ann.orbit.me.get(vaultRules, "default") ?? {}).includes(secret));
});

test("a carrier moving a note out of shared scope also retires its previous assignment", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { world, call, clean, ann, ben, move, at } = await pair();
  await world.finish(call(markKind, { paths: [publicNote], kind: "audit" }));
  await clean();
  await move("Notes", secret, "carrier");
  await clean();
  assert.equal((await at(ann, mine)).kind, "audit");
  assert.equal((await at(ben, publicNote)).kind, null);
});

test("a later rename cannot repeat a now-private original spelling or undo origin", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { ann, ben, call, world, move, blocked, meet } = await pair(false, "/" + publicNote);
  await world.finish(call(markKind, { paths: [publicNote], kind: "audit" }));
  await move("Notes", "Shared");
  await meet();
  const edits = changesAfter(ann.dev);
  blocked.add("Notes");
  ann.policy();
  await world.run(world.now + 500);
  await move("Shared", "Later");
  await meet();
  assert.ok(!edits().includes("Notes"));
  assert.deepEqual(ann.orbit.problems.map(p => p.where), []);
  assert.ok(!JSON.stringify(ben.orbit.me.get(vaultRules, "default")!.legacy).includes("Notes"));
  const active = [...ben.orbit.me.all(places)].find(row => row.kind === "audit")!;
  assert.ok(active);
  assert.ok(!active.prior?.origin?.includes("Notes"));
});

test("competing rules and folder pins are filtered on a policy change, including the losing values", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { ann, ben, blocked, world, meet } = await pair();
  for (const d of [ann, ben]) {
    const path = d === ann ? "Design" : "Contracts";
    await world.finish(d.orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [folder(path)] }));
    await world.finish(d.orbit.me.call(updateRules, { scope: "vault", patterns: [rule(path)] }));
  }
  await meet();
  const loser = (ann.orbit.me.get(vaultRules, "default")!.patterns[0]!.pattern === "/Design") ? "Contracts" : "Design";
  const edits = changesAfter(ann.dev);
  blocked.add(loser);
  ann.policy();
  await world.run(world.now + 500);
  await meet();
  assert.ok(!edits().includes(loser));
  const device = [...ann.orbit.me.all(deviceRules)][0];
  assert.ok(device?.patterns.some(r => r.pattern === "/" + loser));
  assert.ok(device?.paneFolders.upper?.some(f => f.path === loser));
  for (const live of [ben.orbit.me.get(panes, "default")!, ben.orbit.me.get(vaultRules, "default")!]) {
    assert.ok(!JSON.stringify(live.alternatives ?? []).includes(loser));
    assert.ok(!JSON.stringify(live.$.open).includes(loser));
  }
});

test("a shared undo cannot restore a value that became private after it was removed", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { world, call, blocked, ann, meet } = await pair();
  await world.finish(call(updateRules, { scope: "vault", patterns: [rule(publicNote)] }));
  const cleared = await world.finish(call(updateRules, { scope: "vault", patterns: [] }));
  await meet();
  blocked.add("Notes");
  await assert.rejects(world.finish(call(undo, { act: cleared.act! })), { code: "private-in-vault" });
  assert.deepEqual(ann.orbit.me.get(vaultRules, "default")!.patterns, []);
});

test("a newly private path is retired in one shared act; a snapshot or undo cannot bring it back", { tags: ["split.section-rules", "split.move-section"] }, async () => {
  const { world, ann, ben, blocked, call, meet, at } = await pair();
  await world.finish(call(switchSection, { paths: [publicNote], section: "agent" }));
  await world.finish(call(updatePane, { action: "update", pane: "upper", folders: [folder("Notes")] }));
  const prior = await world.finish(call(updateRules, { scope: "vault", patterns: [rule("Notes/file.md")], hiddenExceptions: ["/Notes/hidden"] }));
  const snapshot = (await world.finish(call(createSnapshot, { name: "Earlier" }))).out.snapshot;
  const cleared = await world.finish(call(updateRules, { scope: "vault", patterns: [] }));
  await meet();
  const edits = changesAfter(ann.dev);
  assert.ok(log(ann.dev).includes(publicNote));
  assert.ok(prior.act);
  blocked.add("Notes");
  ann.policy();
  await world.run(world.now + 500);
  await meet();
  assert.equal((await at(ben, publicNote)).section, "human");
  assert.equal((await at(ann, publicNote)).section, "agent");
  const p = ben.orbit.me.get(panes, "default")!, r = ben.orbit.me.get(vaultRules, "default")!;
  assert.equal(p.$.last.act, r.$.last.act);
  assert.equal([...ben.orbit.me.all(places)][0]!.$.last.act, r.$.last.act);
  assert.deepEqual(p.panes[0]!.folders, []);
  assert.deepEqual(r.hiddenExceptions, []);
  await assert.rejects(world.finish(call(undo, { act: cleared.act! })));
  await world.finish(call(restoreSnapshot, { snapshot }));
  await meet();
  assert.equal((await at(ben, publicNote)).section, "human");
  assert.equal((await at(ann, publicNote)).section, "agent");
  assert.ok(!edits().includes("Notes"));
});
