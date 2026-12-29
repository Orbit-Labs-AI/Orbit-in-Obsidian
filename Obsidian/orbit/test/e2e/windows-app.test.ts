import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

test("hosted installers pin each x64 desktop release and reject unsupported machines", async () => {
  const { desktopInstaller } = await import("./windows-app.mjs");
  assert.deepEqual(desktopInstaller("win32", "x64"), { url: OBSIDIAN_WINDOWS_URL, sha256: OBSIDIAN_WINDOWS_SHA256 });
  assert.deepEqual(desktopInstaller("linux", "x64"), {
    url: "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/obsidian_1.16.2_amd64.deb",
    sha256: "e9423adc37eda5fd60abb335a4c3b5e008c204ec90dfb59b7ab68dc557bcaeaf",
  });
  assert.throws(() => desktopInstaller("linux", "arm64"), /unsupported/i);
  assert.throws(() => desktopInstaller("darwin", "x64"), /unsupported/i);
});

test("windows-app workflow uses read-only permissions, pinned GitHub actions, and bounded runtime", async () => {
  const workflow = await readFile(new URL("../../../../.github/workflows/windows-app.yml", import.meta.url), "utf8");
  const actions = [...workflow.matchAll(/^\s*-\s*uses:\s*(\S+)/gm)].map(match => match[1]!);
  assert.ok(actions.length >= 3);
  for (const ref of actions) assert.match(ref, /^actions\/[a-z-]+@[a-f0-9]{40}$/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  assert.match(workflow, /runs-on: \$\{\{ matrix\.os \}\}/);
  assert.match(workflow, /os: \[windows-latest, ubuntu-latest\]/);
  assert.match(workflow, /fail-fast: false/);
  assert.match(workflow, /shard: \[1, 2, 3, 4, 5\]/);
  assert.match(workflow, /SHARD: \$\{\{ matrix\.shard \}\}\/5/);
  assert.match(workflow, /xvfb-run -a/);
  assert.match(workflow, /npm run test:apps -- --shard "\$SHARD" --package-dir "\$RUNNER_TEMP\/orbit" --json/);
  assert.doesNotMatch(workflow, /npm run build|continue-on-error/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /name: orbit-app-\$\{\{ runner\.os \}\}-\$\{\{ matrix\.shard \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /if-no-files-found: error/);
  assert.match(workflow, /timeout-minutes: 10/);
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /persist-credentials: false/);
});
