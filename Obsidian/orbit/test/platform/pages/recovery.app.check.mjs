import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { openOrbitApp } from "../../e2e/app.ts";

const notes = Array.from({ length: 300 }, (_, i) => [
  `Notes/${String(i).padStart(3, "0")}.md`,
  `---\ncreated: 2026-12-28\ntype: plan\nproject: Estuary # where\n---\n# Note ${i}\n\n${"The coast retreats two metres a year.\n".repeat(60)}`,
]);
const expected = new Map(notes);
const paths = [...expected.keys()];
const session = await openOrbitApp({ name: "pages-crash", deadlineMs: 420_000, seedFiles: Object.fromEntries(notes) });
const files = paths.map(path => join(session.vault, path));

async function rewrite({ batch, suffix, stop, open }) {
  const { vault, workspace, plugins } = window.app;
  const { service } = plugins.plugins.orbit.pages;
  if (open) {
    const leaf = workspace.getLeaf("tab");
    await leaf.openFile(vault.getFileByPath(batch[0]), { state: { mode: "source", source: true } });
    workspace.setActiveLeaf(leaf, { focus: true });
  }
  const origin = { is: "orbit", by: { person: "ada" }, module: "docmodel" };
  let index = 0;
  const stopped = new Promise(resolve => {
    if (stop === undefined) return;
    const process = vault.process;
    vault.process = async function (file, work, options) {
      if (index !== stop || file.path !== batch[stop]) return process.call(this, file, work, options);
      let changed = false;
      await process.call(this, file, found => {
        const wanted = work(found);
        changed = found.length > 0 && wanted === found + suffix;
        return changed ? "" : found;
      }, options);
      resolve({ index, changed, size: (await vault.adapter.stat(file.path)).size });
      return new Promise(() => {});
    };
  });
  const turns = async () => {
    for (const path of batch) {
      const written = await service.turn(path, origin, now => {
        if (Boolean(now.panes.length) !== open) throw new Error("Unexpected pane state for " + path);
        return { write: now.raw + suffix, then: saved => saved };
      }, new AbortController().signal);
      if (!written) throw new Error("Write refused for " + path);
      index++;
    }
    return { index };
  };
  return Promise.race([stopped, turns()]);
}

async function verify() {
  const pending = await session.host.eval(async () => {
    const plugin = window.app.plugins.plugins.orbit;
    await plugin.ready;
    if (!plugin.pages) throw new Error("Pages failed to start");
    const { local } = plugin.running.host;
    const keys = await local.keys("private/pages-recovery/");
    const pending = [];
    for (const value of (await local.read(keys)).values()) {
      const { path } = JSON.parse(value);
      const stat = await window.app.vault.adapter.stat(path);
      pending.push({ path, size: stat?.size, excluded: plugin.services.protection.excluded(path), known: !!window.app.vault.getFileByPath(path) });
    }
    return pending;
  });
  assert.deepEqual(pending, [], "startup must consume every pending write");
  for (const [path, wanted] of expected) {
    assert.ok(readFileSync(join(session.vault, path)).equals(Buffer.from(wanted)), "Unexpected bytes in " + path);
  }
}

async function observe() {
  const suffix = "Updated\n";
  let done = false;
  const result = session.host.eval(rewrite, { batch: paths, suffix, open: false });
  void result.then(() => { done = true; }, () => { done = true; });
  const empty = new Set();
  let scans = 0;
  do {
    for (const file of files) if (!statSync(file).size) empty.add(file);
    scans++;
    await setImmediate();
  } while (!done);
  assert.equal((await result).index, paths.length);
  for (const path of paths) expected.set(path, expected.get(path) + suffix);
  await verify();
  console.log("Uninterrupted batch", { notes: paths.length, scans, seenEmpty: empty.size });
}

async function interrupt(batch, suffix, stop, open) {
  const cut = await session.host.eval(rewrite, { batch, suffix, stop, open });
  assert.deepEqual(cut, { index: stop, changed: true, size: 0 });
  const killed = await session.crash();
  assert.ok(killed.gone && killed.ownedPidsGone && killed.portClosed);
  assert.equal(statSync(join(session.vault, batch[stop])).size, 0, "must restart from a real empty file");
  for (const path of batch.slice(0, stop)) expected.set(path, expected.get(path) + suffix);
  const launch = await session.launch();
  assert.equal(launch.enableMode, "startup");
  await verify();
  console.log("Restored", { round: suffix.trim(), open, stoppedAt: stop, verified: expected.size });
}

try {
  const first = await session.launch({ enableOrbit: true });
  console.log(first.userAgent);
  await verify();
  await observe();
  for (let round = 1; round <= 10; round++) {
    await interrupt(paths, `Batch ${round}\n`, 144 + round, false);
  }
  const stream = Array(30).fill(paths.at(-1));
  await interrupt(stream, "Closed answer 文字\n", 25, false);
  await interrupt(stream, "Open answer 文字\n", 25, true);
} finally {
  const closed = await session.close();
  assert.ok(closed.dirGone && closed.allPidsGone && closed.allPortsClosed);
}
