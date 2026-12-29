import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { offer, settings, updateSettings, type Setup } from "../../../src/kernel/index.ts";
import { beginTeam, handOverMaintainers, maintainerRoster, teamGuardStatus, teamOrigin, type TeamOrigin } from "../../../src/contracts/guard-team.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { modules } from "../../../src/modules/index.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";

async function seat(t: TestContext, world: World, person: string, mayBegin: TeamOrigin["mayBegin"] = async () => true) {
  const dev = new class extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, workspace: { kind: "team", name: "Studio" }, environment: { device: "computer" },
        services: [...base.services ?? [], offer(teamOrigin, { mayBegin })] };
    }
  }(world, modules.filter(m => m.of.id === "guard" || m.of.id === "access"), person);
  const orbit = await dev.open(), stop = new AbortController();
  t.after(async () => { stop.abort(); await dev.close(); });
  attachRole(orbit, stop.signal);
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.still());
  const start = (folder = "") => world.finish(orbit.me.call(beginTeam, { folder }, { press: orbit.press() }));
  return { orbit, dev, start, status: async () => (await world.finish(orbit.me.call(teamGuardStatus, {}))).out };
}

test("one personal press founds a team, chooses its extra private folder and allows several appointments", { tags: ["guard.hand-over-maintainers", "guard.private-folder"] }, async t => {
  const world = new World(240), { orbit, start, status } = await seat(t, world, "alice");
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

test("a prior roster or unreadable history cannot become a fresh team", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const world = new World(241);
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
  const world = new World(242), hub = new Hub(world);
  const a = await seat(t, world, "alice"), b = await seat(t, world, "bob");
  for (const x of [a, b]) {
    await x.start();
    assert.equal(x.orbit.me.get(settings, "guard")?.values[privateFolder.id], "");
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
  }
});
