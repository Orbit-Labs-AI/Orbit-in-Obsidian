import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { closeFirstStart } from "./first-start.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

async function enableOrbit(host) {
  const state = await host.eval(async () => {
    const { plugins } = window.app;
    await plugins.enablePlugin("orbit");
    const plugin = plugins.plugins.orbit;
    await plugin?.ready;
    if (!plugin?.running || !plugin?.services || !plugin?.pages) {
      throw new Error("Orbit pages failed to start: " + document.querySelector(".notice")?.textContent);
    }
    return {
      desktop: plugin.services.desktop,
      form: plugin.running.host.form,
      internals: plugin.pages.internals,
      problems: plugin.running.orbit.problems.map(p => p.where),
    };
  });
  await closeFirstStart(host);
  return state;
}

async function disableOrbit(host) {
  const result = await host.eval(async () => {
    const { plugins } = window.app;
    const plugin = plugins.plugins.orbit;
    const orbit = plugin.running.orbit;
    await plugins.disablePlugin("orbit");
    await plugin.close();
    const locks = (await navigator.locks.query()).held.filter(item => item.name.startsWith("orbit:"));
    return {
      locks: locks.length,
      closed: orbit.me.signal.aborted,
      timers: orbit.count().timers,
      hasPages: Boolean(plugin.pages),
    };
  });
  assert.deepEqual(result, { locks: 0, closed: true, timers: 0, hasPages: false });
}

async function runPagesSuite(host, vaultPath, tag, isDesktop) {
  const closedPath = `${tag}-closed.md`;
  const openPath = `${tag}-open.md`;
  const syncPath = `${tag}-sync.md`;
  const originPath = `${tag}-origin.md`;
  const abortPath = `${tag}-abort.md`;
  const reopenPath = `${tag}-reopen.md`;

  const closedRes = await host.eval(async path => {
    const { vault } = window.app;
    const { service } = window.app.plugins.plugins.orbit.pages;
    const file = await vault.create(path, "v1\n");

    const origProcess = vault.process;
    let slipped = false;
    let calls = 0;
    vault.process = async function (target, fn, options) {
      if (!slipped && target === file) {
        slipped = true;
        await origProcess.call(this, file, () => "v2\n");
      }
      return await origProcess.call(this, target, fn, options);
    };
    try {
      const out = await service.turn(
        path,
        { is: "orbit", by: { person: "ada" }, module: "docmodel" },
        now => {
          calls++;
          return {
            write: now.raw + "added\n",
            then: saved => ({ saved, saw: now.raw, panes: now.panes.length }),
          };
        },
        new AbortController().signal,
      );
      const onDisk = await vault.read(file);
      const missing = await service.turn(
        path + ".missing.md",
        { is: "orbit", by: { person: "ada" }, module: "docmodel" },
        () => ({ write: "x", then: () => true }),
        new AbortController().signal,
      );
      return { calls, out, onDisk, missing };
    } finally {
      vault.process = origProcess;
    }
  }, closedPath);

  assert.equal(closedRes.calls, 2, "closed turn must retry work when file changes meanwhile");
  assert.deepEqual(closedRes.out, { saved: true, saw: "v2\n", panes: 0 });
  assert.equal(closedRes.onDisk, "v2\nadded\n");
  assert.equal(closedRes.missing, null);

  const openInit = await host.eval(async ({ path, desktop }) => {
    const { vault, workspace } = window.app;
    const { service } = window.app.plugins.plugins.orbit.pages;
    const file = await vault.create(path, "Alpha\n\nBeta\n\nGamma\n");
    const leaf1 = workspace.getLeaf("tab");
    await leaf1.openFile(file, { state: { mode: "source", source: true } });
    const leaf2 = desktop ? workspace.openPopoutLeaf() : workspace.getLeaf("tab");
    await leaf2.openFile(file, { state: { mode: "source", source: true } });
    workspace.setActiveLeaf(leaf1, { focus: true });
    await new Promise(r => setTimeout(r, 150));

    const modal = document.createElement("div");
    modal.className = "modal-container";
    const field = document.createElement("div");
    field.className = "cm-content";
    field.setAttribute("contenteditable", "true");
    modal.appendChild(field);
    document.body.appendChild(modal);

    const panes = service.panes(path);
    const popoutWinDiff = desktop ? leaf2.getRoot().win !== window : true;

    window.__orbitPagesTest = { leaf1, leaf2, modal, file };
    return {
      paneCount: panes.length,
      popoutWinDiff,
      firstIsLeaf1: panes[0] === leaf1.view.editor.cm,
      secondIsLeaf2: panes.includes(leaf2.view.editor.cm),
      dialogExcluded: !panes.some(p => p.contentDOM && modal.contains(p.contentDOM)),
    };
  }, { path: openPath, desktop: isDesktop });

  assert.equal(openInit.paneCount, 2, JSON.stringify(openInit));
  assert.equal(openInit.popoutWinDiff, true);
  assert.equal(openInit.firstIsLeaf1, true);
  assert.equal(openInit.secondIsLeaf2, true);
  assert.equal(openInit.dialogExcluded, true);

  await host.eval(() => {
    const { leaf1 } = window.__orbitPagesTest;
    const cm = leaf1.view.editor.cm;
    const betaEnd = cm.state.doc.toString().indexOf("Beta") + 4;
    cm.dispatch({ selection: { anchor: betaEnd } });
    cm.focus();
  });

  await host.cdp.send("Input.insertText", { text: " typed" });
  await host.waitFor(
    () => window.__orbitPagesTest.leaf1.view.editor.cm.state.doc.toString().includes("Beta typed"),
    [],
    { timeout: 4000, interval: 40, label: "real CodeMirror typing" },
  );

  await host.eval(() => {
    const { leaf1 } = window.__orbitPagesTest;
    const cm = leaf1.view.editor.cm;
    cm.focus();
  });
  await host.cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });

  const imeRes = await host.eval(async path => {
    const { leaf1, leaf2 } = window.__orbitPagesTest;
    const { service } = window.app.plugins.plugins.orbit.pages;
    const cm1 = leaf1.view.editor.cm;
    const wasComposing = cm1.composing === true;
    let workRanWhileComposing = false;
    let sawRaw = "";

    window.__orbitImeTurn = service.turn(
      path,
      { is: "orbit", by: { person: "ada" }, module: "docmodel" },
      now => {
        if (cm1.composing) workRanWhileComposing = true;
        sawRaw = now.raw;
        return {
          write: now.raw.replace("Alpha", "Alpha Orbit"),
          then: saved => ({ saved, sawRaw, workRanWhileComposing, panes: now.panes.length }),
        };
      },
      new AbortController().signal,
    );
    await new Promise(r => setTimeout(r, 80));
    const ranBeforeEnd = sawRaw !== "";
    return { wasComposing, ranBeforeEnd, doc1: cm1.state.doc.toString(), doc2: leaf2.view.editor.cm.state.doc.toString() };
  }, openPath);

  assert.equal(imeRes.wasComposing, true, "real CodeMirror must enter composing state under IME");
  assert.equal(imeRes.ranBeforeEnd, false, "turn must wait while IME is composing");

  await host.cdp.send("Input.insertText", { text: "你好" });

  const afterIme = await host.eval(async path => {
    const { leaf1, leaf2, modal, file } = window.__orbitPagesTest;
    const res = await window.__orbitImeTurn;
    delete window.__orbitImeTurn;
    const cm1 = leaf1.view.editor.cm;
    const cm2 = leaf2.view.editor.cm;
    const doc1 = cm1.state.doc.toString();
    const doc2 = cm2.state.doc.toString();
    const head = cm1.state.selection.main.head;
    const beforeCursor = doc1.slice(Math.max(0, head - 8), head);
    const disk = await window.app.vault.read(file);

    leaf1.view.editor.undo();
    const afterUndo = cm1.state.doc.toString();
    leaf1.view.editor.redo();
    const afterRedo = cm1.state.doc.toString();

    modal.remove();
    leaf2.detach();
    leaf1.detach();
    delete window.__orbitPagesTest;
    return { res, doc1, doc2, disk, beforeCursor, afterUndo, afterRedo };
  }, openPath);

  assert.equal(afterIme.res.saved, true);
  assert.equal(afterIme.res.workRanWhileComposing, false);
  assert.ok(afterIme.res.sawRaw.includes("Beta typed你好"), "unsaved typed + IME text must count in now.raw: " + afterIme.res.sawRaw);
  assert.ok(afterIme.doc1.includes("Alpha Orbit"));
  assert.ok(afterIme.doc1.includes("Beta typed你好"));
  assert.equal(afterIme.doc2, afterIme.doc1, "second window pane must match");
  assert.equal(afterIme.disk, afterIme.doc1, "disk must match");
  assert.ok(afterIme.beforeCursor.includes("你好"), "cursor must stay on user text after edit above: " + afterIme.beforeCursor);
  assert.ok(afterIme.afterUndo.includes("Alpha Orbit"), "undo must preserve Orbit non-history write");
  assert.ok(!afterIme.afterUndo.includes("你好"), "undo must take back user's typed IME text");
  assert.equal(afterIme.afterRedo, afterIme.doc1, "redo must restore user's typed text");

  const syncInit = await host.eval(async path => {
    const { vault, workspace } = window.app;
    const file = await vault.create(path, "Para 1\n\nPara 2\n\nPara 3\n");
    const leaf = workspace.getLeaf("tab");
    await leaf.openFile(file, { state: { mode: "source", source: true } });
    await new Promise(r => setTimeout(r, 120));
    const cm = leaf.view.editor.cm;
    const end = cm.state.doc.length;
    cm.dispatch({ changes: { from: end, to: end, insert: "Typed tail\n" }, userEvent: "input.type" });
    leaf.view.dirty = true;
    window.__orbitSyncTest = { leaf, file };
    return { doc: cm.state.doc.toString() };
  }, syncPath);
  assert.ok(syncInit.doc.includes("Typed tail"));

  await writeFile(join(vaultPath, syncPath), "Para 1 synced\n\nPara 2\n\nPara 3\n", "utf8");

  const syncRes = await host.eval(async path => {
    const { leaf, file } = window.__orbitSyncTest;
    const { service, engine } = window.app.plugins.plugins.orbit.pages;
    const cm = leaf.view.editor.cm;

    const ok = await service.turn(
      path,
      { is: "orbit", by: { person: "ada" }, module: "docmodel" },
      now => ({
        write: now.raw.replace("Para 2", "Para 2 agent"),
        then: saved => saved,
      }),
      new AbortController().signal,
    );
    const afterJoinDoc = cm.state.doc.toString();
    const afterJoinDisk = await window.app.vault.adapter.read(path);

    const baseBeforeSlip = afterJoinDisk;
    const origProcess = window.app.vault.process;
    let slipped = false;
    window.app.vault.process = async function (target, fn, options) {
      if (!slipped && target === file) {
        slipped = true;
        await window.app.vault.adapter.write(path, baseBeforeSlip.replace("Para 1 synced", "Para 1 slipped"));
      }
      return await origProcess.call(this, target, fn, options);
    };
    let savedDuringSlip;
    let baseKeptOld = false;
    try {
      savedDuringSlip = await service.turn(
        path,
        { is: "orbit", by: { person: "ada" }, module: "docmodel" },
        now => ({
          write: now.raw.replace("Para 3", "Para 3 orbit"),
          then: saved => {
            baseKeptOld = engine.diskBase(path) === baseBeforeSlip;
            return saved;
          },
        }),
        new AbortController().signal,
      );
    } finally {
      window.app.vault.process = origProcess;
    }

    const diskAfterSlip = await window.app.vault.adapter.read(path);

    await leaf.view.save();
    const diskAfterSave = await window.app.vault.adapter.read(path);
    const docAfterSave = cm.state.doc.toString();

    const p1Pos = cm.state.doc.toString().indexOf("Para 1 slipped");
    cm.dispatch({
      changes: { from: p1Pos, to: p1Pos + "Para 1 slipped".length, insert: "Para 1 local clash" },
      userEvent: "input.type",
    });
    await window.app.vault.adapter.write(path, diskAfterSave.replace("Para 1 slipped", "Para 1 remote clash"));
    const refusedOnClash = await service.turn(
      path,
      { is: "orbit", by: { person: "ada" }, module: "docmodel" },
      () => ({ write: "clobber", then: () => true }),
      new AbortController().signal,
    );
    const diskAfterClash = await window.app.vault.adapter.read(path);

    leaf.detach();
    delete window.__orbitSyncTest;
    return {
      ok, afterJoinDoc, afterJoinDisk, savedDuringSlip, diskAfterSlip,
      baseKeptOld, diskAfterSave, docAfterSave, refusedOnClash, diskAfterClash,
    };
  }, syncPath);

  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.afterJoinDoc, "Para 1 synced\n\nPara 2 agent\n\nPara 3\nTyped tail\n");
  assert.equal(syncRes.afterJoinDisk, syncRes.afterJoinDoc);
  assert.equal(syncRes.savedDuringSlip, false, "then(false) must run when disk slipped during open turn");
  assert.ok(syncRes.diskAfterSlip.includes("Para 1 slipped"), "disk must stay untouched on slip");
  assert.ok(!syncRes.diskAfterSlip.includes("Para 3 orbit"));
  assert.equal(syncRes.baseKeptOld, true, "diskBase must stay old after then(false)");
  assert.ok(syncRes.diskAfterSave.includes("Para 1 slipped"), "later save must join slipped disk text");
  assert.ok(syncRes.diskAfterSave.includes("Para 3 orbit"), "later save must keep pane text");
  assert.equal(syncRes.docAfterSave, syncRes.diskAfterSave);
  assert.equal(syncRes.refusedOnClash, null, "conflicting disk edit must refuse turn");
  assert.ok(syncRes.diskAfterClash.includes("Para 1 remote clash"), "refused turn must never overwrite disk");

  await host.eval(async ({ path, desktop }) => {
    const { vault, workspace } = window.app;
    const { services } = window.app.plugins.plugins.orbit;
    const file = await vault.create(path, "Origin start\n");
    const leaf = workspace.getLeaf("tab");
    await leaf.openFile(file, { state: { mode: "source", source: true } });
    const leaf2 = desktop ? workspace.openPopoutLeaf() : workspace.getLeaf("tab");
    await leaf2.openFile(file, { state: { mode: "source", source: true } });
    workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise(r => setTimeout(r, 150));
    const events = [];
    const origEmit = services.bridge.emit;
    services.bridge.emit = (sig, val) => {
      if (sig.id === "host.pageChanged" && val.path === path) events.push(val);
      return origEmit(sig, val);
    };
    const cm = leaf.view.editor.cm;
    cm.contentDOM.blur();
    document.getSelection().removeAllRanges();
    cm.dispatch({ selection: { anchor: cm.state.doc.length } });
    cm.focus();
    const selection = document.getSelection();
    if (!cm.hasFocus || cm.posAtDOM(selection.anchorNode, selection.anchorOffset) !== cm.state.doc.length) {
      throw new Error("The browser cursor and the editor must agree before typing");
    }
    window.__orbitOriginTest = { leaf, leaf2, events, origEmit, path };
  }, { path: originPath, desktop: isDesktop });

  await host.cdp.send("Input.insertText", { text: "a" });
  await host.cdp.send("Input.insertText", { text: "b" });
  await host.waitFor(
    () => window.__orbitOriginTest.events.length >= 1,
    [],
    { timeout: 4000, interval: 40, label: "rested two-window typed pageChanged" },
  );

  await host.cdp.send("Input.imeSetComposition", { text: "n", selectionStart: 1, selectionEnd: 1 });
  await host.cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  await host.cdp.send("Input.insertText", { text: "你好" });
  await host.waitFor(
    () => window.__orbitOriginTest.events.length >= 2,
    [],
    { timeout: 4000, interval: 40, label: "rested Chinese IME pageChanged" },
  );

  const enterKey = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
  await host.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...enterKey });
  await host.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...enterKey });
  await host.waitFor(
    () => window.__orbitOriginTest.events.length >= 3,
    [],
    { timeout: 4000, interval: 40, label: "rested Enter pageChanged" },
  );

  const backKey = { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 };
  await host.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...backKey });
  await host.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...backKey });
  await host.waitFor(
    () => window.__orbitOriginTest.events.length >= 4,
    [],
    { timeout: 4000, interval: 40, label: "rested Backspace pageChanged" },
  );

  await host.eval(() => {
    const { leaf } = window.__orbitOriginTest;
    const cm = leaf.view.editor.cm;
    const end = cm.state.doc.length;
    cm.dispatch({ changes: { from: end, to: end, insert: " pasted-or-plugin" }, userEvent: "input.paste" });
    cm.focus();
  });
  await host.cdp.send("Input.insertText", { text: "!" });
  await host.waitFor(
    () => window.__orbitOriginTest.events.length >= 5,
    [],
    { timeout: 4000, interval: 40, label: "rested mixed pageChanged" },
  );

  const originRes = await host.eval(async () => {
    const { leaf, leaf2, events, origEmit, path } = window.__orbitOriginTest;
    const { services, pages } = window.app.plugins.plugins.orbit;
    try {
      await pages.service.turn(
        path,
        { is: "orbit", by: { person: "ada" }, module: "docmodel" },
        now => ({ write: now.raw + "orbit-line\n", then: s => s }),
        new AbortController().signal,
      );
      return { events: events.map(e => ({ origin: e.origin.is, before: e.before, after: e.after, saved: e.saved })) };
    } finally {
      services.bridge.emit = origEmit;
      leaf2.detach();
      leaf.detach();
      delete window.__orbitOriginTest;
    }
  });

  assert.equal(originRes.events.length, 6, JSON.stringify(originRes.events));
  assert.equal(originRes.events[0].origin, "typed", "two-window mirrored typing must stay typed");
  assert.equal(originRes.events[0].before, "Origin start\n");
  assert.equal(originRes.events[0].after, "Origin start\nab");
  assert.equal(originRes.events[1].origin, "typed", "multi-keystroke Chinese IME must be typed: " + JSON.stringify(originRes.events[1]));
  assert.equal(originRes.events[1].after, "Origin start\nab你好");
  assert.equal(originRes.events[2].origin, "typed", "Enter must be typed: " + JSON.stringify(originRes.events[2]));
  assert.equal(originRes.events[3].origin, "typed", "Backspace must be typed: " + JSON.stringify(originRes.events[3]));
  assert.equal(originRes.events[4].origin, "other", "paste + typed letter before rest must be other, never typed (#2584)");
  assert.equal(originRes.events[5].origin, "orbit");
  assert.equal(originRes.events[5].saved, true);

  const abortRes = await host.eval(async path => {
    const { vault, workspace } = window.app;
    const { service } = window.app.plugins.plugins.orbit.pages;
    const file = await vault.create(path, "keep-me\n");
    const acClosed = new AbortController();
    const origProcess = vault.process;
    let activeController = acClosed;
    vault.process = async function (target, fn, options) {
      if (target === file) activeController.abort();
      return await origProcess.call(this, target, fn, options);
    };
    try {
      const closedOut = await service.turn(
        path,
        { is: "orbit", by: { person: "ada" }, module: "docmodel" },
        now => ({ write: now.raw + "aborted\n", then: () => true }),
        acClosed.signal,
      );
      const closedDisk = await vault.read(file);

      const leaf = workspace.getLeaf("tab");
      await leaf.openFile(file, { state: { mode: "source", source: true } });
      await new Promise(r => setTimeout(r, 120));
      const acOpen = new AbortController();
      activeController = acOpen;
      const openOut = await service.turn(
        path,
        { is: "orbit", by: { person: "ada" }, module: "docmodel" },
        now => ({ write: now.raw + "open-aborted\n", then: () => true }),
        acOpen.signal,
      );
      const openDoc = leaf.view.editor.cm.state.doc.toString();
      const openDisk = await vault.read(file);
      leaf.detach();
      return { closedOut, closedDisk, openOut, openDoc, openDisk };
    } finally {
      vault.process = origProcess;
    }
  }, abortPath);

  assert.equal(abortRes.closedOut, null);
  assert.equal(abortRes.closedDisk, "keep-me\n");
  assert.equal(abortRes.openOut, null, "aborted open turn must return null");
  assert.equal(abortRes.openDoc, "keep-me\n", "aborted open turn must roll back editor text");
  assert.equal(abortRes.openDisk, "keep-me\n");
  const realDisk = await readFile(join(vaultPath, abortPath), "utf8");
  assert.equal(realDisk, "keep-me\n");

  await host.eval(async path => {
    const { vault, workspace } = window.app;
    const file = await vault.create(path, "Line 1\nLine 2\n");
    const leaf = workspace.getLeaf("tab");
    await leaf.openFile(file, { state: { mode: "source", source: true } });
    await new Promise(r => setTimeout(r, 120));
    leaf.detach();
    await new Promise(r => setTimeout(r, 80));
  }, reopenPath);
  await writeFile(join(vaultPath, reopenPath), "Line 1 synced\nLine 2\n", "utf8");
  const reopenRes = await host.eval(async path => {
    const { vault, workspace } = window.app;
    const { service, engine } = window.app.plugins.plugins.orbit.pages;
    const baseWhileClosed = engine.diskBase(path);
    const file = vault.getAbstractFileByPath(path);
    await vault.adapter.reconcileInternalFile?.(path);
    const leaf = workspace.getLeaf("tab");
    await leaf.openFile(file, { state: { mode: "source", source: true } });
    await new Promise(r => setTimeout(r, 120));
    const cm = leaf.view.editor.cm;
    const startDoc = cm.state.doc.toString();
    cm.dispatch({
      changes: { from: 0, to: "Line 1 synced".length, insert: "Line 1 edited" },
      userEvent: "input.type",
    });
    const saved = await service.turn(
      path,
      { is: "orbit", by: { person: "ada" }, module: "docmodel" },
      now => ({ write: now.raw.replace("Line 2", "Line 2 orbit"), then: s => s }),
      new AbortController().signal,
    );
    const finalDoc = cm.state.doc.toString();
    const finalDisk = await vault.read(file);
    leaf.detach();
    return { baseWhileClosed, startDoc, saved, finalDoc, finalDisk };
  }, reopenPath);

  assert.equal(reopenRes.baseWhileClosed, undefined, "diskBase must be cleared after last pane closes");
  assert.equal(reopenRes.startDoc, "Line 1 synced\nLine 2\n");
  assert.equal(reopenRes.saved, true, "turn after close + external sync + reopen must succeed");
  assert.equal(reopenRes.finalDoc, "Line 1 edited\nLine 2 orbit\n");
  assert.equal(reopenRes.finalDisk, "Line 1 edited\nLine 2 orbit\n");
}

const files = await buildPlugin();
const env = await createEnv({ devices: [{ name: "pages", login: "maint" }] });
try {
  const [device] = env.devices;
  const config = join(device.vault, ".obsidian");
  await rename(join(config, "plugins"), join(device.dir, "legacy"));
  await writeFile(join(config, "community-plugins.json"), "[]");
  await mkdir(join(device.vault, "Orbit"), { recursive: true });
  writePlugin(join(config, "plugins", "orbit"), files);

  const host = new Host(device, { log: console.log });
  try {
    await host.launch();
    await host.openVault();
    await host.enablePlugins([]);

    await host.eval(() => {
      const leaf = window.app.workspace.getLeaf("tab");
      window.__origMdProto = {
        writeData: leaf.view?.constructor?.prototype?.writeData,
      };
      leaf.detach();
    });

    const desktopState = await enableOrbit(host);
    assert.equal(desktopState.desktop, true);
    assert.equal(desktopState.form, "computer");
    assert.deepEqual(desktopState.problems, []);
    console.log("Desktop Pages internals:", JSON.stringify(desktopState.internals));

    await runPagesSuite(host, device.vault, "desktop", true);

    await host.cdp.send("Performance.enable");
    await disableOrbit(host);
    await host.cdp.send("HeapProfiler.collectGarbage");
    const { metrics: mBefore } = await host.cdp.send("Performance.getMetrics");
    const listenersBefore = mBefore.find(m => m.name === "JSEventListeners").value;
    for (let i = 0; i < 3; i++) {
      await enableOrbit(host);
      await disableOrbit(host);
    }
    await host.cdp.send("HeapProfiler.collectGarbage");
    const { metrics: mAfter } = await host.cdp.send("Performance.getMetrics");
    const listenersAfter = mAfter.find(m => m.name === "JSEventListeners").value;
    assert.ok(listenersAfter <= listenersBefore, `JSEventListeners grew from ${listenersBefore} to ${listenersAfter}`);
    console.log(`Desktop Pages verified: 2 windows, real CodeMirror, IME composing, undo/cursor, sync slip + save + clash, honest origins, abort, clean unload (listeners ${listenersBefore} -> ${listenersAfter})`);

    await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const beforeOrigin = await host.eval(() => performance.timeOrigin);
    await host.eval(() => window.app.emulateMobile(true));
    await host.waitFor(
      origin => performance.timeOrigin !== origin && window.app?.workspace?.layoutReady,
      [beforeOrigin],
      { timeout: 30000, label: "phone emulation" },
    );
    await host.enablePlugins([]);

    const phoneState = await enableOrbit(host);
    assert.equal(phoneState.desktop, false);
    assert.equal(phoneState.form, "phone");
    assert.deepEqual(phoneState.problems, []);
    console.log("Phone Pages internals:", JSON.stringify(phoneState.internals));

    await runPagesSuite(host, device.vault, "phone", false);
    await disableOrbit(host);
    console.log("Phone emulation Pages verified: real CodeMirror, IME composing, sync slip + save + clash, honest origins, abort, clean unload");
  } finally {
    const report = await host.quit();
    assert.ok(report.gone && report.portClosed, JSON.stringify(report));
    assert.deepEqual(host.consoleErrors, []);
  }
} finally {
  await destroyEnv(env.root);
}
