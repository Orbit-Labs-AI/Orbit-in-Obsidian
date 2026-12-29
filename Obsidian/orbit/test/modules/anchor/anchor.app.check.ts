import assert from "node:assert/strict";
import { openOrbitApp, type CleanupProof, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const NOTE_PATH = "Notes/Harbour.md";
const INITIAL_TEXT = "# Harbour\n\nThe fee is 40 crowns for every boat. The pump team meets on Monday.\n\nSkippers report cargo before the northern gate opens.\n";
const TWINS_PATH = "Notes/Twins.md";
const TWINS_TEXT = "# Twins\n\nRent is 40, food is 40.\n";

async function waitOrbitReady(session: OrbitAppSession): Promise<void> {
  await session.host.eval(async () => {
    const w = globalThis as unknown as {
      app: { plugins: { plugins: Record<string, { ready?: Promise<void>; running?: { orbit: unknown } }> } };
    };
    const plugin = w.app.plugins.plugins["orbit"];
    if (!plugin) throw new Error("orbit plugin missing");
    for (let i = 0; i < 100 && !plugin.ready; i += 1) await new Promise(r => setTimeout(r, 50));
    await plugin.ready;
    if (!plugin.running) throw new Error("orbit plugin not running");
  });
}

export async function runAnchorAppCheck() {
  const session = await openOrbitApp({
    name: "anchor-module",
    deadlineMs: 120_000,
    seedFiles: {
      [NOTE_PATH]: INITIAL_TEXT,
      [TWINS_PATH]: TWINS_TEXT,
    },
  });

  let cleanup: CleanupProof | null = null;
  try {
    await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    await waitOrbitReady(session);
    const inspect1 = await session.inspectOrbit();
    assert.equal(inspect1.orbit.loaded, true, "orbit plugin must load cleanly");
    assert.deepEqual(inspect1.consoleErrors, [], "no console errors on initial load");

    const phase1 = await session.host.eval(async (notePath: string, twinsPath: string) => {
      const w = globalThis as any;
      const orbit = w.app.plugins.plugins["orbit"].running.orbit;
      await orbit.part("document").start();
      await orbit.part("anchor").start();

      const ensureOp = orbit.named("document.ensure-key");
      const createOp = orbit.named("anchor.create");
      const getOp = orbit.named("anchor.get-passage");
      const moveOp = orbit.named("anchor.move");

      const anchorsPoint = orbit.part("anchor").of.points.find((p: any) => p.id === "anchor.anchors");
      if (!anchorsPoint) throw new Error("anchor.anchors point missing");
      const anchorsApi = await new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("anchor.anchors point timed out")), 5000);
        let stop = () => {};
        stop = orbit.me.items(anchorsPoint, (items: any[]) => {
          const item = items[0];
          if (!item) return;
          if (item.code) {
            clearTimeout(timer);
            stop();
            resolve(item.code);
          } else {
            void item.load().then((code: any) => {
              clearTimeout(timer);
              stop();
              resolve(code);
            }, reject);
          }
        });
      });

      const file = (await orbit.me.call(ensureOp, { path: notePath })).out.file;
      const twinsFile = (await orbit.me.call(ensureOp, { path: twinsPath })).out.file;

      const noteFile = w.app.vault.getAbstractFileByPath(notePath);
      const raw = await w.app.vault.read(noteFile);
      const since = anchorsApi.versionOf(raw);
      const from = raw.indexOf("40 crowns");
      const read1 = await anchorsApi.read(file, since, { from, to: from + "40 crowns".length });
      const anchor = (await orbit.me.call(createOp, read1)).out.anchor;

      const twinsRaw = await w.app.vault.read(w.app.vault.getAbstractFileByPath(twinsPath));
      const twinsSince = anchorsApi.versionOf(twinsRaw);
      const second40 = twinsRaw.lastIndexOf("40");
      const readTwins = await anchorsApi.read(twinsFile, twinsSince, { from: second40, to: second40 + 2 });
      const twinsAnchor = (await orbit.me.call(createOp, readTwins)).out.anchor;

      const initial = (await orbit.me.call(getOp, { anchors: [anchor, twinsAnchor] })).out.passages;

      // Edit surrounding paragraph on disk -> words same, around changed, target null
      await w.app.vault.modify(noteFile, raw.replace("every boat", "small boats"));
      await new Promise(r => setTimeout(r, 150));
      const afterEdit = (await orbit.me.call(getOp, { anchors: [anchor] })).out.passages[0];

      // Move anchor to "northern gate", then restore to original
      const editedRaw = await w.app.vault.read(noteFile);
      const editedSince = anchorsApi.versionOf(editedRaw);
      const gateFrom = editedRaw.indexOf("northern gate");
      await orbit.me.call(moveOp, {
        anchor,
        to: { at: file, since: editedSince, span: { from: gateFrom, to: gateFrom + "northern gate".length } },
      });
      const afterMove = (await orbit.me.call(getOp, { anchors: [anchor] })).out.passages[0];

      await orbit.me.call(moveOp, { anchor });
      const afterRestore = (await orbit.me.call(getOp, { anchors: [anchor] })).out.passages[0];

      return { anchor, twinsAnchor, initial, afterEdit, afterMove, afterRestore };
    }, NOTE_PATH, TWINS_PATH);

    assert.equal(phase1.initial[0].now.is, "here");
    assert.equal(phase1.initial[0].now.text, "40 crowns");
    assert.ok(phase1.initial[0].now.target, "unique passage must have proven target");
    assert.equal(phase1.initial[1].now.is, "here");
    assert.equal(phase1.initial[1].now.text, "40");
    assert.equal(phase1.initial[1].now.target, null, "repeated word must withhold target");

    assert.equal(phase1.afterEdit.now.is, "here");
    assert.equal(phase1.afterEdit.now.words, "same");
    assert.equal(phase1.afterEdit.now.around, "changed");
    assert.equal(phase1.afterEdit.now.target, null);

    assert.equal(phase1.afterMove.now.is, "here");
    assert.equal(phase1.afterMove.now.text, "northern gate");
    assert.ok(phase1.afterMove.now.target);
    assert.equal(phase1.afterMove.was.text, "40 crowns");

    assert.equal(phase1.afterRestore.now.is, "here");
    assert.equal(phase1.afterRestore.now.text, "40 crowns");
    assert.equal(phase1.afterRestore.now.around, "changed");

    await session.relaunch();
    await waitOrbitReady(session);
    const inspect2 = await session.inspectOrbit();
    assert.equal(inspect2.orbit.loaded, true, "orbit must reload cleanly after restart");
    assert.deepEqual(inspect2.consoleErrors, [], "no console errors after restart");

    const persisted = await session.host.eval(async (anchor: string) => {
      const w = globalThis as any;
      const orbit = w.app.plugins.plugins["orbit"].running.orbit;
      await orbit.part("document").start();
      await orbit.part("anchor").start();
      const getOp = orbit.named("anchor.get-passage");
      return (await orbit.me.call(getOp, { anchors: [anchor] })).out.passages[0];
    }, phase1.anchor);

    assert.equal(persisted.was.text, "40 crowns");
    assert.equal(persisted.now.is, "here");
    assert.equal(persisted.now.text, "40 crowns");
    assert.equal(persisted.now.around, "changed");
    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true);
    assert.equal(cleanup.allPortsClosed, true);
    assert.equal(cleanup.dirGone, true);
    console.log("anchor.app.check: PASS");
  } finally {
    if (!cleanup) await session.close().catch(() => {});
  }
}

if (import.meta.main) {
  runAnchorAppCheck().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
