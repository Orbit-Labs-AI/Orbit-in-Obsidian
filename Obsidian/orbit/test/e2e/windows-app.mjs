import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs, promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = resolve(import.meta.dirname, "../../../..");

export const OBSIDIAN_VERSION = "1.16.2";
export const OBSIDIAN_WINDOWS_URL = `https://github.com/obsidianmd/obsidian-releases/releases/download/v${OBSIDIAN_VERSION}/Obsidian-${OBSIDIAN_VERSION}.exe`;
export const OBSIDIAN_WINDOWS_SHA256 = "7091e2cbb364120d9a217a63c9eb95e09998d19cd888d1a5dced8b6f461d7f4c";

export async function verifySha256(filePath, expectedHex) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  const actual = hash.digest("hex");
  const expected = String(expectedHex).trim().toLowerCase();
  if (actual !== expected) {
    throw new Error(`SHA-256 mismatch for ${filePath}: expected ${expected}, got ${actual}`);
  }
  return actual;
}

export async function downloadVerifiedInstaller({
  url = OBSIDIAN_WINDOWS_URL,
  sha256 = OBSIDIAN_WINDOWS_SHA256,
  destFile,
}) {
  const started = Date.now();
  await mkdir(dirname(destFile), { recursive: true });
  if (existsSync(destFile)) {
    try {
      const verified = await verifySha256(destFile, sha256);
      const info = await stat(destFile);
      return { file: destFile, sha256: verified, bytes: info.size, cached: true, ms: Date.now() - started };
    } catch {
      await rm(destFile, { force: true });
    }
  }
  const partFile = `${destFile}.part-${process.pid}`;
  try {
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok || !response.body) {
      throw new Error(`Download failed (${response.status} ${response.statusText}) for ${url}`);
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partFile));
    const verified = await verifySha256(partFile, sha256);
    await rename(partFile, destFile);
    const info = await stat(destFile);
    return { file: destFile, sha256: verified, bytes: info.size, cached: false, ms: Date.now() - started };
  } catch (error) {
    await rm(partFile, { force: true }).catch(() => {});
    throw error;
  }
}

export function selectWindowsArchive(listing, arch = process.arch) {
  const lines = String(listing).split(/\r?\n/);
  const pattern = arch === "arm64"
    ? /([^\s]+app-arm64\.7z)$/i
    : /([^\s]+app-(?:64|x64)\.7z)$/i;
  for (const line of lines) {
    const match = pattern.exec(line.trim());
    if (match) return match[1];
  }
  return null;
}

function resolve7z() {
  const candidates = [
    process.env.ORBIT_WINDOWS_7Z,
    "C:\\Program Files\\7-Zip\\7z.exe",
    "7z",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate === "7z" || existsSync(candidate)) return candidate;
  }
  return "7z";
}

export async function unpackWindowsInstaller(installerPath, extractDir) {
  const started = Date.now();
  const binary = join(extractDir, "Obsidian.exe");
  if (existsSync(binary)) {
    return { binary, method: "cached", ms: Date.now() - started };
  }
  await rm(extractDir, { recursive: true, force: true });
  await mkdir(extractDir, { recursive: true });
  const sevenZip = resolve7z();
  const { stdout: listing } = await execFileAsync(sevenZip, ["l", installerPath], {
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  const payloadEntry = selectWindowsArchive(listing, process.arch);
  if (payloadEntry) {
    const stageDir = `${extractDir}-stage`;
    await rm(stageDir, { recursive: true, force: true });
    await mkdir(stageDir, { recursive: true });
    try {
      await execFileAsync(sevenZip, ["e", "-y", `-o${stageDir}`, installerPath, payloadEntry], {
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
      const files = await readdir(stageDir);
      const archive = files.find(name => name.endsWith(".7z"));
      if (!archive) throw new Error(`Extracted no .7z payload from ${installerPath}`);
      await execFileAsync(sevenZip, ["x", "-y", `-o${extractDir}`, join(stageDir, archive)], {
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
    } finally {
      await rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
    if (!existsSync(binary)) {
      throw new Error(`Obsidian.exe not found after unpacking ${payloadEntry} into ${extractDir}`);
    }
    return { binary, method: `7z:${payloadEntry}`, ms: Date.now() - started };
  }
  await execFileAsync(installerPath, ["/S", `/D=${extractDir}`], { timeout: 180_000, windowsHide: true });
  const fallbackPaths = [
    binary,
    join(process.env.LOCALAPPDATA || "", "Programs", "Obsidian", "Obsidian.exe"),
    join(process.env.LOCALAPPDATA || "", "Obsidian", "Obsidian.exe"),
  ];
  const found = fallbackPaths.find(candidate => candidate && existsSync(candidate));
  if (!found) throw new Error(`Obsidian.exe not found after silent install of ${installerPath}`);
  return { binary: found, method: "nsis-silent", ms: Date.now() - started };
}

function runCheck(scriptRel, args, env, timeoutMs) {
  const started = Date.now();
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [scriptRel, ...args], {
      cwd: repoRoot,
      env,
      stdio: "inherit",
      windowsHide: false,
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolvePromise({
        script: scriptRel,
        exitCode: timedOut ? 124 : (code ?? 1),
        signal: signal ?? null,
        timedOut,
        ms: Date.now() - started,
      });
    });
    child.once("error", error => {
      clearTimeout(timer);
      console.error(`Failed to run ${scriptRel}: ${error.message}`);
      resolvePromise({
        script: scriptRel,
        exitCode: 1,
        signal: null,
        timedOut: false,
        ms: Date.now() - started,
      });
    });
  });
}

async function listScreenshots(shotsDir) {
  if (!existsSync(shotsDir)) return [];
  const entries = (await readdir(shotsDir)).filter(name => name.endsWith(".png")).sort();
  const files = [];
  for (const name of entries) {
    const info = await stat(join(shotsDir, name));
    files.push({ name, bytes: info.size });
  }
  return files;
}

async function main() {
  if (process.platform !== "win32") {
    throw new Error(`windows-app.mjs runs on Windows only (current platform: ${process.platform})`);
  }
  const { values } = parseArgs({
    options: {
      shots: { type: "string" },
      work: { type: "string" },
    },
  });
  const totalStart = Date.now();
  const workDir = resolve(values.work || join(tmpdir(), "orbit-windows-app-work"));
  const shotsDir = resolve(values.shots || join(workDir, "shots"));
  const e2eTmp = join(workDir, "e2e-tmp");
  await mkdir(shotsDir, { recursive: true });
  await mkdir(e2eTmp, { recursive: true });

  const installerFile = join(workDir, `Obsidian-${OBSIDIAN_VERSION}.exe`);
  const extractDir = join(workDir, `obsidian-${OBSIDIAN_VERSION}`);

  console.log(`[windows-app] Downloading Obsidian ${OBSIDIAN_VERSION} from ${OBSIDIAN_WINDOWS_URL}`);
  const download = await downloadVerifiedInstaller({ destFile: installerFile });
  console.log(`[windows-app] Verified SHA-256 ${download.sha256} (${download.bytes} bytes, cached=${download.cached}, ${download.ms} ms)`);

  const unpack = await unpackWindowsInstaller(installerFile, extractDir);
  console.log(`[windows-app] Ready binary ${unpack.binary} via ${unpack.method} (${unpack.ms} ms)`);

  const checkEnv = {
    ...process.env,
    ORBIT_E2E_OBSIDIAN_BIN: unpack.binary,
    ORBIT_E2E_VISIBLE: "1",
    ORBIT_E2E_TMP: e2eTmp,
  };

  const plan = [
    { script: "Obsidian/orbit/test/modules/board/board.app.check.ts", args: [shotsDir], timeoutMs: 210_000 },
    { script: "Obsidian/orbit/test/e2e/install-reopen.app.check.ts", args: [], timeoutMs: 160_000 },
    { script: "Obsidian/orbit/test/e2e/crash-reopen.app.check.ts", args: [], timeoutMs: 110_000 },
  ];

  const results = [];
  for (const item of plan) {
    console.log(`[windows-app] Running ${item.script}`);
    const result = await runCheck(item.script, item.args, checkEnv, item.timeoutMs);
    console.log(`[windows-app] Finished ${item.script}: exit=${result.exitCode} (${result.ms} ms)`);
    results.push(result);
  }

  const screenshots = await listScreenshots(shotsDir);
  const summary = {
    ok: results.every(item => item.exitCode === 0) && screenshots.length > 0,
    platform: process.platform,
    arch: process.arch,
    obsidianVersion: OBSIDIAN_VERSION,
    installerSha256: download.sha256,
    unpackMethod: unpack.method,
    downloadMs: download.ms,
    unpackMs: unpack.ms,
    totalMs: Date.now() - totalStart,
    checks: results,
    screenshots,
  };
  await writeFile(join(shotsDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log("[windows-app] Summary:", JSON.stringify(summary));
  if (!summary.ok) process.exitCode = 1;
}

if (import.meta.main) {
  main().catch(error => {
    console.error("[windows-app]", error);
    process.exitCode = 1;
  });
}
