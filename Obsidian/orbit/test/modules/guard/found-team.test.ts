import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanTeamName, formatTeamMarker, markTeam, matchTeamSign, readTeamMarkerName, workspace,
} from "../../../src/platform/host/location.ts";
import {
  atomicWriteTeamMarker, foundTeamInGit, inspectTeamFounding, sanitizeRemoteUrl,
} from "../../../src/platform/desktop/git/found-team.ts";
import {
  consumeFoundTicket, createFoundTicketStore, duringFounding, PENDING_FOUND_KEY, saveFoundTicket,
} from "../../../src/platform/host/found-ticket.ts";
import { offer, Orbit, settings, updateSettings, type Setup } from "../../../src/kernel/index.ts";
import { openSettings } from "../../../src/contracts/config.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import {
  beginTeam, copyInvite, foundTeam, guardGit, maintainerRoster, teamFoundHost, teamGuardStatus, teamOrigin, type TeamFoundHost,
} from "../../../src/contracts/guard-team.ts";
import { invite } from "../../../src/contracts/identity-team.ts";
import { clipboard } from "../../../src/contracts/services.ts";
import { gitCarries } from "../../../src/contracts/sync.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { modules } from "../../../src/modules/index.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { DesktopGuard } from "../../../src/platform/desktop/guard-git.ts";
function nodeClock() {
  return {
    now: () => Date.now(),
    wait: (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
      if (signal?.aborted) return resolve();
      const id = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => { clearTimeout(id); resolve(); }, { once: true });
    }),
    frame: (signal?: AbortSignal) => new Promise<void>(resolve => {
      if (signal?.aborted) return resolve();
      setImmediate(resolve);
    }),
    idle: () => new Promise<void>(resolve => setImmediate(resolve)),
    woke: () => {},
  };
}
import { device as createHostDevice, hash, random } from "../../../src/platform/host/device.ts";
import { completePendingFound } from "../../../src/platform/host/found-ticket.ts";
import { deviceServices, kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { offline } from "../../../src/platform/host/storage.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device } from "../../kit/world/world.ts";
import { stubIdentityModule } from "./team-fixtures.ts";
import { lab, openLocalGit } from "../../platform/desktop/git/lab.ts";
function obsidian() {
  const files = new Map<string, string>(), dirs = new Set<string>();
  const dirOf = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  return {
    async stat(path: string) {
      if (!files.has(path) && !dirs.has(path)) return null;
      return { type: files.has(path) ? "file" as const : "folder" as const, size: files.get(path)?.length ?? 0, mtime: 1, ctime: 1 };
    },
    async list(dir: string) {
      return {
        files: [...files.keys()].filter(path => dirOf(path) === dir),
        folders: [...dirs].filter(path => dirOf(path) === dir),
      };
    },
    async read(path: string) {
      const value = files.get(path);
      if (value === undefined) throw new Error("ENOENT");
      return value;
    },
    async mkdir(dir: string) { dirs.add(dir); },
    async write(path: string, text: string) {
      const parent = dirOf(path);
      if (parent) dirs.add(parent);
      files.set(path, text);
    },
  };
}

async function snapshotDir(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (dir: string, rel: string) => {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const key = rel ? rel + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        out.set(key + "/", "dir");
        await walk(full, key);
      } else if (entry.isSymbolicLink()) {
        out.set(key, "symlink");
      } else {
        const bytes = await readFile(full);
        out.set(key, bytes.toString("base64"));
      }
    }
  };
  await walk(root, "");
  return out;
}

function memoryLocal() {
  const data = new Map<string, unknown>();
  return {
    data,
    async read(keys: readonly string[]) {
      return new Map(keys.filter(k => data.has(k)).map(k => [k, data.get(k)]));
    },
    async keys(prefix: string) {
      return [...data.keys()].filter(k => k.startsWith(prefix));
    },
    async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
      for (const k of remove) data.delete(k);
      for (const [k, v] of put) data.set(k, v);
    },
  };
}

test("team name cleaning strips control/bidi chars, caps at 80 units without splitting emoji, and handles corrupt markers", { tags: ["guard.found-team"] }, async () => {
  assert.equal(cleanTeamName("  Orbit\u202e\u0007  \n\t 研发组  "), "Orbit 研发组");
  assert.equal(cleanTeamName("\u200b\u202a\u0000   "), "");
  assert.equal(cleanTeamName(123), "");

  const longEmoji = "a".repeat(79) + "🚀" + "tail";
  const cleaned = cleanTeamName(longEmoji);
  assert.equal(cleaned.length <= 80, true);
  assert.equal(cleaned, "a".repeat(79));
  assert.equal(formatTeamMarker("  产品组\n核心  "), '{"schema":1,"name":"产品组 核心"}\n');
  assert.equal(formatTeamMarker("   "), '{"schema":1}\n');

  assert.equal(readTeamMarkerName('{"schema":1,"name":"Alpha\u202e"}'), "Alpha");
  assert.equal(readTeamMarkerName("{not json"), "");
  assert.equal(readTeamMarkerName('["array"]'), "");

  const vault = obsidian();
  await vault.mkdir("Orbit-Ob");
  await vault.write("Orbit-Ob/team.json", formatTeamMarker("  星轨\u200b团队  "));
  assert.deepEqual(await workspace(vault, ".obsidian", "VaultName"), { kind: "team", name: "星轨 团队" });

  await vault.write("Orbit-Ob/team.json", "{broken json");
  assert.deepEqual(await workspace(vault, ".obsidian", "VaultName"), { kind: "team", name: "VaultName" });

  const unreadable = obsidian();
  await unreadable.mkdir("Orbit-Ob");
  await unreadable.write("Orbit-Ob/team.json", '{"schema":1,"name":"Hidden"}\n');
  unreadable.read = async () => { throw new Error("EACCES"); };
  assert.deepEqual(await workspace(unreadable, ".obsidian", "VaultName"), { kind: "team", name: "VaultName" });

  const markedVault = obsidian();
  assert.equal(await markTeam(markedVault, () => {}, "研发二组"), true);
  assert.equal(await markedVault.read("Orbit-Ob/team.json"), '{"schema":1,"name":"研发二组"}\n');
  assert.equal(await markTeam(markedVault, () => {}, "覆盖"), false);
  assert.equal(await markedVault.read("Orbit-Ob/team.json"), '{"schema":1,"name":"研发二组"}\n');

  assert.equal(matchTeamSign("Orbit-Ob/team.json"), "team");
  assert.equal(matchTeamSign("orbit/TEAM.JSON"), "team");
  assert.equal(matchTeamSign("Collaboration/store.json"), "team");
  assert.equal(matchTeamSign("Tools/obsidian/sync.json"), "team");
  assert.equal(matchTeamSign(".obsidian/plugins/orbit-identity/data.json"), "team");
  assert.equal(matchTeamSign(".obsidian/plugins/orbit-sync/local.json"), "sync-state");
  assert.equal(matchTeamSign("Notes/daily.md"), false);
});

test("sanitizeRemoteUrl never leaks embedded username, password, query or token", { tags: ["guard.found-team"] }, () => {
  assert.equal(sanitizeRemoteUrl(["https://", "alice", ":", "pass", "@github.com/org/vault.git?q=1#frag"].join("")), "https://github.com/org/vault.git");
  assert.equal(sanitizeRemoteUrl(["ssh://", "bob", ":", "pass", "@git.example.com:2222/team/vault.git"].join("")), "ssh://git.example.com:2222/team/vault.git");
  assert.equal(sanitizeRemoteUrl("git@github.com:org/vault.git"), "github.com:org/vault.git");
  assert.equal(sanitizeRemoteUrl("/tmp/bare.git"), "/tmp/bare.git");
});

test("Step 1 failures (not git, no remote, shallow, unreachable) refuse and leave vault and .git untouched", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, write, commit, at } = await lab(t);
  const plainDir = join(home, "plain-vault");
  await mkdir(plainDir, { recursive: true });
  await writeFile(join(plainDir, "Note.md"), "hello");
  const plainBefore = await snapshotDir(plainDir);
  const noGitState = await inspectTeamFounding({ root: plainDir, configDir: ".obsidian", syncOn: () => false }, "", t.signal);
  assert.equal(noGitState.why, "no-git");
  assert.equal(await foundTeamInGit({ root: plainDir, configDir: ".obsidian", syncOn: () => false }, { name: "T", called: "A", folder: "" }, t.signal), "no-git");
  assert.deepEqual(await snapshotDir(plainDir), plainBefore);

  await write("Note.md", "solo note");
  await commit("initial");
  const noRemoteBefore = await snapshotDir(root);
  assert.equal((await inspectTeamFounding({ root, configDir: ".obsidian", syncOn: () => false }, "", t.signal)).why, "no-git");
  assert.equal(await foundTeamInGit({ root, configDir: ".obsidian", syncOn: () => false }, { name: "T", called: "A", folder: "" }, t.signal), "no-git");
  assert.deepEqual(await snapshotDir(root), noRemoteBefore);

  await git("remote", "add", "origin", join(home, "does-not-exist.git"));
  const unreachBefore = await snapshotDir(root);
  const unreach = await inspectTeamFounding({ root, configDir: ".obsidian", syncOn: () => false }, "", t.signal);
  assert.equal(unreach.why, "unreachable");
  assert.equal(await foundTeamInGit({ root, configDir: ".obsidian", syncOn: () => false }, { name: "T", called: "A", folder: "" }, t.signal), "unreachable");
  assert.deepEqual(await snapshotDir(root), unreachBefore);

  await write("Note.md", "second");
  await commit("second");
  const shallowDir = join(home, "shallow-vault");
  await at(home, "clone", "--depth=1", "file://" + root, shallowDir);
  const shallowBefore = await snapshotDir(shallowDir);
  assert.equal((await inspectTeamFounding({ root: shallowDir, configDir: ".obsidian", syncOn: () => false }, "", t.signal)).why, "shallow");
  assert.deepEqual(await snapshotDir(shallowDir), shallowBefore);
});

test("Step 2 refuses already-team locally or on an unfetched remote without leaving probe refs or objects", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, write, commit, at } = await lab(t);
  await write("Note.md", "hello");
  await commit("init");

  const bare = join(home, "team-remote.git");
  await at(home, "init", "-q", "--bare", bare);
  const other = join(home, "other-team");
  await at(home, "init", "-q", "-b", "main", other);
  await mkdir(join(other, "Orbit-Ob"), { recursive: true });
  await writeFile(join(other, "Orbit-Ob/team.json"), '{"schema":1,"name":"Existing"}\n');
  await at(other, "add", "-A");
  await at(other, "commit", "-qm", "team marker");
  await at(other, "remote", "add", "origin", bare);
  await at(other, "push", "-q", "origin", "main");

  await git("remote", "add", "origin", bare);
  const before = await snapshotDir(root);
  const state = await inspectTeamFounding({ root, configDir: ".obsidian", syncOn: () => false }, "", t.signal);
  assert.equal(state.why, "already-team");
  const res = await foundTeamInGit({ root, configDir: ".obsidian", syncOn: () => false }, { name: "New", called: "Alice", folder: "" }, t.signal);
  assert.equal(res, "already-team");
  assert.deepEqual(await snapshotDir(root), before);

  const localTeam = await lab(t);
  const emptyBare = join(localTeam.home, "empty.git");
  await localTeam.at(localTeam.home, "init", "-q", "--bare", emptyBare);
  await localTeam.git("remote", "add", "origin", emptyBare);
  await localTeam.write("Orbit-Ob/log/dev/r.jsonl", '{"v":1,"do":[{"in":"guard.maintainers","id":"team","set":{"members":["a"]}}]}\n');
  await localTeam.commit("roster");
  await localTeam.git("rm", "Orbit-Ob/log/dev/r.jsonl");
  await localTeam.commit("remove roster");
  const localBefore = await snapshotDir(localTeam.root);
  assert.equal((await inspectTeamFounding({ root: localTeam.root, configDir: ".obsidian", syncOn: () => false }, "", t.signal)).why, "already-team");
  assert.deepEqual(await snapshotDir(localTeam.root), localBefore);

  const legacy = await lab(t);
  const legacyBare = join(legacy.home, "empty2.git");
  await legacy.at(legacy.home, "init", "-q", "--bare", legacyBare);
  await legacy.git("remote", "add", "origin", legacyBare);
  await legacy.write(".obsidian/plugins/orbit-sync/local.json", '{"maintainers":null}');
  assert.equal((await inspectTeamFounding({ root: legacy.root, configDir: ".obsidian", syncOn: () => false }, "", t.signal)).why, null);
  await legacy.write(".obsidian/plugins/orbit-sync/local.json", '{"maintainers":["alice"]}');
  assert.equal((await inspectTeamFounding({ root: legacy.root, configDir: ".obsidian", syncOn: () => false }, "", t.signal)).why, "already-team");
});

test("a working-tree log over 8 MB refuses founding as unchecked, not already-team", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, write, at } = await lab(t);
  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "add", "origin", bare);
  const log = "Orbit-Ob/log/dev/live.jsonl";
  const look = () => inspectTeamFounding({ root, configDir: ".obsidian", syncOn: () => false }, "", t.signal);
  await write(log, '{"v":1,"do":[{"in":"guard.maintainers","id":"team","set":{"members":["a"]}}]}\n');
  assert.equal((await look()).why, "already-team");
  await write(log, "x".repeat(8 * 1024 * 1024 + 1));
  assert.equal((await look()).why, "unchecked");
  assert.equal(await foundTeamInGit({ root, configDir: ".obsidian", syncOn: () => false }, { name: "New", called: "Alice", folder: "" }, t.signal), "unchecked");
  await assert.rejects(readFile(join(root, "Orbit-Ob/team.json")), { code: "ENOENT" });
});

test("Step 3 refuses Private/, 私有/, extra folder and Orbit-Ob/private/ in Git index or history with exact unique count", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, write, commit, at } = await lab(t);
  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "add", "origin", bare);

  await write("Private/Diary.md", "my secret");
  await commit("committed diary alone");
  const before = await snapshotDir(root);
  const st1 = await inspectTeamFounding({ root, configDir: ".obsidian", syncOn: () => false }, "", t.signal);
  assert.equal(st1.why, "private-in-git");
  assert.equal(st1.privateFiles, 1);
  assert.equal(await foundTeamInGit({ root, configDir: ".obsidian", syncOn: () => false }, { name: "T", called: "A", folder: "" }, t.signal), "private-in-git");
  assert.deepEqual(await snapshotDir(root), before);

  await git("rm", "Private/Diary.md");
  await commit("deleted diary");
  await write("私有/秘密.md", "secret zh");
  await write("nested/私人/a.md", "secret nested");
  await write("MyVaultSecret/x.md", "extra secret");
  await git("add", "私有/秘密.md", "nested/私人/a.md", "MyVaultSecret/x.md");
  const st2 = await inspectTeamFounding({ root, configDir: ".obsidian", syncOn: () => false }, "MyVaultSecret", t.signal);
  assert.equal(st2.why, "private-in-git");
  assert.equal(st2.privateFiles, 4);

  const trackedOrbitPriv = await lab(t);
  const bare2 = join(trackedOrbitPriv.home, "empty2.git");
  await trackedOrbitPriv.at(trackedOrbitPriv.home, "init", "-q", "--bare", bare2);
  await trackedOrbitPriv.git("remote", "add", "origin", bare2);
  await trackedOrbitPriv.write("Orbit-Ob/private/log/d1/a.jsonl", "{}");
  await trackedOrbitPriv.commit("leaked orbit private");
  const st3 = await inspectTeamFounding({ root: trackedOrbitPriv.root, configDir: ".obsidian", syncOn: () => false }, "", t.signal);
  assert.equal(st3.why, "private-in-git");
  assert.equal(st3.privateFiles, 1);
});

test("Step 3+4 look leaves missing info/exclude untouched; found repairs it, writes atomic marker, and allows untracked Private/", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, write, commit, at } = await lab(t);
  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "add", "origin", bare);
  await write("Notes/public.md", "shared note");
  await commit("solo note");
  await write("Private/Diary.md", "stays untracked");

  const beforeLook = await snapshotDir(root);
  const state = await inspectTeamFounding({ root, configDir: ".obsidian", syncOn: () => false }, "", t.signal);
  assert.equal(state.why, null);
  assert.equal(state.syncOn, false);
  assert.equal(state.privateFiles, 0);
  assert.deepEqual(await snapshotDir(root), beforeLook);

  let markerEvent: { name: string; called: string; folder: string; enableGitSync: boolean } | null = null;
  const why = await foundTeamInGit(
    {
      root,
      configDir: ".obsidian",
      syncOn: () => false,
      onMarkerWritten: ev => { markerEvent = ev; },
    },
    { name: "  星轨\u202e研发  ", called: "林夏", folder: "Drafts" },
    t.signal,
  );
  assert.equal(why, null);
  assert.deepEqual(markerEvent, { name: "星轨 研发", called: "林夏", folder: "Drafts", enableGitSync: true });
  assert.equal(await readFile(join(root, "Orbit-Ob/team.json"), "utf8"), '{"schema":1,"name":"星轨 研发"}\n');
  const exclude = await readFile(join(root, ".git/info/exclude"), "utf8");
  assert.match(exclude, /\/Orbit-Ob\/private\//);
  const orbitFiles = await readdir(join(root, "Orbit-Ob"));
  assert.deepEqual(orbitFiles, ["team.json"]);
});

test("Step 4 atomic marker never overwrites a concurrent team.json and rolls back ticket on EEXIST", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, at } = await lab(t);
  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "add", "origin", bare);

  let failedCalled = 0;
  const why = await foundTeamInGit(
    {
      root,
      configDir: ".obsidian",
      syncOn: () => true,
      beforeMarker: async () => {
        await mkdir(join(root, "Orbit-Ob"), { recursive: true });
        await writeFile(join(root, "Orbit-Ob/team.json"), '{"schema":1,"name":"Winner"}\n');
      },
      onMarkerFailed: () => { failedCalled++; },
    },
    { name: "Loser", called: "Bob", folder: "" },
    t.signal,
  );
  assert.equal(why, "already-team");
  assert.equal(failedCalled, 1);
  assert.equal(await readFile(join(root, "Orbit-Ob/team.json"), "utf8"), '{"schema":1,"name":"Winner"}\n');
  assert.deepEqual(await readdir(join(root, "Orbit-Ob")), ["team.json"]);
});

test("Step 4 refuses without writing team.json when info/exclude repair fails", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, at } = await lab(t);
  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "add", "origin", bare);
  const target = join(home, "outside-exclude");
  await writeFile(target, "");
  await rm(join(root, ".git/info/exclude"), { force: true });
  await symlink(target, join(root, ".git/info/exclude"));

  const why = await foundTeamInGit(
    { root, configDir: ".obsidian", syncOn: () => false },
    { name: "Blocked", called: "Alice", folder: "" },
    t.signal,
  );
  assert.equal(why, "unchecked");
  await assert.rejects(lstat(join(root, "Orbit-Ob/team.json")), { code: "ENOENT" });
});

test("Step 5 one-shot founding ticket runs once in same process, never auto-runs after crash or expiry", { tags: ["guard.found-team"] }, async () => {
  const local = memoryLocal();
  const store = createFoundTicketStore();
  let now = 1_000_000;

  await saveFoundTicket(local, store, { called: "林夏", folder: "VaultPrivate", enableGitSync: true, now });
  assert.equal(local.data.has(PENDING_FOUND_KEY), true);

  const first = await consumeFoundTicket(local, store, now + 10_000);
  assert.deepEqual(first, { called: "林夏", folder: "VaultPrivate", enableGitSync: true });
  assert.equal(local.data.has(PENDING_FOUND_KEY), false);

  const replay = await consumeFoundTicket(local, store, now + 11_000);
  assert.equal(replay, null);

  await saveFoundTicket(local, store, { called: "林夏", folder: "", enableGitSync: true, now });
  const freshProcessStore = createFoundTicketStore();
  assert.equal(await consumeFoundTicket(local, freshProcessStore, now + 10_000), null);
  assert.equal(local.data.has(PENDING_FOUND_KEY), false);

  await saveFoundTicket(local, store, { called: "林夏", folder: "", enableGitSync: false, now });
  assert.equal(await consumeFoundTicket(local, store, now + 5 * 60_000 + 1), null);
  assert.equal(local.data.has(PENDING_FOUND_KEY), false);
});

test("foundTeam enforces agent: never and window press, and copyInvite copies only for a person", { tags: ["guard.found-team"] }, async t => {
  const world = await SigningWorld.withPeople(301, ["alice"]);
  let founded = 0;
  const fakeHost: TeamFoundHost = {
    async look() { return { why: null, remote: "https://example.invalid/team.git", syncOn: false, privateFiles: 0 }; },
    async found() { founded++; return null; },
  };
  const soloDev = new class extends Device {
    override setup(): Setup {
      const base = super.setup();
      return {
        ...base,
        workspace: { kind: "solo", name: "Mine" },
        environment: { device: "computer" },
        services: [...base.services ?? [], offer(teamFoundHost, fakeHost)],
      };
    }
  }(world, modules.filter(m => ["guard", "access", "document", "lifecycle"].includes(m.of.id)), "alice", { keys: world.keys("alice") });
  const solo = await soloDev.open();
  t.after(() => soloDev.close());
  await world.finish(solo.part("guard").start());
  await world.finish(solo.still());

  const agent = solo.as({ person: "alice", agent: { id: "helper" } }, "agent");
  await assert.rejects(
    world.finish(agent.call(foundTeam, { name: "T", called: "Alice", folder: "" }, { press: solo.press() })),
    { reason: "person-only" },
  );
  await assert.rejects(
    world.finish(solo.me.call(foundTeam, { name: "T", called: "Alice", folder: "" })),
    { reason: "person-only" },
  );
  assert.equal(founded, 0);

  await world.finish(solo.me.call(foundTeam, { name: "T", called: "Alice", folder: "" }, { press: solo.press() }));
  assert.equal(founded, 1);

  const copied: string[] = [];
  const { root: inviteRoot } = await lab(t);
  const inviteLocal = memoryLocal();
  const inviteDevice = await createHostDevice(inviteLocal, async () => {});
  const inviteDisk = { ...computer(inviteRoot, () => {}, { signal: t.signal }), watch: () => () => {} };
  const inviteHost: Host = {
    person: { id: "alice", name: "Alice" },
    disk: inviteDisk,
    carrier: offline(inviteDisk, () => "folder").carrier,
    local: inviteLocal,
    device: inviteDevice,
    clock: nodeClock(),
    lacks: null,
    form: "computer",
    hash,
    random,
  };
  const team = await Orbit.open(
    kernel(inviteHost),
    modules,
    {
      workspace: { kind: "team", name: "Studio" },
      person: "alice",
      language: () => "zh",
      environment: { device: "computer" },
      services: [
        ...deviceServices(inviteDevice, { name: "Mac", form: "computer", called: "Alice" }),
        offer(clipboard, { async write(payload) { copied.push(payload.text ?? ""); } }),
      ],
    },
  );
  t.after(() => team.close());
  await team.settled;
  await team.part("identity").start();
  await team.part("guard").start();
  await team.still();

  const expected = (await team.me.call(invite, {})).out.address;
  const teamAgent = team.as({ person: "alice", agent: { id: "helper" } }, "agent");
  const agentOut = (await teamAgent.call(copyInvite, {})).out;
  assert.equal(agentOut.address, expected);
  assert.deepEqual(copied, []);

  const personOut = (await team.me.call(copyInvite, {})).out;
  assert.equal(personOut.address, expected);
  assert.deepEqual(copied, [expected]);
});

test("completePendingFound turns on Git sync, handles unborn Git repo, and becomes first super administrator", { tags: ["guard.found-team", "guard.hand-over-maintainers"] }, async t => {
  const { home, root, git, at } = await lab(t);
  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "add", "origin", bare);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const deskGuard = new DesktopGuard(root, { now: Date.now }, () => repo);

  const local = memoryLocal();
  const hostDev = await createHostDevice(local, async () => {});
  const hostDisk = { ...computer(root, () => {}, { signal: t.signal }), watch: () => () => {} };
  const host: Host = {
    person: { id: "alice", name: "Alice" },
    disk: hostDisk,
    carrier: offline(hostDisk, () => "git").carrier,
    local,
    device: hostDev,
    clock: nodeClock(),
    lacks: null,
    form: "computer",
    hash,
    random,
  };
  const orbit = await Orbit.open(
    kernel(host),
    modules,
    {
      workspace: { kind: "team", name: "Studio" },
      person: "alice",
      language: () => "zh",
      environment: { device: "computer", carrier: "git" },
      services: [
        ...deviceServices(hostDev, { name: "Mac", form: "computer", called: "" }),
        offer(teamOrigin, { mayBegin: deskGuard.mayBegin.bind(deskGuard) }),
        offer(guardGit, deskGuard),
      ],
    },
  );
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await orbit.close(); });
  attachRole(orbit, stop.signal);
  await orbit.settled;
  await orbit.part("identity").start();
  await orbit.part("guard").start();
  await orbit.still();

  assert.equal(orbit.me.setting(gitCarries), false);
  const result = await completePendingFound(orbit, { called: "林夏", folder: "Diary", enableGitSync: true });
  await orbit.still();

  assert.equal(result.gitSyncEnabled, true);
  assert.equal(result.named, true);
  if (!result.began) {
    const st = (await orbit.me.call(teamGuardStatus, {})).out;
    let errText = "";
    try { await orbit.me.call(beginTeam, { folder: "Diary" }, { press: orbit.press() }); }
    catch (e) { errText = String(e); }
    assert.fail(`completePendingFound began=false; canBegin=${st.canBegin}; verified=${st.verified}; err=${errText}`);
  }
  assert.equal(orbit.me.setting(gitCarries), true);
  const status = (await orbit.me.call(teamGuardStatus, {})).out;
  assert.equal(status.verified, true);
  assert.equal(status.administrator, "alice");
  assert.deepEqual(status.maintainers, ["alice"]);
  assert.equal(orbit.me.get(settings, "guard")?.values[privateFolder.id], "Diary");
});

test("offline mid-way leaves Git sync on without crashing, and concurrent founders resolve cleanly via yieldTo", { tags: ["guard.found-team", "guard.hand-over-maintainers"] }, async t => {
  const world = await SigningWorld.withPeople(303, ["alice", "bob", "carol"]);
  const offlineDev = new class extends Device {
    override setup(): Setup {
      const base = super.setup();
      return {
        ...base,
        workspace: { kind: "team", name: "Studio" },
        environment: { device: "computer" },
        services: [...base.services ?? [], offer(teamOrigin, { mayBegin: async () => false })],
      };
    }
  }(world, [stubIdentityModule(world), ...modules.filter(m => ["guard", "access", "document", "lifecycle", "sync"].includes(m.of.id))], "carol", { keys: world.keys("carol") });
  const offlineOrbit = await offlineDev.open(), stopOffline = new AbortController();
  t.after(async () => { stopOffline.abort(); await offlineDev.close(); });
  attachRole(offlineOrbit, stopOffline.signal);
  await world.finish(offlineOrbit.part("identity").start());
  await world.finish(offlineOrbit.part("guard").start());
  await world.finish(offlineOrbit.still());

  const offlineRes = await world.finish(completePendingFound(offlineOrbit, { called: "Carol", folder: "", enableGitSync: true }));
  assert.equal(offlineRes.gitSyncEnabled, true);
  assert.equal(offlineRes.began, false);
  assert.equal(offlineOrbit.me.setting(gitCarries), true);
  assert.equal(offlineOrbit.me.get(maintainerRoster, TEAM_ROSTER_KEY), undefined);

  const hub = new Hub(world);
  const makeFounder = async (person: string) => {
    const dev = new class extends Device {
      override setup(): Setup {
        const base = super.setup();
        return {
          ...base,
          workspace: { kind: "team", name: "Studio" },
          environment: { device: "computer" },
          services: [...base.services ?? [], offer(teamOrigin, { mayBegin: async () => true })],
        };
      }
    }(world, [stubIdentityModule(world), ...modules.filter(m => ["guard", "access", "document", "lifecycle"].includes(m.of.id))], person, { keys: world.keys(person) });
    const orbit = await dev.open(), stop = new AbortController();
    t.after(async () => { stop.abort(); await dev.close(); });
    attachRole(orbit, stop.signal);
    await world.finish(orbit.part("identity").start());
    await world.finish(orbit.part("guard").start());
    await world.finish(orbit.still());
    return { dev, orbit };
  };
  const alice = await makeFounder("alice"), bob = await makeFounder("bob");
  await world.finish(alice.orbit.me.call(beginTeam, { folder: "AliceSecret" }, { press: alice.orbit.press() }));
  await world.finish(bob.orbit.me.call(beginTeam, { folder: "BobSecret" }, { press: bob.orbit.press() }));
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(alice.orbit.still());
  await world.finish(bob.orbit.still());

  const contested = (await world.finish(alice.orbit.me.call(teamGuardStatus, {}))).out;
  assert.equal(contested.administrator, null);
  assert.deepEqual([...(contested.founders ?? [])].sort(), ["alice", "bob"]);

  await world.finish(alice.orbit.me.call(beginTeam, { folder: "", yieldTo: "bob" }, { press: alice.orbit.press() }));
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(bob.orbit.still());

  const resolved = (await world.finish(bob.orbit.me.call(teamGuardStatus, {}))).out;
  assert.equal(resolved.verified, true);
  assert.equal(resolved.administrator, "bob");
  assert.deepEqual(resolved.maintainers, ["bob"]);
  assert.equal(bob.orbit.me.get(settings, "guard")?.values[privateFolder.id], "BobSecret");
});

test("refused foundTeamInGit disposes its Git view without leaking orbit-refs temp directories", { tags: ["guard.found-team"] }, async t => {
  const { home, root, git, write, at } = await lab(t);
  const bare = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", bare);
  await git("remote", "add", "origin", bare);
  await write("Orbit-Ob/team.json", '{"schema":1}\n');

  const expectedObjects = join(await realpath(root), ".git", "objects");
  const countOwnedViews = async () => {
    const entries = await readdir(tmpdir());
    let owned = 0;
    for (const name of entries) {
      if (!name.startsWith("orbit-refs-")) continue;
      const target = await readlink(join(tmpdir(), name, "objects")).catch(() => null);
      if (target === expectedObjects) owned++;
    }
    return owned;
  };

  assert.equal(await countOwnedViews(), 0);
  assert.equal(
    await foundTeamInGit({ root, configDir: ".obsidian", syncOn: () => false }, { name: "T", called: "A", folder: "" }, t.signal),
    "already-team",
  );
  assert.equal(await countOwnedViews(), 0);
});

test("a failed ticket save before the marker lets team data be watched again", { tags: ["guard.found-team"] }, async () => {
  let watching = true, active = false;
  await assert.rejects(duringFounding(on => { active = on; watching = !on; }, async () => { throw new Error("disk full"); }), /disk full/);
  assert.equal(watching, true);
  assert.equal(active, false);
  await duringFounding(on => { active = on; }, async () => {});
  assert.equal(active, true);
});
