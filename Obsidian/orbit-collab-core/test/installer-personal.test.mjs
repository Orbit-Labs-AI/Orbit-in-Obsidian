import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { BUILD_FILES, EDITIONS } from "../../installer/editions.mjs";
import { installerText, packageRelease, zipArchive } from "../../installer/package-release.mjs";

const run = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const installerDir = path.resolve(testDir, "../../installer");
const INSTALL = path.join(installerDir, "install.sh");
const PS1 = path.join(installerDir, "install.ps1");
const PERSONAL = EDITIONS.personal;
const LABEL = "0.1.0";
const supported = process.platform !== "win32";
const BASH = supported ? (await run("bash", ["-c", "command -v bash"])).stdout.trim() : "";
const root = mkdtempSync(path.join(os.tmpdir(), "orbit-one-step-personal-"));
let release = "", teamRelease = "";

function tree(folder) {
  if (!existsSync(folder)) return null;
  const out = {};
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name), stat = lstatSync(full);
    out[name] = stat.isSymbolicLink() ? "link" : stat.isDirectory() ? tree(full) : readFileSync(full, "utf8");
  }
  return out;
}

function builds(folder, version, ids) {
  for (const id of ids) {
    mkdirSync(path.join(folder, id), { recursive: true });
    writeFileSync(path.join(folder, id, "manifest.json"), JSON.stringify({ id, version }));
    writeFileSync(path.join(folder, id, "main.js"), `// ${id} ${version}\n`);
    writeFileSync(path.join(folder, id, "styles.css"), `/* ${id} ${version} */\n`);
  }
  return folder;
}

function vault(name, { plugins = ["other-plugin"], files = {}, marker = "" } = {}) {
  const folder = path.join(root, name);
  mkdirSync(path.join(folder, ".obsidian"), { recursive: true });
  if (plugins) writeFileSync(path.join(folder, ".obsidian", "community-plugins.json"), JSON.stringify(plugins) + "\n");
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, ".obsidian", file)), { recursive: true });
    writeFileSync(path.join(folder, ".obsidian", file), text);
  }
  if (marker) { mkdirSync(path.dirname(path.join(folder, marker)), { recursive: true }); writeFileSync(path.join(folder, marker), "{}\n"); }
  return folder;
}

async function install(args, { script = INSTALL } = {}) {
  const homeDir = path.join(root, `home-${Math.random().toString(36).slice(2)}`);
  mkdirSync(homeDir, { recursive: true });
  try {
    const shell = supported ? BASH : path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = supported ? [script, ...args] : ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", PS1, ...args.map(arg => arg.replace(/^--/, "-"))];
    const env = supported ? { PATH: process.env.PATH, HOME: homeDir, TMPDIR: root } : { ...process.env, APPDATA: homeDir, TEMP: root, TMP: root };
    const result = await run(shell, command, { cwd: root, env, encoding: "utf8", timeout: 40000 });
    return { code: 0, out: result.stdout + result.stderr };
  } catch (error) {
    return { code: error.code ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

before(() => {
  teamRelease = packageRelease({ out: path.join(root, "team-release"), label: LABEL, from: builds(path.join(root, "team-builds"), LABEL, EDITIONS.team.plugins), edition: "team" }).out;
  release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: builds(path.join(root, "builds"), LABEL, PERSONAL.plugins), edition: "personal" }).out;
});
after(() => rmSync(root, { recursive: true, force: true }));

describe("switching editions in a standalone vault", () => {
  for (const edition of ["team", "personal"]) {
    const { other, refuses, plugins } = EDITIONS[edition];
    it("installs " + edition + " after uninstalling " + other + " without losing either plugin's settings", async () => {
      const previous = refuses[0];
      const target = vault("switch to " + edition, { plugins: ["other", previous, "orbit-board"], files: {
        [`plugins/${previous}/main.js`]: "old",
        [`plugins/${previous}/data.json`]: "kept",
        "plugins/orbit-board/main.js": "old",
        "plugins/orbit-board/data.json": "also kept",
      } });
      const args = ["--vault", target, "--yes"];
      const removed = await install([...args, "--edition", other, "--uninstall"]);
      assert.equal(removed.code, 0, removed.out);
      const folder = edition === "personal" ? release : teamRelease;
      const added = await install([...args, "--edition", edition, "--offline", folder]);
      assert.equal(added.code, 0, added.out);
      const config = tree(path.join(target, ".obsidian"));
      assert.deepEqual(config.plugins[previous], { "data.json": "kept" });
      assert.equal(config.plugins["orbit-board"]["data.json"], "also kept");
      assert.deepEqual(JSON.parse(config["community-plugins.json"]), ["other", ...(EDITIONS[edition].defaultPlugins ?? plugins)]);
    });

    it("updates and uninstalls " + edition + " even when a missing plugin of " + other + " is still enabled", async () => {
      const own = EDITIONS[other].refuses[0], stale = refuses.at(-1);
      const target = vault("stale ID in " + edition, { plugins: ["other", own, stale], files: {
        [`plugins/${own}/main.js`]: "old",
        [`plugins/${own}/manifest.json`]: JSON.stringify({ id: own, version: "0.0.1" }),
        [`plugins/${own}/data.json`]: "kept",
      } });
      const args = ["--vault", target, "--yes"];
      const folder = edition === "personal" ? release : teamRelease;
      const update = await install([...args, "--edition", edition, "--offline", folder]);
      assert.equal(update.code, 0, update.out);
      const config = path.join(target, ".obsidian");
      const updated = tree(config);
      assert.equal(JSON.parse(updated.plugins[own]["manifest.json"]).version, LABEL);
      assert.equal(updated.plugins[stale], undefined);
      const wrong = await install([...args, "--edition", other, "--uninstall"]);
      assert.notEqual(wrong.code, 0, wrong.out);
      assert.deepEqual(tree(config), updated);
      const removed = await install([...args, "--edition", edition, "--uninstall"]);
      assert.equal(removed.code, 0, removed.out);
      const remaining = tree(config);
      assert.deepEqual(JSON.parse(remaining["community-plugins.json"]), ["other", stale]);
      assert.deepEqual(remaining.plugins, { [own]: { "data.json": "kept" } });
    });
  }

  for (const marker of ["enabled", ...BUILD_FILES, "linked folder"]) {
    it("does not remove shared plugins when the only sign of the other edition is " + marker, async () => {
      const id = "orbit-identity";
      const target = vault("refuse " + marker, { plugins: marker === "enabled" ? [id] : [], files: {
        "plugins/orbit-board/main.js": "shared",
        ...(BUILD_FILES.includes(marker) ? { [`plugins/${id}/${marker}`]: "disabled" } : {}),
      } });
      if (marker === "linked folder") {
        const dir = path.join(root, "outside");
        mkdirSync(dir);
        symlinkSync(dir, path.join(target, ".obsidian", "plugins", id), "junction");
      }
      const before = tree(target);
      const result = await install(["--edition", "personal", "--uninstall", "--yes", "--vault", target]);
      assert.notEqual(result.code, 0, result.out);
      assert.match(result.out, /orbit-identity/);
      assert.deepEqual(tree(target), before);
    });
  }
});

describe("the one-step installer's Orbit in Obsidian Personal edition", { skip: !supported && "bash installer" }, () => {
  it("packages an Orbit in Obsidian Personal release under its own tag, with distinct plugin archives and installers that install Orbit in Obsidian Personal by default", () => {
    const listed = readdirSync(release).sort();
    assert.ok(!listed.includes(`orbit-personal-${LABEL}.zip`), "the manual archive keeps its name");
    for (const id of PERSONAL.plugins) assert.ok(listed.includes(`${id}-${LABEL}${id === "orbit-personal" ? "-plugin" : ""}.zip`), id);
    for (const id of EDITIONS.team.plugins.filter(id => !PERSONAL.plugins.includes(id))) assert.equal(listed.some(name => name.startsWith(`${id}-`)), false, id);
    assert.match(readFileSync(path.join(release, "install.sh"), "utf8"), /^EDITION_DEFAULT="personal"$/m);
    assert.match(readFileSync(path.join(release, "install.ps1"), "utf8"), /^ {2}\[string\]\$Edition = 'personal',\r?$/m);
    assert.equal(installerText("install.sh"), readFileSync(INSTALL, "utf8"), "a Team release ships the scripts as they are");
    assert.throws(() => packageRelease({ out: path.join(root, "unlabelled"), label: PERSONAL.version, from: path.join(root, "builds"), edition: "personal" }), /label/, "a Personal release names its version");
  });

  it("installs the offline core plugins by default and all Personal plugins with --with-network from verified archives, keeping existing settings", async () => {
    const target = vault("Personal Vault 个人", { plugins: ["other-plugin", "orbit-board"], files: { "plugins/orbit-board/main.js": "// old\n", "plugins/orbit-board/manifest.json": "{\"id\":\"orbit-board\",\"version\":\"0.0.8\"}", "plugins/orbit-board/data.json": "{\"keep\":true}\n" } });
    const result = await install(["--edition", "personal", "--offline", release, "--vault", target, "--yes"]);
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /Orbit in Obsidian Personal \(offline\) into/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-board", ...PERSONAL.defaultPlugins.filter(id => id !== "orbit-board")]);
    for (const id of PERSONAL.defaultPlugins) assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", id, "main.js"), "utf8"), `// ${id} ${LABEL}\n`);
    for (const id of PERSONAL.optionalPlugins) assert.equal(existsSync(path.join(target, ".obsidian", "plugins", id)), false);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "data.json"), "utf8"), "{\"keep\":true}\n");
    assert.equal(existsSync(path.join(target, ".obsidian", "plugins", "orbit-identity")), false);

    const netTarget = vault("Personal Vault Network");
    const netResult = await install(["--edition", "personal", "--with-network", "--offline", release, "--vault", netTarget, "--yes"]);
    assert.equal(netResult.code, 0, netResult.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(netTarget, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", ...PERSONAL.plugins]);
    for (const id of PERSONAL.plugins) assert.equal(readFileSync(path.join(netTarget, ".obsidian", "plugins", id, "main.js"), "utf8"), `// ${id} ${LABEL}\n`);
  });

  it("does not uninstall standalone Projects or Cards without an explicit --with-network", async () => {
    const target = vault("Personal selective uninstall", { plugins: ["other", ...PERSONAL.plugins], files: {
      "plugins/orbit-board/main.js": "remove",
      "plugins/orbit-tweet-card/data.json": "keep",
      "plugins/orbit-tweet-card/main.js": "cards",
      "plugins/orbit-projects/styles.css": "projects",
    } });
    const args = ["--edition", "personal", "--vault", target, "--uninstall", "--yes"];
    const result = await install(args);
    assert.equal(result.code, 0, result.out);
    const config = path.join(target, ".obsidian");
    assert.deepEqual(JSON.parse(readFileSync(path.join(config, "community-plugins.json"))), ["other", ...PERSONAL.optionalPlugins]);
    assert.deepEqual(tree(path.join(config, "plugins")), {
      "orbit-tweet-card": { "data.json": "keep", "main.js": "cards" },
      "orbit-projects": { "styles.css": "projects" },
    });
    const all = await install([...args, "--with-network"]);
    assert.equal(all.code, 0, all.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(config, "community-plugins.json"))), ["other"]);
    assert.deepEqual(tree(path.join(config, "plugins")), { "orbit-tweet-card": { "data.json": "keep" } });
  });

  it("keeps single-archive releases separate, points to their manual instructions and never extracts their extra files", async () => {
    const target = vault("Personal manual");
    const before = tree(target);
    const manual = path.join(root, "manual");
    mkdirSync(manual);
    const name = "orbit-personal-" + LABEL;
    const zip = zipArchive([
      { name: name + "/" }, { name: name + "/install.mjs", data: "unused" },
      { name: name + "/dist/orbit-personal/main.js", data: "manual" },
    ]);
    writeFileSync(path.join(manual, name + ".zip"), zip);
    for (const withSums of [false, true]) {
      if (withSums) writeFileSync(path.join(manual, "SHA256SUMS"), createHash("sha256").update(zip).digest("hex") + "  " + name + ".zip\n");
      const result = await install(["--edition", "personal", "--vault", target, "--offline", manual, "--yes"]);
      assert.notEqual(result.code, 0);
      assert.match(result.out, /README.*install\.mjs/);
      assert.match(result.out, withSums ? /unexpected entry/ : /no SHA256SUMS/);
      assert.deepEqual(tree(target), before);
    }
  });

  it("the installer that comes with a Personal release installs Orbit in Obsidian Personal without being told the edition", async () => {
    const target = vault("Double Click");
    const result = await install(["--offline", release, "--vault", target, "--yes"], { script: path.join(release, "install.sh") });
    assert.equal(result.code, 0, result.out);
    assert.ok(existsSync(path.join(target, ".obsidian", "plugins", "orbit-pdf", "main.js")));
    assert.equal(existsSync(path.join(target, ".obsidian", "plugins", "orbit-sync")), false);
  });

  it("refuses a vault with a plugin of Orbit in Obsidian Team or the record service of Orbit Personal 0.0.1, and a team vault even with --team-vault; installing and uninstalling alike change nothing", async () => {
    for (const id of PERSONAL.refuses) {
      for (const extra of [[], ["--uninstall"]]) {
        const target = vault(`Refused ${id}${extra.length ? " uninstall" : ""}`, { plugins: ["other-plugin", id, "orbit-board"], files: { [`plugins/${id}/main.js`]: "// theirs\n", "plugins/orbit-board/main.js": "// theirs too\n" } });
        const before = tree(target);
        const result = await install(["--edition", "personal", "--offline", release, "--vault", target, "--yes", ...extra]);
        assert.notEqual(result.code, 0, `${id} ${extra}: ${result.out}`);
        assert.match(result.out, new RegExp(`this vault runs Orbit in Obsidian Team: it has the plugin ${id}`), id);
        assert.match(result.out, /--edition team --uninstall/, id);
        assert.match(result.out, /Nothing was changed/, id);
        assert.deepEqual(tree(target), before, `${id} ${extra} left the vault as it was`);
      }
    }
    for (const marker of ["Tools/obsidian/sync.json", "tools/obsidian/collaboration-plugins.json", ".git/orbit-sync/head.json"]) {
      for (const extra of [["--team-vault"], ["--uninstall"]]) {
        const target = vault(`Team ${marker.replace(/[^A-Za-z]/g, "-")} ${extra[0].slice(2)}`, { marker });
        const before = tree(target);
        const result = await install(["--edition", "personal", "--offline", release, "--vault", target, "--yes", ...extra]);
        assert.notEqual(result.code, 0, `${marker}: ${result.out}`);
        assert.match(result.out, /team vault .*Orbit in Obsidian Personal is for one person's vault/, marker);
        assert.deepEqual(tree(target), before, marker);
      }
    }
  });

  it("the shell and the PowerShell installer list the same Personal edition and refusals as the shared table", () => {
    const sh = readFileSync(INSTALL, "utf8"), ps = readFileSync(PS1, "utf8");
    assert.match(sh, /^EDITIONS="team personal"$/m);
    assert.match(sh, new RegExp(`edition_repo_personal="${PERSONAL.repository}"`));
    assert.match(sh, new RegExp(`edition_name_personal="${PERSONAL.product}"`));
    assert.match(sh, new RegExp(`edition_tag_personal="${PERSONAL.tagPrefix}"`));
    assert.match(sh, new RegExp(`edition_plugins_personal="${PERSONAL.plugins.join(" ")}"`));
    assert.match(sh, new RegExp(`edition_refuses_personal="${PERSONAL.refuses.join(" ")}"`));
    assert.match(sh, new RegExp(`^edition_refuses_team="${EDITIONS.team.refuses.join(" ")}"$`, "m"));
    assert.match(sh, new RegExp(`^edition_other_personal="${PERSONAL.other}"$`, "m"));
    assert.match(ps, new RegExp(`Refuses = @\\(${PERSONAL.refuses.map(id => `'${id}'`).join(", ")}\\)\\s+Other = '${PERSONAL.other}'`));
    assert.match(ps, /^ {2}personal = \[ordered\]@\{$/m);
    assert.match(ps, new RegExp(`Product = '${PERSONAL.product}'`));
    assert.match(ps, new RegExp(`TagPrefix = '${PERSONAL.tagPrefix}'`));
    assert.match(ps, new RegExp(`Plugins = @\\(${PERSONAL.plugins.map(id => `'${id}'`).join(", ")}\\)`));
    assert.match(ps, new RegExp(`Refuses = @\\(${PERSONAL.refuses.map(id => `'${id}'`).join(", ")}\\)`));
    assert.match(ps, /if \(\$teamReason -and \$Edition -ne 'team'\) \{ Stop-Install/);
    assert.match(ps, /foreach \(\$id in \$Refuses\) \{/);
    assert.match(ps, /\$Plugins = if \(-not \$WithNetwork -and \$info\.Contains\('DefaultPlugins'\)\)/);
    assert.ok(ps.includes("README") && ps.includes("install.mjs"));
  });
});
