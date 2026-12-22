import { it } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { zipArchive } from "../../installer/package-release.mjs";
import { LABEL, TEAM, shellInstaller, teamInstaller, tree } from "./helpers/one-step-installer.mjs";

function copyRelease(root, release, name, change) {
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

shellInstaller(() => {
  it("changes nothing in the vault when an archive does not match its checksum, is not a zip, holds another entry or a link, or the release lacks a plugin", async t => {
    const { install, release, root, vault } = teamInstaller(t);
    const cases = {
      checksum: copyRelease(root, release, "bad-checksum", folder => writeFileSync(path.join(folder, `orbit-sync-${LABEL}.zip`), "tampered")),
      corrupt: copyRelease(root, release, "corrupt", folder => writeFileSync(path.join(folder, `orbit-notify-${LABEL}.zip`), "PK not really a zip")),
      escape: copyRelease(root, release, "escape", folder => {
        const file = `orbit-board-${LABEL}.zip`;
        writeFileSync(path.join(folder, file), zipArchive([{ name: "orbit-board/" }, { name: "orbit-board/main.js", data: "x" }, { name: "orbit-board/manifest.json", data: "{}" }, { name: "orbit-board/styles.css", data: "" }, { name: "orbit-board/../../evil.js", data: "evil" }]));
      }),
      link: copyRelease(root, release, "link", folder => {
        const file = `orbit-board-${LABEL}.zip`;
        writeFileSync(path.join(folder, file), zipArchive([{ name: "orbit-board/" }, { name: "orbit-board/main.js", data: "/etc/passwd", mode: 0o120777 }, { name: "orbit-board/manifest.json", data: "{}" }, { name: "orbit-board/styles.css", data: "" }]));
      }),
      missing: copyRelease(root, release, "missing", folder => {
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

  it("writes each build through a new temporary file, so a link planted at a staged name is never followed and every build ends as a regular file", async t => {
    const { install, release, root, vault } = teamInstaller(t);
    const outside = path.join(root, "outside-target.js");
    writeFileSync(outside, "// outside the vault\n");
    const target = vault("Planted Link", { files: { "plugins/orbit-sync/main.js": "// mine\n" } });
    const folder = path.join(target, ".obsidian", "plugins", "orbit-sync");
    for (const name of ["main.js", "manifest.json", "styles.css"]) symlinkSync(outside, path.join(folder, `.${name}.orbit-new`));
    const result = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(result.code, 0, result.out);
    assert.equal(readFileSync(outside, "utf8"), "// outside the vault\n", "the file outside the vault is untouched");
    for (const name of ["main.js", "manifest.json", "styles.css"]) assert.ok(lstatSync(path.join(folder, name)).isFile(), `${name} is a regular file`);
    assert.equal(readFileSync(path.join(folder, "main.js"), "utf8"), "// orbit-sync 0.2.0\n");
    assert.deepEqual(readdirSync(folder).filter(name => name.startsWith(".orbit-new.")), [], "no temporary file is left");
  });

  it("leaves a team vault to Orbit Sync: it stops there, installs only with --team-vault, and never uninstalls there", async t => {
    const { install, release, vault } = teamInstaller(t);
    for (const marker of ["Tools/obsidian/sync.json", "tools/obsidian/collaboration-plugins.json", ".git/orbit-sync/"]) {
      const target = vault(`Team ${marker.replace(/[^A-Za-z]/g, "-")}`);
      const file = path.join(target, marker);
      if (marker.endsWith("/")) mkdirSync(file, { recursive: true });
      else { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, "{}\n"); }
      const before = tree(path.join(target, ".obsidian"));
      const refused = await install(["--offline", release, "--vault", target, "--yes"]);
      assert.equal(refused.code, 1, refused.out);
      assert.match(refused.out, /this is a team vault/);
      assert.match(refused.out, /Nothing was changed/);
      assert.deepEqual(tree(path.join(target, ".obsidian")), before, `${marker}: the vault is unchanged`);
    }
    const team = vault("Team Maintainer");
    mkdirSync(path.join(team, "Tools", "obsidian"), { recursive: true });
    writeFileSync(path.join(team, "Tools", "obsidian", "sync.json"), "{}\n");
    const forced = await install(["--offline", release, "--vault", team, "--yes", "--team-vault"]);
    assert.equal(forced.code, 0, forced.out);
    const removing = await install(["--vault", team, "--uninstall", "--yes", "--team-vault"]);
    assert.equal(removing.code, 1, removing.out);
    assert.match(removing.out, /removes nothing here/);
    assert.ok(existsSync(path.join(team, ".obsidian", "plugins", "orbit-identity", "main.js")));
  });

  it("refuses a vault that runs Orbit in Obsidian Personal, for an install, an upgrade, a dry run and an uninstall alike, and says what to do", async t => {
    const { install, release, vault } = teamInstaller(t);
    for (const id of TEAM.refuses) {
      for (const extra of [[], ["--dry-run"], ["--uninstall"]]) {
        const target = vault(`Personal ${id} ${extra.join("") || "install"}`, { plugins: ["other-plugin", id, "orbit-board"], files: { [`plugins/${id}/main.js`]: "// personal\n", "plugins/orbit-board/main.js": "// shared by both editions\n", "plugins/orbit-board/data.json": "{\"keep\":1}\n" } });
        const before = tree(target);
        const result = await install(["--offline", release, "--vault", target, "--yes", ...extra]);
        assert.equal(result.code, 1, `${id} ${extra}: ${result.out}`);
        assert.match(result.out, new RegExp(`this vault runs Orbit in Obsidian Personal: it has the plugin ${id}`));
        assert.match(result.out, /Nothing was changed/);
        assert.match(result.out, /--edition personal --uninstall/);
        assert.deepEqual(tree(target), before, `${id} ${extra.join(" ")} left the vault as it was`);
      }
    }
  });

  it("needs --downgrade to put an older build over a newer one, and names both versions", async t => {
    const { install, release, vault } = teamInstaller(t);
    const target = vault("Newer Build", { files: { "plugins/orbit-board/manifest.json": "{\"id\":\"orbit-board\",\"version\":\"0.9.0\"}", "plugins/orbit-board/main.js": "// newer\n" } });
    const before = tree(target);
    const refused = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /orbit-board 0\.9\.0 -> 0\.2\.0/);
    assert.match(refused.out, /--downgrade/);
    assert.deepEqual(tree(target), before);
    const allowed = await install(["--offline", release, "--vault", target, "--yes", "--downgrade"]);
    assert.equal(allowed.code, 0, allowed.out);
    assert.match(allowed.out, /downgrade orbit-board 0\.9\.0 -> 0\.2\.0/);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "main.js"), "utf8"), "// orbit-board 0.2.0\n");
  });
});
