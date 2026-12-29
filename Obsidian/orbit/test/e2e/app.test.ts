import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import {
  OrbitAppSession,
  acquireProfileLease,
  removeOnExit,
  storedRecord,
  verifyCleanQuit,
  type BuildRecord,
  type QuitProof,
} from "./app.ts";
import { runNegativeControls } from "./install-reopen.app.check.ts";

const manifest = { id: "orbit", name: "Orbit in Obsidian", version: "0.1.0-dev.24", minAppVersion: "1.15.0", isDesktopOnly: false };
const build: BuildRecord = { command: "unit", gitRef: "0".repeat(40), manifest, files: [] };

async function makeSession(root: string): Promise<OrbitAppSession> {
  const userdata = join(root, "userdata");
  const lease = await acquireProfileLease(userdata, "run-1");
  return new OrbitAppSession({
    name: "unit",
    root: join(root, "session"),
    vault: join(root, "vault"),
    userdata,
    home: join(root, "home"),
    pluginDir: join(root, "vault", ".obsidian", "plugins", "orbit"),
    lease,
    build,
    deadlineAt: Date.now() + 60_000,
    log: () => {},
  });
}

interface FakeInstance {
  _loaded?: boolean;
  running?: unknown;
  ready?: Promise<unknown>;
}

interface FakeApp {
  appId: string;
  plugins: {
    isEnabled: () => boolean;
    manifests: Record<string, { id?: string; version?: string }>;
    plugins: Record<string, FakeInstance | undefined>;
    enabledPlugins: Set<string>;
    loadingPluginId?: string | null;
  };
  commands: { listCommands: () => { id: string }[] };
}

function fakeAppOf(orbit: FakeInstance | undefined, trusted = true): FakeApp {
  return {
    appId: "app-unit",
    plugins: {
      isEnabled: () => trusted,
      manifests: { orbit: { id: manifest.id, version: manifest.version } },
      plugins: orbit ? { orbit } : {},
      enabledPlugins: new Set(orbit ? ["orbit"] : []),
      loadingPluginId: null,
    },
    commands: { listCommands: () => [{ id: "orbit:config.open" }] },
  };
}

async function withStubHost(app: FakeApp, body: (tracker: { waitForLoads: number }) => Promise<void>): Promise<void> {
  const saved = {
    app: (globalThis as unknown as Record<string, unknown>)["app"],
    launch: Host.prototype.launch,
    openVault: Host.prototype.openVault,
    quit: Host.prototype.quit,
    eval: Host.prototype.eval,
    waitForPluginLoads: Host.prototype.waitForPluginLoads,
  };
  const tracker = { waitForLoads: 0 };
  (globalThis as unknown as Record<string, unknown>)["app"] = app;
  Host.prototype.launch = async () => {};
  Host.prototype.openVault = async () => {};
  Host.prototype.quit = async () => ({ name: "unit", pid: 0, how: "app.quit", gone: true, portClosed: true });
  Host.prototype.eval = async <T, A extends unknown[]>(fn: (...args: A) => T | Promise<T>, ...args: A): Promise<T> => fn(...args);
  Host.prototype.waitForPluginLoads = async () => { tracker.waitForLoads += 1; return true; };
  try {
    await body(tracker);
  } finally {
    Host.prototype.launch = saved.launch;
    Host.prototype.openVault = saved.openVault;
    Host.prototype.quit = saved.quit;
    Host.prototype.eval = saved.eval;
    Host.prototype.waitForPluginLoads = saved.waitForPluginLoads;
    if (saved.app === undefined) delete (globalThis as unknown as Record<string, unknown>)["app"];
    else (globalThis as unknown as Record<string, unknown>)["app"] = saved.app;
  }
}

async function tempDir(t: TestContext, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

test("startup launch checks restricted mode before waiting on plugin loads", async t => {
  const session = await makeSession(await tempDir(t, "orbit-launch-restricted-"));
  try {
    await withStubHost(fakeAppOf(undefined, false), async tracker => {
      await assert.rejects(session.launch(), /restricted mode/);
      assert.equal(tracker.waitForLoads, 0, "restricted mode must fail immediately, not after waitForPluginLoads");
    });
  } finally {
    await session.close();
  }
});

test("startup launch awaits OrbitPlugin.ready and resolves only when plugin.running is set", async t => {
  const session = await makeSession(await tempDir(t, "orbit-launch-ready-"));
  let release: (() => void) | undefined;
  let released = false;
  let resolvedBeforeRelease = false;
  const ready = new Promise<void>(done => { release = done; });
  const orbit: FakeInstance = { _loaded: true, running: undefined, ready };
  try {
    await withStubHost(fakeAppOf(orbit), async tracker => {
      const pending = session.launch().then(proof => {
        if (!released) resolvedBeforeRelease = true;
        return proof;
      });
      for (const end = Date.now() + 5_000; tracker.waitForLoads === 0 && Date.now() < end;) await new Promise(r => setTimeout(r, 5));
      assert.equal(tracker.waitForLoads, 1);
      for (let turn = 0; turn < 20 && !resolvedBeforeRelease; turn++) await new Promise(r => setTimeout(r, 5));
      orbit.running = { started: true };
      released = true;
      release?.();
      const proof = await pending;
      assert.equal(resolvedBeforeRelease, false, "launch must await OrbitPlugin.ready instead of resolving on _loaded");
      assert.equal(proof.enableMode, "startup");
      assert.equal(Boolean(orbit.running), true);
    });
  } finally {
    await session.close();
  }
});

test("startup launch names plugin id, manifest and load state when ready leaves Orbit not running", async t => {
  const session = await makeSession(await tempDir(t, "orbit-launch-not-running-"));
  const orbit: FakeInstance = { _loaded: true, running: undefined, ready: Promise.resolve() };
  try {
    await withStubHost(fakeAppOf(orbit), async () => {
      await assert.rejects(session.launch(), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /plugin\.running/);
        assert.match(error.message, /"id":"orbit"/);
        assert.match(error.message, /0\.1\.0-dev\.24/);
        assert.match(error.message, /loadsSettled/);
        return true;
      });
    });
  } finally {
    await session.close();
  }
});

test("storedRecord encodes LevelDB varint length and Latin-1 or UTF-16LE tag", () => {
  assert.deepEqual(storedRecord("language", "zh"), Buffer.concat([
    Buffer.from("language"), Buffer.from([3, 1]), Buffer.from("zh", "latin1"),
  ]));
  const longLatin = "é".repeat(130);
  assert.deepEqual(storedRecord("k", longLatin), Buffer.concat([
    Buffer.from("k"), Buffer.from([0x83, 0x01]), Buffer.from([1]), Buffer.from(longLatin, "latin1"),
  ]));
  const chinese = "中".repeat(100);
  const utf16 = Buffer.from(chinese, "utf16le");
  assert.deepEqual(storedRecord("title", chinese), Buffer.concat([
    Buffer.from("title"), Buffer.from([0xc9, 0x01]), Buffer.from([0]), utf16,
  ]));
  assert.deepEqual(storedRecord("title", "轨道"), Buffer.concat([
    Buffer.from("title"), Buffer.from([5]), Buffer.from([0]), Buffer.from("轨道", "utf16le"),
  ]));
});

test("crash refuses a non-positive Obsidian pid before killing or quitting", async () => {
  const session = Object.create(OrbitAppSession.prototype) as OrbitAppSession;
  Object.defineProperty(session, "host", { get: () => ({ pid: 0 }) });
  let quitCalled = false;
  Object.defineProperty(session, "quit", { value: async () => { quitCalled = true; } });
  await assert.rejects(session.crash(), /positive pid/);
  assert.equal(quitCalled, false);
});

test("verifyCleanQuit accepts app.quit and rejects forced SIGTERM and SIGKILL exits", () => {
  const clean: QuitProof = { pid: 1234, port: 9300, how: "app.quit", gone: true, portClosed: true, remainingProfilePids: 0, ownedPidsGone: true };
  verifyCleanQuit(clean);
  for (const how of ["SIGTERM", "SIGKILL", "taskkill /F"]) {
    assert.throws(() => verifyCleanQuit({ ...clean, how }), /app\.quit/);
  }
});

test("ownership controls exercise OrbitAppSession.launch itself for lease, process and port refusal", async t => {
  const base = await tempDir(t, "orbit-guard-controls-");
  const result = await runNegativeControls(base);
  assert.equal(result.cleanupGone, true);
  assert.deepEqual(result.ownershipRefused, ["leased-profile", "running-profile-process", "busy-debug-port"]);
  assert.ok(result.persistenceRejected.includes("not-running-plugin"));
});

test("interrupt exit 130 removes the outer scratch folder and its pre-existing file", async t => {
  const work = await tempDir(t, "orbit-interrupt-work-");
  const outer = await mkdtemp(join(work, "outer-"));
  const file = join(outer, "preexisting-ab12cd34.txt");
  await writeFile(file, "synthetic-preexisting-file-must-survive");
  const appUrl = pathToFileURL(join(import.meta.dirname, "app.ts")).href;
  const childFile = join(work, "child.mjs");
  const childSource = [
    "import { writeFileSync } from \"node:fs\";",
    "import { join } from \"node:path\";",
    "import { OrbitAppSession, acquireProfileLease, removeOnExit } from " + JSON.stringify(appUrl) + ";",
    "const [outer, readyFile] = process.argv.slice(2);",
    "const userdata = join(outer, \"userdata\");",
    "const lease = await acquireProfileLease(userdata, \"interrupt-run\");",
    "const session = new OrbitAppSession({ name: \"interrupt\", root: join(outer, \"inner\"), vault: join(outer, \"vault\"), userdata, home: join(outer, \"home\"), pluginDir: join(outer, \"vault\", \".obsidian\", \"plugins\", \"orbit\"), lease, build: " + JSON.stringify(build) + ", deadlineAt: Date.now() + 60000, log: () => {} });",
    "removeOnExit(outer);",
    "writeFileSync(readyFile, \"ready\");",
    "setInterval(() => {}, 1000);",
  ].join("\n");
  await writeFile(childFile, childSource);
  const readyFile = join(work, "ready");
  const child = spawn(process.execPath, [childFile, outer, readyFile], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += String(chunk); });
  try {
    for (const end = Date.now() + 10_000; !existsSync(readyFile); await new Promise(done => setTimeout(done, 30))) {
      if (Date.now() > end || child.exitCode !== null) throw new Error("child did not become ready: " + stderr);
    }
    child.kill("SIGINT");
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done, fail) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); fail(new Error("interrupted child did not exit within 10s")); }, 10_000);
      child.once("exit", (code, signal) => { clearTimeout(timer); done({ code, signal }); });
    });
    assert.equal(result.code, 130, stderr);
    assert.equal(existsSync(outer), false, "outer scratch folder and its pre-existing file must be removed on interrupt");
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await rm(outer, { recursive: true, force: true });
  }
});
