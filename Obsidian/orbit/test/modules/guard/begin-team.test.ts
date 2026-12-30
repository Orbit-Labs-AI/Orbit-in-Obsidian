import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { offer, settings, updateSettings, type Orbit, type Setup } from "../../../src/kernel/index.ts";
import { beginTeam, handOverMaintainers, maintainerRoster, teamGuardStatus, teamOrigin, type TeamOrigin } from "../../../src/contracts/guard-team.ts";
import { excludedFolders, watchedFolders } from "../../../src/contracts/document.ts";
import { readScopeConfig } from "../../../src/modules/document/scope.ts";
import { deletionLimit, guardStatus, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { canLockValue } from "../../../src/modules/config/sentence.ts";
import { settingsStay } from "../../../src/modules/config/stay.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { modules } from "../../../src/modules/index.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { stubIdentityModule } from "./team-fixtures.ts";
import { Device } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { join } from "../../../src/contracts/identity.ts";
import { createHarness } from "./exam-harness.ts";

async function seat(t: TestContext, world: SigningWorld, person: string, mayBegin: TeamOrigin["mayBegin"] = async () => true, before?: (device: Device) => void) {
  const dev = new class extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, workspace: { kind: "team", name: "Studio" }, environment: { device: "computer" },
        services: [...base.services ?? [], offer(teamOrigin, { mayBegin })] };
    }
  }(world, [stubIdentityModule(world), ...modules.filter(m => ["guard", "access", "document", "lifecycle"].includes(m.of.id))], person, { keys: world.keys(person) });
  before?.(dev);
  const orbit = await dev.open(), stop = new AbortController();
  t.after(async () => { stop.abort(); await dev.close(); });
  attachRole(orbit, stop.signal);
  await world.finish(orbit.part("identity").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.still());
  const start = (folder = "") => world.finish(orbit.me.call(beginTeam, { folder }, { press: orbit.press() }));
  return { orbit, dev, start, status: async () => (await world.finish(orbit.me.call(teamGuardStatus, {}))).out };
}

test("one personal press founds a team, chooses its extra private folder and allows several appointments", { tags: ["guard.hand-over-maintainers", "guard.private-folder"] }, async t => {
  const world = await SigningWorld.withPeople(240, ["alice", "bob"]), { orbit, start, status } = await seat(t, world, "alice");
  assert.equal((await status()).canBegin, true);
  const agent = orbit.as({ person: "alice", agent: { id: "helper" } }, "agent");
  await assert.rejects(world.finish(agent.call(beginTeam, { folder: "" }, { press: orbit.press() })), { reason: "person-only" });
  await assert.rejects(world.finish(orbit.me.call(beginTeam, { folder: "" })), { reason: "person-only" });
  await assert.rejects(world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } })), { reason: "not-allowed" });
  await assert.rejects(start("bad/path"));
  assert.equal(orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY), undefined);
  await start("Diary");
  await world.finish(orbit.still());
  const first = await status();
  assert.equal(first.administrator, "alice");
  assert.deepEqual(first.maintainers, ["alice"]);
  assert.equal(orbit.me.role(), "maintainer");
  assert.equal(orbit.me.get(settings, "guard")?.values[privateFolder.id], "Diary");
  await assert.rejects(start(), { reason: "existing" });
  await world.finish(orbit.me.call(handOverMaintainers, { add: ["bob", "carol"] }, { press: orbit.press() }));
  await world.finish(orbit.still());
  assert.deepEqual((await status()).maintainers, ["alice", "bob", "carol"]);
});

test("only a maintainer can suggest, lock, change and unlock the team deletion limit", { tags: ["config.team-policy", "guard.mass-deletion"] }, async t => {
  const world = await SigningWorld.withPeople(243, ["alice", "bob"]), hub = new Hub(world);
  const alice = await seat(t, world, "alice"), bob = await seat(t, world, "bob");
  const settingsFor = ({ orbit }: typeof alice) => settingsStay(orbit.me, {
    device: { form: "computer", carrier: null }, pressed: () => orbit.press(), open: async () => {}, note: () => null,
  });
  const owner = settingsFor(alice), member = settingsFor(bob);
  assert.equal(member.workspace.kind === "team" && member.workspace.role, "member");
  await alice.start();
  await world.finish(alice.orbit.still());
  assert.equal(owner.workspace.kind === "team" && owner.workspace.role, "maintainer");
  assert.ok(canLockValue(deletionLimit, owner.explain(deletionLimit).value));
  assert.equal(canLockValue({ ...deletionLimit, locks: [] }, owner.explain(deletionLimit).value), false);
  assert.equal(canLockValue({ ...deletionLimit, private: true }, owner.explain(deletionLimit).value), false);
  const agent = alice.orbit.as({ person: "alice", agent: { id: "helper" } }, "agent");
  const proposed = { for: "team" as const, set: { [watchedFolders.id]: ["Shared"] } };
  await assert.rejects(world.finish(agent.call(updateSettings, proposed, { key: "watch" })), { reason: "ask-first" });
  assert.notDeepEqual(alice.orbit.me.setting(watchedFolders), ["Shared"]);
  const dry = await world.finish(agent.call(updateSettings, proposed, { key: "ask", dry: true }));
  await world.finish(agent.call(updateSettings, proposed, { key: "ask", plan: dry.plan!.seal, press: alice.orbit.press(dry.plan!.seal) }));
  assert.deepEqual(alice.orbit.me.setting(watchedFolders), ["Shared"]);
  await world.finish(bob.orbit.me.call(updateSettings, { for: "device", set: { [deletionLimit.id]: 5, [excludedFolders.id]: ["Local"] } }));
  await world.finish(owner.update(excludedFolders.id, ["Protected"], "team", true));
  await world.finish(owner.update(deletionLimit.id, 21, "team", false));
  assert.equal(alice.orbit.me.setting(deletionLimit), 21);
  await world.finish(owner.update(deletionLimit.id, 17, "team", true));
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(bob.orbit.still());
  assert.equal(bob.orbit.me.explain(deletionLimit).locked, true);
  assert.deepEqual(bob.orbit.me.setting(watchedFolders), ["Shared"]);
  assert.equal((await world.finish(bob.orbit.me.call(guardStatus, {}))).out.limit, 17);
  assert.deepEqual(readScopeConfig(bob.orbit.me).excluded, ["Protected"]);
  await assert.rejects(world.finish(member.update(deletionLimit.id, 20, "team", false)), { reason: "not-allowed" });
  await assert.rejects(world.finish(member.update(deletionLimit.id, 15, "person")), { reason: "not-allowed" });
  await world.finish(owner.update(deletionLimit.id, 16, "team", true));
  assert.equal(alice.orbit.me.setting(deletionLimit), 16);
  assert.equal(alice.orbit.me.explain(deletionLimit).locked, true);
  await world.finish(owner.update(deletionLimit.id, 16, "team", false));
  assert.equal(alice.orbit.me.explain(deletionLimit).locked, false);
});

test("a joining device can check the founder before the team rules take effect", { tags: ["guard.hand-over-maintainers", "guard.private-folder"] }, async t => {
  const { openSeat } = createHarness(t, "new-team");
  const alice = await openSeat("alice", "Alice laptop"), bob = await openSeat("bob", "Bob laptop");
  const orbit: Orbit = bob.orbit;
  const team = async () => (await orbit.me.call(teamGuardStatus, {})).out;
  const sync = async () => (await orbit.me.call(guardStatus, {})).out;
  let guard: Guard | undefined;
  const stop = orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  t.after(stop);
  assert.equal((await team()).founderDevice, undefined);
  assert.equal((await sync()).setup?.role, "maintainer");
  await alice.begin("Drafts");
  await alice.orbit.me.call(join, { name: "林青" }, { press: alice.orbit.press() });
  await alice.rest();
  await bob.receive(alice.files());
  assert.ok(guard);
  await guard.going([{ path: "Notes/Todo.md", tracked: false, ignored: false, gone: false }], t.signal);
  const waiting = await team(), held = await sync();
  assert.equal(held.held[0]?.role, "person");
  assert.match(held.held[0]!.says.en, /another device.*“林青”\. Confirm that device first/);
  assert.equal(waiting.administrator, null);
  const device = { source: alice.host.key, invitedBy: "林青" };
  assert.deepEqual(waiting.founderDevice, device);
  assert.deepEqual(held.founderDevice, device);
  assert.equal(held.setup, null);
  await bob.trust(alice);
  assert.equal((await team()).administrator, "alice");
  assert.equal((await team()).founderDevice, undefined);
  assert.equal((await sync()).founderDevice, undefined);
  assert.equal(bob.orbit.me.setting(privateFolder), "Drafts");
});

test("a prior roster or unreadable history cannot become a fresh team", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const world = await SigningWorld.withPeople(241, ["guest0", "guest1", "guest2", "guest3"]);
  for (const [i, check] of ([
    async empty => empty('{"schema":1,"maintainers":["alice"]}'),
    async empty => empty('{'),
    async () => { throw new Error("history unavailable"); },
  ] satisfies TeamOrigin["mayBegin"][]).entries()) {
    const { orbit, start, status } = await seat(t, world, "guest" + i, check);
    assert.equal((await status()).canBegin, false);
    await assert.rejects(start(), { reason: "existing" });
    assert.equal(orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY), undefined);
  }
});

test("two offline founders see the conflict and neither silently retains authority", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const world = await SigningWorld.withPeople(242, ["alice", "bob"]), hub = new Hub(world);
  const a = await seat(t, world, "alice"), b = await seat(t, world, "bob");
  for (const x of [a, b]) {
    const folder = x === a ? "Diary" : "";
    await x.start(folder);
    assert.equal(x.orbit.me.get(settings, "guard")?.values[privateFolder.id], folder);
    await world.finish(hub.meet(x.dev, "sync"));
  }
  for (const x of [a, b]) {
    await world.finish(hub.meet(x.dev, "sync"));
    await world.finish(x.orbit.still());
    const status = await x.status();
    assert.equal(status.diverged, true);
    assert.equal(status.administrator, null);
    assert.notEqual(x.orbit.me.role(), "maintainer");
    await assert.rejects(x.start(), { reason: "existing" });
    assert.deepEqual(status.founders, ["alice", "bob"]);
    assert.equal((await world.finish(x.orbit.me.call(guardStatus, {}))).out.setup, null);
  }
  await world.finish(b.orbit.me.call(beginTeam, { folder: "", yieldTo: "alice" }, { press: b.orbit.press() }));
  for (const x of [b, a]) {
    await world.finish(hub.meet(x.dev, "sync"));
    await world.finish(x.orbit.still());
    assert.equal((await x.status()).administrator, "alice");
    assert.equal(x.orbit.me.setting(privateFolder), "Diary");
  }
});

test("a damaged shared log prevents first appointment even when the missing roster cannot be read", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const world = await SigningWorld.withPeople(244, ["alice", "bob", "carol"]);
  const a = await seat(t, world, "alice");
  await a.start();
  const file = a.dev.disk.names("log/")[0]!;
  const b = await seat(t, world, "bob", undefined, dev => dev.disk.put(file, a.dev.disk.peek(file)!.slice(0, 12)));
  assert.ok(b.orbit.store.log.unread.size);
  assert.equal((await b.status()).canBegin, false);
  await assert.rejects(b.start(), { reason: "existing" });
  const newer = JSON.stringify({ v: 2, act: "newerdev0001.1", n: 1, at: "2026-12-29T12:00:00.000Z", device: "newerdev", by: { person: "alice" }, via: "window", op: beginTeam.id, do: [] }) + "\n";
  const c = await seat(t, world, "carol", undefined, dev => dev.disk.put("log/newerdev/newerdev0001-1-1.0123456789abcdef0123.jsonl", newer));
  assert.equal((await c.status()).canBegin, false);
  await assert.rejects(c.start(), { reason: "existing" });
});
