"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { scratchRepos, engineFor, fakeClock } = require("./engine-helpers.cjs");

function keyOf(s, name) {
  const key = path.join(s.root, `${name}_ed25519`);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" });
  return key;
}
function allowedFor(s, entries) {
  const file = path.join(s.root, "allowed_signers");
  require("node:fs").writeFileSync(file, entries.map(([principal, key]) => `${principal} ${require("node:fs").readFileSync(`${key}.pub`, "utf8").trim()}\n`).join(""));
  return file;
}
const verdict = (s, rev, allowed) => s.git(s.remote, "-c", `gpg.ssh.allowedSignersFile=${allowed}`, "log", "-1", "--format=%G?", rev).trim();

test("on a maintainer device with an SSH signing key, Orbit Sync signs its own commit even without commit.gpgsign", async () => {
  const s = scratchRepos();
  try {
    const key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", key);
    const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => true } });
    await maint.cycle("manual");
    s.write(s.maint, "notes/signed.md", "signed\n");
    maint.touch("notes/signed.md");
    await maint.cycle("change");
    assert.equal(s.remoteText("notes/signed.md"), "signed\n");
    assert.equal(verdict(s, "collab", allowed), "G");
  } finally { s.cleanup(); }
});

test("the merge commit that Orbit Sync writes in memory is signed too", async () => {
  const s = scratchRepos();
  try {
    const key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", key);
    const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => true } });
    await maint.cycle("manual");
    s.commitAs(s.bob, "bob writes", { "notes/bob.md": "bob\n" });
    s.write(s.maint, "notes/maint.md", "maint\n");
    maint.touch("notes/maint.md");
    await maint.cycle("change");
    assert.equal(s.git(s.remote, "log", "-1", "--format=%P", "collab").trim().split(" ").length, 2, "the tip is the merge");
    assert.equal(verdict(s, "collab", allowed), "G");
    assert.equal(verdict(s, "collab^1", allowed), "G", "and the maintainer's own commit");
  } finally { s.cleanup(); }
});

test("when the signing key cannot be used, a team change stays on the device with the reason, notes still go out, and it goes out signed once the key works", async () => {
  const s = scratchRepos();
  try {
    const key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
    const events = [], clock = fakeClock(Date.now());
    s.commitAs(s.maint, "team settings", { ".obsidian/app.json": "{}\n" });
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", path.join(s.root, "missing_key"));
    const maint = engineFor(s, s.maint, { clock, settings: { log: { warn: (event, data) => events.push([event, data]) } },
      hooks: { signingRequired: () => true, signedOnly: file => file.startsWith(".obsidian/") } });
    await maint.cycle("manual");
    s.write(s.maint, "notes/plan.md", "plan\n");
    s.write(s.maint, ".obsidian/app.json", "{\"a\":1}\n");
    maint.touch("notes/plan.md"); maint.touch(".obsidian/app.json");
    await maint.cycle("change");
    assert.equal(s.remoteText("notes/plan.md"), "plan\n", "notes are not judged by signature and keep syncing");
    assert.equal(s.remoteText(".obsidian/app.json"), "{}\n", "the unsigned team change is not pushed");
    assert.match(JSON.stringify(maint.status().skipped), /\.obsidian\/app\.json.*signing is unavailable/);
    assert.ok(events.some(([event]) => event === "sync.signing-unavailable"));
    s.write(s.maint, "notes/more.md", "more\n");
    maint.touch("notes/more.md"); maint.touch(".obsidian/app.json");
    await maint.cycle("change");
    assert.equal(s.remoteText(".obsidian/app.json"), "{}\n", "held again while the failure is recent");
    assert.equal(s.remoteText("notes/more.md"), "more\n");
    s.git(s.maint, "config", "user.signingkey", key);
    clock.sleep(61000);
    maint.touch(".obsidian/app.json");
    await maint.cycle("change");
    assert.equal(s.remoteText(".obsidian/app.json"), "{\"a\":1}\n");
    assert.equal(verdict(s, "collab", allowed), "G");
  } finally { s.cleanup(); }
});
