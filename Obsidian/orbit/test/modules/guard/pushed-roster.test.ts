import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { beginTeam, guardGit, maintainers, teamOrigin, type GuardGit, type Maintainers, type TeamChecks } from "../../../src/contracts/guard-team.ts";
import { offer, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { Device } from "../../kit/world/world.ts";
import { stubIdentityModule } from "./team-fixtures.ts";

const base = "a".repeat(40), pushed = "b".repeat(40);
/** The history of a vault in which a member has pushed a first list of maintainers that names himself, without a signature. */
const history: Parameters<TeamChecks["inspect"]>[0] = {
  head: pushed, foundings: [base],
  order: [{ id: pushed, parents: [base], at: "2026-12-29T11:00:00.000Z", email: "mallory@users.noreply.github.com" }, { id: base, parents: [], at: "2026-12-29T10:00:00.000Z", email: "alice@users.noreply.github.com" }],
  signers: new Map(), rosters: new Map([[pushed, JSON.stringify({ schema: 1, maintainers: ["mallory"] })]]), verify: async () => new Map(),
};

function gitWith(ledger: typeof history): GuardGit {
  let checks: TeamChecks | undefined;
  return {
    bind(given) { checks = given; },
    replayMaintainers: async () => (await checks!.inspect(ledger)).roster,
    signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
    verifyTeamFile: async path => ({ path, headBlob: base, sha256: "1".repeat(64), trusted: true, unverifiable: false, reason: "ok", author: "alice" }),
    syncPreCommitHook: async () => ({ status: "skipped" }),
    checkBinaryAttributes: async () => [],
    sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
  };
}

class TeamDevice extends Device {
  readonly #git: GuardGit | undefined;
  constructor(world: SigningWorld, person: string, git?: GuardGit) {
    super(world, [stubIdentityModule(world), ...modules.filter(one => ["guard", "access", "document", "lifecycle"].includes(one.of.id))], person, { keys: world.keys(person) });
    this.#git = git;
  }
  override host() { return { ...super.host(), privacy: { sharedSync: true, tell: () => {} } }; }
  override setup(): Setup {
    const setup = super.setup();
    return {
      ...setup, workspace: { kind: "team", name: "Harbour" }, environment: { device: "computer" },
      services: [...setup.services ?? [], offer(teamOrigin, { mayBegin: async () => true }), ...this.#git ? [offer(guardGit, this.#git)] : []],
    };
  }
}

async function open(t: TestContext, world: SigningWorld, dev: TeamDevice, order: readonly string[]) {
  const orbit = await dev.open(), stop = new AbortController();
  t.after(async () => { stop.abort(); await dev.close(); });
  attachRole(orbit, stop.signal);
  let roles: Maintainers | undefined;
  orbit.me.items(maintainers, ([one]) => { roles = one?.code; });
  for (const part of order) { await world.finish(orbit.part(part).start()); await world.finish(orbit.still()); }
  await world.run();
  return { dev, orbit, says: () => [roles?.administrator() ?? null, roles?.people() ?? []] };
}

const usual = ["identity", "guard", "access"], late = ["guard", "access", "identity"];
async function founded(t: TestContext, seed: number) {
  const world = await SigningWorld.withPeople(seed, ["alice", "bob", "mallory"]), hub = new Hub(world);
  const alice = await open(t, world, new TeamDevice(world, "alice"), usual);
  await world.finish(alice.orbit.me.call(beginTeam, { folder: "" }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  assert.deepEqual(alice.says(), ["alice", ["alice"]]);
  return { world, hub, alice };
}

for (const [name, order] of [["identity first", usual], ["identity late", late]] as const)
  test(`core-214: a list that a member pushes takes no role from who founded the team, on another device that starts with the roster (${name})`, { tags: ["guard.hand-over-maintainers"] }, async t => {
    const { world, hub, alice } = await founded(t, 8301), dev = new TeamDevice(world, "bob", gitWith(history));
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(hub.meet(dev, "sync"));
    assert.deepEqual((await open(t, world, dev, order)).says(), ["alice", ["alice"]]);
  });

test("core-214: a list that a member pushes gives way when the roster of the team arrives after the start", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const { world, hub, alice } = await founded(t, 8302), bob = await open(t, world, new TeamDevice(world, "bob", gitWith(history)), usual);
  assert.deepEqual(bob.says(), [null, []]);
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(bob.orbit.still());
  await world.run();
  assert.deepEqual(bob.says(), ["alice", ["alice"]]);
});
