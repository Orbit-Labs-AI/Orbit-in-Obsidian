import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { appendFile, chmod, mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const OBSIDIAN_VERSION = "1.16.2";
const release = `https://github.com/obsidianmd/obsidian-releases/releases/download/v${OBSIDIAN_VERSION}`;
export const OBSIDIAN_WINDOWS_URL = `${release}/Obsidian-${OBSIDIAN_VERSION}.exe`;
export const OBSIDIAN_WINDOWS_SHA256 = "7091e2cbb364120d9a217a63c9eb95e09998d19cd888d1a5dced8b6f461d7f4c";
export const OBSIDIAN_LINUX_ARM64_URL = `${release}/Obsidian-${OBSIDIAN_VERSION}-arm64.AppImage`;
export const OBSIDIAN_LINUX_ARM64_SHA256 = "c51b0cc379c66987be663c8fd0e6bb6a7555cabe9051f290dc7a6b2e2cf5975d";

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
    const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(90_000) });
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

export function resolve7z() {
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

export function desktopInstaller(platform, arch) {
  if (arch === "x64" && platform === "win32") return { url: OBSIDIAN_WINDOWS_URL, sha256: OBSIDIAN_WINDOWS_SHA256 };
  if (arch === "x64" && platform === "linux") return {
    url: `${release}/obsidian_${OBSIDIAN_VERSION}_amd64.deb`,
    sha256: "e9423adc37eda5fd60abb335a4c3b5e008c204ec90dfb59b7ab68dc557bcaeaf",
  };
  if (arch === "arm64" && platform === "linux") return {
    url: OBSIDIAN_LINUX_ARM64_URL,
    sha256: OBSIDIAN_LINUX_ARM64_SHA256,
  };
  throw new Error(`Unsupported hosted Obsidian platform: ${platform}/${arch}`);
}

export async function extractPackage(stageDir, artifact, workDir) {
  if (!/^orbit-main-[a-f0-9]{9}$/.test(artifact)) throw new Error("Invalid main package artifact");
  const name = artifact + ".zip";
  const archive = join(stageDir, name);
  const sums = await readFile(join(stageDir, "SHA256SUMS"), "utf8");
  const rows = sums.split(/\r?\n/).filter(line => line.endsWith("  " + name));
  if (rows.length !== 1 || !/^[0-9a-f]{64}$/.test(rows[0].split("  ")[0])) throw new Error("Expected one SHA-256 for " + name);
  await verifySha256(archive, rows[0].slice(0, 64));
  const plugin = join(workDir, "orbit");
  if (existsSync(plugin)) throw new Error("Package destination already exists: " + plugin);
  await mkdir(workDir, { recursive: true });
  if (process.platform === "win32") {
    await execFileAsync(resolve7z(), ["x", "-y", `-o${workDir}`, archive], { windowsHide: true });
  } else {
    await execFileAsync("unzip", ["-q", archive, "-d", workDir]);
  }
  const manifest = JSON.parse(await readFile(join(plugin, "manifest.json"), "utf8"));
  if (manifest.id !== "orbit") throw new Error("Unexpected staged plugin: " + manifest.id);
}

export async function unpackLinuxInstaller(installer, dir) {
  if (/\.AppImage$/i.test(installer)) {
    await mkdir(dir, { recursive: true });
    await chmod(installer, 0o755);
    await execFileAsync(installer, ["--appimage-extract"], { cwd: dir, timeout: 180_000 });
    const candidates = [
      join(dir, "squashfs-root", "obsidian"),
      join(dir, "squashfs-root", "usr", "bin", "obsidian"),
    ];
    for (const binary of candidates) {
      if (await stat(binary).then(info => info.isFile(), () => false)) return binary;
    }
    throw new Error("Obsidian executable missing after extracting " + installer);
  }
  await execFileAsync("dpkg-deb", ["--extract", installer, dir]);
  const binary = join(dir, "opt", "Obsidian", "obsidian");
  if (!(await stat(binary).then(info => info.isFile(), () => false))) {
    throw new Error("Obsidian executable missing: " + binary);
  }
  return binary;
}

if (import.meta.main) {
  const { RUNNER_TEMP: work, GITHUB_ENV: env, STAGE_ARTIFACT: artifact } = process.env;
  if (!work || !env || !artifact) throw new Error("Expected a hosted package job");
  await extractPackage(join(work, "orbit-main"), artifact, work);
  if (!process.env.ORBIT_PACKAGE_ONLY) {
    const installer = desktopInstaller(process.platform, process.arch);
    const destFile = join(work, basename(installer.url));
    const download = await downloadVerifiedInstaller({ ...installer, destFile });
    console.log(`Verified Obsidian ${OBSIDIAN_VERSION}: ${download.sha256}`);
    const dir = join(work, "obsidian-" + OBSIDIAN_VERSION);
    const binary = process.platform === "win32"
      ? (await unpackWindowsInstaller(destFile, dir)).binary
      : await unpackLinuxInstaller(destFile, dir);
    await appendFile(env, `ORBIT_E2E_OBSIDIAN_BIN=${binary}\n`);
  }
}
