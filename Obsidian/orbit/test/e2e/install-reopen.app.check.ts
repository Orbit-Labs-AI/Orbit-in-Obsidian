import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { assertIsolated } from "../../../orbit-collab-core/e2e/env.mjs";
import { profileProcesses } from "../../../orbit-collab-core/e2e/host.mjs";
import {
  OrbitAppSession,
  acquireProfileLease,
  isPidAlive,
  openOrbitApp,
  OwnershipError,
  removeOnExit,
  sha256Of,
  verifyCleanQuit,
  type CleanupProof,
  type DiskFileState,
  type OrbitInspection,
  type PluginManifestInfo,
} from "./app.ts";
import { pastFirstPage } from "./hand.ts";

const syntheticHeading = "# \u8f68\u9053\u5355\u5305\u5b89\u88c5\u9a8c\u6536";
const syntheticBody = "\u7a7a\u5e93\u5b89\u88c5\u4e0e\u91cd\u542f\u6301\u4e45\u5316\u5408\u6210\u6837\u672c\uff1a\u4e2d\u6587\u4e0e\u7f16\u53f7 2026-24\u3002";
const expectedNoteText = syntheticHeading + "\n\n" + syntheticBody;
const expectedNoteBytes = Buffer.byteLength(expectedNoteText, "utf8");
const expectedNoteSha256 = sha256Of(Buffer.from(expectedNoteText, "utf8"));

interface EditorWindowShape {
  app: {
    vault: {
      getMarkdownFiles(): Array<{ path: string }>;
      getAbstractFileByPath(path: string): { path: string } | null;
    };
    commands: {
      executeCommandById(id: string): boolean;
    };
    workspace: {
      activeEditor?: {
        file?: { path?: string } | null;
        editor?: { getValue(): string };
      } | null;
      getLeaf(newLeaf?: boolean): {
        openFile(file: { path: string }): Promise<void>;
      };
    };
  };
  document: Document;
}

export function verifyLoadedOrbit(inspection: OrbitInspection, expected: PluginManifestInfo): void {
  assert.equal(inspection.orbit.present, true, "orbit manifest must be discovered by Obsidian");
  assert.equal(inspection.orbit.enabled, true, "orbit must be in enabledPlugins");
  assert.equal(inspection.orbit.loaded, true, "orbit plugin instance must be loaded");
  assert.equal(inspection.orbit.running, true, "orbit plugin kernel must be running");
  assert.equal(inspection.orbit.id, expected.id, "loaded plugin id must match production manifest");
  assert.equal(inspection.orbit.version, expected.version, "loaded plugin version must match production manifest");
  assert.equal(inspection.orbit.name, expected.name, "loaded plugin name must match production manifest");
  assert.deepEqual(inspection.legacyOrbitIds, [], "no dev.23 orbit-* plugin may be installed or loaded");
  assert.deepEqual(
    inspection.installedManifests.map(item => item.id),
    [expected.id],
    "orbit must be the only installed community plugin",
  );
  assert.deepEqual(inspection.loadedPlugins, [expected.id], "orbit must be the only loaded community plugin");
  assert.deepEqual(inspection.enabledPlugins, [expected.id], "orbit must be the only enabled community plugin");
  assert.deepEqual(inspection.consoleErrors, [], "Obsidian console must have zero errors");
}

export function verifyNotePersistence(disk: DiskFileState, editorText: string, expectedText: string): void {
  const expectedBuf = Buffer.from(expectedText, "utf8");
  const expectedHash = sha256Of(expectedBuf);
  assert.equal(disk.exists, true, "note file must exist on disk: " + disk.relPath);
  assert.equal(disk.bytes, expectedBuf.length, "note disk byte count must match UTF-8 payload");
  assert.equal(disk.sha256, expectedHash, "note disk SHA-256 must match UTF-8 payload");
  assert.equal(disk.text, expectedText, "note disk text must match expected CJK payload");
  assert.equal(editorText, expectedText, "editor text must match expected CJK payload");
}

export async function runNegativeControls(baseTmp: string): Promise<{
  persistenceRejected: string[];
  ownershipRefused: string[];
  cleanupGone: boolean;
}> {
  const persistenceRejected: string[] = [];
  const manifest: PluginManifestInfo = {
    id: "orbit",
    name: "Orbit in Obsidian",
    version: "0.1.0-dev.24",
    minAppVersion: "1.15.0",
    isDesktopOnly: false,
  };
  const validInspection: OrbitInspection = {
    loadedPlugins: ["orbit"],
    enabledPlugins: ["orbit"],
    installedManifests: [{ id: "orbit", version: manifest.version }],
    orbit: {
      present: true,
      loaded: true,
      running: true,
      enabled: true,
      id: manifest.id,
      version: manifest.version,
      name: manifest.name,
      minAppVersion: manifest.minAppVersion,
    },
    legacyOrbitIds: [],
    entries: { commands: [], settingTabs: [], ribbonLabels: [], viewTypes: [], wired: false },
    consoleErrors: [],
  };
  const validDisk: DiskFileState = {
    relPath: "Untitled.md",
    exists: true,
    bytes: expectedNoteBytes,
    sha256: expectedNoteSha256,
    text: expectedNoteText,
  };

  assert.throws(
    () => verifyNotePersistence({ relPath: "Untitled.md", exists: false, bytes: 0, sha256: null, text: null }, expectedNoteText, expectedNoteText),
    /exist on disk/,
  );
  persistenceRejected.push("missing-disk-file");

  const corruptedText = syntheticHeading + "\n\n" + "\u635f\u574f\u7684\u6587\u672c";
  assert.throws(
    () => verifyNotePersistence({
      relPath: "Untitled.md",
      exists: true,
      bytes: Buffer.byteLength(corruptedText, "utf8"),
      sha256: sha256Of(corruptedText),
      text: corruptedText,
    }, expectedNoteText, expectedNoteText),
    /byte count|SHA-256/,
  );
  persistenceRejected.push("corrupted-disk-bytes");

  assert.throws(
    () => verifyNotePersistence(validDisk, syntheticHeading, expectedNoteText),
    /editor text/,
  );
  persistenceRejected.push("mismatched-editor-text");

  assert.throws(
    () => verifyLoadedOrbit({
      ...validInspection,
      orbit: { ...validInspection.orbit, version: "0.1.0-dev.23" },
    }, manifest),
    /version/,
  );
  persistenceRejected.push("wrong-plugin-version");

  assert.throws(
    () => verifyLoadedOrbit({
      ...validInspection,
      loadedPlugins: [],
      orbit: { ...validInspection.orbit, loaded: false },
    }, manifest),
    /loaded/,
  );
  persistenceRejected.push("unloaded-plugin");

  assert.throws(
    () => verifyLoadedOrbit({
      ...validInspection,
      orbit: { ...validInspection.orbit, running: false },
    }, manifest),
    /running/,
  );
  persistenceRejected.push("not-running-plugin");

  assert.throws(
    () => verifyLoadedOrbit({
      ...validInspection,
      installedManifests: [{ id: "orbit", version: manifest.version }, { id: "orbit-board", version: "0.1.0-dev.23" }],
      legacyOrbitIds: ["orbit-board"],
    }, manifest),
    /dev\.23/,
  );
  persistenceRejected.push("legacy-orbit-plugin-present");

  const isolated = await assertIsolated(baseTmp);
  const negRoot = await mkdtemp(join(isolated, "orbit-neg-"));
  const ownershipRefused: string[] = [];
  const userdata = join(negRoot, "userdata");
  await mkdir(userdata, { recursive: true });
  const lease = await acquireProfileLease(userdata, "holder-1");
  const session = new OrbitAppSession({
    name: "orbit-negative",
    root: negRoot,
    vault: join(negRoot, "vault-orbit"),
    userdata,
    home: join(negRoot, "home"),
    pluginDir: join(negRoot, "vault-orbit", ".obsidian", "plugins", "orbit"),
    lease,
    build: { command: "negative-controls", gitRef: "0".repeat(40), manifest, files: [] },
    deadlineAt: Date.now() + 30_000,
    log: () => {},
  });
  try {
    const sentinelPath = join(userdata, "preexisting.txt");
    const sentinelText = "preserve-existing-profile-file";
    await writeFile(sentinelPath, sentinelText);
    const leaseJson = await readFile(lease.path, "utf8");

    await assert.rejects(acquireProfileLease(userdata, "contender-2"), error => error instanceof OwnershipError);
    await writeFile(lease.path, JSON.stringify({ ownerPid: 999_999, runId: "other-holder", acquiredAt: new Date().toISOString() }) + "\n");
    await assert.rejects(session.launch(), error => error instanceof OwnershipError);
    assert.equal(await readFile(sentinelPath, "utf8"), sentinelText, "refused leased launch must preserve existing files");
    ownershipRefused.push("leased-profile");
    await writeFile(lease.path, leaseJson);

    const squatter = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", "--user-data-dir=" + userdata], { stdio: "ignore" });
    try {
      for (const end = Date.now() + 5_000; Date.now() < end;) {
        if ((await profileProcesses(userdata)).some(row => row.pid === squatter.pid)) break;
        await new Promise(done => setTimeout(done, 50));
      }
      await assert.rejects(session.launch(), error => error instanceof OwnershipError);
      assert.ok(squatter.pid !== undefined && isPidAlive(squatter.pid), "a refused launch must not kill a pre-existing process");
      assert.equal(await readFile(sentinelPath, "utf8"), sentinelText, "refused running-profile launch must preserve existing files");
      ownershipRefused.push("running-profile-process");
    } finally {
      if (squatter.exitCode === null) squatter.kill("SIGKILL");
      await once(squatter, "exit");
    }
    for (const end = Date.now() + 5_000; (await profileProcesses(userdata)).length > 0 && Date.now() < end;) {
      await new Promise(done => setTimeout(done, 50));
    }

    const server = createServer();
    await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", () => done()); });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      await assert.rejects(session.launch({ port: address.port }), error => error instanceof OwnershipError);
      assert.equal(await readFile(sentinelPath, "utf8"), sentinelText, "refused busy-port launch must preserve existing files");
      ownershipRefused.push("busy-debug-port");
    } finally {
      await new Promise<void>(done => server.close(() => done()));
    }
  } finally {
    await session.close();
    await rm(negRoot, { recursive: true, force: true });
  }

  const cleanupGone = !existsSync(negRoot);
  assert.equal(cleanupGone, true, "negative control temporary directory must be removed");
  return { persistenceRejected, ownershipRefused, cleanupGone };
}

async function createAndTypeCjkNote(session: Awaited<ReturnType<typeof openOrbitApp>>): Promise<{
  noteRelPath: string;
  editorText: string;
  disk: DiskFileState;
}> {
  const host = session.host;
  const initialCount = await host.eval(() => {
    const w = globalThis as unknown as EditorWindowShape;
    return w.app.vault.getMarkdownFiles().length;
  });
  assert.equal(initialCount, 0, "synthetic vault must start with zero markdown notes");

  const triggered = await host.eval(() => {
    const w = globalThis as unknown as EditorWindowShape;
    return w.app.commands.executeCommandById("file-explorer:new-file");
  });
  assert.equal(triggered, true, "Obsidian file-explorer:new-file command must succeed");

  const createdPath = await host.waitFor(() => {
    const w = globalThis as unknown as EditorWindowShape;
    const path = w.app.workspace.activeEditor?.file?.path;
    const content = w.document.querySelector(".workspace-leaf.mod-active .cm-content");
    if (!path || !content) return null;
    const rect = content.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? path : null;
  }, [], { timeout: Math.min(20_000, session.assertWithinDeadline("new note editor")), interval: 100, label: "active markdown editor" });
  assert.ok(typeof createdPath === "string" && createdPath.length > 0, "new note path must be non-empty");
  const noteRelPath: string = createdPath;

  const point = await host.eval(() => {
    const w = globalThis as unknown as EditorWindowShape;
    const content = w.document.querySelector(".workspace-leaf.mod-active .cm-content");
    if (!content) return null;
    const rect = content.getBoundingClientRect();
    return { x: Math.round(rect.left + Math.min(40, rect.width / 2)), y: Math.round(rect.top + Math.min(18, rect.height / 2)) };
  });
  assert.ok(point, "active editor .cm-content must have a visible bounding box");
  assert.ok(host.cdp, "CDP session must be attached before keyboard input");

  await host.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await host.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });

  const editorFocused = await host.waitFor(() => {
    const w = globalThis as unknown as EditorWindowShape;
    const active = w.document.activeElement;
    return Boolean(active && active.closest(".workspace-leaf.mod-active .cm-content"));
  }, [], { timeout: 5_000, interval: 50, label: "editor body focus" });
  assert.equal(editorFocused, true, "normal editor body (.cm-content) must hold focus before typing");

  await host.type(syntheticHeading);
  await host.key("Enter", "Enter", 13);
  await host.key("Enter", "Enter", 13);
  await host.type(syntheticBody);

  const saveModifiers = process.platform === "darwin" ? 4 : 2;
  await host.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "s", code: "KeyS", windowsVirtualKeyCode: 83, modifiers: saveModifiers });
  await host.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "s", code: "KeyS", windowsVirtualKeyCode: 83, modifiers: saveModifiers });

  let disk: DiskFileState = { relPath: noteRelPath, exists: false, bytes: 0, sha256: null, text: null };
  const saveDeadline = Math.min(Date.now() + 15_000, Date.now() + session.assertWithinDeadline("disk flush"));
  while (Date.now() < saveDeadline) {
    disk = await session.readVaultFile(noteRelPath);
    if (disk.exists && disk.sha256 === expectedNoteSha256) break;
    await new Promise(resolvePromise => setTimeout(resolvePromise, 200));
  }

  const editorText = await host.eval(() => {
    const w = globalThis as unknown as EditorWindowShape;
    return w.app.workspace.activeEditor?.editor?.getValue() ?? "";
  });
  verifyNotePersistence(disk, editorText, expectedNoteText);
  return { noteRelPath, editorText, disk };
}

async function verifyReopenedNote(session: Awaited<ReturnType<typeof openOrbitApp>>, noteRelPath: string): Promise<{
  editorText: string;
  domContainsBody: boolean;
  disk: DiskFileState;
}> {
  const host = session.host;
  const opened = await host.waitFor(async targetPath => {
    const w = globalThis as unknown as EditorWindowShape;
    const file = w.app.vault.getAbstractFileByPath(targetPath);
    if (!file) return false;
    if (w.app.workspace.activeEditor?.file?.path !== targetPath) {
      await w.app.workspace.getLeaf(false).openFile(file);
    }
    return w.app.workspace.activeEditor?.file?.path === targetPath && Boolean(w.document.querySelector(".workspace-leaf.mod-active .cm-content"));
  }, [noteRelPath], { timeout: Math.min(20_000, session.assertWithinDeadline("reopened note")), interval: 150, label: "reopened note in editor" });
  assert.equal(opened, true, "reopened vault must display the persisted note");

  const editorState = await host.eval(expectedBody => {
    const w = globalThis as unknown as EditorWindowShape;
    const editorText = w.app.workspace.activeEditor?.editor?.getValue() ?? "";
    const domText = w.document.querySelector(".workspace-leaf.mod-active .cm-content")?.textContent ?? "";
    return { editorText, domContainsBody: domText.includes(expectedBody) };
  }, syntheticBody);

  const disk = await session.readVaultFile(noteRelPath);
  verifyNotePersistence(disk, editorState.editorText, expectedNoteText);
  assert.equal(editorState.domContainsBody, true, "reopened editor DOM must render the synthetic CJK text");
  return { editorText: editorState.editorText, domContainsBody: editorState.domContainsBody, disk };
}

export async function runInstallReopenCheck(options: { deadlineMs?: number; negativeOnly?: boolean } = {}) {
  const baseTmp = process.env["ORBIT_E2E_TMP"] ?? tmpdir();
  const negativeControls = await runNegativeControls(baseTmp);
  if (options.negativeOnly) {
    return { ok: true, mode: "negative-only", negativeControls };
  }

  const isolated = await assertIsolated(baseTmp);
  const outerDir = await mkdtemp(join(isolated, "orbit-install-outer-"));
  const stopOuterCleanup = removeOnExit(outerDir);
  const siblingPath = join(outerDir, "preexisting-" + randomUUID().slice(0, 8) + ".txt");
  const siblingContent = "synthetic-preexisting-file-must-survive";
  const siblingSha = sha256Of(siblingContent);
  await writeFile(siblingPath, siblingContent);

  let session: Awaited<ReturnType<typeof openOrbitApp>> | null = null;
  let cleanup: CleanupProof | null = null;
  try {
    session = await openOrbitApp({
      name: "orbit-install",
      tmp: outerDir,
      deadlineMs: options.deadlineMs ?? Number(process.env["ORBIT_E2E_DEADLINE_MS"] || 120_000),
    });

    const launch1 = await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    const beforeInspection = await session.inspectOrbit();
    verifyLoadedOrbit(beforeInspection, session.build.manifest);

    const typed = await createAndTypeCjkNote(session);

    const quit1 = await session.quit();
    verifyCleanQuit(quit1);
    assert.equal(isPidAlive(launch1.pid), false, "first Obsidian PID must not be alive after quit");

    const diskWhileStopped = await session.readVaultFile(typed.noteRelPath);
    assert.equal(diskWhileStopped.exists, true, "note must remain on disk while Obsidian is stopped");
    assert.equal(diskWhileStopped.bytes, typed.disk.bytes, "note bytes must stay intact while stopped");
    assert.equal(diskWhileStopped.sha256, typed.disk.sha256, "note SHA-256 must stay intact while stopped");

    const launch2 = await session.launch({ enableOrbit: false });
    assert.notEqual(launch2.pid, launch1.pid, "reopened Obsidian must run in a new OS process");

    const afterInspection = await session.inspectOrbit();
    verifyLoadedOrbit(afterInspection, session.build.manifest);

    const reopened = await verifyReopenedNote(session, typed.noteRelPath);
    assert.equal(reopened.disk.sha256, typed.disk.sha256, "persisted SHA-256 after restart must equal pre-restart SHA-256");

    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true, "all launched processes must be gone after close");
    assert.equal(cleanup.allPortsClosed, true, "all debug ports must be closed after close");
    assert.equal(cleanup.leaseReleased, true, "profile lease must be released after close");
    assert.equal(cleanup.dirRemoved, true, "private root directory must be removed");
    assert.equal(cleanup.dirGone, true, "private root directory must not exist after close");

    const siblingAfter = await readFile(siblingPath, "utf8");
    const preexistingFilePreserved = sha256Of(siblingAfter) === siblingSha;
    assert.equal(preexistingFilePreserved, true, "pre-existing sibling file must remain untouched");

    await rm(outerDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    const outerDirGone = !existsSync(outerDir);
    assert.equal(outerDirGone, true, "outer scratch directory must be removed");

    const limitations: string[] = [
      "Plain editor CJK note creation/persistence proves clean single-package install and vault persistence across restart; it is NOT evidence of tasks, comments, settings, or export.",
    ];
    if (!beforeInspection.entries.wired) {
      limitations.push("No Orbit command, settings tab, ribbon action, or custom view is wired in Obsidian/orbit/src/main.ts on this commit yet.");
    }

    return {
      ok: true,
      mode: "full",
      build: session.build,
      negativeControls,
      beforeRestart: {
        pid: launch1.pid,
        port: launch1.port,
        obsidian: launch1.userAgent,
        enableMode: launch1.enableMode,
        orbitLoaded: beforeInspection.orbit.loaded,
        orbitEnabled: beforeInspection.orbit.enabled,
        orbitId: beforeInspection.orbit.id,
        orbitVersion: beforeInspection.orbit.version,
        onlyOrbitPlugin: beforeInspection.installedManifests.length === 1 && beforeInspection.legacyOrbitIds.length === 0,
        legacyOrbitIds: beforeInspection.legacyOrbitIds,
        orbitEntries: beforeInspection.entries,
        noteRelPath: typed.noteRelPath,
        diskBytes: typed.disk.bytes,
        diskSha256: typed.disk.sha256,
        editorMatchesDisk: typed.editorText === typed.disk.text,
        consoleErrors: beforeInspection.consoleErrors.length,
      },
      quitBeforeRestart: {
        how: quit1.how,
        gone: quit1.gone,
        portClosed: quit1.portClosed,
        remainingProfilePids: quit1.remainingProfilePids,
        ownedPidsGone: quit1.ownedPidsGone,
        diskIntactWhileStopped: diskWhileStopped.sha256 === typed.disk.sha256,
      },
      afterRestart: {
        pid: launch2.pid,
        newProcess: launch2.pid !== launch1.pid,
        port: launch2.port,
        obsidian: launch2.userAgent,
        enableMode: launch2.enableMode,
        orbitLoaded: afterInspection.orbit.loaded,
        orbitEnabled: afterInspection.orbit.enabled,
        orbitId: afterInspection.orbit.id,
        orbitVersion: afterInspection.orbit.version,
        onlyOrbitPlugin: afterInspection.installedManifests.length === 1 && afterInspection.legacyOrbitIds.length === 0,
        legacyOrbitIds: afterInspection.legacyOrbitIds,
        orbitEntries: afterInspection.entries,
        noteRelPath: typed.noteRelPath,
        diskBytes: reopened.disk.bytes,
        diskSha256: reopened.disk.sha256,
        shaMatchesBeforeRestart: reopened.disk.sha256 === typed.disk.sha256,
        editorMatchesDisk: reopened.editorText === reopened.disk.text,
        domContainsBody: reopened.domContainsBody,
        consoleErrors: afterInspection.consoleErrors.length,
      },
      cleanup: {
        ...cleanup,
        preexistingFilePreserved,
        outerDirGone,
      },
      limitations,
    };
  } finally {
    if (session && !cleanup) {
      const teardown = await session.close().catch(error => {
        console.error("Cleanup error:", error instanceof Error ? error.message : String(error));
        return null;
      });
      if (teardown && (!teardown.allPidsGone || !teardown.allPortsClosed || !teardown.dirGone)) {
        console.error("Incomplete teardown:", JSON.stringify(teardown));
      }
    }
    if (existsSync(outerDir)) {
      await rm(outerDir, { recursive: true, force: true }).catch(() => {});
    }
    stopOuterCleanup();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      timeout: { type: "string" },
      "negative-only": { type: "boolean" },
    },
  });
  const parsedTimeout = values.timeout !== undefined ? Number(values.timeout) : undefined;
  if (parsedTimeout !== undefined && (!Number.isFinite(parsedTimeout) || parsedTimeout < 10_000)) {
    throw new Error("Expected --timeout to be at least 10000 ms");
  }
  const result = await runInstallReopenCheck({
    ...(parsedTimeout !== undefined ? { deadlineMs: parsedTimeout } : {}),
    ...(values["negative-only"] ? { negativeOnly: true } : {}),
  });
  console.log(JSON.stringify(result, null, 2));
}
