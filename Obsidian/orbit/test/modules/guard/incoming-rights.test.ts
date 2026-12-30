import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  approveIncoming, enforceRules, listCrossings, protectPlace, updateRule,
} from "../../../src/contracts/access.ts";
import {
  guardReasons, keptVersions, listKept, privateFolder, type KeptVersions, type Version,
} from "../../../src/contracts/guard.ts";
import { guardGit, type GitMaintainerSnapshot } from "../../../src/contracts/guard-team.ts";
import { devices, trustDevice } from "../../../src/contracts/identity.ts";
import {
  gitCarries, syncChoose, syncCompareHeld, syncHeld, syncStatus, transport,
} from "../../../src/contracts/sync.ts";
import {
  files, offer, Orbit, Refusal, updateSettings,
  type FileInfo, type Files, type Module, type Of, type Operation, type Options,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { said } from "../../../src/modules/sync/said.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { GitCarrier } from "../../../src/platform/desktop/git-carrier/index.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { deviceServices, kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { forRecords } from "../../../src/platform/host/records.ts";
import { merge } from "../../../src/shared/merge/index.ts";
import { lab } from "../../platform/desktop/git/lab.ts";
import { clock } from "../../platform/desktop/git-carrier/two.ts";
import { memoryProfile } from "../../platform/host/profile.ts";

const SELECTED = new Set(["identity", "document", "docmodel", "access", "guard", "sync"]);
const TEAM_MODULES: readonly Module[] = modules.filter(one => SELECTED.has(one.of.id));

interface DiskFiles {
  readonly service: Files;
  refresh(): Promise<void>;
}

function createDiskFiles(root: string): DiskFiles {
  const index = new Map<string, FileInfo>();
  async function scan(rel = ""): Promise<void> {
    const dir = rel ? join(root, rel) : root;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const path = rel ? rel + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        index.set(path, { path, folder: true, bytes: 0, changed: 0 });
        await scan(path);
      } else if (entry.isFile()) {
        const info = await stat(join(root, path)).catch(() => null);
        if (info) index.set(path, { path, folder: false, bytes: info.size, changed: Math.floor(info.mtimeMs) });
      }
    }
  }
  const service: Files = {
    get: path => index.get(path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "")),
    all: () => index.values(),
    get notes() { return [...index.values()].filter(one => !one.folder && /\.md$/i.test(one.path)).length; },
    read: path => readFile(join(root, path), "utf8"),
    bytes: async path => new Uint8Array(await readFile(join(root, path))),
    async write(path, seen, text) {
      const full = join(root, path);
      const before = await readFile(full, "utf8").catch(() => null);
      if (before !== seen) return false;
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, text, "utf8");
      await refresh();
      return true;
    },
    async move(from, to) {
      const fullTo = join(root, to);
      await mkdir(dirname(fullTo), { recursive: true });
      await rename(join(root, from), fullTo);
      await refresh();
      return true;
    },
    async trash(path) {
      await rm(join(root, path), { force: true });
      await refresh();
    },
  };
  async function refresh(): Promise<void> {
    index.clear();
    await scan();
  }
  return { service, refresh };
}

function createMemoryKeptVersions(now: () => number): KeptVersions {
  const entries: { info: Version; bytes: Uint8Array }[] = [];
  let seq = 0;
  return {
    async keep(path, previous, reason) {
      const bytes = new Uint8Array(previous);
      const id = `${now()}-${++seq}`;
      entries.unshift({
        info: { id, path, bytes: bytes.byteLength, at: new Date(now()).toISOString(), reason },
        bytes,
      });
      return id;
    },
    async list(offset) {
      const used = entries.reduce((sum, item) => sum + item.info.bytes, 0);
      return {
        versions: entries.slice(offset, offset + 100).map(item => item.info),
        count: entries.length,
        used,
        limit: 512 * 1024 * 1024,
      };
    },
    async show(id, offset) {
      const found = entries.find(item => item.info.id === id);
      if (!found) throw new Refusal("missing", { en: "Missing version.", zh: "找不到保留版本。" });
      const slice = found.bytes.subarray(offset, offset + 49152);
      const text = new TextDecoder().decode(slice);
      return {
        info: found.info,
        offset,
        base64: Buffer.from(slice).toString("base64"),
        text: text.includes("\0") ? null : text,
      };
    },
    async restore(id) {
      const found = entries.find(item => item.info.id === id);
      if (!found) throw new Refusal("missing", { en: "Missing version.", zh: "找不到保留版本。" });
      return found.info;
    },
  };
}

interface Seat {
  readonly name: string;
  readonly person: string;
  readonly root: string;
  readonly key: string;
  readonly orbit: Orbit;
  readonly carrier: GitCarrier;
  readonly diskFiles: DiskFiles;
  write(path: string, text: string): Promise<void>;
  read(path: string): Promise<string | null>;
  remove(path: string): Promise<void>;
  sync(): Promise<void>;
  onNextBuild(work: () => Promise<void>): void;
  /** What the signed commits prove from the next start on, in place of what the unsigned ones of this kit do. */
  prove(roster: GitMaintainerSnapshot): void;
  /** Starts again on the same disk. What is named in `late`, a module or the `roster` read from Git, is there only once its promise is kept. */
  restart(late?: Readonly<Record<string, Promise<void>>>, opened?: (orbit: Orbit) => void): Promise<void>;
  press<I, O>(operation: Operation<I, O, never>, input: NoInfer<I>, options?: Options): Promise<O>;
  git(...args: string[]): Promise<string>;
  close(): Promise<void>;
}

async function openTeamWorld(
  t: TestContext,
  initial: Readonly<Record<string, string>>,
  options: { readonly solo?: boolean; readonly maintainers?: readonly string[] } = {},
) {
  const seats: Seat[] = [];
  t.after(async () => {
    await Promise.all(seats.map(seat => seat.close()));
  });

  const { home, at } = await lab(t);
  const server = join(home, "server.git");
  const seed = join(home, "seed");
  await at(home, "init", "-q", "--bare", "-b", "main", server);
  await at(home, "init", "-q", "-b", "main", seed);
  await at(seed, "remote", "add", "origin", server);

  const seedFiles: Record<string, string> = { ...initial };
  if (!options.solo) {
    seedFiles["Tools/obsidian/sync.json"] = JSON.stringify({
      schema: 1,
      maintainers: [...(options.maintainers ?? ["alice"])],
    });
  }
  for (const [path, text] of Object.entries(seedFiles)) {
    await mkdir(dirname(join(seed, path)), { recursive: true });
    await writeFile(join(seed, path), text, "utf8");
  }
  await at(seed, "add", "-A");
  await at(seed, "commit", "-qm", "seed", "--author", "Alice <1+alice@users.noreply.github.com>");
  await at(seed, "push", "-q", "-u", "origin", "main");

  async function addSeat(name: string, person: string): Promise<Seat> {
    const root = join(home, name);
    const deviceDir = join(home, name + "-device");
    const road = join(home, name + "-road");
    await symlink(server, road);
    await at(home, "clone", "-q", road, root);
    const login = person.startsWith("gh-") ? person.slice(3) : person;
    for (const [key, value] of [
      ["user.name", name],
      ["user.email", `1+${login}@users.noreply.github.com`],
      ["commit.gpgSign", "false"],
      ["core.hooksPath", ".git/hooks"],
    ]) await at(root, "config", key!, value!);
    await mkdir(deviceDir, { recursive: true });

    const local = memoryProfile()(name);
    const time = clock();
    const dev = await device(local);
    const storage = computer(root);
    let notifyLog: ((path?: string) => void) | undefined;
    const disk: Host["disk"] = {
      ...storage,
      watch(changed, signal) {
        if (signal.aborted) return;
        notifyLog = changed;
        signal.addEventListener("abort", () => { if (notifyLog === changed) notifyLog = undefined; }, { once: true });
      },
    };
    let beforePush: (() => Promise<void>) | undefined;
    const newCarrier = () => new GitCarrier({
      passed(step) {
        if (step !== "built") return;
        const work = beforePush;
        beforePush = undefined;
        return work?.();
      },
      root,
      configDir: ".obsidian",
      deviceDir: async () => deviceDir,
      clock: time,
    });
    const diskFiles = createDiskFiles(root);
    await diskFiles.refresh();
    const kept = createMemoryKeptVersions(() => time.now());
    const textOf = (bytes: Uint8Array) => Buffer.from(bytes).toString();
    const hostWith = (carrier: GitCarrier): Host => ({
      local,
      disk,
      device: dev,
      person: { id: person, name },
      clock: time,
      carrier: forRecords(carrier),
      leaving: (prepare, signal) => carrier.leaving(prepare, signal),
      privacy: { sharedSync: true, tell() {} },
      lacks: null,
      form: "computer",
      hash,
      random,
    });

    const workspace = options.solo
      ? { kind: "solo" as const, name: "Solo" }
      : { kind: "team" as const, name: "Team" };

    const firstOrbit = await Orbit.open(kernel(hostWith(newCarrier())), TEAM_MODULES, {
      workspace,
      person,
      language: () => "en",
      environment: { device: "computer", carrier: "git" },
      services: [
        ...deviceServices(dev, { name, form: "computer", called: name }),
        offer(files, diskFiles.service),
        offer(keptVersions, kept),
      ],
    });
    await firstOrbit.settled;
    await firstOrbit.me.call(updateSettings, { set: { [gitCarries.id]: true }, for: "device" }, { press: firstOrbit.press() });
    await firstOrbit.still();
    await firstOrbit.store.log.settle();
    await firstOrbit.close();

    let proven: GitMaintainerSnapshot | undefined;
    async function begin(late: Readonly<Record<string, Promise<void>>> = {}, opened?: (orbit: Orbit) => void) {
      const life = new AbortController();
      const carrier = newCarrier(), { team } = carrier;
      const replay = team.replayMaintainers.bind(team);
      team.replayMaintainers = async signal => { await late["roster"]; return proven ?? replay(signal); };
      const carrierRun = carrier.start({
        brought(list) {
          void diskFiles.refresh();
          for (const { path } of list) {
            if (path.startsWith("Orbit-Ob/")) notifyLog?.(path.slice("Orbit-Ob/".length));
          }
        },
        async join(batch, _, turn) {
          return Promise.all(batch.map(async ({ path, base, ours, theirs }) => {
            if (ours.bytes && theirs.bytes) {
              const combined = merge(path.endsWith(".canvas") ? "canvas" : "note", {
                base: base && textOf(base),
                ours: textOf(ours.bytes),
                theirs: textOf(theirs.bytes),
              });
              if (!combined.clashes.length) {
                const bytes = Buffer.from(combined.text);
                if (await turn?.land(path, bytes)) return { path, bytes, records: [] };
              }
            }
            return { path, hold: "clash" as const };
          }));
        },
        proven() {},
        state() {},
      }, life.signal);

      const orbit = await Orbit.open(kernel(hostWith(carrier)), TEAM_MODULES.map(one => ({ ...one, load: async () => { await late[one.of.id]; return one.load(); } })), {
        workspace,
        person,
        language: () => "en",
        environment: { device: "computer", carrier: "git" },
        services: [
          ...deviceServices(dev, { name, form: "computer", called: name }),
          offer(files, diskFiles.service),
          offer(keptVersions, kept),
          offer(transport, carrier),
          ...(!options.solo ? [offer(guardGit, team)] : []),
        ],
      });
      opened?.(orbit);
      await orbit.settled;
      const stopRole = attachRole(orbit, life.signal);
      for (const id of ["identity", "sync", "guard", "document", "access"]) if (!late[id]) await orbit.part(id).start();
      await orbit.still();
      return { orbit, carrier, async close() {
        stopRole();
        await orbit.close();
        life.abort();
        await carrierRun;
      } };
    }

    let live = await begin(), closed = false;
    const seat: Seat = {
      name,
      person,
      root,
      key: dev.key!,
      get orbit() { return live.orbit; },
      get carrier() { return live.carrier; },
      diskFiles,
      async write(path, text) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), text, "utf8");
        await diskFiles.refresh();
        live.carrier.touched(path);
      },
      read: path => readFile(join(root, path), "utf8").catch(() => null),
      async remove(path) {
        await rm(join(root, path), { force: true });
        await diskFiles.refresh();
        live.carrier.touched(path, { deleted: true });
      },
      onNextBuild(work) { beforePush = work; },
      prove(roster) { proven = roster; },
      async restart(late, opened) {
        await live.close();
        await diskFiles.refresh();
        live = await begin(late, opened);
      },
      async sync() {
        const { orbit, carrier } = live;
        await orbit.still();
        await orbit.store.log.settle();
        await carrier.now(AbortSignal.timeout(15_000));
        await diskFiles.refresh();
        notifyLog?.();
        await orbit.still();
      },
      async press(operation, input, opts = {}) {
        const { orbit } = live;
        const res = await orbit.me.call(operation, input, { press: orbit.press(), ...opts });
        await orbit.still();
        await orbit.store.log.settle();
        return res.out;
      },
      git: (...args) => at(root, ...args),
      async close() {
        if (closed) return;
        closed = true;
        await live.close();
      },
    };
    seats.push(seat);
    return seat;
  }

  async function rawPush(
    authorName: string,
    authorEmail: string,
    mutate: (workDir: string, runGit: (...args: string[]) => Promise<string>) => Promise<void>,
  ): Promise<string> {
    const tmp = join(home, "raw-" + random(8));
    await at(home, "clone", "-q", server, tmp);
    for (const [key, value] of [
      ["user.name", authorName],
      ["user.email", authorEmail],
      ["commit.gpgSign", "false"],
    ]) await at(tmp, "config", key!, value!);
    await mutate(tmp, (...args) => at(tmp, ...args));
    await at(tmp, "add", "-A");
    await at(tmp, "commit", "-qm", "external edit", "--author", `${authorName} <${authorEmail}>`);
    await at(tmp, "push", "-q", "origin", "main");
    return at(tmp, "rev-parse", "HEAD");
  }

  const there = (path: string) => at(home, "--git-dir", server, "show", "main:" + path).catch(() => null);

  async function waitRole(seat: Seat, role: "maintainer"): Promise<void> {
    const end = Date.now() + 10_000;
    while (seat.orbit.me.role() !== role && Date.now() < end) {
      await seat.orbit.still();
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(seat.orbit.me.role(), role);
  }

  async function connectAndTrust(members: readonly Seat[]): Promise<void> {
    const founder = members[0];
    if (founder) {
      for (const seat of members.slice(1)) {
        await seat.press(trustDevice, { key: founder.key, person: founder.person });
        await seat.sync();
      }
    }
    for (const seat of members) await seat.sync();
    for (const seat of members) await seat.sync();
    for (const seat of members) {
      for (const peer of members) {
        if (peer === seat || (seat !== founder && peer === founder)) continue;
        await seat.press(trustDevice, { key: peer.key, person: peer.person });
      }
      await seat.sync();
    }
    for (const seat of members) await seat.sync();
  }

  async function warmFolders(seat: Seat, ...folders: readonly string[]): Promise<void> {
    await seat.sync();
    for (const folder of folders) await seat.carrier.ignored(folder + "/-");
  }

  return { addSeat, rawPush, there, connectAndTrust, waitRole, warmFolders };
}

async function setupTeam(
  t: TestContext,
  initial: Readonly<Record<string, string>>,
  options: { readonly enforce?: boolean } = {},
) {
  const world = await openTeamWorld(t, initial, { maintainers: ["alice"] });
  const alice = await world.addSeat("Alice", "alice");
  await world.waitRole(alice, "maintainer");
  await alice.press(updateSettings, {
    for: "team",
    set: {
      [privateFolder.id]: "",
      [enforceRules.id]: options.enforce ?? true,
    },
  });
  await alice.sync();
  const bob = await world.addSeat("Bob", "bob");
  const carol = await world.addSeat("Carol", "carol");
  await world.connectAndTrust([alice, bob, carol]);
  return { world, alice, bob, carol };
}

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
const kept = "Text of this device\n";

/** The text of this device stays, and the Sync page says why the version from elsewhere waits. */
async function assertWaits(seat: Seat, path: string, why: "incoming-rights" | "rights-unread") {
  assert.equal(await seat.read(path), kept);
  const row = (await seat.press(syncHeld, {})).files.find(one => one.path === path);
  assert.deepEqual([row?.why, row?.says], [why, guardReasons[why]]);
}

test("a change that no commit on the main line explains waits, also after a restart", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const older = "Finance/Budget.md", newer = "Finance/Plan.md";
  const { world, alice } = await setupTeam(t, { [older]: "First draft\n" });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  const fork = (await alice.git("ls-remote", "origin", "refs/heads/main")).split("\t")[0]!;
  await alice.write(older, kept);
  await alice.write(newer, kept);
  await alice.sync();
  assert.equal(await world.there(newer), kept.trim());

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (dir, runGit) => {
    await runGit("branch", "-m", "main", "theirs");
    await runGit("checkout", "-q", "-b", "main", fork);
    await writeFile(join(dir, "Side.md"), "Written beside it\n", "utf8");
    await runGit("add", "-A");
    await runGit("commit", "-qm", "side");
    await runGit("merge", "-q", "--no-ff", "--no-commit", "theirs");
    await runGit("checkout", "-q", fork, "--", older);
    await runGit("rm", "-qf", newer);
  });
  assert.equal(await world.there(newer), null);
  await alice.sync();
  for (const path of [older, newer]) await assertWaits(alice, path, "rights-unread");
  await alice.restart();
  await alice.sync();
  for (const path of [older, newer]) await assertWaits(alice, path, "rights-unread");
});

for (const [state, spoil] of [
  ["missing", (file: string) => rm(file)],
  ["too large to read", async (file: string) => writeFile(file, await readFile(file, "utf8") + " ".repeat(5_000_000) + "\n")],
  ["not text", (file: string) => writeFile(file, Uint8Array.of(0xff, 0xfe, 0xff))],
] as const) test("an arriving edit waits while the record of the rules at its commit is " + state, {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Finance/Budget.md";
  const { world, alice } = await setupTeam(t, { [path]: kept });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  const intact = (await alice.git("ls-remote", "origin", "refs/heads/main")).split("\t")[0]!;
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    for (const file of await readdir(join(dir, "Orbit-Ob/log"), { recursive: true }))
      if (file.endsWith(".jsonl") && (state === "missing" || (await readFile(join(dir, "Orbit-Ob/log", file), "utf8")).includes('"in":"access.places"')))
        await spoil(join(dir, "Orbit-Ob/log", file));
  });
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, path), "Arrived\n", "utf8");
  });
  await alice.sync();
  await assertWaits(alice, path, "incoming-rights");
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (_dir, runGit) => {
    await runGit("checkout", "-q", intact, "--", "Orbit-Ob/log");
  });
  await alice.sync();
  await assertWaits(alice, path, "incoming-rights");
  await alice.restart();
  await alice.sync();
  await assertWaits(alice, path, "rights-unread");
});

for (const timing of ["in the same push", "in an earlier push", "before a restart"] as const)
  test("incoming edits respect the available rules when a damaged log arrived " + timing, {
    tags: ["access.enforce", "sync.skipped-files"],
  }, async t => {
    const budget = "Finance/Budget.md", plan = "Plans/Next.md", open = "Open/Note.md";
    const { world, alice } = await setupTeam(t, { [budget]: kept, [plan]: kept, [open]: kept });
    await world.warmFolders(alice, "Finance", "Plans");
    for (const path of ["Plans", "Finance"]) {
      await alice.press(updateRule, { path, owners: { add: ["alice"] }, edits: "owners" });
      await alice.sync();
    }

    const together = timing === "in the same push";
    const writeEdits = async (dir: string) => {
      for (const path of [budget, plan, open]) await writeFile(join(dir, path), "Arrived\n");
    };
    let damaged = "";
    await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
      const logs = join(dir, "Orbit-Ob/log");
      for (const name of await readdir(logs, { recursive: true })) {
        if (!name.endsWith(".jsonl")) continue;
        const file = join(logs, name), text = await readFile(file, "utf8");
        if (!text.includes('"in":"access.places"') || !text.includes('"Finance"')) continue;
        damaged = join("Orbit-Ob/log", name);
        await writeFile(file, "{\n");
        if (together) await writeFile(file + ".conflict.jsonl", "Conflict copy\n");
      }
      assert.ok(damaged);
      if (together) await writeEdits(dir);
    });
    const seat = together ? alice : await world.addSeat("Tablet", "dana");
    if (!together) {
      assert.equal(await seat.read(damaged), "{\n");
      await seat.press(trustDevice, { key: alice.key, person: alice.person });
      await seat.sync();
      if (timing === "before a restart") await seat.restart();
      await world.rawPush("Bob", "2+bob@users.noreply.github.com", writeEdits);
    }
    await seat.sync();

    await assertWaits(seat, plan, "incoming-rights");
    await assertWaits(seat, budget, together ? "incoming-rights" : "rights-unread");
    if (together) assert.equal(await seat.read(open), "Arrived\n");
    else await assertWaits(seat, open, "rights-unread");
  });

test("an arriving edit is judged by the rules that a former maintainer switched on, though his part can't be proven any more", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Finance/Budget.md", open = "Open/Note.md";
  const world = await openTeamWorld(t, { [path]: kept, [open]: "Before\n" }, { maintainers: ["alice", "carol"] });
  const alice = await world.addSeat("Alice", "alice");
  await world.waitRole(alice, "maintainer");
  await alice.press(updateSettings, { for: "team", set: { [privateFolder.id]: "", [enforceRules.id]: true } });
  await alice.sync();
  const carol = await world.addSeat("Carol", "carol"), dana = await world.addSeat("Dana", "dana");
  await world.connectAndTrust([alice, carol, dana]);
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  await carol.sync();
  await dana.sync();
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, path), "Arrived\n", "utf8");
    await writeFile(join(dir, open), "After\n", "utf8");
  });
  const left = await world.rawPush("Carol", "1+carol@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Handover.md"), "Alice hands over to Carol\n", "utf8");
  });
  const roster = { verified: true, genesis: null, maintainers: ["carol"], diverged: false, terms: [{ commit: left, roles: { alice: true } }] };
  await carol.sync();
  carol.prove(roster);
  await carol.restart();
  await world.waitRole(carol, "maintainer");
  await carol.press(updateSettings, { for: "team", set: { [enforceRules.id]: true } });
  await carol.sync();
  await dana.sync();
  await assertWaits(dana, path, "incoming-rights");
  dana.prove(roster);
  await dana.restart();
  await dana.sync();
  assert.equal(dana.orbit.me.setting(enforceRules), true);
  await assertWaits(dana, path, "incoming-rights");
  assert.equal(await dana.read(open), "After\n");
});

test("an edit from before the team kept any record doesn't wait, though it arrives after the rules", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Finance/Budget.md";
  const { world, alice } = await setupTeam(t, { [path]: "Before\n" });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  const first = (await alice.git("rev-list", "--max-parents=0", "HEAD")).trim();
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (dir, runGit) => {
    await runGit("branch", "-m", "main", "theirs");
    await runGit("checkout", "-q", "-b", "main", first);
    await writeFile(join(dir, path), "After\n", "utf8");
    await runGit("commit", "-qam", "early edit");
    await runGit("merge", "-q", "--no-ff", "--no-commit", "theirs");
  });
  await alice.sync();
  assert.equal(await alice.read(path), "After\n");
});
