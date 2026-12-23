import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createTeam, syncFile, SYNC, APP } from "./held-device.mjs";
import { require } from "./config-fixtures.mjs";

const { t: say } = require("../../orbit-core/runtime/i18n");

const SIGNERS = "Tools/obsidian/allowed_signers", FILE = "Tools/obsidian/projects.json", EMAIL = "maint@users.noreply.github.com";

function signingTeam(t) {
  const team = createTeam({ [SYNC]: syncFile(["maint"]), [FILE]: "first" }), { s } = team, key = path.join(s.root, "maint_key");
  t.after(() => team.cleanup());
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "maint", "-f", key], { stdio: "pipe" });
  const publish = () => s.git(s.maint, "push", "-q", "origin", "collab"), put = files => { s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab"); for (const [p, text] of Object.entries(files)) s.write(s.maint, p, text); s.git(s.maint, "add", "-A"); };
  const signed = files => { put(files); s.git(s.maint, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "commit", "-q", "-S", "-m", "signed"); publish(); };
  const onGitHub = (files, author) => {
    put(files);
    const when = `${Math.floor(Date.now() / 1000)} +0800`, body = [
      `tree ${s.git(s.maint, "write-tree").trim()}`, `parent ${s.git(s.maint, "rev-parse", "HEAD").trim()}`,
      `author ${author} <${author}@users.noreply.github.com> ${when}`, `committer GitHub <noreply@github.com> ${when}`,
      "gpgsig -----BEGIN PGP SIGNATURE-----", " ", " wsFcBAABCAAQBQJnZ0AbCdEf", " =abcd", " -----END PGP SIGNATURE-----", "", "Update from the web page", "",
    ].join("\n");
    const id = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: s.maint, env: s.env, input: body, encoding: "utf8" }).trim();
    s.git(s.maint, "reset", "-q", "--hard", id);
    publish();
  };
  signed({ [SIGNERS]: `${EMAIL} ${fs.readFileSync(`${key}.pub`, "utf8").trim()}\n` });
  const device = team.device("bob");
  s.git(device.dir, "config", "gpg.openpgp.program", path.join(s.root, "no-gpg-on-this-device"));
  return { signed, onGitHub, device };
}

for (const author of ["maint", "bob"]) {
  test(`a commit that @${author} makes on github.com counts as unsigned on a device without GnuPG, and the signed settings stay readable`, async t => {
    const { signed, onGitHub, device } = signingTeam(t);
    await device.start();
    assert.equal(await device.config.readTeamFile("projects.json"), "first");
    onGitHub({ [SYNC]: syncFile(["maint", "bob"]) }, author);
    await device.cycle();
    assert.equal(await device.config.readTeamFile("projects.json"), "first", "the commit without a listed key changes nothing");
    signed({ [SYNC]: syncFile(["maint"]), [FILE]: "second" });
    await device.cycle();
    assert.equal(await device.config.readTeamFile("projects.json"), "second", "the maintainer's next signed commit applies");
    assert.deepEqual(device.config.trustedMaintainers(), ["maint"]);
  });
}

for (const [author, managed, setting] of [
  ["maint", ...Array(2).fill("A change to {path} in the name of @{login} was not applied: it has no valid signature of that maintainer. Make it again on a maintainer's device.")],
  ["bob", "A change to {path} by @{login} was not applied: only {maintainers} change the team settings.", "{path} was changed by @{login}, who does not maintain the team settings; the maintainers' version was put back."],
]) {
  test(`the notice about a refused change by @${author} in a team that signs names the ${author === "maint" ? "missing signature, not the maintainers" : "maintainers"}, also after a restart`, async t => {
    const { signed, onGitHub, device } = signingTeam(t);
    signed({ [APP]: "{\"a\":1}" });
    await device.start();
    onGitHub({ [SYNC]: syncFile(["maint", "bob"]), [APP]: "{\"a\":2}" }, author);
    await device.cycle();
    const told = p => device.config.problems.get(`untrusted-${p}`), said = (key, p) => say(key, { path: p, login: author, maintainers: "@maint" });
    for (const again of [false, true]) {
      if (again) await device.restart();
      assert.deepEqual([told(SYNC), told(APP)], [said(managed, SYNC), said(setting, APP)]);
      assert.equal(device.read(APP), "{\"a\":1}");
    }
  });
}
