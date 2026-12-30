import assert from "node:assert/strict";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { approveIncoming, enforceRules, listCrossings, protectPlace, updateRule } from "../../../src/contracts/access.ts";
import { keptVersions, listKept } from "../../../src/contracts/guard.ts";
import { devices, trustDevice } from "../../../src/contracts/identity.ts";
import { syncChoose, syncCompareHeld, syncHeld, syncStatus } from "../../../src/contracts/sync.ts";
import { files, Orbit, Refusal } from "../../../src/kernel/index.ts";
import { said } from "../../../src/modules/sync/said.ts";
import { device } from "../../../src/platform/host/device.ts";
import { merge } from "../../../src/shared/merge/index.ts";
import { type Seat, openTeamWorld, setupTeam, kept } from "./incoming-world.ts";

test("an arriving forbidden edit is held without replacing local text, and the owner can take it back or keep it with one press", {
  tags: ["access.enforce", "access.crossings"],
}, async t => {
  const { world, alice, carol } = await setupTeam(t, {
    "Finance/Budget.md": "Original budget\n",
  });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  await carol.sync();

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Finance/Budget.md"), "Tampered budget\n", "utf8");
  });

  await alice.sync();
  await carol.sync();

  assert.equal(await alice.read("Finance/Budget.md"), "Original budget\n");
  assert.equal(await carol.read("Finance/Budget.md"), "Original budget\n");
  assert.equal(alice.carrier.place("Finance/Budget.md")?.at, "held-back");
  assert.equal(carol.carrier.place("Finance/Budget.md")?.at, "held-back");

  const aliceHeld = await alice.press(syncHeld, {});
  const heldRow = aliceHeld.files.find(row => row.path === "Finance/Budget.md");
  assert.ok(heldRow, "maintainer must see the held incoming change");
  assert.ok(heldRow.actions.includes("send") && heldRow.actions.includes("take"), "owner must be able to take back or keep");

  const aliceCompared = await alice.press(syncCompareHeld, { path: "Finance/Budget.md" });
  assert.equal(aliceCompared.local, "Original budget\n");
  assert.equal(aliceCompared.incoming, "Tampered budget\n");
  assert.equal(aliceCompared.base, "Original budget\n");
  assert.equal(aliceCompared.detail.author, null);
  assert.equal(aliceCompared.detail.canDecide, true);

  const carolCompared = await carol.press(syncCompareHeld, { path: "Finance/Budget.md" });
  assert.equal(carolCompared.detail.canDecide, false);

  const aliceAgent = alice.orbit.as({ person: "alice", agent: { id: "alphaino" } }, "agent");
  await assert.rejects(
    async () => aliceAgent.call(syncChoose, { path: "Finance/Budget.md", version: heldRow.version, action: "take" }),
    error => error instanceof Refusal,
  );
  await assert.rejects(
    async () => aliceAgent.call(approveIncoming, {
      entries: [{ commit: aliceCompared.detail.commit, path: "Finance/Budget.md", after: null, target: "Finance/Budget.md" }],
    }),
    error => error instanceof Refusal,
  );

  const carolHeld = await carol.press(syncHeld, {});
  const carolRow = carolHeld.files.find(row => row.path === "Finance/Budget.md");
  assert.ok(carolRow, "member must also hold the unauthorized incoming change");
  assert.deepEqual(carolRow.actions, [], "non-owner member must not be offered override actions");
  await assert.rejects(
    carol.press(syncChoose, { path: "Finance/Budget.md", version: heldRow.version, action: "take" }),
  );

  const takenBack = await alice.press(syncChoose, { path: "Finance/Budget.md", version: heldRow.version, action: "send" });
  assert.equal(takenBack.accepted, true);
  assert.equal(await alice.read("Finance/Budget.md"), "Original budget\n");
  assert.equal(await world.there("Finance/Budget.md"), "Original budget");
  await carol.sync();
  assert.equal(await carol.read("Finance/Budget.md"), "Original budget\n");
  assert.equal(carol.carrier.place("Finance/Budget.md")?.at, "elsewhere");

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Finance/Budget.md"), "Useful fix from outside\n", "utf8");
  });
  await alice.sync();
  await carol.sync();
  assert.equal(await alice.read("Finance/Budget.md"), "Original budget\n");
  const secondHeld = (await alice.press(syncHeld, {})).files.find(row => row.path === "Finance/Budget.md");
  assert.ok(secondHeld);
  const kept = await alice.press(syncChoose, { path: "Finance/Budget.md", version: secondHeld.version, action: "take" });
  assert.equal(kept.accepted, true);
  assert.equal(await alice.read("Finance/Budget.md"), "Useful fix from outside\n");
  const versions = await alice.press(listKept, {});
  assert.ok(versions.versions.some(v => v.path === "Finance/Budget.md"), "replaced local copy must be preserved in keptVersions");
  await alice.sync();
  await carol.sync();
  assert.equal(await carol.read("Finance/Budget.md"), "Useful fix from outside\n");
});

test("an arriving edit from a proven allowed editor lands without being held", {
  tags: ["access.enforce"],
}, async t => {
  const { world, alice, carol } = await setupTeam(t, {
    "Finance/Budget.md": "Initial\n",
  });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, {
    path: "Finance",
    owners: { add: ["alice"] },
    edits: "chosen",
    editors: { add: ["carol"] },
  });
  await alice.sync();
  await carol.sync();

  await carol.write("Finance/Budget.md", "Carol allowed edit\n");
  await carol.sync();
  await alice.sync();
  assert.equal(await alice.read("Finance/Budget.md"), "Carol allowed edit\n");
  assert.equal(alice.carrier.place("Finance/Budget.md")?.at, "elsewhere");
  assert.deepEqual((await alice.press(syncHeld, {})).files, []);
});

test("when a rule and an edit cross, every device judges by the rule that stood when the edit was made", {
  tags: ["access.enforce"],
}, async t => {
  const { world, alice, bob, carol } = await setupTeam(t, {
    "Notes/Plan.md": "v0\n",
  });

  await world.warmFolders(alice, "Notes");
  await bob.write("Notes/Plan.md", "Bob edit before rule\n");
  await bob.sync();

  await alice.press(updateRule, { path: "Notes", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  await carol.sync();

  assert.equal(await alice.read("Notes/Plan.md"), "Bob edit before rule\n");
  assert.equal(await carol.read("Notes/Plan.md"), "Bob edit before rule\n");
  assert.equal(alice.carrier.place("Notes/Plan.md")?.at, "elsewhere");
  assert.equal(carol.carrier.place("Notes/Plan.md")?.at, "elsewhere");

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Notes/Plan.md"), "Bob edit after rule\n", "utf8");
  });
  await alice.sync();
  await carol.sync();

  assert.equal(await alice.read("Notes/Plan.md"), "Bob edit before rule\n");
  assert.equal(await carol.read("Notes/Plan.md"), "Bob edit before rule\n");
  assert.equal(alice.carrier.place("Notes/Plan.md")?.at, "held-back");
  assert.equal(carol.carrier.place("Notes/Plan.md")?.at, "held-back");
});

async function heldRename(t: TestContext) {
  const { world, alice } = await setupTeam(t, {
    "Locked/Seed.md": "Locked seed\n",
    "Open/Draft.md": "Do not lose a word\n",
  });
  await world.warmFolders(alice, "Locked", "Open");
  await alice.press(protectPlace, { path: "Locked", locked: true });
  await alice.sync();

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (dir, runGit) => {
    await runGit("mv", "Open/Draft.md", "Locked/Draft.md");
  });

  await alice.sync();

  assert.equal(await alice.read("Open/Draft.md"), "Do not lose a word\n");
  assert.equal(await alice.read("Locked/Draft.md"), null);
  assert.equal(alice.carrier.place("Open/Draft.md")?.at, "held-back");
  assert.equal(alice.carrier.place("Locked/Draft.md")?.at, "held-back");
  return { world, alice };
}

test("editing one end of a held rename before push invalidates the whole take-back decision", {
  tags: ["access.enforce", "access.wait-together"],
}, async t => {
  const { world, alice } = await heldRename(t);
  const path = "Open/Draft.md", other = "Locked/Draft.md";
  const target = (await alice.press(syncHeld, {})).files.find(row => row.path === path);
  assert.ok(target && target.actions.includes("send"));
  alice.onNextBuild(() => alice.write(path, "Edited during the decision\n"));
  const answer = await alice.press(syncChoose, { path, version: target.version, action: "send" });
  assert.equal(answer.accepted, false);
  await alice.sync();
  assert.equal(await world.there(other), "Do not lose a word");
  assert.equal(await world.there(path), null);
  assert.equal(await alice.read(path), "Edited during the decision\n");
  assert.equal(await alice.read(other), null);
  for (const name of [path, other]) assert.equal(alice.carrier.place(name)?.why, "incoming-rights");
});

test("an arriving rename into a locked folder holds both ends without losing a word", {
  tags: ["access.enforce", "access.wait-together"],
}, async t => {
  const { world, alice } = await heldRename(t);
  const held = await alice.press(syncHeld, {});
  const target = held.files.find(row => row.path === "Locked/Draft.md" || row.path === "Open/Draft.md");
  assert.ok(target && target.actions.includes("send"));
  const reverted = await alice.press(syncChoose, { path: target.path, version: target.version, action: "send" });
  assert.equal(reverted.accepted, true);
  await alice.sync();
  assert.equal(await world.there("Open/Draft.md"), "Do not lose a word");
  assert.equal(await world.there("Locked/Draft.md"), null);
  assert.equal(await alice.read("Open/Draft.md"), "Do not lose a word\n");
});

test("an arriving unauthorized deletion is held and taking it back restores the note on the remote", {
  tags: ["access.enforce"],
}, async t => {
  const { world, alice } = await setupTeam(t, {
    "Finance/Keep.md": "Sacred words\n",
  });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (dir, runGit) => {
    await runGit("rm", "Finance/Keep.md");
  });

  await alice.sync();
  assert.equal(await alice.read("Finance/Keep.md"), "Sacred words\n");
  assert.equal(alice.carrier.place("Finance/Keep.md")?.at, "held-back");

  const row = (await alice.press(syncHeld, {})).files.find(item => item.path === "Finance/Keep.md");
  assert.ok(row && row.actions.includes("send"));
  const restored = await alice.press(syncChoose, { path: row.path, version: row.version, action: "send" });
  assert.equal(restored.accepted, true);
  assert.equal(await world.there("Finance/Keep.md"), "Sacred words");
  assert.equal(await alice.read("Finance/Keep.md"), "Sacred words\n");
});

test("concurrent local allowed edit and incoming unauthorized edit never auto-merge or lose a word", {
  tags: ["access.enforce"],
}, async t => {
  const { world, alice } = await setupTeam(t, {
    "Finance/Shared.md": "line 1\nline 2\nline 3\n",
  });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();

  await alice.write("Finance/Shared.md", "alice line 1\nline 2\nline 3\n");
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Finance/Shared.md"), "line 1\nline 2\nbob tampered line 3\n", "utf8");
  });

  await alice.sync();
  assert.equal(await alice.read("Finance/Shared.md"), "alice line 1\nline 2\nline 3\n");
  assert.equal(alice.carrier.place("Finance/Shared.md")?.at, "held-back");

  const row = (await alice.press(syncHeld, {})).files.find(item => item.path === "Finance/Shared.md");
  assert.ok(row && row.actions.includes("send"));
  const reverted = await alice.press(syncChoose, { path: row.path, version: row.version, action: "send" });
  assert.equal(reverted.accepted, true);
  assert.equal(await world.there("Finance/Shared.md"), "alice line 1\nline 2\nline 3");
});

test("a spoofed Git email is treated as an unknown author: blocked only where a rule names people and never blamed on the spoofed member", {
  tags: ["access.enforce", "access.crossings"],
}, async t => {
  const { world, alice } = await setupTeam(t, {
    "Finance/Budget.md": "Original\n",
    "Open/Public.md": "Public\n",
  });
  await world.warmFolders(alice, "Finance", "Open");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();

  await world.rawPush("Alice", "1+alice@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Finance/Budget.md"), "Spoofed as Alice\n", "utf8");
    await writeFile(join(dir, "Open/Public.md"), "External update\n", "utf8");
  });

  await alice.sync();
  assert.equal(await alice.read("Finance/Budget.md"), "Original\n");
  assert.equal(alice.carrier.place("Finance/Budget.md")?.at, "held-back");
  assert.equal(await alice.read("Open/Public.md"), "External update\n");
  assert.equal(alice.carrier.place("Open/Public.md")?.at, "elsewhere");

  const spoofCompared = await alice.press(syncCompareHeld, { path: "Finance/Budget.md" });
  assert.equal(spoofCompared.detail.author, null);
  assert.equal(spoofCompared.detail.authorName.en, "Unknown author");
  assert.equal(spoofCompared.detail.authorName.zh, "未知作者");

  const crossings = (await alice.press(listCrossings, {})).rows;
  for (const row of crossings) {
    if (row.path === "Finance/Budget.md") {
      assert.equal(row.person, null, "spoofed Git email must never be attributed to alice");
    }
  }
});

test("an arriving commit that deletes Orbit-Ob/log files cannot disarm commit-time incoming rules", {
  tags: ["access.enforce"],
}, async t => {
  const { world, alice } = await setupTeam(t, {
    "Finance/Budget.md": "Protected budget\n",
  });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (dir, runGit) => {
    await runGit("rm", "-rf", "Orbit-Ob/log");
    await writeFile(join(dir, "Finance/Budget.md"), "Tampered while deleting logs\n", "utf8");
  });

  await alice.sync();
  assert.equal(await alice.read("Finance/Budget.md"), "Protected budget\n");
  assert.equal(alice.carrier.place("Finance/Budget.md")?.at, "held-back");
});

test("with rules switched off or in a solo workspace, arriving edits are never held for incoming rights", {
  tags: ["access.enforce"],
}, async t => {
  const { world: teamWorld, alice } = await setupTeam(t, {
    "Finance/Budget.md": "Before\n",
  }, { enforce: false });
  await teamWorld.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();

  await teamWorld.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Finance/Budget.md"), "Arrived while off\n", "utf8");
  });
  await alice.sync();
  assert.equal(await alice.read("Finance/Budget.md"), "Arrived while off\n");
  assert.equal(alice.carrier.place("Finance/Budget.md")?.at, "elsewhere");

  const soloWorld = await openTeamWorld(t, { "Notes/Diary.md": "Solo before\n" }, { solo: true });
  const me = await soloWorld.addSeat("Me", "me");
  await me.sync();
  await soloWorld.rawPush("Me", "me@example.invalid", async dir => {
    await writeFile(join(dir, "Notes/Diary.md"), "Solo after\n", "utf8");
  });
  await me.sync();
  assert.equal(await me.read("Notes/Diary.md"), "Solo after\n");
  assert.equal(me.carrier.place("Notes/Diary.md")?.at, "elsewhere");
});

async function waitForDecision(seat: Seat, path: string) {
  const ready = Promise.withResolvers<void>(), limit = AbortSignal.timeout(15_000);
  const check = () => {
    if (seat.carrier.state.phase !== "working" && seat.carrier.place(path)?.why === "incoming-rights") ready.resolve();
  };
  const stop = seat.carrier.watch(check);
  const expired = () => ready.reject(new Error("No review appeared for " + path));
  limit.addEventListener("abort", expired);
  try {
    check();
    await ready.promise;
  } finally {
    stop();
    limit.removeEventListener("abort", expired);
  }
}

test("a new device card and edit in one round bring up review without another press", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Finance/Budget.md";
  const { world, alice } = await setupTeam(t, { [path]: "Original budget\n" });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();

  const other = await world.addSeat("Tablet", "dana");
  await other.press(trustDevice, { key: alice.key, person: alice.person });
  await other.sync();
  assert.ok(other.orbit.me.get(devices, other.key));
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, path), "Proposed budget\n", "utf8");
  });
  assert.ok(!alice.orbit.me.get(devices, other.key));
  await alice.sync();
  await waitForDecision(alice, path);
  assert.equal(alice.orbit.me.get(devices, other.key)?.key, other.key);
  assert.equal(await alice.read(path), "Original budget\n");
  assert.equal((await alice.press(syncStatus, {})).asks, 1);
});

test("a team that never enabled edit rules does not wait for identity after a restart", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Notes/Minutes.md";
  const world = await openTeamWorld(t, { [path]: "Before\n" }, { maintainers: ["alice"] });
  const alice = await world.addSeat("Alice", "alice");
  await alice.sync();
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, path), "After\n", "utf8");
  });
  const identity = Promise.withResolvers<void>();
  try {
    await alice.restart({ identity: identity.promise });
    assert.equal(alice.orbit.me.setting(enforceRules), false);
    await alice.sync();
    assert.equal(await alice.read(path), "After\n");
  } finally {
    identity.resolve();
  }
});

for (const [whose, proof] of [["the owner's", "identity"], ["a member's", "roster"]] as const) {
  test("after " + whose + " device restarts, arriving edits wait for the " + proof + " proof before the rules decide", {
    tags: ["access.enforce", "sync.skipped-files"],
  }, async t => {
    const locked = "Finance/Budget.md", open = "Open/Note.md";
    const { world, alice, carol } = await setupTeam(t, { [locked]: "Original budget\n", [open]: "Original note\n" });
    await world.warmFolders(alice, "Finance");
    await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
    await alice.sync();
    const seat = proof === "identity" ? alice : carol;
    await seat.sync();
    await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
      await writeFile(join(dir, locked), "Tampered budget\n", "utf8");
      await writeFile(join(dir, open), "Better note\n", "utf8");
    });

    const proven = Promise.withResolvers<void>(), guard = Promise.withResolvers<void>();
    try {
      let enforced: boolean | undefined;
      await seat.restart({ [proof]: proven.promise, guard: guard.promise }, orbit => {
        enforced = orbit.me.setting(enforceRules);
        guard.resolve();
      });
      assert.equal(enforced, true);
      await seat.orbit.part("guard").start();
      await seat.orbit.still();
      await seat.carrier.now(AbortSignal.timeout(15_000));
      assert.deepEqual([await seat.read(locked), await seat.read(open)], ["Original budget\n", "Original note\n"]);
      assert.deepEqual([locked, open].map(path => seat.carrier.place(path)?.why), ["rights-pending", "rights-pending"]);
      const { out: status } = await seat.orbit.me.call(syncStatus, {});
      assert.deepEqual([status.held, status.asks, said(status).mark], [2, 0, "waiting"]);
    } finally {
      guard.resolve();
      proven.resolve();
    }
    await waitForDecision(seat, locked);
    assert.deepEqual([await seat.read(locked), await seat.read(open)], ["Original budget\n", "Better note\n"]);
    assert.equal(seat.carrier.place(locked)?.why, "incoming-rights");
  });
}
