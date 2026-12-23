import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createFolderDisk, createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const ROOT = "Collaboration", MARKER = `${ROOT}/store.json`, LOWER = "collaboration";
const NOTICED_MS = 1000;

async function device(t, { files = { [MARKER]: "{}" }, disk = createMemoryDisk(files), indexed = true, basePath = true, active = 1 } = {}) {
  const host = createObsidian({ disk }), { clock, vault, obsidian } = host;
  t.after(() => host.dispose());
  if (!basePath) delete vault.adapter.getBasePath;
  const bundle = () => host.sandbox().source("orbit-core/collab/store-layout.js"), layout = bundle(), warnings = [];
  layout.setLayout(active);
  if (indexed) await vault.load();
  return {
    clock, vault, disk, obsidian, bundle, layout, warnings,
    unload: host.unload,
    plugin: async (id = "orbit-board", Plugin = obsidian.Plugin) => Object.assign(await host.load({ id, Plugin }), { logger: { warn: event => warnings.push(event) } }),
    looks: () => disk.log.filter(entry => entry.op === "readdir" && entry.path === "/").length,
    outage: () => disk.faults.fail("readdir", { path: "/", code: "EMFILE", times: Infinity }),
    recover: () => { disk.faults.assertUsed(); disk.faults.clear(); },
  };
}

describe("the store's layout on a device", () => {
  it("is followed without a trace on the plugin's own members, so a start step of the plugin that has the same name still runs", async t => {
    const { obsidian, layout, plugin } = await device(t), ran = [];
    const board = await plugin("orbit-board", class extends obsidian.Plugin { layoutReady() { ran.push("own step"); } });
    await layout.followLayout(board);
    board.layoutReady();
    assert.deepEqual(ran, ["own step"]);
  });

  it("stays the one that Obsidian's index names when the disk does not answer once", async t => {
    for (const basePath of [true, false]) {
      const { clock, layout, plugin, outage, recover } = await device(t, { basePath }), board = await plugin(), switches = [];
      outage();
      assert.equal(await layout.followLayout(board, to => switches.push(to)), 2);
      await clock.advance(0);
      assert.equal(layout.currentLayout(), 2);
      assert.deepEqual(switches, []);
      recover();
    }
  });

  it("stays confirmed when a later look at the disk fails, and the device looks again after 2, 10 and 60 seconds until the disk answers", async t => {
    for (const basePath of [true, false]) {
      const { clock, layout, plugin, looks, outage, recover, warnings } = await device(t, { basePath, indexed: false });
      const check = layout.watchLayout(await plugin());
      assert.equal(await check(), 2);
      outage();
      assert.equal(await check(), 2);
      assert.deepEqual(warnings, ["store.layout-unseen"]);
      for (const wait of [2000, 10000, 60000, 60000]) {
        const before = looks();
        await clock.advance(wait - 1);
        assert.equal(looks(), before, `no look before ${wait} ms`);
        await clock.advance(1);
        assert.ok(looks() > before, `a look after ${wait} ms`);
        assert.equal(layout.currentLayout(), 2);
      }
      assert.equal(warnings.length, 1, "one record for the whole outage");
      recover();
      await clock.advance(60000);
      const settled = looks();
      await clock.advance(600000);
      assert.equal(looks(), settled, "no more looks once the disk has answered");
    }
  });

  it("is not guessed while nothing is known: whoever waits for it waits until the disk answers", async t => {
    const { clock, layout, plugin, outage, recover } = await device(t, { indexed: false }), board = await plugin();
    outage();
    let answer = 0;
    const waiting = layout.watchLayout(board)().then(value => { answer = value; });
    await clock.advance(1999);
    assert.equal(answer, 0);
    recover();
    await clock.advance(1);
    await waiting;
    assert.equal(answer, 2);
  });

  it("ends a wait for the disk when the plugin unloads", async t => {
    const { clock, layout, plugin, unload, looks, outage } = await device(t, { indexed: false }), board = await plugin();
    outage();
    const waiting = layout.watchLayout(board)();
    await clock.advance(0);
    await unload("orbit-board");
    assert.equal(await waiting, 1);
    clock.assertIdle();
    const before = looks();
    await clock.advance(600000);
    assert.equal(looks(), before);
  });

  it("goes back to the old one only when the store's folder can be listed and holds no marker", async t => {
    const { clock, disk, layout, plugin, outage, recover } = await device(t, { active: 2 }), switches = [];
    await layout.followLayout(await plugin(), to => switches.push(to));
    await clock.advance(0);
    outage();
    disk.outside.remove(MARKER);
    await clock.advance(NOTICED_MS);
    assert.deepEqual([layout.currentLayout(), switches], [2, []], "a disk that does not answer proves nothing");
    recover();
    await clock.advance(2000);
    assert.deepEqual([layout.currentLayout(), switches], [1, [1]]);
  });

  it("is not undone by a plugin that loads before Obsidian has indexed the vault", async t => {
    const { layout, bundle, plugin } = await device(t, { indexed: false }), first = await plugin("orbit-identity"), second = await plugin("orbit-board");
    await layout.watchLayout(first)();
    assert.equal(layout.currentLayout(), 2);
    assert.equal(await bundle().followLayout(second), 2);
    assert.equal(layout.currentLayout(), 2);
  });

  it("reaches every plugin when it switches, although the plugins share the active layout", async t => {
    const ids = ["orbit-board", "orbit-comments", "orbit-identity", "orbit-notify", "orbit-sync"];
    for (const basePath of [true, false]) {
      const { clock, disk, bundle, plugin } = await device(t, { files: {}, basePath }), heard = [];
      for (const id of ids) await bundle().followLayout(await plugin(id), to => heard.push(`${id} ${to}`));
      await clock.advance(0);
      assert.deepEqual(heard, []);
      disk.outside.write(MARKER, "{}");
      await clock.advance(NOTICED_MS);
      assert.deepEqual(heard.sort(), ids.map(id => `${id} 2`));
    }
  });

  it("reaches every plugin when the store's root changes only its letter case, also one that looks after another has followed it", async t => {
    const { clock, vault, disk, bundle, plugin } = await device(t, { active: 2 }), heard = [], ids = ["orbit-board", "orbit-identity", "orbit-sync"];
    for (const id of ids) {
      const copy = bundle();
      await copy.followLayout(await plugin(id), to => heard.push(`${id} ${to} ${copy.storeRootName()}`));
    }
    await clock.advance(0);
    assert.deepEqual(heard, []);
    const later = [2, 3].map(nth => disk.faults.hold("readdir", { path: "/", nth }));
    await vault.rename(vault.getFolderByPath(ROOT), LOWER);
    for (const [index, id] of ids.entries()) {
      if (index) later[index - 1].release();
      await clock.advance(0);
      assert.deepEqual(heard, ids.slice(0, index + 1).map(name => `${name} 2 ${LOWER}`), `${id} looks after the ones before it`);
    }
  });
});

describe("the store's layout on a real disk", () => {
  const onDisk = async (t, files = {}, options = {}) => {
    const found = await device(t, { disk: createFolderDisk(t, files), indexed: false, ...options });
    const mode = (path, bits) => found.disk.fs.chmodSync(found.disk.at(path), bits);
    return {
      ...found,
      now: () => found.layout.layoutAt(found.vault.adapter),
      whileClosed: async (path, work) => { mode(path, 0o000); try { return await work(); } finally { mode(path, 0o755); } },
    };
  };
  const canClose = process.platform !== "win32" && process.getuid?.() !== 0;

  it("is layout 2 where the marker is and layout 1 where the folder or its marker is missing", async t => {
    const { disk, now } = await onDisk(t);
    assert.equal(await now(), 1);
    disk.outside.write(ROOT, "a note without an extension");
    assert.equal(await now(), 1);
    disk.outside.remove(ROOT);
    disk.outside.mkdir(ROOT);
    assert.equal(await now(), 1);
    disk.outside.write(MARKER, "{}");
    assert.equal(await now(), 2);
  });

  it("is layout 2 under either spelling of the root, although Obsidian's exists() answers false for everything", async t => {
    for (const name of [ROOT, LOWER]) for (const basePath of [true, false]) {
      const { vault, layout, now } = await onDisk(t, { [`${name}/store.json`]: "{}" }, { basePath });
      vault.adapter.exists = async () => false;
      assert.deepEqual([await now(), layout.storeRootName()], [2, name]);
    }
  });

  it("follows a link to the store's folder, and a link to a file is no store", { skip: process.platform === "win32" }, async t => {
    const { disk, now } = await onDisk(t, { "elsewhere/store.json": "{}" });
    disk.outside.symlink(disk.at("elsewhere"), ROOT);
    assert.equal(await now(), 2);
    disk.outside.remove(ROOT);
    disk.outside.symlink(disk.at("elsewhere/store.json"), ROOT);
    assert.equal(await now(), 1);
  });

  it("is layout 2 while a store folder is there that cannot be opened, so the journal reports it instead of starting an empty old store", { skip: !canClose }, async t => {
    const { now, whileClosed } = await onDisk(t, { [MARKER]: "{}" });
    assert.equal(await whileClosed(ROOT, now), 2);
  });

  it("is not undone by a plugin that loads before Obsidian has indexed the vault while the store's folder cannot be opened", { skip: !canClose }, async t => {
    const { layout, bundle, plugin, whileClosed } = await onDisk(t, { [MARKER]: "{}" }), first = await plugin("orbit-identity"), second = await plugin("orbit-board");
    await whileClosed(ROOT, async () => {
      await layout.watchLayout(first)();
      assert.deepEqual([await bundle().followLayout(second), layout.currentLayout(), layout.place("events")], [2, 2, `${ROOT}/log/events`]);
      await layout.layoutReady();
    });
  });

  it("is unknown while the vault itself cannot be listed", { skip: !canClose }, async t => {
    const { now, whileClosed } = await onDisk(t, { [`${ROOT}/`]: "" }, { active: 2 });
    assert.equal(await whileClosed("", now), 0);
  });
});
