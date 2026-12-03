import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createServer } from "node:https";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { EDITIONS } from "../../installer/editions.mjs";
import { packageRelease, zipArchive } from "../../installer/package-release.mjs";

const run = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const installerDir = path.resolve(testDir, "../../installer");
const INSTALL = path.join(installerDir, "install.sh");
const PS1 = path.join(installerDir, "install.ps1");
const TEAM = EDITIONS.team;
const LABEL = "0.1.0-dev.18";
const supported = process.platform !== "win32";
const BASH = supported ? (await run("bash", ["-c", "command -v bash"])).stdout.trim() : "";
const root = mkdtempSync(path.join(os.tmpdir(), "orbit-one-step-"));
const fakeBin = path.join(root, "fake-bin");
mkdirSync(fakeBin, { recursive: true });
writeFileSync(path.join(fakeBin, "gh"), "#!/bin/sh\nif [ \"$1 $2\" = \"auth token\" ] && [ -n \"$FAKE_GH_TOKEN\" ]; then printf '%s\\n' \"$FAKE_GH_TOKEN\"; exit 0; fi\nexit 1\n", { mode: 0o755 });
let release = "";

function tree(folder) {
  if (!existsSync(folder)) return null;
  const out = {};
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name), stat = lstatSync(full);
    out[name] = stat.isSymbolicLink() ? "link" : stat.isDirectory() ? tree(full) : readFileSync(full, "utf8");
  }
  return out;
}

function builds(folder, version) {
  for (const id of TEAM.plugins) {
    mkdirSync(path.join(folder, id), { recursive: true });
    writeFileSync(path.join(folder, id, "manifest.json"), JSON.stringify({ id, version }));
    writeFileSync(path.join(folder, id, "main.js"), `// ${id} ${version}\n`);
    writeFileSync(path.join(folder, id, "styles.css"), `/* ${id} ${version} */\n`);
  }
  return folder;
}

function home(name, vaults = {}) {
  const folder = path.join(root, name);
  const config = path.join(folder, "Library", "Application Support", "obsidian");
  const linux = path.join(folder, ".config", "obsidian");
  const registry = { vaults: Object.fromEntries(Object.entries(vaults).map(([id, entry]) => [id, { ts: 1, ...entry }])) };
  for (const dir of [config, linux]) {
    mkdirSync(dir, { recursive: true });
    if (Object.keys(vaults).length) writeFileSync(path.join(dir, "obsidian.json"), JSON.stringify(registry));
  }
  return folder;
}

function vault(name, { plugins = ["other-plugin"], files = {} } = {}) {
  const folder = path.join(root, name);
  mkdirSync(path.join(folder, ".obsidian"), { recursive: true });
  if (plugins) writeFileSync(path.join(folder, ".obsidian", "community-plugins.json"), JSON.stringify(plugins) + "\n");
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, ".obsidian", file)), { recursive: true });
    writeFileSync(path.join(folder, ".obsidian", file), text);
  }
  return folder;
}

async function install(args, { env = {}, homeDir = home(`home-${Math.random().toString(36).slice(2)}`) } = {}) {
  try {
    const result = await run(BASH, [INSTALL, ...args], { env: { PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, HOME: homeDir, TMPDIR: root, ...env }, encoding: "utf8", timeout: 40000 });
    return { code: 0, out: result.stdout + result.stderr };
  } catch (error) {
    return { code: error.code ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

function copyRelease(name, change = () => {}) {
  const folder = path.join(root, name);
  mkdirSync(folder, { recursive: true });
  for (const file of readdirSync(release)) copyFileSync(path.join(release, file), path.join(folder, file));
  change(folder);
  return folder;
}

function resum(folder, file) {
  const sums = readFileSync(path.join(folder, "SHA256SUMS"), "utf8").split("\n");
  return { sums, rewrite(hash) { writeFileSync(path.join(folder, "SHA256SUMS"), sums.map(line => (line.endsWith(`  ${file}`) ? `${hash}  ${file}` : line)).join("\n")); } };
}

async function sha(file) {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

before(() => {
  if (!supported) return;
  release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: builds(path.join(root, "builds"), "0.2.0") }).out;
});
after(() => rmSync(root, { recursive: true, force: true }));

describe("one-step installer for macOS and Linux", { skip: !supported && "bash installer" }, () => {
  it("installs every plugin of the edition from verified archives, keeps the plugins already enabled and the settings already there, and enables its own after them", async () => {
    const target = vault("Team Vault 团队", { plugins: ["other-plugin", "orbit-board"], files: { "plugins/orbit-board/main.js": "// old\n", "plugins/orbit-board/manifest.json": "{\"id\":\"orbit-board\",\"version\":\"0.0.1\"}", "plugins/orbit-board/data.json": "{\"keep\":true}\n" } });
    const result = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(result.code, 0, result.out);
    const enabled = JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8"));
    assert.deepEqual(enabled, ["other-plugin", "orbit-board", ...TEAM.plugins.filter(id => id !== "orbit-board")]);
    for (const id of TEAM.plugins) assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", id, "main.js"), "utf8"), `// ${id} 0.2.0\n`);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "data.json"), "utf8"), "{\"keep\":true}\n");
    assert.match(result.out, /update {2}orbit-board 0\.0\.1 -> 0\.2\.0/);
    const again = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /0 newly enabled/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), enabled, "running twice changes nothing more");
  });

  it("finds the vaults that Obsidian knows, takes the only one with --yes, and refuses to guess among several", async () => {
    const one = vault("Only Vault");
    const single = await install(["--offline", release, "--yes"], { homeDir: home("home-one", { a: { path: one } }) });
    assert.equal(single.code, 0, single.out);
    assert.ok(existsSync(path.join(one, ".obsidian", "plugins", "orbit-identity", "main.js")));
    const two = vault("Second Vault");
    const several = await install(["--offline", release, "--yes"], { homeDir: home("home-two", { a: { path: one }, b: { path: two } }) });
    assert.notEqual(several.code, 0);
    assert.match(several.out, /several vaults found/);
    const none = await install(["--offline", release, "--yes"], { homeDir: home("home-none") });
    assert.notEqual(none.code, 0);
    assert.match(none.out, /no vault on this computer/);
  });

  it("changes nothing in the vault when an archive does not match its checksum, is not a zip, holds another entry or a link, or the release lacks a plugin", async () => {
    const cases = {
      checksum: copyRelease("bad-checksum", folder => writeFileSync(path.join(folder, `orbit-sync-${LABEL}.zip`), "tampered")),
      corrupt: copyRelease("corrupt", folder => writeFileSync(path.join(folder, `orbit-notify-${LABEL}.zip`), "PK not really a zip")),
      escape: copyRelease("escape", folder => {
        const file = `orbit-board-${LABEL}.zip`;
        writeFileSync(path.join(folder, file), zipArchive([{ name: "orbit-board/" }, { name: "orbit-board/main.js", data: "x" }, { name: "orbit-board/manifest.json", data: "{}" }, { name: "orbit-board/styles.css", data: "" }, { name: "orbit-board/../../evil.js", data: "evil" }]));
      }),
      link: copyRelease("link", folder => {
        const file = `orbit-board-${LABEL}.zip`;
        writeFileSync(path.join(folder, file), zipArchive([{ name: "orbit-board/" }, { name: "orbit-board/main.js", data: "/etc/passwd", mode: 0o120777 }, { name: "orbit-board/manifest.json", data: "{}" }, { name: "orbit-board/styles.css", data: "" }]));
      }),
      missing: copyRelease("missing", folder => {
        const lines = readFileSync(path.join(folder, "SHA256SUMS"), "utf8").split("\n").filter(line => !line.includes("orbit-diagrams-"));
        writeFileSync(path.join(folder, "SHA256SUMS"), lines.join("\n"));
      }),
    };
    for (const [name, id] of [["corrupt", "orbit-notify"], ["escape", "orbit-board"], ["link", "orbit-board"]]) {
      const file = `${id}-${LABEL}.zip`;
      resum(cases[name], file).rewrite(await sha(path.join(cases[name], file)));
    }
    for (const [name, folder] of Object.entries(cases)) {
      const target = vault(`Untouched ${name}`, { files: { "plugins/orbit-sync/main.js": "// mine\n" } });
      const before = tree(target);
      const result = await install(["--offline", folder, "--vault", target, "--yes"]);
      assert.notEqual(result.code, 0, `${name}: ${result.out}`);
      assert.match(result.out, /Nothing was changed/, name);
      assert.deepEqual(tree(target), before, `${name} left the vault as it was`);
      assert.equal(existsSync(path.join(root, "evil.js")), false);
    }
  });

  it("a dry run verifies everything and writes nothing; uninstall removes only the program files and keeps the settings", async () => {
    const target = vault("Dry And Back", { files: { "plugins/orbit-board/data.json": "{\"keep\":1}\n" } });
    const before = tree(target);
    const dry = await install(["--offline", release, "--vault", target, "--dry-run"]);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /Dry run: every archive was verified/);
    assert.deepEqual(tree(target), before);
    assert.equal((await install(["--offline", release, "--vault", target, "--yes"])).code, 0);
    const removed = await install(["--vault", target, "--uninstall", "--yes"]);
    assert.equal(removed.code, 0, removed.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin"]);
    assert.deepEqual(tree(path.join(target, ".obsidian", "plugins")), { "orbit-board": { "data.json": "{\"keep\":1}\n" } });
  });

  it("refuses a vault whose plugin folder or list is a link, and one that Obsidian has open while it runs", async () => {
    const outside = path.join(root, "outside");
    mkdirSync(outside, { recursive: true });
    const linked = vault("Linked Plugin");
    mkdirSync(path.join(linked, ".obsidian", "plugins"), { recursive: true });
    symlinkSync(outside, path.join(linked, ".obsidian", "plugins", "orbit-sync"));
    const refused = await install(["--offline", release, "--vault", linked, "--yes"]);
    assert.notEqual(refused.code, 0);
    assert.match(refused.out, /symbolic link/);
    assert.deepEqual(readdirSync(outside), []);
    const open = vault("Open In Obsidian");
    const fake = path.join(root, "bin", process.platform === "darwin" ? "Obsidian" : "obsidian");
    mkdirSync(path.dirname(fake), { recursive: true });
    copyFileSync("/bin/sleep", fake);
    const process_ = spawn(fake, ["30"], { stdio: "ignore" });
    try {
      await new Promise(resolve => setTimeout(resolve, 300));
      const running = await install(["--offline", release, "--vault", open, "--yes"], { homeDir: home("home-open", { a: { path: open, open: true } }) });
      assert.equal(running.code, 3, running.out);
      assert.match(running.out, /Obsidian is running with this vault open/);
      assert.equal(existsSync(path.join(open, ".obsidian", "plugins")), false);
    } finally {
      process_.kill();
    }
  });
  it("downloads over HTTPS from the release that --version or latest names, verifies it, and sends a token only to the API", async (t) => {
    const openssl = await run("openssl", ["version"]).then(() => true, () => false);
    if (!openssl) { t.skip("openssl is not available to make a test certificate"); return; }
    const certs = path.join(root, "certs");
    mkdirSync(certs, { recursive: true });
    await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout", path.join(certs, "key.pem"), "-out", path.join(certs, "cert.pem")]);
    const repo = TEAM.repository, requests = [];
    const releases = [
      { tag_name: "orbit-collab-v0.0.9", prerelease: false, draft: false },
      { tag_name: `orbit-collab-v${LABEL}`, prerelease: true, draft: false },
      { tag_name: "translator-v9.9.9", prerelease: false, draft: false },
      { tag_name: "orbit-collab-v0.1.0-dev.19", prerelease: true, draft: true },
    ];
    const files = readdirSync(release);
    const assets = files.map((name, index) => ({ id: 100 + index, name }));
    const server = createServer({ key: readFileSync(path.join(certs, "key.pem")), cert: readFileSync(path.join(certs, "cert.pem")) }, (request, response) => {
      const url = new URL(request.url, "https://127.0.0.1");
      requests.push({ host: request.headers.host, path: url.pathname, auth: request.headers.authorization ?? null });
      const send = (status, body, type = "application/json") => { response.writeHead(status, { "content-type": type }); response.end(body); };
      if (url.pathname === `/repos/${repo}/releases`) return send(200, JSON.stringify(releases));
      const tagged = url.pathname.match(new RegExp(`^/repos/${repo}/releases/tags/(.+)$`));
      if (tagged) return send(200, JSON.stringify({ tag_name: decodeURIComponent(tagged[1]), assets: decodeURIComponent(tagged[1]) === `orbit-collab-v${LABEL}` ? assets : [] }));
      const asset = url.pathname.match(new RegExp(`^/repos/${repo}/releases/assets/(\\d+)$`));
      if (asset) {
        if (request.headers.authorization !== "Bearer test-token") return send(404, "{}");
        const item = assets.find(entry => String(entry.id) === asset[1]);
        response.writeHead(302, { location: `https://localhost:${server.address().port}/storage/${encodeURIComponent(item.name)}` });
        return response.end();
      }
      const download = url.pathname.match(new RegExp(`^/(?:${repo}/releases/download/[^/]+|storage)/(.+)$`));
      if (download && files.includes(decodeURIComponent(download[1]))) return send(200, readFileSync(path.join(release, decodeURIComponent(download[1]))), "application/octet-stream");
      return send(404, "{}");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `https://127.0.0.1:${server.address().port}`;
    const env = { ORBIT_INSTALL_API: base, ORBIT_INSTALL_WEB: base, CURL_CA_BUNDLE: path.join(certs, "cert.pem"), SSL_CERT_FILE: path.join(certs, "cert.pem") };
    try {
      const stable = await install(["--vault", vault("Download Stable"), "--yes"], { env });
      assert.equal(stable.code, 4, stable.out);
      assert.match(stable.out, /release orbit-collab-v0\.0\.9 has no SHA256SUMS file, so it cannot be verified/, "latest without --pre takes the newest release, 0.0.9, not a development build, a draft or another tool");
      const target = vault("Download Pre");
      const pre = await install(["--vault", target, "--yes", "--pre"], { env });
      assert.equal(pre.code, 0, pre.out);
      assert.match(pre.out, new RegExp(`orbit-collab-v${LABEL.replace(/\./g, "\\.")}`));
      assert.ok(existsSync(path.join(target, ".obsidian", "plugins", "orbit-diagrams", "main.js")));
      requests.length = 0;
      const tokened = await install(["--vault", vault("Download Token"), "--yes", "--version", LABEL], { env: { ...env, FAKE_GH_TOKEN: "test-token" } });
      assert.equal(tokened.code, 0, tokened.out);
      const api = requests.filter(item => item.path.startsWith("/repos/")), storage = requests.filter(item => item.path.startsWith("/storage/"));
      assert.ok(api.length > 0 && api.every(item => item.auth === "Bearer test-token"), "every API request carries the token that the GitHub CLI gives");
      assert.ok(storage.length === TEAM.plugins.length + 1 && storage.every(item => item.auth === null), "no download from the storage host carries it");
      const offline = await install(["--vault", vault("No Network"), "--yes"], { env: { ...env, ORBIT_INSTALL_API: "https://127.0.0.1:9", ORBIT_INSTALL_WEB: "https://127.0.0.1:9" } });
      assert.equal(offline.code, 4, offline.out);
      assert.match(offline.out, /cannot reach .* Nothing was changed/);
      const plain = await install(["--vault", vault("Plain HTTP"), "--yes"], { env: { ...env, ORBIT_INSTALL_API: "http://127.0.0.1:9" } });
      assert.notEqual(plain.code, 0);
      assert.match(plain.out, /only HTTPS addresses/);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  it("works on macOS without Python, through osascript", { skip: process.platform !== "darwin" && "macOS only" }, async () => {
    const bin = path.join(root, "bin-without-python");
    mkdirSync(bin, { recursive: true });
    for (const tool of ["curl", "unzip", "awk", "mktemp", "rm", "mkdir", "cp", "mv", "chmod", "cat", "wc", "tr", "uname", "pgrep", "osascript", "shasum", "rmdir", "perl"]) {
      const found = await run("bash", ["-c", `command -v ${tool}`]).then(result => result.stdout.trim(), () => "");
      if (found && !existsSync(path.join(bin, tool))) symlinkSync(found, path.join(bin, tool));
    }
    const target = vault("Without Python", { plugins: null });
    const result = await install(["--offline", release, "--vault", target, "--yes"], { env: { PATH: bin } });
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), TEAM.plugins);
  });
});

describe("one-step installer for Windows", () => {
  const text = readFileSync(PS1, "utf8");
  it("lists the same edition as the shared table", () => {
    assert.match(text, new RegExp(`Repo = '${TEAM.repository}'`));
    assert.match(text, new RegExp(`Product = '${TEAM.product}'`));
    assert.match(text, new RegExp(`TagPrefix = '${TEAM.tagPrefix}'`));
    assert.match(text, new RegExp(`Plugins = @\\(${TEAM.plugins.map(id => `'${id}'`).join(", ")}\\)`));
  });
  it("runs strict, never elevates, never evaluates downloaded text and talks only HTTPS", () => {
    assert.match(text, /Set-StrictMode -Version Latest/);
    assert.match(text, /\$ErrorActionPreference = 'Stop'/);
    assert.doesNotMatch(text, /Invoke-Expression|\biex\b|RunAs|Start-Process|-Verb/i);
    assert.deepEqual([...text.matchAll(/'(https?:[^']*)'/g)].map(match => match[1]).filter(url => !url.startsWith("https://")), []);
    assert.match(text, /--proto', '=https', '--proto-redir', '=https'/);
  });
});

describe("one-step installer table", () => {
  it("the shell installer lists the same edition as the shared table", () => {
    const text = readFileSync(INSTALL, "utf8");
    assert.match(text, new RegExp(`edition_repo_team="${TEAM.repository}"`));
    assert.match(text, new RegExp(`edition_name_team="${TEAM.product}"`));
    assert.match(text, new RegExp(`edition_tag_team="${TEAM.tagPrefix}"`));
    assert.match(text, new RegExp(`edition_plugins_team="${TEAM.plugins.join(" ")}"`));
  });
});
