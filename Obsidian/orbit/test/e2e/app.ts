import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, win32 } from "node:path";
import { promisify } from "node:util";
import { assertIsolated, prepareProfile } from "../../../orbit-collab-core/e2e/env.mjs";
import { Host, onInterrupt, profileProcesses, stopProcess, type ProcessRow, type QuitReport } from "../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../scripts/build.ts";
import { removeFolder, removeFolderSync } from "./cleanup.ts";

const execFileAsync = promisify(execFile);
const packageRoot = resolve(import.meta.dirname, "../..");
const repoRoot = resolve(import.meta.dirname, "../../../..");
const leaseFilename = ".orbit-app-lease.json";
const defaultDeadlineMs = 120_000;
const defaultPollMs = 150;
const storageWaitMs = 15_000;

export class OwnershipError extends Error {
  override readonly name = "OwnershipError";
}

export class DeadlineError extends Error {
  override readonly name = "DeadlineError";
}

export interface BuiltFileDigest {
  name: string;
  bytes: number;
  sha256: string;
}

export interface PluginManifestInfo {
  id: string;
  name: string;
  version: string;
  minAppVersion: string;
  isDesktopOnly: boolean;
}

export interface BuildRecord {
  command: string;
  gitRef: string;
  manifest: PluginManifestInfo;
  files: BuiltFileDigest[];
}

export interface ProfileLease {
  path: string;
  userdata: string;
  runId: string;
  ownerPid: number;
  acquiredAt: string;
}

export interface GuardLaunchOptions {
  userdata: string;
  port: number;
  checkProcesses?: (userdata: string) => Promise<ProcessRow[]>;
  checkPort?: (port: number) => Promise<boolean>;
}

export interface LaunchProof {
  launchNumber: number;
  pid: number;
  port: number;
  userAgent: string;
  enableMode: "enable" | "startup";
}

export interface QuitProof {
  pid: number;
  port: number;
  how: string;
  gone: boolean;
  portClosed: boolean;
  remainingProfilePids: number;
  ownedPidsGone: boolean;
}

export interface CleanupProof {
  quits: QuitProof[];
  leaseReleased: boolean;
  dirRemoved: boolean;
  dirGone: boolean;
  allPidsGone: boolean;
  allPortsClosed: boolean;
}

export interface OrbitEntrySummary {
  commands: string[];
  settingTabs: string[];
  ribbonLabels: string[];
  viewTypes: string[];
  wired: boolean;
}

export interface OrbitInspection {
  loadedPlugins: string[];
  enabledPlugins: string[];
  installedManifests: Array<{ id: string; version: string | null }>;
  orbit: {
    present: boolean;
    loaded: boolean;
    running: boolean;
    enabled: boolean;
    id: string | null;
    version: string | null;
    name: string | null;
    minAppVersion: string | null;
  };
  legacyOrbitIds: string[];
  entries: OrbitEntrySummary;
  consoleErrors: string[];
}

export interface DiskFileState {
  relPath: string;
  exists: boolean;
  bytes: number;
  sha256: string | null;
  text: string | null;
}

export interface OrbitAppOptions {
  name?: string;
  vaultName?: string;
  tmp?: string;
  deadlineMs?: number;
  seedFiles?: Record<string, string | Buffer>;
  guide?: boolean;
  log?: (line: string) => void;
}

interface ObsidianAppShape {
  appId: string;
  plugins: {
    isEnabled(): boolean;
    manifests: Record<string, { id?: string; name?: string; version?: string; minAppVersion?: string }>;
    plugins: Record<string, { _loaded?: boolean; running?: unknown; ready?: Promise<unknown> } | undefined>;
    enabledPlugins: Set<string>;
    loadingPluginId?: string | null;
  };
  commands: {
    listCommands(): { id: string }[];
  };
  setting?: {
    pluginTabs?: Array<{ id?: string; name?: string; plugin?: unknown }>;
  };
  workspace: {
    leftRibbon?: { items?: Array<{ id?: string; title?: string }> };
    containerEl?: HTMLElement;
  };
  viewRegistry?: {
    viewByType?: Record<string, unknown>;
  };
}

interface ObsidianWindowShape {
  app: ObsidianAppShape;
  navigator: Navigator;
  localStorage: Storage;
  require(id: "@electron/remote"): { getCurrentWebContents(): { session: { flushStorageData(): void } } };
}

export function sha256Of(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function levelDbVarint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value >>> 0;
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  bytes.push(rest);
  return bytes;
}

export function guideOffSettings(): string {
  const body = JSON.stringify({
    rows: [["system", 0, 0, [0], [["values/system.module-guides", [[0, { value: false }]]]], null, null, null]],
    stamps: [{ act: "sh2j985agb9l.1", n: 1, at: "2026-12-29T00:00:00.000Z", by: { person: "me" }, device: null }],
  });
  return body.slice(0, -1) + `,"sum":"${sha256Of(body).slice(0, 20)}"}`;
}

/** Replaces the whole device.config.device-settings record, so it belongs only before Orbit's first start. */
export async function seedGuideOffProfile(record: string, mobile: boolean): Promise<string> {
  const app = (globalThis as unknown as { app: { appId?: string; isMobile?: boolean; vault: { adapter: { getBasePath?: () => string } } } }).app;
  const folder = mobile ? app.appId : app.vault.adapter.getBasePath?.();
  if (!folder) return "no-folder";
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("orbit:profile", 1);
    request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains("local")) db.createObjectStore("local"); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    const existing = await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction("local", "readonly").objectStore("local").get("folders/locations");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const locations = Array.isArray(existing) ? existing as Array<{ folder?: unknown; image?: unknown }> : [];
    const found = locations.find(item => item && item.folder === folder && typeof item.image === "string");
    const image = found?.image as string | undefined ?? [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, "0")).join("");
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("local", "readwrite");
      if (!found) tx.objectStore("local").put([...locations, { folder, image }], "folders/locations");
      tx.objectStore("local").put(record, image + "/kernel/device.config.device-settings");
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve();
    });
    return found ? "kept" : "seeded";
  } finally {
    db.close();
  }
}

export function storedRecord(key: string, value: string): Buffer {
  let latin1 = true;
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) > 0xff) {
      latin1 = false;
      break;
    }
  }
  const payload = Buffer.from(value, latin1 ? "latin1" : "utf16le");
  return Buffer.concat([
    Buffer.from(key, "utf8"),
    Buffer.from(levelDbVarint(payload.length + 1)),
    Buffer.from([latin1 ? 1 : 0]),
    payload,
  ]);
}

export function verifyCleanQuit(quit: QuitProof): void {
  assert.equal(quit.how, "app.quit", "Obsidian must exit via app.quit rather than SIGTERM or SIGKILL (how=" + quit.how + ")");
  assert.equal(quit.gone, true, "Obsidian process must exit cleanly");
  assert.equal(quit.portClosed, true, "debug port must close cleanly");
  assert.equal(quit.remainingProfilePids, 0, "no profile processes may remain after quit");
  assert.equal(quit.ownedPidsGone, true, "all owned PIDs must be gone after quit");
}

export function removeOnExit(folder: string): () => void {
  const clean = () => {
    const result = removeFolderSync(folder, { timeoutMs: 2_000, delayMs: 50 });
    if (!result.removed) console.error("Exit cleanup of " + folder + " failed after " + result.attempts + " tries (" + (result.code ?? "unknown") + ")");
  };
  process.on("exit", clean);
  return () => { process.removeListener("exit", clean); };
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export async function isPortOpen(port: number): Promise<boolean> {
  return await new Promise<boolean>(resolvePromise => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const timer = setTimeout(() => {
      socket.destroy();
      resolvePromise(false);
    }, 1000);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolvePromise(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      resolvePromise(false);
    });
  });
}

export async function allocateLoopbackPort(): Promise<number> {
  return await new Promise<number>((resolvePromise, rejectPromise) => {
    const server = net.createServer();
    server.once("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => rejectPromise(new Error("Could not allocate a loopback port")));
        return;
      }
      const { port } = address;
      server.close(error => {
        if (error) rejectPromise(error);
        else resolvePromise(port);
      });
    });
  });
}

async function readLeaseFile(leasePath: string): Promise<{ ownerPid?: number; runId?: string; acquiredAt?: string } | null> {
  try {
    return JSON.parse(await readFile(leasePath, "utf8")) as { ownerPid?: number; runId?: string; acquiredAt?: string };
  } catch {
    return null;
  }
}

export async function acquireProfileLease(userdata: string, runId: string, leaseFile = join(userdata, leaseFilename)): Promise<ProfileLease> {
  await mkdir(dirname(leaseFile), { recursive: true });
  const lease: ProfileLease = {
    path: leaseFile,
    userdata,
    runId,
    ownerPid: process.pid,
    acquiredAt: new Date().toISOString(),
  };
  try {
    await writeFile(leaseFile, JSON.stringify({ ownerPid: lease.ownerPid, runId: lease.runId, acquiredAt: lease.acquiredAt }) + "\n", { flag: "wx" });
    return lease;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      const holder = await readLeaseFile(leaseFile);
      throw new OwnershipError("Profile is already leased (holder pid=" + String(holder?.ownerPid ?? "unknown") + ", run=" + String(holder?.runId ?? "unknown") + "); refusing to attach or terminate");
    }
    throw error;
  }
}

export async function verifyProfileLease(lease: ProfileLease): Promise<void> {
  const current = await readLeaseFile(lease.path);
  if (!current || current.runId !== lease.runId || current.ownerPid !== lease.ownerPid) {
    throw new OwnershipError("Profile lease mismatch for run " + lease.runId + "; refusing to touch profile");
  }
}

export async function releaseProfileLease(lease: ProfileLease): Promise<boolean> {
  const current = await readLeaseFile(lease.path);
  if (!current || current.runId !== lease.runId || current.ownerPid !== lease.ownerPid) return false;
  await unlink(lease.path);
  return true;
}

export async function guardLaunch(options: GuardLaunchOptions): Promise<void> {
  const checkProcesses = options.checkProcesses ?? profileProcesses;
  const checkPort = options.checkPort ?? isPortOpen;
  const existing = await checkProcesses(options.userdata);
  if (existing.length > 0) {
    throw new OwnershipError("Refusing launch: " + String(existing.length) + " pre-existing process(es) use this private profile");
  }
  if (await checkPort(options.port)) {
    throw new OwnershipError("Refusing launch: loopback port " + String(options.port) + " is already open");
  }
}

async function currentGitRef(): Promise<string> {
  const explicit = process.env["ORBIT_BUILD_REF"]?.trim();
  if (explicit) return explicit;
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: repoRoot, timeout: 10_000 });
    return stdout.trim() || "unknown";
  } catch {
    return "unknown";
  }
}

function parseManifest(raw: Buffer): PluginManifestInfo {
  const parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  const id = parsed["id"];
  const name = parsed["name"];
  const version = parsed["version"];
  const minAppVersion = parsed["minAppVersion"];
  const isDesktopOnly = parsed["isDesktopOnly"];
  assert.equal(typeof id, "string", "manifest.id must be a string");
  assert.equal(typeof name, "string", "manifest.name must be a string");
  assert.equal(typeof version, "string", "manifest.version must be a string");
  assert.equal(typeof minAppVersion, "string", "manifest.minAppVersion must be a string");
  assert.equal(typeof isDesktopOnly, "boolean", "manifest.isDesktopOnly must be a boolean");
  return {
    id: id as string,
    name: name as string,
    version: version as string,
    minAppVersion: minAppVersion as string,
    isDesktopOnly: isDesktopOnly as boolean,
  };
}

export async function verifyInstalledBuild(pluginDir: string, expectedFiles: Map<string, Buffer>): Promise<{ manifest: PluginManifestInfo; files: BuiltFileDigest[] }> {
  const actualNames = (await readdir(pluginDir)).sort();
  const expectedNames = [...expectedFiles.keys()].sort();
  assert.deepEqual(actualNames, expectedNames, "installed plugin directory must match production build output files");
  const files: BuiltFileDigest[] = [];
  for (const name of expectedNames) {
    const expected = expectedFiles.get(name);
    assert.ok(expected, "missing expected build output " + name);
    const actual = await readFile(join(pluginDir, name));
    assert.equal(actual.length, expected.length, "installed " + name + " byte length mismatch");
    assert.equal(sha256Of(actual), sha256Of(expected), "installed " + name + " content hash mismatch");
    files.push({ name, bytes: actual.length, sha256: sha256Of(actual) });
  }
  const manifestRaw = expectedFiles.get("manifest.json");
  assert.ok(manifestRaw, "production build must emit manifest.json");
  const manifest = parseManifest(manifestRaw);
  assert.equal(manifest.id, "orbit", "production manifest.id must be orbit");
  assert.equal(manifest.isDesktopOnly, false, "production manifest.isDesktopOnly must be false");
  assert.ok(manifest.version.length > 0, "production manifest.version must be non-empty");
  return { manifest, files };
}

export function resolveNpmInvocation(
  args: readonly string[],
  options: {
    platform?: NodeJS.Platform;
    execPath?: string;
    env?: NodeJS.ProcessEnv;
    hasFile?: (file: string) => boolean;
  } = {},
): { command: string; args: string[] } {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return { command: "npm", args: [...args] };
  const execPath = options.execPath ?? process.execPath;
  const env = options.env ?? process.env;
  const hasFile = options.hasFile ?? existsSync;
  const fromEnv = env["npm_execpath"]?.trim();
  if (fromEnv && /\.[cm]?js$/i.test(fromEnv) && hasFile(fromEnv)) {
    return { command: execPath, args: [fromEnv, ...args] };
  }
  const bundled = win32.join(win32.dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (hasFile(bundled)) {
    return { command: execPath, args: [bundled, ...args] };
  }
  throw new Error("Could not locate npm-cli.js beside " + execPath + " on Windows");
}

export async function installProductionBuild(pluginDir: string, timeoutMs: number): Promise<BuildRecord> {
  const shared = process.env.ORBIT_APP_BUILD;
  let expectedFiles: Map<string, Buffer>;
  if (shared) {
    expectedFiles = new Map();
    for (const file of await readdir(shared)) expectedFiles.set(file, await readFile(join(shared, file)));
    writePlugin(pluginDir, expectedFiles);
  } else {
    const npm = resolveNpmInvocation(["run", "build", "--", "--out", pluginDir]);
    await execFileAsync(npm.command, npm.args, {
      cwd: repoRoot,
      timeout: Math.max(5_000, Math.min(60_000, timeoutMs)),
      maxBuffer: 4 * 1024 * 1024,
    });
    expectedFiles = await buildPlugin(packageRoot);
  }
  const verified = await verifyInstalledBuild(pluginDir, expectedFiles);
  return {
    command: shared ? "npm run test:apps" : "npm run build -- --out <vault>/.obsidian/plugins/orbit",
    gitRef: await currentGitRef(),
    manifest: verified.manifest,
    files: verified.files,
  };
}

async function terminateOwnedPids(pids: Set<number>, waitMs: number): Promise<boolean> {
  const liveNow = () => [...pids].filter(isPidAlive);
  if (liveNow().length === 0) return true;
  for (const pid of liveNow()) {
    await stopProcess(pid, { force: true, tree: true });
  }
  for (const end = Date.now() + waitMs; Date.now() < end && liveNow().length > 0;) {
    await new Promise(resolvePromise => setTimeout(resolvePromise, defaultPollMs));
  }
  return liveNow().length === 0;
}

export class OrbitAppSession {
  readonly build: BuildRecord;
  readonly root: string;
  readonly vault: string;
  readonly userdata: string;
  readonly home: string;
  readonly pluginDir: string;
  readonly name: string;

  readonly #lease: ProfileLease;
  readonly #deadlineAt: number;
  readonly #log: (line: string) => void;
  readonly #guide: boolean;
  readonly #quits: QuitProof[] = [];
  readonly #removeInterrupt: () => void;

  #host: Host | null = null;
  #launched = false;
  #launchCount = 0;
  #ownedPids = new Set<number>();
  #closed = false;
  #leaseReleased = false;
  #dirRemoved = false;

  constructor(params: {
    name: string;
    root: string;
    vault: string;
    userdata: string;
    home: string;
    pluginDir: string;
    lease: ProfileLease;
    build: BuildRecord;
    deadlineAt: number;
    guide?: boolean;
    log: (line: string) => void;
  }) {
    this.name = params.name;
    this.#guide = params.guide === true;
    this.root = params.root;
    this.vault = params.vault;
    this.userdata = params.userdata;
    this.home = params.home;
    this.pluginDir = params.pluginDir;
    this.#lease = params.lease;
    this.build = params.build;
    this.#deadlineAt = params.deadlineAt;
    this.#log = params.log;
    this.#removeInterrupt = onInterrupt(() => {
      void this.close().finally(() => {
        process.exit(130);
      });
    });
  }

  get host(): Host {
    if (!this.#host || !this.#launched) {
      throw new Error("Obsidian is not currently running in this session");
    }
    return this.#host;
  }

  remainingMs(): number {
    return this.#deadlineAt - Date.now();
  }

  assertWithinDeadline(step: string): number {
    const remaining = this.remainingMs();
    if (remaining <= 0) {
      throw new DeadlineError("Execution deadline exceeded before " + step);
    }
    return remaining;
  }

  async launch(options: { enableOrbit?: boolean; port?: number } = {}): Promise<LaunchProof> {
    if (this.#closed) throw new Error("Session is already closed");
    if (this.#launched || this.#host) throw new Error("An Obsidian instance is already running in this session");
    this.assertWithinDeadline("launch");
    await verifyProfileLease(this.#lease);

    const port = options.port ?? await allocateLoopbackPort();
    await guardLaunch({ userdata: this.userdata, port });

    const device = {
      name: this.name,
      home: this.home,
      userdata: this.userdata,
      vault: this.vault,
      port,
      log: join(this.root, "obsidian-" + String(this.#launchCount + 1) + ".log"),
    };
    const host = new Host(device, { log: this.#log });
    this.#host = host;
    this.#ownedPids = new Set<number>();
    this.#launched = true;

    try {
      await host.launch();
      if (host.pid > 0) this.#ownedPids.add(host.pid);
      for (const row of await profileProcesses(this.userdata)) this.#ownedPids.add(row.pid);
      this.assertWithinDeadline("openVault");
      await host.openVault();
      for (const row of await profileProcesses(this.userdata)) this.#ownedPids.add(row.pid);

      const enableOrbit = options.enableOrbit ?? false;
      const pluginTimeout = Math.max(5_000, Math.min(45_000, this.assertWithinDeadline("plugin load")));
      if (enableOrbit) {
        if (!this.#guide && this.#launchCount === 0) await host.eval(seedGuideOffProfile, guideOffSettings(), false);
        const trust = await host.eval(() => {
          const { app } = globalThis as unknown as ObsidianWindowShape;
          return { given: app.plugins.isEnabled(), key: "enable-plugin-" + app.appId };
        });
        const enabled = await host.enablePlugins(["orbit"], { timeout: pluginTimeout });
        assert.deepEqual(enabled.errors, {}, "orbit enable errors: " + JSON.stringify(enabled.errors));
        assert.deepEqual(enabled.enabled, ["orbit"], "orbit must be enabled on first launch");
        await this.#awaitOrbitReady(pluginTimeout, enabled.settled);
        if (!trust.given) await this.keepStored(trust.key);
      } else {
        const trusted = await host.eval(() => (globalThis as unknown as ObsidianWindowShape).app.plugins.isEnabled());
        assert.equal(trusted, true, "Obsidian must still trust the vault after restart; it stands in restricted mode");
        const settled = await host.waitForPluginLoads(["orbit"], pluginTimeout);
        await this.#awaitOrbitReady(Math.max(5_000, this.assertWithinDeadline("orbit ready")), settled);
      }

      const userAgent = await host.eval(() => {
        const w = globalThis as unknown as ObsidianWindowShape;
        return w.navigator.userAgent.match(/obsidian\/\S+\s+Chrome\/\S+/)?.[0] ?? w.navigator.userAgent;
      });
      this.#launchCount += 1;
      return {
        launchNumber: this.#launchCount,
        pid: host.pid,
        port,
        userAgent,
        enableMode: enableOrbit ? "enable" : "startup",
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (host.pid === 0 && /already in use|already running/i.test(message)) {
        this.#host = null;
        this.#launched = false;
        throw new OwnershipError(message);
      }
      await this.quit().catch(() => {});
      throw error;
    }
  }

  async #awaitOrbitReady(timeoutMs: number, loadsSettled: boolean): Promise<void> {
    const budget = Math.max(1_000, Math.min(timeoutMs, this.assertWithinDeadline("orbit ready")));
    const state = await this.host.eval(async (ms: number) => {
      const { app } = globalThis as unknown as ObsidianWindowShape;
      const { plugins } = app;
      const instance = plugins.plugins["orbit"];
      if (instance?.ready) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          // A start may begin anew, on data of an earlier version for example, and has a new promise then: the last one counts.
          const settled = async () => { for (let ready: unknown; ready !== instance.ready;) await (ready = instance.ready); };
          await Promise.race([settled(), new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); })]);
        } finally {
          clearTimeout(timer);
        }
      }
      const manifest = plugins.manifests["orbit"];
      return {
        id: manifest?.id ?? "orbit",
        manifestVersion: manifest?.version ?? null,
        enabled: plugins.enabledPlugins.has("orbit"),
        loaded: Boolean(instance?._loaded),
        running: Boolean(instance?.running),
        loadingPluginId: plugins.loadingPluginId ?? null,
        commands: app.commands.listCommands().filter(({ id }) => id === "orbit" || id.startsWith("orbit:")).length,
      };
    }, budget);
    assert.equal(state.loaded, true, "orbit plugin must finish loading on startup: " + JSON.stringify({ ...state, loadsSettled }));
    if (state.running !== true) {
      const page = await this.host.eval(() => {
        const doc = (globalThis as unknown as { document: any }).document;
        const words = (one: any) => String(one.innerText ?? one.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
        return {
          notices: [...doc.querySelectorAll(".notice, .orbit-toast")].filter((one: any) => one.getClientRects().length).map(words),
          transfer: [...doc.querySelectorAll("[data-orbit-transfer]")].map(words),
        };
      }).catch(() => null);
      assert.fail("OrbitPlugin.ready must settle with plugin.running: " + JSON.stringify({ ...state, loadsSettled, consoleErrors: (this.#host?.consoleErrors ?? []).slice(-20), page }));
    }
  }

  async keepStored(key: string): Promise<void> {
    const value = await this.host.eval(key => {
      const w = globalThis as unknown as ObsidianWindowShape;
      w.require("@electron/remote").getCurrentWebContents().session.flushStorageData();
      return w.localStorage.getItem(key);
    }, key);
    assert.ok(value !== null, "Obsidian must hold " + key + " before it can be kept");
    const record = storedRecord(key, value);
    const folder = join(this.userdata, "Local Storage", "leveldb");
    for (const end = Date.now() + Math.min(storageWaitMs, this.assertWithinDeadline("stored " + key)); Date.now() < end;) {
      try {
        for (const name of await readdir(folder)) {
          if (!(name.endsWith(".log") || name.endsWith(".ldb"))) continue;
          try {
            if ((await readFile(join(folder, name))).includes(record)) return;
          } catch {}
        }
      } catch {}
      await new Promise(resolvePromise => setTimeout(resolvePromise, defaultPollMs));
    }
    throw new Error("Obsidian did not write " + key + " to its profile");
  }

  async seedGuideOff(options: { mobile?: boolean } = {}): Promise<void> {
    if (this.#guide) return;
    const result = await this.host.eval(seedGuideOffProfile, guideOffSettings(), options.mobile === true);
    if (result !== "seeded" && result !== "kept") throw new Error("Guide settings were not seeded: " + result);
  }

  async crash(): Promise<QuitProof> {
    const pid = this.host.pid;
    assert.ok(pid > 0, "Refusing to crash an Obsidian session without a positive pid");
    await stopProcess(pid, { force: true, tree: true });
    return await this.quit();
  }

  async quit(): Promise<QuitProof> {
    if (!this.#launched || !this.#host) {
      return {
        pid: 0,
        port: 0,
        how: "not-launched",
        gone: true,
        portClosed: true,
        remainingProfilePids: 0,
        ownedPidsGone: true,
      };
    }

    const host = this.#host;
    const pid = host.pid;
    const port = host.device.port;
    if (pid > 0) this.#ownedPids.add(pid);
    try {
      for (const row of await profileProcesses(this.userdata)) this.#ownedPids.add(row.pid);
    } catch (error) {
      console.error("Could not list profile processes before quit: " + (error instanceof Error ? error.message : String(error)));
    }

    let report: QuitReport;
    try {
      report = await host.quit();
    } catch (error) {
      console.error("Obsidian quit failed: " + (error instanceof Error ? error.message : String(error)));
      report = { name: this.name, pid, how: "quit-failed", gone: false, portClosed: false };
    } finally {
      this.#host = null;
      this.#launched = false;
    }

    const ownedPidsGone = await terminateOwnedPids(this.#ownedPids, 5_000);
    let remainingRows: ProcessRow[] = [];
    let listed = true;
    try {
      remainingRows = await profileProcesses(this.userdata);
    } catch (error) {
      listed = false;
      console.error("Could not list profile processes after quit: " + (error instanceof Error ? error.message : String(error)));
    }
    const portClosed = report.portClosed && !(await isPortOpen(port));
    const gone = listed && report.gone && ownedPidsGone && remainingRows.length === 0 && !isPidAlive(pid);
    const proof: QuitProof = {
      pid,
      port,
      how: report.how,
      gone,
      portClosed,
      remainingProfilePids: remainingRows.length,
      ownedPidsGone,
    };
    this.#quits.push(proof);
    this.#ownedPids.clear();
    return proof;
  }

  async relaunch(options: { enableOrbit?: boolean } = {}): Promise<{ quit: QuitProof; launch: LaunchProof }> {
    const previousPid = this.#host?.pid ?? 0;
    const quit = await this.quit();
    assert.equal(quit.gone, true, "Obsidian pid " + String(quit.pid) + " must exit cleanly before relaunch (how=" + quit.how + ")");
    assert.equal(quit.portClosed, true, "Debug port " + String(quit.port) + " must close before relaunch");
    assert.equal(quit.remainingProfilePids, 0, "Zero profile processes may remain before relaunch");
    const launch = await this.launch({ enableOrbit: options.enableOrbit ?? false });
    if (previousPid > 0) {
      assert.notEqual(launch.pid, previousPid, "Relaunch must start a new Obsidian process");
    }
    return { quit, launch };
  }

  async inspectOrbit(): Promise<OrbitInspection> {
    const host = this.host;
    const raw = await host.eval(() => {
      const w = globalThis as unknown as ObsidianWindowShape;
      const { plugins, commands, setting, workspace, viewRegistry } = w.app;
      const installedManifests = Object.values(plugins.manifests)
        .map(item => ({ id: String(item.id ?? ""), version: typeof item.version === "string" ? item.version : null }))
        .sort((a, b) => a.id.localeCompare(b.id));
      const loadedPlugins = Object.keys(plugins.plugins)
        .filter(id => Boolean(plugins.plugins[id]?._loaded))
        .sort();
      const enabledPlugins = [...plugins.enabledPlugins].sort();
      const orbitManifest = plugins.manifests["orbit"];
      const orbitInstance = plugins.plugins["orbit"];
      const allKnownIds = new Set<string>([
        ...installedManifests.map(item => item.id),
        ...loadedPlugins,
        ...enabledPlugins,
      ]);
      const legacyOrbitIds = [...allKnownIds].filter(id => id.startsWith("orbit-")).sort();
      const orbitCommands = commands.listCommands().map(({ id }) => id)
        .filter(id => id === "orbit" || id.startsWith("orbit:") || id.startsWith("orbit-"))
        .sort();
      const settingTabs = (setting?.pluginTabs ?? [])
        .filter(tab => tab.plugin === orbitInstance || String(tab.id ?? "").startsWith("orbit"))
        .map(tab => String(tab.id ?? tab.name ?? "orbit-tab"))
        .sort();
      const ribbonLabels = (workspace.leftRibbon?.items ?? [])
        .filter(item => /orbit/i.test(String(item.id ?? "")) || /orbit/i.test(String(item.title ?? "")))
        .map(item => String(item.title ?? item.id ?? ""))
        .sort();
      const viewTypes = Object.keys(viewRegistry?.viewByType ?? {})
        .filter(type => type === "orbit" || type.startsWith("orbit:") || type.startsWith("orbit-"))
        .sort();
      return {
        loadedPlugins,
        enabledPlugins,
        installedManifests,
        orbit: {
          present: Boolean(orbitManifest),
          loaded: Boolean(orbitInstance?._loaded),
          running: Boolean(orbitInstance?.running),
          enabled: plugins.enabledPlugins.has("orbit"),
          id: typeof orbitManifest?.id === "string" ? orbitManifest.id : null,
          version: typeof orbitManifest?.version === "string" ? orbitManifest.version : null,
          name: typeof orbitManifest?.name === "string" ? orbitManifest.name : null,
          minAppVersion: typeof orbitManifest?.minAppVersion === "string" ? orbitManifest.minAppVersion : null,
        },
        legacyOrbitIds,
        entries: {
          commands: orbitCommands,
          settingTabs,
          ribbonLabels,
          viewTypes,
          wired: orbitCommands.length + settingTabs.length + ribbonLabels.length + viewTypes.length > 0,
        },
      };
    });
    return {
      ...raw,
      consoleErrors: [...host.consoleErrors].slice(0, 20),
    };
  }

  async readVaultFile(relPath: string): Promise<DiskFileState> {
    const fullPath = resolve(this.vault, relPath);
    const rel = relative(this.vault, fullPath);
    if (rel.startsWith("..") || rel.length === 0) {
      throw new Error("Refusing vault read outside synthetic vault: " + relPath);
    }
    if (!existsSync(fullPath)) {
      return { relPath, exists: false, bytes: 0, sha256: null, text: null };
    }
    const raw = await readFile(fullPath);
    return {
      relPath,
      exists: true,
      bytes: raw.length,
      sha256: sha256Of(raw),
      text: raw.toString("utf8"),
    };
  }

  async close(): Promise<CleanupProof> {
    this.#removeInterrupt();
    if (this.#launched && this.#host) {
      try {
        await this.quit();
      } catch (error) {
        console.error("Session quit failed: " + (error instanceof Error ? error.message : String(error)));
      }
    }
    if (!this.#leaseReleased) {
      this.#leaseReleased = await releaseProfileLease(this.#lease).catch(error => {
        console.error("Could not release profile lease " + this.#lease.path + ": " + (error instanceof Error ? error.message : String(error)));
        return false;
      });
    }
    let rows: ProcessRow[] = [];
    let listed = true;
    try {
      rows = await profileProcesses(this.userdata);
    } catch (error) {
      listed = false;
      console.error("Could not list profile processes during close: " + (error instanceof Error ? error.message : String(error)));
    }
    const allPidsGone = this.#quits.every(item => item.gone && item.ownedPidsGone && item.remainingProfilePids === 0)
      && listed && rows.length === 0;
    const allPortsClosed = this.#quits.every(item => item.portClosed);
    if (!this.#dirRemoved && allPidsGone) {
      const result = await removeFolder(this.root);
      if (!result.removed) console.error("Could not remove " + this.root + " after " + result.attempts + " tries (" + (result.code ?? "unknown") + ")");
      this.#dirRemoved = result.removed;
    }
    const dirGone = !existsSync(this.root);
    this.#closed = true;
    return {
      quits: [...this.#quits],
      leaseReleased: this.#leaseReleased,
      dirRemoved: this.#dirRemoved,
      dirGone,
      allPidsGone,
      allPortsClosed,
    };
  }
}

export async function openOrbitApp(options: OrbitAppOptions = {}): Promise<OrbitAppSession> {
  const deadlineMs = options.deadlineMs ?? defaultDeadlineMs;
  const deadlineAt = Date.now() + deadlineMs;
  const vaultName = options.vaultName ?? "vault-orbit";
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(vaultName)) throw new Error("Expected a synthetic vault folder name");
  const baseTmp = options.tmp ?? process.env["ORBIT_E2E_TMP"] ?? tmpdir();
  const isolatedBase = await assertIsolated(baseTmp);
  const root = await mkdtemp(join(isolatedBase, "orbit-app-"));
  const home = join(root, "home");
  const userdata = join(root, "userdata");
  const vault = join(root, vaultName);
  const pluginDir = join(vault, ".obsidian", "plugins", "orbit");
  const runId = randomUUID();
  let lease: ProfileLease | null = null;

  try {
    await mkdir(home, { recursive: true });
    await mkdir(join(vault, ".obsidian"), { recursive: true });
    await prepareProfile(userdata);
    lease = await acquireProfileLease(userdata, runId);

    const build = await installProductionBuild(pluginDir, Math.max(5_000, deadlineAt - Date.now()));
    const appJsonPath = join(vault, ".obsidian", "app.json");
    await writeFile(appJsonPath, JSON.stringify({
      readableLineLength: true,
      promptDelete: false,
      nativeMenus: false,
      settingsPopoutWindow: false,
      trashOption: "local",
    }, null, 2) + "\n");
    await writeFile(join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit"], null, 2) + "\n");

    for (const [relPath, content] of Object.entries(options.seedFiles ?? {})) {
      const target = resolve(vault, relPath);
      const rel = relative(vault, target);
      if (rel.startsWith("..") || rel.length === 0) {
        throw new Error("Refusing seed file outside synthetic vault: " + relPath);
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    const seededConfig = JSON.parse(await readFile(appJsonPath, "utf8")) as Record<string, unknown>;
    if (seededConfig.settingsPopoutWindow !== false) {
      seededConfig.settingsPopoutWindow = false;
      await writeFile(appJsonPath, JSON.stringify(seededConfig, null, 2) + "\n");
    }

    return new OrbitAppSession({
      name: options.name ?? "orbit-install",
      root,
      vault,
      userdata,
      home,
      pluginDir,
      lease,
      build,
      deadlineAt,
      guide: options.guide === true,
      log: options.log ?? (() => {}),
    });
  } catch (error) {
    if (lease) {
      const held = lease;
      await releaseProfileLease(held).catch(releaseError => {
        console.error("Could not release profile lease " + held.path + ": " + (releaseError instanceof Error ? releaseError.message : String(releaseError)));
      });
    }
    const result = await removeFolder(root);
    if (!result.removed) console.error("Could not remove " + root + " after " + result.attempts + " tries (" + (result.code ?? "unknown") + ")");
    throw error;
  }
}
