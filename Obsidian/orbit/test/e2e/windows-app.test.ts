import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveNpmInvocation } from "./app.ts";
import {
  downloadVerifiedInstaller,
  OBSIDIAN_VERSION,
  OBSIDIAN_WINDOWS_SHA256,
  OBSIDIAN_WINDOWS_URL,
  selectWindowsArchive,
  unpackLinuxInstaller,
  verifySha256,
} from "./windows-app.mjs";

test("resolveNpmInvocation uses node with npm-cli.js on Windows instead of npm.cmd", () => {
  const execPath = "C:\\Program Files\\nodejs\\node.exe";
  const bundledCli = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js";
  const fromBundled = resolveNpmInvocation(["run", "build", "--", "--out", "D:\\out"], {
    platform: "win32",
    execPath,
    env: {},
    hasFile: file => file.replaceAll("/", "\\").toLowerCase() === bundledCli.toLowerCase(),
  });
  assert.equal(fromBundled.command, execPath);
  assert.equal(fromBundled.args[0]?.replaceAll("/", "\\").toLowerCase(), bundledCli.toLowerCase());
  assert.deepEqual(fromBundled.args.slice(1), ["run", "build", "--", "--out", "D:\\out"]);

  const customCli = "C:\\tools\\npm-cli.js";
  const fromEnv = resolveNpmInvocation(["run", "build"], {
    platform: "win32",
    execPath,
    env: { npm_execpath: customCli },
    hasFile: file => file === customCli,
  });
  assert.deepEqual(fromEnv, { command: execPath, args: [customCli, "run", "build"] });

  assert.throws(
    () => resolveNpmInvocation(["run", "build"], { platform: "win32", execPath, env: {}, hasFile: () => false }),
    /npm-cli\.js/,
  );

  assert.deepEqual(
    resolveNpmInvocation(["run", "build"], { platform: "linux", execPath: "/usr/bin/node", env: {}, hasFile: () => false }),
    { command: "npm", args: ["run", "build"] },
  );
});

test("Windows installer download checks official SHA-256 and refuses tampered bytes", async () => {
  assert.match(OBSIDIAN_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(OBSIDIAN_WINDOWS_URL, /^https:\/\/github\.com\/obsidianmd\/obsidian-releases\/releases\/download\/v/);
  assert.match(OBSIDIAN_WINDOWS_SHA256, /^[a-f0-9]{64}$/);

  const payload = Buffer.from("synthetic-obsidian-windows-installer-bytes");
  const digest = createHash("sha256").update(payload).digest("hex");
  let hits = 0;
  const server = http.createServer((_req, res) => {
    hits += 1;
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.end(payload);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/Obsidian.exe`;
  const dir = await mkdtemp(join(tmpdir(), "orbit-win-installer-"));
  try {
    const dest = join(dir, "Obsidian.exe");
    const first = await downloadVerifiedInstaller({ url, sha256: digest.toUpperCase(), destFile: dest });
    assert.equal(first.cached, false);
    assert.equal(first.sha256, digest);
    assert.equal(hits, 1);
    assert.equal(await verifySha256(dest, digest), digest);

    const second = await downloadVerifiedInstaller({ url, sha256: digest, destFile: dest });
    assert.equal(second.cached, true);
    assert.equal(hits, 1);

    const badDest = join(dir, "Bad.exe");
    await assert.rejects(
      downloadVerifiedInstaller({ url, sha256: "0".repeat(64), destFile: badDest }),
      /SHA-256 mismatch/,
    );
    assert.equal(existsSync(badDest), false);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});

test("selectWindowsArchive picks x64 app payload over arm64 from NSIS listing", () => {
  const listing = [
    "2026-12-22 16:00:00 .....    120000000  115000000  $PLUGINSDIR\\app-arm64.7z",
    "2026-12-22 16:00:00 .....    125000000  120000000  $PLUGINSDIR\\app-64.7z",
    "2026-12-22 16:00:00 .....         4096       2048  $PLUGINSDIR\\System.dll",
  ].join("\n");
  assert.equal(selectWindowsArchive(listing, "x64"), "$PLUGINSDIR\\app-64.7z");
  assert.equal(selectWindowsArchive(listing, "arm64"), "$PLUGINSDIR\\app-arm64.7z");
  assert.equal(selectWindowsArchive("no archives here", "x64"), null);
});

test("hosted installers pin each desktop release and reject unsupported machines", async () => {
  const { desktopInstaller } = await import("./windows-app.mjs");
  assert.deepEqual(desktopInstaller("win32", "x64"), { url: OBSIDIAN_WINDOWS_URL, sha256: OBSIDIAN_WINDOWS_SHA256 });
  assert.deepEqual(desktopInstaller("linux", "x64"), {
    url: "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/obsidian_1.16.2_amd64.deb",
    sha256: "e9423adc37eda5fd60abb335a4c3b5e008c204ec90dfb59b7ab68dc557bcaeaf",
  });
  assert.deepEqual(desktopInstaller("linux", "arm64"), {
    url: "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/Obsidian-1.16.2-arm64.AppImage",
    sha256: "c51b0cc379c66987be663c8fd0e6bb6a7555cabe9051f290dc7a6b2e2cf5975d",
  });
  assert.throws(() => desktopInstaller("darwin", "arm64"), /unsupported/i);
  assert.throws(() => desktopInstaller("darwin", "x64"), /unsupported/i);
});

test("a Linux .deb is extracted to its bundled Obsidian executable", { skip: process.platform === "win32" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-deb-"));
  const oldPath = process.env.PATH;
  try {
    const bin = join(dir, "bin");
    await mkdir(bin);
    const script = "#!/bin/sh\nif [ \"$1\" = \"--extract\" ]; then\n  mkdir -p \"$3/opt/Obsidian\"\n  printf '#!/bin/sh\\n' > \"$3/opt/Obsidian/obsidian\"\n  exit 0\nfi\nexit 1\n";
    await writeFile(join(bin, "dpkg-deb"), script, { mode: 0o755 });
    const deb = join(dir, "obsidian_1.16.2_amd64.deb");
    await writeFile(deb, "synthetic deb");
    process.env.PATH = bin + ":" + (oldPath ?? "");
    const binary = await unpackLinuxInstaller(deb, join(dir, "extract"));
    assert.equal(binary, join(dir, "extract", "opt", "Obsidian", "obsidian"));
    assert.equal(existsSync(binary), true);
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    await rm(dir, { recursive: true, force: true });
  }
});

test("a Linux arm64 AppImage is extracted to its bundled Obsidian executable", { skip: process.platform === "win32" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-appimage-"));
  try {
    const appImage = join(dir, "Obsidian-1.16.2-arm64.AppImage");
    await writeFile(appImage, "#!/bin/sh\nmkdir -p squashfs-root\nprintf '#!/bin/sh\\n' > squashfs-root/obsidian\nchmod +x squashfs-root/obsidian\n");
    const binary = await unpackLinuxInstaller(appImage, join(dir, "extract"));
    assert.equal(binary, join(dir, "extract", "squashfs-root", "obsidian"));
    assert.equal(existsSync(binary), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("windows-app workflow uses read-only permissions, pinned GitHub actions, and bounded runtime", async () => {
  const workflow = await readFile(new URL("../../../../.github/workflows/windows-app.yml", import.meta.url), "utf8");
  const actions = [...workflow.matchAll(/^\s*-\s*uses:\s*(\S+)/gm)].map(match => match[1]!);
  assert.ok(actions.length >= 3);
  for (const ref of actions) assert.match(ref, /^actions\/[a-z-]+@[a-f0-9]{40}$/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  const permissions = /^permissions:\n((?:  [^\n]+\n)+)/m.exec(workflow)?.[1];
  assert.equal(permissions, "  actions: read\n  contents: read\n");
  assert.doesNotMatch(workflow, /:\s*write\b/);
  assert.match(workflow, /runs-on: \$\{\{ matrix\.os \}\}/);
  assert.match(workflow, /os: \$\{\{ fromJSON\(inputs\.installer_os\) \}\}/);
  assert.match(workflow, /fail-fast: false/);
  assert.match(workflow, /app_jobs:\n        required: true\n        type: string/);
  assert.match(workflow, /installer_os:\n        required: true\n        type: string/);
  assert.match(workflow, /include: \$\{\{ fromJSON\(inputs\.app_jobs\) \}\}/);
  assert.match(workflow, /SHARD: \$\{\{ matrix\.index \}\}\/\$\{\{ matrix\.of \}\}/);
  assert.match(workflow, /xvfb-run -a/);
  assert.match(workflow, /npm run test:apps -- --shard "\$SHARD" --package-dir "\$RUNNER_TEMP\/orbit" --json/);
  assert.match(workflow, /^  installer:\n/m);
  assert.match(workflow, /name: Run the installer on synthetic vaults\n        timeout-minutes: \$\{\{ fromJSON\(inputs\.installer_step_timeout\) \}\}/);
  assert.match(workflow, /timeout-minutes: \$\{\{ fromJSON\(inputs\.app_job_timeout\) \}\}/);
  assert.match(workflow, /timeout-minutes: \$\{\{ fromJSON\(inputs\.app_step_timeout\) \}\}/);
  assert.match(workflow, /ORBIT_PACKAGE_ONLY: '1'/);
  assert.match(workflow, /name: Verify and unpack the staged Orbit package\n/);
  assert.match(workflow, /timeout-minutes: \$\{\{ fromJSON\(inputs\.installer_job_timeout\) \}\}/);
  assert.doesNotMatch(workflow, /concurrency:/);
  assert.doesNotMatch(workflow, /npm run build|continue-on-error/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /name: orbit-app-\$\{\{ runner\.os \}\}-\$\{\{ matrix\.index \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /if-no-files-found: error/);
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /persist-credentials: false/);
});
