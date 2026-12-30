import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { assertIsolated, prepareProfile } from "../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../scripts/build.ts";
import { OrbitAppSession, acquireProfileLease, allocateLoopbackPort, type BuildRecord, type PluginManifestInfo } from "./app.ts";
import { removeFolder } from "./cleanup.ts";
import { Hand } from "./hand.ts";

const packageRoot = resolve(import.meta.dirname, "../..");
const obsidianRoot = resolve(packageRoot, "..");
const repoRoot = resolve(packageRoot, "../..");

export const MOD = process.platform === "darwin" ? 4 : 2;
const OUTSIDER = /\b(?:member|colleague|teammate|team space|sign in|log in|login|assign to|invite)\b|成员|同事|团队空间|登录|指派给|邀请/i;
export const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

export function makeHand(session: OrbitAppSession, shots: string | undefined, prefix: string, patience = 15_000): Hand {
  return new Hand((method, params) => session.host.cdp!.send(method, params), shots ? join(shots, prefix) : undefined, patience);
}

function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function markdownDigests(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (rel: string) => {
    for (const entry of readdirSync(join(root, rel || "."), { withFileTypes: true })) {
      const path = rel ? rel + "/" + entry.name : entry.name;
      if (path === ".obsidian" || path.startsWith(".obsidian/") || path === ".git" || path.startsWith(".git/") || path === "Orbit-Ob" || path.startsWith("Orbit-Ob/")) continue;
      if (entry.isDirectory()) { visit(path); continue; }
      if (entry.name.endsWith(".md")) out[path] = sha256(readFileSync(join(root, path)));
    }
  };
  visit("");
  return out;
}

export function fileDigest(path: string): string | null {
  return existsSync(path) ? sha256(readFileSync(path)) : null;
}

export function needles(text: string, label = "word"): readonly (readonly [string, Buffer])[] {
  return [[label + "-utf8", Buffer.from(text, "utf8")], [label + "-utf16", Buffer.from(text, "utf16le")]];
}

export async function foundBytes(roots: readonly string[], skip: (path: string) => boolean, lists: readonly (readonly [string, Buffer])[]): Promise<string[]> {
  const hits: string[] = [];
  const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
  const visit = async (root: string, rel: string) => {
    const entries = await readdir(join(root, rel || "."), { withFileTypes: true }).catch((error: unknown) => { if (missing(error)) return []; throw error; });
    for (const entry of entries) {
      const path = rel ? rel + "/" + entry.name : entry.name;
      if (skip(path)) continue;
      if (entry.isDirectory()) { await visit(root, path); continue; }
      if (!entry.isFile()) continue;
      const body = await readFile(join(root, path)).catch((error: unknown) => { if (missing(error)) return Buffer.alloc(0); throw error; });
      const named = Buffer.from(path, "utf8");
      for (const [name, bytes] of lists) if (body.includes(bytes) || named.includes(bytes)) hits.push(root + "/" + path + " " + name);
    }
  };
  for (const root of roots) await visit(root, "");
  return hits.sort();
}

export interface IdbHit { readonly database: string; readonly store: string; readonly key: string; readonly word: string }

export function indexedDbHoldings(hand: Hand, words: readonly string[]): Promise<IdbHit[]> {
  return hand.run(async (words: readonly string[]) => {
    const textOf = (value: unknown): string[] => {
      const out: string[] = [];
      const visit = (v: unknown) => {
        if (typeof v === "string") { out.push(v); return; }
        if (v instanceof ArrayBuffer) { const bytes = new Uint8Array(v); out.push(new TextDecoder().decode(bytes), new TextDecoder("utf-16le").decode(bytes)); return; }
        if (ArrayBuffer.isView(v)) { const bytes = new Uint8Array(v.buffer as ArrayBuffer, v.byteOffset, v.byteLength); out.push(new TextDecoder().decode(bytes), new TextDecoder("utf-16le").decode(bytes)); return; }
        if (Array.isArray(v)) { for (const item of v) visit(item); return; }
        if (v && typeof v === "object") for (const [k, item] of Object.entries(v)) { out.push(k); visit(item); }
      };
      visit(value);
      return out;
    };
    const list = typeof (indexedDB as any).databases === "function" ? await (indexedDB as any).databases() as { name?: string }[] : [];
    const hits: { database: string; store: string; key: string; word: string }[] = [];
    for (const info of list) {
      if (!info.name) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => { const req = indexedDB.open(info.name!); req.onerror = () => reject(req.error ?? new Error("indexedDB open failed")); req.onsuccess = () => resolve(req.result); });
      try {
        for (const storeName of [...db.objectStoreNames]) {
          await new Promise<void>(resolve => {
            let tx: IDBTransaction;
            try { tx = db.transaction(storeName, "readonly"); } catch { resolve(); return; }
            const req = tx.objectStore(storeName).openCursor();
            req.onerror = () => resolve();
            req.onsuccess = () => {
              const cursor = req.result;
              if (!cursor) { resolve(); return; }
              const hay = [String(cursor.key), ...textOf(cursor.value)].join("\n");
              for (const word of words) if (hay.includes(word)) hits.push({ database: info.name!, store: storeName, key: String(cursor.key), word });
              cursor.continue();
            };
          });
        }
      } finally { db.close(); }
    }
    // Obsidian's own vault file cache (<appId>-cache, store file) keeps only paths and drops them on its own rescan.
    return hits.filter(hit => !(hit.database.endsWith("-cache") && hit.store === "file"));
  }, words);
}

export async function snapshotFiles(root: string, skip: (path: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  const visit = async (rel: string) => {
    const entries = await readdir(join(root, rel || "."), { withFileTypes: true }).catch((error: unknown) => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; });
    for (const entry of entries) {
      const path = rel ? rel + "/" + entry.name : entry.name;
      if (skip(path)) continue;
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) out.push(path + ":" + (await readFile(join(root, path))).toString("base64"));
    }
  };
  await visit("");
  return out.sort();
}

export const skipState = (path: string) => path === ".obsidian" || path.startsWith(".obsidian/") || path === ".git" || path.startsWith(".git/");

const runFile = promisify(execFile);
const gitEnv = { PATH: process.env.PATH, HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
export async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await runFile("git", args, { cwd, env: gitEnv, timeout: 20_000 })).stdout.trim();
}

export async function waitFor<T>(what: string, test: () => Promise<T | false | null | undefined> | T | false | null | undefined, timeoutMs = 30_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const value = await test();
      if (value) return value;
    } catch (error) { last = error; }
    await sleep(120);
  }
  throw new Error("Never came: " + what + (last ? " (" + String(last instanceof Error ? last.message : last).slice(0, 300) + ")" : ""));
}

export async function ready(hand: Hand, ...commands: string[]): Promise<void> {
  await hand.until("Orbit runs and its commands are ready", (names: readonly string[]) => {
    const app = (window as any).app;
    return Boolean(app?.plugins?.plugins?.orbit?.running) && names.every(name => Boolean(app.commands?.commands?.[name]));
  }, commands);
}

export async function waitAwake(hand: Hand, ...commands: string[]): Promise<void> {
  await waitFor("Orbit came awake with its commands", async () => {
    try {
      return await hand.run((names: readonly string[]) => {
        const app = (window as any).app;
        return Boolean(app?.plugins?.plugins?.orbit?.running) && Boolean(app?.workspace?.layoutReady) && names.every(name => Boolean(app.commands?.commands?.[name]));
      }, commands);
    } catch { return false; }
  }, 45_000);
}

export async function still(hand: Hand): Promise<void> {
  await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.still(); });
}

export async function call(hand: Hand, name: string, input: unknown, press = false): Promise<any> {
  return await hand.run(async (name: string, input: unknown, press: boolean) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return JSON.parse(JSON.stringify((await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : {})).out ?? null));
  }, name, input, press);
}

export async function attempt(hand: Hand, name: string, input: unknown, press = false): Promise<{ ok: boolean; out?: any; code?: string; says?: unknown; message?: string }> {
  return await hand.run(async (name: string, input: unknown, press: boolean) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    try {
      return { ok: true, out: JSON.parse(JSON.stringify((await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : {})).out ?? null)) };
    } catch (error: any) {
      return { ok: false, code: String(error?.code ?? ""), says: JSON.parse(JSON.stringify(error?.says ?? null)), message: String(error?.message ?? error) };
    }
  }, name, input, press);
}

export function findButton(within: string, name: string): HTMLElement | null {
  const norm = (value: string | null | undefined) => (value || "").replace(/\s+/g, " ").trim();
  const scopes = within ? [...document.querySelectorAll<HTMLElement>(within)] : [document.body];
  for (const scope of scopes) {
    const list = [...scope.querySelectorAll<HTMLElement>("button, [role=button], [role=tab], [role=switch], [role=option], [role=menuitem], .menu-item, .orbit-menu-line, .vertical-tab-nav-item")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]"));
    const exact = list.find(one => norm(one.innerText) === name || norm(one.getAttribute("aria-label")) === name || norm(one.querySelector(".vertical-tab-nav-item-title")?.textContent) === name);
    if (exact) return exact;
  }
  return null;
}

function modalCloseButton(): HTMLElement | null {
  const modal = [...document.querySelectorAll<HTMLElement>(".modal-container .modal, .modal.mod-settings")].filter(one => one.getClientRects().length > 0).at(-1);
  if (!modal) return null;
  return modal.querySelector<HTMLElement>("button.modal-close-button, button[aria-label='关闭'], button[aria-label='Close'], .modal-close-button") ?? [...modal.querySelectorAll<HTMLElement>("button")].find(one => {
    const rect = one.getBoundingClientRect();
    return one.getClientRects().length > 0 && rect.width > 4 && rect.width < 48 && rect.height > 4 && rect.height < 48 && rect.top - modal.getBoundingClientRect().top < 70 && one.innerText.trim().length <= 2;
  }) ?? null;
}

export async function pressNamed(hand: Hand, label: string, within: string, name: string): Promise<void> {
  await hand.reach(label + ` “${name}”`, findButton, within, name);
}

export async function pressMenuItem(hand: Hand, words: string): Promise<void> {
  await hand.reach("the entry in the open menu", (words: string) => [...document.querySelectorAll<HTMLElement>(".menu .menu-item, .orbit-menu-line, [role=menuitem]")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]")).find(one => one.innerText.replace(/\s+/g, " ").trim() === words || one.querySelector(".menu-item-title")?.textContent?.trim() === words) ?? null, words);
}

export function visiblePopovers(hand: Hand): Promise<string[]> {
  return hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving]), [role=dialog].orbit-popover")].filter(one => one.getClientRects().length).map(one => one.innerText.replace(/\s+/g, " ").trim()));
}

export function visibleText(hand: Hand): Promise<string> {
  return hand.run(() => document.body.innerText);
}

export async function closeOrbitLayers(hand: Hand): Promise<void> {
  const open = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .orbit-menu, .orbit-popover, [role=menu], [role=alertdialog]")].some(el => el.getClientRects().length > 0));
  for (let turn = 0; turn < 8; turn += 1) {
    if (!(await open())) return;
    const hasClose = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role=dialog], [role=alertdialog], .orbit-menu, .orbit-popover")].filter(el => el.getClientRects().length > 0).some(scope => [...scope.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length > 0 && !one.closest("[inert]") && (one.innerText.trim() === "关闭" || one.getAttribute("aria-label") === "关闭" || one.innerText.trim() === "Close" || one.getAttribute("aria-label") === "Close"))));
    if (hasClose) {
      await hand.reach("the close button of the open layer", () => {
        const scopes = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, [role=dialog], [role=alertdialog], .orbit-menu, .orbit-popover")].filter(el => el.getClientRects().length > 0);
        for (const scope of scopes.reverse()) {
          const btn = [...scope.querySelectorAll<HTMLElement>("button, [role=button]")].find(one => one.getClientRects().length > 0 && !one.closest("[inert]") && (one.innerText.trim() === "关闭" || one.getAttribute("aria-label") === "关闭" || one.innerText.trim() === "Close" || one.getAttribute("aria-label") === "Close"));
          if (btn) return btn;
        }
        return null;
      }).catch(() => {});
    } else {
      await hand.key("Escape", "Escape", 27);
    }
    await waitFor("the layer closes", async () => !(await open()), 5_000);
  }
  assert.equal(await open(), false, "every Orbit layer closed");
}

export async function closeAnyModal(hand: Hand): Promise<void> {
  const open = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".modal-container .modal, .modal.mod-settings")].some(one => one.getClientRects().length > 0));
  if (!(await open())) return;
  for (let turn = 0; turn < 6 && await open(); turn += 1) {
    const found = await hand.run(() => {
      const modal = [...document.querySelectorAll<HTMLElement>(".modal-container .modal, .modal.mod-settings")].filter(one => one.getClientRects().length > 0).at(-1);
      if (!modal) return false;
      const buttons = [...modal.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]"));
      const pick = buttons.find(one => one.classList.contains("modal-close-button"))
        ?? buttons.find(one => /^(关闭指南|关闭|Close)$/.test(one.innerText.trim()) || /^(关闭指南|关闭|Close)$/.test(one.getAttribute("aria-label") ?? ""))
        ?? buttons.find(one => { const r = one.getBoundingClientRect(), m = modal.getBoundingClientRect(); return r.width > 4 && r.width < 48 && r.height > 4 && r.height < 48 && r.top - m.top < 70 && one.innerText.trim().length <= 2; });
      if (!pick) return false;
      pick.dataset.orbitWalkClose = "1";
      return true;
    });
    if (found) await hand.reach("the close button of Obsidian's modal", () => document.querySelector<HTMLElement>('[data-orbit-walk-close="1"]')).catch(() => {});
    else await hand.key("Escape", "Escape", 27);
    await sleep(150);
    await hand.run(() => { for (const el of document.querySelectorAll<HTMLElement>('[data-orbit-walk-close="1"]')) delete el.dataset.orbitWalkClose; });
  }
  await waitFor("Obsidian's modal closes", async () => !(await open()), 6_000);
}

async function commandPalette(hand: Hand, query: string, exact?: string): Promise<void> {
  await hand.key("p", "KeyP", 80, MOD);
  await hand.until("the command palette input", () => { const input = document.querySelector<HTMLInputElement>(".prompt input.prompt-input, .prompt input"); return Boolean(input && input.getClientRects().length > 0); });
  await hand.reach("the command palette input", () => document.querySelector<HTMLElement>(".prompt input.prompt-input, .prompt input"));
  await hand.type(query);
  await hand.until("a matching command", (q: string, want: string) => [...document.querySelectorAll<HTMLElement>(".prompt .suggestion-item")].some(one => one.getClientRects().length > 0 && one.innerText.includes(want || q)), query, exact ?? "");
  await hand.reach("the matching command", (q: string, want: string) => [...document.querySelectorAll<HTMLElement>(".prompt .suggestion-item")].find(one => one.getClientRects().length > 0 && (want ? one.innerText.includes(want) : one.innerText.includes(q))) ?? null, query, exact ?? "");
  await hand.until("the palette closes", () => !document.querySelector(".prompt input"));
}

export async function openGuide(hand: Hand, language: "zh" | "en"): Promise<void> {
  await commandPalette(hand, language === "zh" ? "打开指南" : "Open the guide");
  await hand.until("the guide shows its first steps", (want: string) => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure")].some(one => one.getClientRects().length > 0 && one.innerText.includes(want)), language === "zh" ? "上手步骤" : "First steps");
}

export async function toChinese(session: OrbitAppSession, hand: Hand, commands: string[] = ["orbit:config.open"]): Promise<void> {
  await hand.run(() => { localStorage.setItem("language", "zh"); });
  await session.relaunch({ enableOrbit: false });
  await ready(hand, ...commands);
}

export function noOutsiderWords(text: string, where: string): void {
  assert.doesNotMatch(text, OUTSIDER, where + " offers something of a team or a sign-in");
}

export async function visibleCjk(hand: Hand): Promise<{ text: string[]; placeholders: string[]; aria: string[] }> {
  return await hand.run(() => {
    const out: string[] = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = (node.textContent ?? "").trim();
      if (!/[\u3400-\u9fff\uf900-\ufaff]/.test(value)) continue;
      const el = node.parentElement as HTMLElement | null;
      if (!el || !el.getClientRects().length || getComputedStyle(el).visibility === "hidden" || el.closest("[hidden]")) continue;
      out.push(value.slice(0, 120));
    }
    const ph = [...document.querySelectorAll<HTMLInputElement>("input[placeholder], textarea[placeholder]")].filter(one => one.getClientRects().length > 0 && /[\u3400-\u9fff\uf900-\ufaff]/.test(one.placeholder)).map(one => one.placeholder);
    const aria = [...document.querySelectorAll<HTMLElement>("[aria-label]")].filter(one => one.getClientRects().length > 0 && /[\u3400-\u9fff\uf900-\ufaff]/.test(one.getAttribute("aria-label") || "")).map(one => one.getAttribute("aria-label") as string);
    return { text: [...new Set(out)], placeholders: ph, aria: [...new Set(aria)] };
  });
}

interface BuiltRelease {
  readonly packageDir: string;
  readonly releaseDir: string;
  readonly extracted: string;
  readonly manifest: PluginManifestInfo;
  readonly files: BuildRecord["files"];
}

function offlineEnv(): NodeJS.ProcessEnv {
  return { ...process.env, ORBIT_INSTALL_API: "https://127.0.0.1:9", ORBIT_INSTALL_WEB: "https://127.0.0.1:9" };
}

async function buildRelease(root: string): Promise<BuiltRelease> {
  const packageDir = process.env.ORBIT_APP_BUILD ?? join(root, "package");
  if (!process.env.ORBIT_APP_BUILD) writePlugin(packageDir, await buildPlugin(packageRoot));
  const raw = JSON.parse(readFileSync(join(packageDir, "manifest.json"), "utf8")) as Record<string, unknown>;
  const manifest: PluginManifestInfo = { id: String(raw["id"]), name: String(raw["name"]), version: String(raw["version"]), minAppVersion: String(raw["minAppVersion"]), isDesktopOnly: Boolean(raw["isDesktopOnly"]) };
  assert.equal(manifest.id, "orbit");
  const files = ["main.js", "manifest.json", "styles.css"].map(name => { const data = readFileSync(join(packageDir, name)); return { name, bytes: data.length, sha256: sha256(data) }; });
  const releaseDir = join(root, "release"), extracted = join(root, "installer");
  mkdirSync(releaseDir, { recursive: true });
  mkdirSync(extracted, { recursive: true });
  await runFile(process.execPath, [join(obsidianRoot, "installer", "package-release.mjs"), "--edition", "orbit", "--label", manifest.version, "--from", packageDir, "--out", releaseDir], { cwd: repoRoot, encoding: "utf8", timeout: 120_000, env: offlineEnv() });
  const zip = join(releaseDir, "orbit-installer.zip");
  assert.ok(existsSync(zip), "the installer archive was not built");
  await runFile("unzip", ["-q", zip, "-d", extracted], { encoding: "utf8", timeout: 60_000 });
  return { packageDir, releaseDir, extracted, manifest, files };
}

function buildLegacy(out: string): void {
  const core = join(obsidianRoot, "orbit-collab-core");
  const result = spawnSync(process.execPath, [join(core, "build.mjs"), "--out", out], { cwd: core, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, "legacy plugins build failed: " + (result.stderr ?? "").slice(-800));
}

interface InstallerRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly curlMarker: string;
  readonly ghMarker: string;
}

function runInstaller(root: string, extracted: string, vault: string, extra: readonly string[] = []): InstallerRun {
  const home = join(root, "installer-home"), fakeBin = join(root, "fake-bin"), tmp = join(root, "tmp");
  for (const dir of [home, fakeBin, tmp]) mkdirSync(dir, { recursive: true });
  const curlMarker = join(root, "curl-called"), ghMarker = join(root, "gh-called");
  writeFileSync(join(fakeBin, "curl"), "#!/bin/sh\n: > " + curlMarker + "\nexit 1\n", { mode: 0o755 });
  writeFileSync(join(fakeBin, "gh"), "#!/bin/sh\n: > " + ghMarker + "\nexit 1\n", { mode: 0o755 });
  const registryDir = join(home, "Library/Application Support/obsidian");
  mkdirSync(registryDir, { recursive: true });
  writeFileSync(join(registryDir, "obsidian.json"), JSON.stringify({ vaults: { v1: { path: vault, ts: 1, open: false } } }));
  const result = spawnSync("/bin/bash", [join(extracted, "install.sh"), "--offline", extracted, "--vault", vault, "--yes", ...extra], {
    cwd: extracted, encoding: "utf8", timeout: 120_000,
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), TMPDIR: tmp, PATH: fakeBin + ":" + process.env.PATH, ORBIT_INSTALL_API: "https://127.0.0.1:9", ORBIT_INSTALL_WEB: "https://127.0.0.1:9" },
  });
  return { code: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", curlMarker, ghMarker };
}

export interface InstalledGuide {
  readonly session: OrbitAppSession;
  readonly hand: Hand;
  readonly root: string;
  readonly vault: string;
  readonly files: BuildRecord["files"];
}

export async function installInto(root: string, vault: string) {
  const release = await buildRelease(root);
  const installed = runInstaller(root, release.extracted, vault);
  assert.equal(installed.code, 0, "the installer failed: " + installed.stdout + installed.stderr);
  assert.match(installed.stdout + installed.stderr, /Installed Orbit/, "the installer did not report success");
  assert.deepEqual(JSON.parse(readFileSync(join(vault, ".obsidian", "community-plugins.json"), "utf8")), ["orbit"], "the installer enables only orbit");
  assert.equal(existsSync(installed.curlMarker) || existsSync(installed.ghMarker), false, "the offline installer touched the network");
  const pluginDir = join(vault, ".obsidian", "plugins", "orbit");
  for (const file of release.files) assert.equal(sha256(readFileSync(join(pluginDir, file.name))), file.sha256, file.name + " installed by the installer differs from the build");
  return { release, pluginDir };
}

export async function installGuide(options: { name: string; shots?: string | undefined; deadlineMs?: number; seedFiles?: Record<string, string | Buffer> }): Promise<InstalledGuide> {
  const baseTmp = process.env["ORBIT_E2E_TMP"] ?? tmpdir();
  const isolated = await assertIsolated(baseTmp);
  const root = await mkdtemp(join(isolated, "orbit-walk-" + options.name + "-"));
  const vault = join(root, "vault-orbit-walk");
  mkdirSync(join(vault, ".obsidian"), { recursive: true });
  for (const [rel, content] of Object.entries(options.seedFiles ?? {})) {
    const target = join(vault, rel);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content);
  }
  writeFileSync(join(vault, ".obsidian", "app.json"), JSON.stringify({ readableLineLength: true, promptDelete: false, nativeMenus: false, settingsPopoutWindow: false, trashOption: "local" }, null, 2) + "\n");
  const { release, pluginDir } = await installInto(root, vault);
  const userdata = join(root, "userdata");
  await prepareProfile(userdata);
  const lease = await acquireProfileLease(userdata, randomUUID());
  const home = join(root, "obsidian-home");
  mkdirSync(home, { recursive: true });
  const build: BuildRecord = { command: "Orbit installer (offline bundle)", gitRef: release.manifest.version, manifest: release.manifest, files: release.files };
  const session = new OrbitAppSession({ name: options.name, root, vault, userdata, home, pluginDir, lease, build, deadlineAt: Date.now() + (options.deadlineMs ?? 280_000), guide: true, log: () => {} });
  const hand = new Hand((method, params) => session.host.cdp!.send(method, params), options.shots ? join(options.shots, options.name + "-") : undefined, 20_000);
  return { session, hand, root, vault, files: release.files };
}

export async function trustVault(hand: Hand): Promise<void> {
  await hand.until("Obsidian asks to trust the vault or trusts it already", () => {
    const app = (window as any).app;
    const trust = [...document.querySelectorAll<HTMLElement>(".modal-container .modal button")].some(b => b.getClientRects().length > 0 && /信任仓库作者|Trust author/i.test(b.innerText));
    return Boolean(app?.plugins?.isEnabled?.()) || trust;
  });
  const trusted = await hand.run(() => Boolean((window as any).app?.plugins?.isEnabled?.()));
  if (!trusted) {
    await hand.reach("信任仓库作者并启用插件", () => [...document.querySelectorAll<HTMLElement>(".modal-container .modal button")].find(b => b.getClientRects().length > 0 && /信任仓库作者|Trust author/i.test(b.innerText)) ?? null);
    await hand.until("Obsidian trusts the vault", () => Boolean((window as any).app?.plugins?.isEnabled?.()));
  }
  await hand.until("Orbit or the transfer item is on screen", () => Boolean((window as any).app?.plugins?.plugins?.orbit?._loaded) || Boolean(document.querySelector("[data-orbit-transfer]")));
  await closeAnyModal(hand);
}

export interface LegacyVault {
  readonly root: string;
  readonly vault: string;
  readonly hand: Hand;
  readonly host: Host;
  readonly installer: InstallerRun;
  readonly communityAfter: string[];
  readonly digestsBefore: Record<string, string>;
  readonly oldDataBefore: Record<string, string | null>;
  readonly hotkeysBefore: string;
  close(): Promise<void>;
}

export async function openLegacyVault(options: {
  name: string;
  shots?: string | undefined;
  legacyIds: readonly string[];
  seedFiles: Record<string, string | Buffer>;
  oldData?: readonly string[];
  hotkeys?: Record<string, unknown>;
  appConfig?: Record<string, unknown>;
}): Promise<LegacyVault> {
  const baseTmp = process.env["ORBIT_E2E_TMP"] ?? tmpdir();
  const isolated = await assertIsolated(baseTmp);
  const root = await mkdtemp(join(isolated, "orbit-legacy-" + options.name + "-"));
  const release = await buildRelease(root);
  const legacyDir = join(root, "legacy");
  buildLegacy(legacyDir);
  const vault = join(root, "vault-old");
  mkdirSync(join(vault, ".obsidian", "plugins"), { recursive: true });
  for (const [rel, content] of Object.entries(options.seedFiles)) {
    const target = join(vault, rel);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content);
  }
  const oldDataBefore: Record<string, string | null> = {};
  for (const id of options.legacyIds) {
    const source = join(legacyDir, id);
    assert.ok(existsSync(join(source, "main.js")), "legacy plugin built: " + id);
    cpSync(source, join(vault, ".obsidian", "plugins", id), { recursive: true });
    if (options.oldData?.includes(id)) {
      const dataPath = join(vault, ".obsidian", "plugins", id, "data.json");
      writeFileSync(dataPath, JSON.stringify({ syntheticSetting: "keep-me-" + id, count: 42 }, null, 2) + "\n");
      oldDataBefore[id] = fileDigest(dataPath);
    }
  }
  writeFileSync(join(vault, ".obsidian", "app.json"), JSON.stringify({ readableLineLength: true, promptDelete: false, nativeMenus: false, settingsPopoutWindow: false, trashOption: "local", ...options.appConfig }, null, 2) + "\n");
  if (options.hotkeys) writeFileSync(join(vault, ".obsidian", "hotkeys.json"), JSON.stringify(options.hotkeys, null, 2));
  writeFileSync(join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(options.legacyIds, null, 2) + "\n");
  const digestsBefore = markdownDigests(vault);
  const hotkeysBefore = existsSync(join(vault, ".obsidian", "hotkeys.json")) ? readFileSync(join(vault, ".obsidian", "hotkeys.json"), "utf8") : "";
  const installer = runInstaller(root, release.extracted, vault);
  assert.equal(installer.code, 0, "the installer failed in the old vault: " + installer.stdout + installer.stderr);
  assert.match(installer.stdout + installer.stderr, /Installed Orbit/, "the installer did not report success");
  const communityAfter = JSON.parse(readFileSync(join(vault, ".obsidian", "community-plugins.json"), "utf8")) as string[];
  assert.deepEqual([...communityAfter].sort(), [...options.legacyIds, "orbit"].sort(), "the installer adds orbit beside the old plugins");
  assert.equal(existsSync(installer.curlMarker) || existsSync(installer.ghMarker), false, "the offline installer touched the network");

  const home = join(root, "obsidian-home"), userdata = join(root, "userdata");
  mkdirSync(home, { recursive: true });
  await prepareProfile(userdata);
  const registryDir = join(home, "Library", "Application Support", "obsidian");
  mkdirSync(registryDir, { recursive: true });
  writeFileSync(join(registryDir, "obsidian.json"), JSON.stringify({ vaults: { v1: { path: vault, ts: 1, open: false } } }));
  const port = await allocateLoopbackPort();
  const host = new Host({ name: options.name, home, userdata, vault, port, log: join(root, "obsidian.log") }, { log: () => {} } as never);
  let hand: Hand;
  try {
    await host.launch();
    await host.openVault();
    hand = new Hand((method, params) => host.cdp!.send(method, params), options.shots ? join(options.shots, options.name + "-") : undefined, 20_000);
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await (host as unknown as { reload(): Promise<void> }).reload();
    await hand.until("Obsidian is ready", () => Boolean((window as any).app?.workspace?.layoutReady));
  } catch (error) {
    await host.quit().catch(() => {});
    await removeFolder(root).catch(() => {});
    throw error;
  }
  const close = async () => {
    const report = await host.quit();
    assert.equal(report.gone, true, "old-vault Obsidian quits cleanly");
    assert.equal(report.portClosed, true, "old-vault debug port closes");
    const result = await removeFolder(root);
    assert.equal(result.removed, true, "old-vault folder removed");
  };
  return { root, vault, hand, host, installer, communityAfter, digestsBefore, oldDataBefore, hotkeysBefore, close };
}
