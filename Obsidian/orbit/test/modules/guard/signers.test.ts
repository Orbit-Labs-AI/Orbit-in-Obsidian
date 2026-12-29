import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { lab, openLocalGit } from "../../platform/desktop/git/lab.ts";
import { Orbit, offer } from "../../../src/kernel/index.ts";
import { World, Device } from "../../kit/world/world.ts";
import { modules } from "../../../src/modules/index.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { inspectTeam, type TrustInput } from "../../../src/modules/guard/signers.ts";
import { DesktopGuard, SigningDelay } from "../../../src/platform/desktop/guard-git.ts";
import { GitError } from "../../../src/platform/desktop/git/index.ts";
import { guardGit, handOverMaintainers, signerPin, signerStatusOp, pinSignersOp, type TeamChecks, type GuardGit, type GitSignerStatus, type SignerLedger } from "../../../src/contracts/guard-team.ts";

const signal = new AbortController().signal;
const email = "101+alice@users.noreply.github.com";
const signers = "Tools/obsidian/allowed_signers";

test("a member can inspect signing status, but granting trust is a personal action", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, () => {
  const operations = Object.values(guardModule.operations).map(op => [op.id, op.agent]);
  assert.deepEqual(operations.filter(([id]) => id === signerStatusOp.id || id === pinSignersOp.id).sort(),
    [["guard.pin-signers", "never"], ["guard.signer-status", "may"]]);
});

test("Git reports one real SSH signature, not the unsigned parent, and binds the principal to the author", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, async t => {
  const { root, home, git, write, env, at } = await lab(t);
  const key = join(home, "test-key");
  await promisify(execFile)("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key], { env, timeout: 10_000 });
  const line = email + " " + await readFile(key + ".pub", "utf8");
  await git("config", "user.signingkey", key);
  await git("config", "gpg.format", "ssh");
  const author = "Alice <" + email + ">";
  await write(signers, line);
  await git("add", signers);
  await git("commit", "--author", author, "-qm", "First keys");
  const a = await git("rev-parse", "HEAD");
  await write(".obsidian/app.json", "{}");
  await git("add", ".obsidian/app.json");
  await git("commit", "-S", "--author", author, "-qm", "Settings");
  const b = await git("rev-parse", "HEAD");
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  assert.equal((await repo.settings()).sshKey, key);
  const checked = await repo.signing.verify([a, b], line, signal);
  assert.equal(checked.has(a), false);
  assert.equal(checked.get(b)?.principal, email);
  assert.match(checked.get(b)?.fingerprint ?? "", /^SHA256:/);
  const mismatch = await repo.signing.verify([b], line.replace(email, "bob@users.noreply.github.com"), signal);
  assert.equal(mismatch.has(b), false);
  const guard = new DesktopGuard(root, { now: () => 1_800_000_000_000 }, () => repo);
  guard.bind({ revision: 1, covers: path => path.startsWith(".obsidian/"), inspect: ledger => inspectTeam(ledger, { ...people, keys: line }) }, signal);
  const status = await guard.signerStatus(signal);
  assert.equal(status.state, "pinned");
  assert.equal(status.pinned?.commit, a);
  assert.equal((await guard.verifyTeamFile(".obsidian/app.json", signal)).trusted, true);
  const remote = join(home, "server.git");
  await at(home, "init", "--bare", "-q", remote);
  await git("push", "-q", remote, "HEAD:refs/heads/main");
  const name = ".obsidian/app.json";
  const plan = await guard.prepare(repo, await repo.settings(), [name], signal);
  assert.ok(plan.sign);
  const made = await repo.build(b, [{ path: name, bytes: Buffer.from('{"new":true}') }], {
    author: { name: "Alice", email }, message: "Change a protected file",
  }, signal, { remote, branch: "main", expected: b, sign: plan.sign, approve: async () => true });
  assert.ok(made);
  assert.ok((await repo.signing.verify([made], line, signal)).has(made));
  assert.equal(await at(remote, "rev-parse", "main"), made);
  assert.equal(await git("rev-parse", "HEAD"), b);
});

const first = "a".repeat(40), second = "b".repeat(40), last = "c".repeat(40);
const key = (byte: number) => email + " ssh-ed25519 " + Buffer.concat([
  Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, byte),
]).toString("base64") + "\n";
const key1 = key(1), key2 = key(2);
const people: TrustInput = { pin: null, keys: key1 + key2, maintainers: ["alice"], genesis: null, verified: true };

function history(steps: [string, string[], string][], signed: readonly string[] = []): SignerLedger {
  return {
    head: steps.at(-1)![0], order: steps.map(([id, parents]) => ({ id, parents, email, at: "2026-01-01T00:00:00.000Z" })),
    rosters: new Map(), signers: new Map(steps.map(([id, , text]) => [id, text])),
    async verify(ids, keys) {
      return new Map(ids.filter(id => keys === key1 && signed.includes(id)).map(id => [id, { principal: email, fingerprint: "SHA256:test" }]));
    },
  };
}

test("a rotation preserves earlier signed handovers and files, and a new key cannot approve an earlier edit", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, async () => {
  const revoked = "d".repeat(40), tip = "e".repeat(40);
  const entries = [first, second, last, revoked, tip];
  const order = entries.map((id, i) => ({
    id, email, parents: i ? [entries[i - 1]!] : [], at: new Date(5000 - i).toISOString(),
  }));
  const record = (...maintainers: string[]) => JSON.stringify({ schema: 1, maintainers });
  const ledger: SignerLedger = {
    order, head: tip, signers: new Map([[first, key1], [last, key2]]),
    rosters: new Map([[first, record("alice")], [second, record("alice", "bob")], [revoked, record("bob")]]),
    async verify(ids, keys) {
      return new Map(ids.filter(id => keys === (id === revoked ? key2 : key1)).map(id => [id, { principal: email, fingerprint: "SHA256:test" }]));
    },
  };
  const start = await inspectTeam(history([[first, [], key1]]), people);
  const rotated = await inspectTeam(ledger, { ...people, genesis: first, maintainers: ["bob"], pin: start.status.pinned });
  assert.equal(rotated.status.pinned?.commit, last);
  assert.deepEqual(rotated.roster.maintainers, ["bob"]);
  assert.equal(rotated.allows(second), true);
  assert.equal(rotated.allows(tip), false);
  assert.equal(rotated.keysAt(second), key1);
  assert.equal(rotated.keysAt(last), key1);
  assert.equal(rotated.keysAt(tip), key2);
  const restart = await inspectTeam(ledger, { ...people, genesis: first, maintainers: ["bob"], pin: rotated.status.pinned });
  assert.equal(restart.keysAt(second), key1);
  const early = await inspectTeam({ ...ledger, rosters: new Map([[first, record("alice")], [second, record("bob")]]),
    verify: async (ids, keys) => new Map(ids.filter(id => keys === (id === second ? key2 : key1)).map(id => [id, { principal: email, fingerprint: "SHA256:test" }])) },
    { ...people, genesis: first, pin: start.status.pinned });
  assert.deepEqual(early.roster.maintainers, ["alice"]);
});

test("unrelated roots wait for a choice; only a descendant signed with the pinned set advances it", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, async () => {
  const fork = history([[first, [], key1], [second, [], key2]]);
  const uncertain = await inspectTeam(fork, people);
  assert.equal(uncertain.status.state, "ambiguous");
  assert.deepEqual(uncertain.status.candidates.map(c => c.commit), [first, second]);
  const base = await inspectTeam(history([[first, [], key1]]), people);
  const pinned = { ...people, pin: base.status.pinned };
  assert.equal(pinned.pin?.how, "first-use");
  const steps: [string, string[], string][] = [[first, [], key1], [second, [first], key2]];
  const unsigned = await inspectTeam(history(steps), pinned);
  assert.equal(unsigned.status.state, "untrusted");
  assert.equal(unsigned.status.pinned?.commit, first);
  assert.equal(unsigned.status.untrustedKeys.length, 1);
  const good = await inspectTeam(history(steps, [second]), pinned);
  assert.equal(good.status.pinned?.root, first);
  assert.equal(good.status.pinned?.commit, second);
  assert.equal(good.status.pinned?.how, "advanced");
  assert.equal((await inspectTeam(fork, { ...people, pin: { ...pinned.pin!, commit: last } })).status.state, "missing");
  assert.equal((await inspectTeam(fork, { ...people, pin: { ...pinned.pin!, commit: null, fingerprints: ["SHA256:other"] } })).status.state, "unmatched");
});

test("an unsigned join cannot add a key, a signed join can, and losing Git history cannot turn off a pin", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, async () => {
  const graph: [string, string[], string][] = [[first, [], key1], [second, [first], key2], [last, [first, second], key1 + key2]];
  const pending = await inspectTeam(history(graph), people);
  assert.equal(pending.status.required, null);
  const joined = await inspectTeam(history(graph, [last]), people);
  assert.equal(joined.status.pinned?.commit, last);
  assert.equal(joined.status.pinned?.fingerprints.length, 2);
  const current = { ...people, pin: joined.status.pinned };
  const missing = await inspectTeam({ ...history(graph), signers: new Map() }, current);
  assert.equal(missing.status.state, "missing");
  assert.equal(missing.allows(first), null);
});

test("a slow key waits ten times its delay, bounded to one through five minutes; an unrelated Git error is never a key problem", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, async () => {
  for (const elapsed of [1, 12_000, 400_000]) {
    let now = 100;
    const delay = new SigningDelay(() => now);
    assert.equal(await delay.attempt("key", async () => { now += elapsed; throw new GitError("timeout"); }), null);
    const wait = Math.min(300_000, Math.max(60_000, elapsed * 10));
    assert.equal(delay.state("key").retryAt, new Date(now + wait).toISOString());
    assert.equal(await delay.attempt("key", async () => assert.fail("retried early")), null);
    now += wait;
    assert.equal(await delay.attempt("key", async () => first), first);
    await assert.rejects(delay.attempt("key", async () => { throw new GitError("no-space"); }), { kind: "no-space" });
    assert.equal(delay.state("key").unavailable, false);
  }
});

async function signerDevice(keys: string[], person: string, role?: "maintainer") {
  let checks: TeamChecks | undefined;
  const world = new World(7), device = new Device(world, [], person);
  const report: GitSignerStatus = {
    state: "ambiguous", required: null, pinned: null, untrustedKeys: [],
    candidates: [{ commit: first, fingerprints: keys, author: email, at: "2026-01-01T00:00:00.000Z" }],
    signing: { key: "", retryAt: null, unavailable: true },
  };
  const service: GuardGit = {
    bind(value) { checks = value; },
    signerStatus: async () => report,
    replayMaintainers: async () => ({ verified: true, genesis: null, maintainers: [person], diverged: false, terms: [] }),
    syncPreCommitHook: async () => ({ status: "skipped" }),
    checkBinaryAttributes: async () => [],
    verifyTeamFile: async () => assert.fail("no team file was requested"),
    sortPrivate: async () => assert.fail("no sort was requested"),
  };
  const orbit = await world.finish(Orbit.open(device.host(), modules.filter(m => m.of.id === "guard"), {
    workspace: { kind: "team", name: "Studio" }, person, environment: { ...(role && { role }), device: "computer", carrier: "git" },
    services: [offer(guardGit, service)],
  }));
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.still());
  return { world, orbit, checks };
}

test("a trusted root is chosen in the window and stored only on that device, never from an agent's claim", { tags: ["guard.maintainer-signatures"] }, async () => {
  const keys = ["SHA256:" + "a".repeat(43)];
  const { world, orbit } = await signerDevice(keys, "alice");
  try {
    const agent = orbit.as({ person: "alice", agent: { id: "helper" } }, "agent");
    const choose = { action: "trust" as const, commit: first };
    await assert.rejects(world.finish(agent.call(pinSignersOp, choose)), { code: "person-only" });
    await assert.rejects(world.finish(orbit.me.call(pinSignersOp, { ...choose, commit: last }, { press: orbit.press() })), { code: "unknown-candidate" });
    assert.equal([...orbit.me.all(signerPin)].length, 0);
    await world.finish(orbit.me.call(pinSignersOp, choose, { press: orbit.press() }));
    assert.deepEqual(orbit.me.get(signerPin, "pin:device")?.fingerprints, keys);
    assert.equal(orbit.me.get(signerPin, "pin:device")?.how, "confirmed");
  } finally { await world.finish(orbit.close()); }
});

test("the first Git history a carrier supplies cannot pin itself; another device uses the team's signed records", { tags: ["guard.maintainer-signatures"] }, async () => {
  const ledger = history([[first, [], key1]]);
  const fromGitOnly = await inspectTeam(ledger, { ...people, keys: "" });
  assert.equal(fromGitOnly.status.pinned, null);
  assert.equal(fromGitOnly.status.required, null);
  const other = await inspectTeam(ledger, { ...people, keys: key1 });
  assert.equal(other.status.pinned?.commit, first);
  const mixed = await inspectTeam(history([[first, [], key1 + key2]]), { ...people, keys: key1 });
  assert.equal(mixed.status.pinned, null);
});

test("a native team refuses backdated files and signer changes from a demoted maintainer even with a still-listed key", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, async () => {
  const bob = "102+bob@users.noreply.github.com", bobKey = key2.replace(email, bob), both = key1 + bobKey;
  const initial = await inspectTeam(history([[first, [], both]]), { ...people, keys: both });
  const { world, orbit, checks } = await signerDevice([...initial.status.pinned!.fingerprints], "gh-alice", "maintainer");
  try {
    assert.ok(checks);
    await world.finish(orbit.me.call(pinSignersOp, { action: "trust", commit: first }, { press: orbit.press() }));
    await world.finish(orbit.me.call(handOverMaintainers, { add: ["gh-bob"] }, { press: orbit.press() }));
    const during = new Date(world.now + 1_000).toISOString();
    world.now += 2_000;
    await world.finish(orbit.me.call(handOverMaintainers, { remove: ["gh-bob"] }, { press: orbit.press() }));
    const ledger: SignerLedger = {
      head: last, rosters: new Map(), signers: new Map([[first, both]]),
      order: [
        { id: first, parents: [], email, at: during },
        { id: second, parents: [first], email, at: new Date(world.now + 1_000).toISOString() },
        { id: last, parents: [second], email: bob, at: during },
      ],
      async verify(ids, keys) {
        return new Map(ids.filter(id => id === last && keys === both).map(id => [id, { principal: bob, fingerprint: "SHA256:fixture" }]));
      },
    };
    const files = await checks.inspect(ledger);
    const rotation = await checks.inspect({ ...ledger, signers: new Map([[first, both], [last, bobKey]]) });
    assert.equal(files.allows(second), true);
    assert.equal(files.allows(last), false);
    assert.equal(rotation.status.state, "untrusted");
    assert.equal(rotation.status.pinned?.commit, first);
    assert.equal(rotation.keys, both);
    assert.notEqual(rotation.allows(last), true);
  } finally {
    await world.finish(orbit.close());
  }
});

test("a past maintainer does not regain authority by signing a handover with a later wall clock", { tags: ["guard.maintainer-signatures", "guard.maintainer-chain"] }, async () => {
  const old = history([[first, [], key1], [second, [first], key2]], [second]);
  const firstPin = await inspectTeam(history([[first, [], key1]]), { ...people, keys: key1 });
  const stale = { ...old, rosters: new Map([[first, JSON.stringify({ schema: 1, maintainers: ["alice"] })]]) };
  const next = await inspectTeam(stale, { ...people, keys: key1, maintainers: ["bob"], pin: firstPin.status.pinned });
  assert.equal(next.status.pinned?.commit, first);
  assert.notEqual(next.allows(second), true);
});
