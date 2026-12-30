import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { enforceRules } from "../../../src/contracts/access.ts";
import { guardReasons, keptVersions, privateFolder, type KeptVersions, type Version } from "../../../src/contracts/guard.ts";
import { guardGit, type GitMaintainerSnapshot } from "../../../src/contracts/guard-team.ts";
import { trustDevice } from "../../../src/contracts/identity.ts";
import { gitCarries, syncHeld, transport } from "../../../src/contracts/sync.ts";
import {
  files, offer, Orbit, Refusal, updateSettings, type FileInfo, type Files, type Module, type Operation, type Options,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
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

export interface Seat {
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

export async function openTeamWorld(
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

export async function setupTeam(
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

export const kept = "Text of this device\n";

/** The text of this device stays, and the Sync page says why the version from elsewhere waits. */
export async function assertWaits(seat: Seat, path: string, why: "incoming-rights" | "rights-unread") {
  assert.equal(await seat.read(path), kept);
  const row = (await seat.press(syncHeld, {})).files.find(one => one.path === path);
  assert.deepEqual([row?.why, row?.says], [why, guardReasons[why]]);
}
