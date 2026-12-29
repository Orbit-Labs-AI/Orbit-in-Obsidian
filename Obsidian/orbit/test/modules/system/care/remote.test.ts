import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as tick } from "node:timers/promises";
import { privateFolder } from "../../../../src/contracts/guard.ts";
import { careContract, cleanShared, inspectShared } from "../../../../src/contracts/system-care.ts";
import { diagnostic, systemModule } from "../../../../src/contracts/system.ts";
import { transport } from "../../../../src/contracts/sync.ts";
import { oldVersion, setDevice, start, transferHost } from "../../../../src/contracts/transfer.ts";
import { contract, implement, offer, updateSettings } from "../../../../src/kernel/index.ts";
import { modules } from "../../../../src/modules/index.ts";
import { careHandlers } from "../../../../src/modules/system/care/index.ts";
import { sharedCare } from "../../../../src/platform/services/system-care.ts";
import { shared } from "../../../platform/desktop/git-carrier/two.ts";
import { Device, World } from "../../../kit/world/world.ts";

const silentId = "d42c1267-349d-42af-8bea-afb079f95f63";
const returningId = "11111111-2222-4333-8444-555555555555";
const root = "Collaboration/state/";
const bobSilentMarker = root + "devices/bob--" + silentId + ".json";
const adaIndex = root + "index/ada.json";
const bobIndex = root + "index/bob.json";

const care = contract({ id: "system", name: systemModule.name, signals: [diagnostic], ...careContract });

async function settleReal<T>(world: World, work: PromiseLike<T>): Promise<T> {
  let done = false;
  void Promise.resolve(work).then(() => { done = true; }, () => { done = true; });
  for (let step = 0; !done && step < 1_000; step++) {
    await world.run(world.now + 20);
    if (!done) await tick(20);
  }
  ok(done, "carrier did not settle");
  return work;
}

async function setupRealGitTeam(t: TestContext) {
  const now = Date.now();
  const past = now - 190 * 86_400_000;
  const seen = new Date(past).toISOString();
  const membersJson = JSON.stringify({ schema: 1, members: [{ id: "ada" }, { id: "bob" }] });
  const storeJson = JSON.stringify({ schema: 1, layout: 2, store: "orbit-collab" });
  const silentMarkerJson = JSON.stringify({ schema: 1, login: "bob", device: silentId, at: seen, build: "0.1.0-dev.23", decisionFormat: 2 });
  const mkIndex = (observer: string) => JSON.stringify({
    schema: 1, observer, observedAt: seen, items: [],
    scope: { version: 1, rosterSource: "", watchedFolders: [""], excludedFolders: ["Collaboration"], maxFiles: 5000, maxFileBytes: 1048576 },
  });

  const env = await shared(t, {
    "Notes/keep.md": "hello\n",
    "Collaboration/store.json": storeJson,
    "Collaboration/team/members.json": membersJson,
    [bobSilentMarker]: silentMarkerJson,
    [adaIndex]: mkIndex("ada"),
    [bobIndex]: mkIndex("bob"),
  });

  const adaGit = await env.add("ada");
  const bobOldGit = await env.folder("bob-old");
  const pastDate = new Date(past);
  await utimes(join(adaGit.root, bobSilentMarker), pastDate, pastDate);

  const settled1 = await adaGit.now();
  equal(settled1.phase, "settled");

  const diskVersions = {
    build: "0.1.0-dev.24",
    local: () => null,
    async read(path: string) {
      const full = join(adaGit.root, path);
      const info = await stat(full).catch((e: NodeJS.ErrnoException) => e.code === "ENOENT" ? null : Promise.reject(e));
      if (!info) return null;
      if (!info.isFile() || info.size > 1_048_576) throw new Error("Unexpected");
      return readFile(full, "utf8");
    },
    async list(folder: string) {
      const full = join(adaGit.root, folder);
      const entries = await readdir(full, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => e.code === "ENOENT" ? null : Promise.reject(e));
      if (!entries) return [];
      return entries.filter(e => e.isFile()).map(e => folder + "/" + e.name);
    },
  };

  const world = new World();
  world.now = now;
  const adaDev = new Device(world, [
    ...modules.filter(({ of }) => ["docmodel", "guard", "sync", "transfer"].includes(of.id)),
    { of: care, load: async () => ({ default: implement(care, careHandlers) }) },
  ], "gh-ada");
  const bobDev = new Device(world, [
    ...modules.filter(({ of }) => ["transfer"].includes(of.id)),
  ], "gh-bob");

  const host = sharedCare(adaGit.carrier.cleanup);
  adaDev.setup = () => ({
    person: adaDev.person,
    workspace: { kind: "team", name: "Team" },
    environment: { carrier: "git", device: "computer", role: "maintainer" },
    services: [
      offer(transport, adaGit.carrier),
      host,
      offer(transferHost, { open() {}, inspect: async () => ({ installed: [], carrierRunning: false }), versions: diskVersions }),
      offer(oldVersion, {
        read: async () => null,
        devices: async () => [],
        records: async () => ({ store: "team", host: { paths: () => [], roster: [], read: async () => undefined } }),
      }),
    ],
  });
  bobDev.setup = () => ({
    person: bobDev.person,
    workspace: { kind: "team", name: "Team" },
    environment: { carrier: "git", device: "computer" },
    services: [
      offer(transferHost, { open() {}, inspect: async () => ({ installed: [], carrierRunning: false }), versions: diskVersions }),
    ],
  });

  const adaOrbit = await adaDev.open();
  const bobOrbit = await bobDev.open();
  t.after(async () => { await bobDev.close(); await adaDev.close(); });
  await world.finish(adaOrbit.still());
  await world.finish(bobOrbit.still());
  await world.finish(adaOrbit.part("sync").start());
  await world.finish(adaOrbit.part("system").start());
  await world.finish(adaOrbit.part("transfer").start());
  await world.finish(bobOrbit.part("transfer").start());
  await world.finish(adaOrbit.me.call(updateSettings, { set: { [privateFolder.id]: "" }, for: "team" }));
  await world.finish(adaOrbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));

  await settleReal(world, adaOrbit.me.call(setDevice, {}));
  await settleReal(world, bobOrbit.me.call(setDevice, {}));
  for (const name of bobDev.disk.names()) {
    const raw = bobDev.disk.peek(name);
    if (raw !== undefined) adaDev.disk.put(name, raw);
  }
  adaDev.disk.tell();
  await settleReal(world, adaOrbit.caughtUp());

  await settleReal(world, adaOrbit.me.call(start, {}, { press: adaOrbit.press() }));

  const settled2 = await settleReal(world, adaGit.now());
  equal(settled2.phase, "settled");

  const preview = () => settleReal(world, adaOrbit.me.call(inspectShared, {}, { press: adaOrbit.press() }));
  const accept = (ticket: string) => settleReal(world, adaOrbit.me.call(cleanShared, { preview: ticket, confirm: true }, { press: adaOrbit.press() }));
  return { env, adaGit, bobOldGit, preview, accept, now };
}

test("a verified remote tip removes only the three reviewed blobs in one commit and keeps the local copies", {
  tags: ["system.clean-shared"],
}, async t => {
  const { env, adaGit, preview, accept } = await setupRealGitTeam(t);
  const head = await env.at(env.server, "rev-parse", "main");
  const { out } = await preview();
  deepStrictEqual(out.files.map(file => file.path), [bobSilentMarker, adaIndex, bobIndex]);
  equal((await accept(out.preview!)).out.removed, 3);
  equal(await env.at(env.server, "rev-parse", "main^"), head);
  deepStrictEqual((await env.at(env.server, "diff", "--name-only", head, "main")).split("\n"), out.files.map(file => file.path));
  for (const file of out.files) ok(await adaGit.read(file.path));
  equal(await env.there("Notes/keep.md"), "hello");
});

const activity = root + "accounts/bob/notify--" + silentId + ".json";
const returned = root + "devices/bob--" + returningId + ".json";
const roster = "Collaboration/team/members.json";

for (const [why, path, body] of [
  ["a silent device writes fresh account activity", activity, (now: number) => JSON.stringify({
    schema: 1, login: "bob", device: silentId, namespace: "notify", entries: { "msg-1": [true, now - 1_000] },
  })],
  ["an old laptop returns", returned, (now: number) => JSON.stringify({
    schema: 1, login: "bob", device: returningId, at: new Date(now - 1_000).toISOString(), build: "0.1.0-dev.23", decisionFormat: 2,
  })],
  ["a member has not migrated", roster, () => JSON.stringify({ schema: 1, members: [{ id: "ada" }, { id: "bob" }, { id: "cal" }] })],
  ["account activity is unreadable", activity, () => "{"],
] as const) {
  test("the remote tip blocks cleanup when " + why, { tags: ["system.clean-shared"] }, async t => {
    const { env, adaGit, bobOldGit, preview, accept, now } = await setupRealGitTeam(t);
    const first = (await preview()).out;
    deepStrictEqual(first.files.map(f => f.path), [bobSilentMarker, adaIndex, bobIndex]);
    const full = join(bobOldGit.root, path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, body(now));
    await env.at(bobOldGit.root, "add", "-A");
    await env.at(bobOldGit.root, "commit", "-qm", why);
    await env.at(bobOldGit.root, "push", "-q", "origin", "main");
    const head = await env.at(env.server, "rev-parse", "main");
    const state = await adaGit.now();
    equal(state.phase, "settled");
    equal(state.waiting, 0);
    equal(await adaGit.git("rev-parse", "HEAD"), head);
    ok(await adaGit.read(path) !== body(now));
    await rejects(accept(first.preview!));
    equal((await adaGit.now()).phase, "settled");
    const review = await preview().then(result => result.out, error => {
      ok(["busy", "stale"].includes(error.code));
      return null;
    });
    if (review?.preview) await accept(review.preview);
    equal(await env.at(env.server, "rev-parse", "main"), head);
    deepStrictEqual(review?.files ?? [], []);
    for (const name of [bobSilentMarker, adaIndex, bobIndex, path]) ok(await env.there(name));
  });
}
