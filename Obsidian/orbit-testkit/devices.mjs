import assert from "node:assert/strict";
import nodeFs from "node:fs";
import nodePath from "node:path";

import { createClock } from "./clock.mjs";
import { openFolderDisk } from "./disk.mjs";
import { createNames } from "./gate.mjs";
import { createGitLab, createGitRunner } from "./git.mjs";
import loader from "./loader.cjs";
import { printsAs } from "./print.mjs";
import { createRandom, defaultSeed, SEED_VARIABLE } from "./random.mjs";

export const ENGINE_SETTINGS = Object.freeze({ fetchMs: 10_000, auditDelayMs: 0 });
export const SETTLE_ROUNDS = 8;
export const STALE_LOCK_MS = 11 * 60_000;
const CYCLE_LIMIT_MS = 30 * 60_000;
const NOTE_COUNT = 4;
const OWN_INDEX = /\/orbit-sync-index-[^/]+$/;
const UNFINISHED = new Set(["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]);
const WORDS = Object.freeze(["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "计划", "会议", "记录"]);

const linesOf = text => (text ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);

function createLedger() {
  const lines = new Map();
  return {
    lines,
    note(by, path, before, after) {
      const [old, fresh] = [new Set(linesOf(before)), new Set(linesOf(after))];
      for (const line of fresh) if (!old.has(line)) lines.set(line, { by, path, removedBy: null });
      for (const line of old) if (!fresh.has(line) && lines.has(line)) lines.get(line).removedBy = by;
    },
    kept: () => [...lines].filter(([, entry]) => !entry.removedBy).map(([line, entry]) => ({ line, ...entry })),
  };
}

function createDevice({ spec, lab, clock, names, random, ledger, settings, hooks, land }) {
  const { name, login = name, offsetMs = 0 } = typeof spec === "string" ? { name: spec } : spec;
  const folder = lab.clone(login, name);
  const disk = openFolderDisk(folder, { home: lab.root, clock, now: () => clock.now() + offsetMs, owner: name, names });
  let time = null;
  let runner = null;
  let engine = null;

  const boot = () => {
    time = clock.device({ offsetMs, random: random.next });
    runner = createGitRunner(disk.gate, { cwd: folder, env: lab.env, now: time.now });
    const sandbox = loader.createSandbox({}, { builtins: { fs: disk.fs }, globals: time.globals() });
    const { SyncEngine } = sandbox.source("orbit-sync/src/engine.js");
    const { createGit } = sandbox.source("orbit-sync/src/git.js");
    const git = createGit({ execFile: runner.execFile, cwd: folder, binary: "git", env: lab.env, clock: time, ...(land ? { land: work => land(device, work) } : {}) });
    engine = new SyncEngine({ git, fs: disk.fs.promises, root: folder, clock: time, settings: { ...ENGINE_SETTINGS, ...settings }, hooks: typeof hooks === "function" ? hooks(device) : { ...hooks } });
  };

  const change = (path, after, act) => {
    const before = disk.text(path);
    act();
    ledger.note(name, path, before, after);
    engine.touch(path);
  };
  const device = {
    name,
    login,
    folder,
    disk,
    gate: disk.gate,
    faults: disk.faults,
    get engine() { return engine; },
    get time() { return time; },
    text: disk.text,
    paths: () => disk.paths().filter(path => !path.startsWith(".git/")),
    write: (path, text) => change(path, text, () => disk.outside.write(path, text)),
    edit: (path, edit) => device.write(path, edit(disk.text(path) ?? "")),
    remove: path => change(path, "", () => disk.outside.remove(path)),
    rename(from, to) {
      disk.outside.mkdir(to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "");
      disk.outside.rename(from, to);
      engine.touch(from);
      engine.touch(to);
    },
    git: (...args) => lab.git(folder, ...args),
    head() {
      try {
        return nodeFs.readFileSync(nodePath.join(folder, ".git", "refs", "heads", lab.branch), "utf8").trim();
      } catch {
        return lab.head(folder);
      }
    },
    status: () => engine.status(),
    async sync(reason = "manual") {
      await clock.until(engine.cycle(reason), { maxMs: CYCLE_LIMIT_MS });
      return engine.status();
    },
    start: () => { void engine.start(); },
    stop: () => engine.stop(),
    end() {
      disk.end();
      time.stop();
      runner.stopAll();
    },
    restart() {
      device.end();
      disk.restart();
      boot();
      return device;
    },
    running: () => runner.running(),
    async clearStaleLock() {
      if (!lab.locks().some(lock => lock.startsWith(`${name}/`) && !lock.includes("/orbit-sync.") && !OWN_INDEX.test(lock))) return false;
      await clock.advance(STALE_LOCK_MS);
      await device.sync();
      assert.equal(engine.status().staleLock, true, `${name} does not offer to remove the lock that a killed Git command left`);
      return clock.until(engine.removeStaleLock());
    },
  };
  boot();
  return printsAs(device, () => `device ${name} (${engine.status().state})`);
}

function randomEdit(device, random, serial) {
  const notes = device.paths().filter(path => path.startsWith("notes/"));
  const line = () => `${device.name} ${serial()} ${random.pick(WORDS)} ${random.pick(WORDS)}`;
  const path = notes.length < NOTE_COUNT || !notes.length ? `notes/note-${random.int(1, NOTE_COUNT)}.md` : random.pick(notes);
  const lines = linesOf(device.text(path));
  const kind = lines.length < 3 ? "add" : random.weighted([[5, "add"], [3, "change"], [1, "drop"]]);
  const at = random.int(0, Math.max(0, lines.length - 1));
  if (kind === "add") lines.splice(random.int(0, lines.length), 0, line());
  else if (kind === "change") lines[at] = line();
  else lines.splice(at, 1);
  device.write(path, `${lines.join("\n")}\n`);
  return `${device.name} ${kind}s a line in ${path}`;
}

export async function createTeam(t, { devices = ["maint", "bob", "carol"], files, clock = createClock(), seed = defaultSeed(), settings = {}, hooks = {}, land = null, names = createNames() } = {}) {
  const lab = createGitLab(null, files ? { files } : {});
  const members = [];
  const dispose = () => {
    for (const device of members) device.end();
    lab.dispose();
  };
  t?.after?.(dispose);
  const random = createRandom(seed);
  const ledger = createLedger();
  let count = 0;
  const serial = () => { count += 1; return String(count).padStart(4, "0"); };
  for (const spec of devices) members.push(createDevice({ spec, lab, clock, names, random, ledger, settings, hooks, land }));
  const byName = new Map(members.map(device => [device.name, device]));

  const team = {
    lab,
    clock,
    random,
    ledger,
    devices: members,
    device(name) {
      if (!byName.has(name)) throw new Error(`No device is called ${name}; there are ${[...byName.keys()].join(", ")}`);
      return byName.get(name);
    },
    async run(order, reason = "manual") {
      for (const name of order) await team.device(name).sync(reason);
    },
    async settle({ rounds = SETTLE_ROUNDS } = {}) {
      const agree = () => {
        const tip = lab.tip();
        return members.every(device => device.head() === tip && device.status().state === "synced") && members.every(device => !device.git("status", "--porcelain").trim());
      };
      for (let round = 0; round <= rounds; round += 1) {
        if (agree()) return round;
        if (round < rounds) for (const device of members) await device.sync("manual");
      }
      const lines = members.map(device => `  ${device.name}: ${JSON.stringify({ state: device.status().state, message: device.status().message, detail: device.status().detail, head: device.head().slice(0, 8) })}\n    ${device.git("status", "--porcelain").trim().split("\n").join("\n    ")}`);
      throw new assert.AssertionError({ message: `The devices do not agree after ${rounds} rounds; the team's version is ${lab.tip().slice(0, 8)}\n${lines.join("\n")}`, operator: "settle" });
    },
    async random({ seed: walkSeed = seed, steps = 30, edits = true, act = null } = {}) {
      const walk = createRandom(walkSeed);
      const story = [];
      try {
        for (let step = 0; step < steps; step += 1) {
          const device = walk.pick(members);
          if (act && walk.bool(0.2)) story.push(await act(device, walk));
          else if (edits && walk.bool(0.6)) story.push(randomEdit(device, walk, serial));
          else {
            const { state } = await device.sync(walk.pick(["manual", "timer", "change"]));
            story.push(`${device.name} syncs: ${state}`);
          }
          await clock.advance(walk.int(0, 20) * 1000);
        }
        await team.settle();
        team.nothingLost();
        team.noLocks();
        team.noTemporaryIndexes();
      } catch (error) {
        const telling = story.map((line, index) => `  ${index + 1}. ${line}`).join("\n");
        throw Object.assign(new assert.AssertionError({ message: `Random work of the team fails (${SEED_VARIABLE}=${walkSeed}, ${steps} steps): ${error.message}\nThe story:\n${telling}`, operator: "random" }), { cause: error });
      }
      return story;
    },
    async converged() {
      const rounds = await team.settle();
      const [first, ...others] = members;
      const treeOf = device => Object.fromEntries(device.paths().map(path => [path, device.text(path)]));
      const tree = treeOf(first);
      for (const device of others) assert.deepEqual(treeOf(device), tree, `${device.name} holds other files than ${first.name}`);
      for (const device of members) assert.equal(device.status().state, "synced", `${device.name}: ${device.status().message} ${device.status().detail}`);
      return rounds;
    },
    nothingLost() {
      const everything = [];
      for (const device of members) {
        for (const path of device.paths()) everything.push(device.text(path));
        for (const path of device.disk.exists(".git/orbit-sync") ? device.disk.paths(".git/orbit-sync") : []) everything.push(device.text(path));
      }
      const all = everything.join("\n");
      const lost = ledger.kept().filter(({ line }) => !all.includes(line)).map(({ line, by, path }) => `${by} wrote ${JSON.stringify(line)} in ${path}`);
      assert.deepEqual(lost, [], "Lines that nobody removed are in no file, no conflict record and no kept copy of any device");
    },
    noLocks() {
      assert.deepEqual(lab.locks().filter(lock => !OWN_INDEX.test(lock)), [], "A Git lock was left");
      for (const device of members) {
        assert.equal(device.running(), 0, `A Git command of ${device.name} is still running`);
        assert.equal(device.engine.busy(), false, `The engine of ${device.name} still holds its own lock`);
        const left = nodeFs.readdirSync(nodePath.join(device.folder, ".git")).filter(name => UNFINISHED.has(name));
        assert.deepEqual(left, [], `${device.name} left an unfinished step behind`);
      }
    },
    noTemporaryIndexes() {
      for (const device of members) {
        const left = nodeFs.readdirSync(nodePath.join(device.folder, ".git")).filter(name => name.startsWith("orbit-sync-index-"));
        assert.deepEqual(left, [], `${device.name} left a temporary index behind`);
      }
    },
    unchanged(path, text) {
      assert.equal(lab.remoteText(path), text, `${path} changed in the team's repository`);
      for (const device of members) assert.equal(device.text(path), text, `${path} changed on ${device.name}`);
    },
    dispose,
  };
  return printsAs(team, () => `team of ${members.map(device => device.name).join(", ")}`);
}
