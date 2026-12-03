"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");

const PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x0d, 0x0a, 0x41, 0x0a]);

test("a binary file that a pulled .gitattributes would rewrite stays on the device, and goes out unchanged once .gitattributes is fixed", async () => {
  const s = scratchRepos();
  try {
    s.commitAs(s.maint, "every file is text", { ".gitattributes": "* text eol=lf\n" });
    const bob = engineFor(s, s.bob);
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, ".gitattributes"), "* text eol=lf\n");
    fs.mkdirSync(path.join(s.bob, "assets"), { recursive: true });
    fs.writeFileSync(path.join(s.bob, "assets", "pic.png"), PICTURE);
    s.write(s.bob, "notes/bob.md", "bob\n");
    bob.touch("assets/pic.png"); bob.touch("notes/bob.md");
    await bob.cycle("change");
    assert.equal(s.remoteText("notes/bob.md"), "bob\n", "text files still sync");
    assert.equal(s.remoteText("assets/pic.png"), null, "the picture is not committed in a damaged form");
    assert.match(JSON.stringify(bob.status().skipped), /assets\/pic\.png/);
    assert.match(JSON.stringify(bob.status().skipped), /gitattributes/);
    s.commitAs(s.maint, "pictures are binary", { ".gitattributes": "* text eol=lf\n*.png binary\n" });
    await bob.cycle("timer");
    bob.touch("assets/pic.png");
    await bob.cycle("change");
    const stored = execFileSync("git", ["cat-file", "blob", "collab:assets/pic.png"], { cwd: s.remote, env: s.env });
    assert.deepEqual(stored, PICTURE, "the picture arrives byte for byte");
  } finally { s.cleanup(); }
});

test("without a tracked .gitattributes no attribute check runs", async () => {
  const s = scratchRepos();
  try {
    const calls = [];
    const bob = engineFor(s, s.bob, { calls });
    await bob.cycle("manual");
    fs.mkdirSync(path.join(s.bob, "assets"), { recursive: true });
    fs.writeFileSync(path.join(s.bob, "assets", "pic.png"), PICTURE);
    bob.touch("assets/pic.png");
    await bob.cycle("change");
    assert.deepEqual(calls.filter(args => args[0] === "check-attr"), []);
    assert.ok(s.remoteText("assets/pic.png") !== null);
  } finally { s.cleanup(); }
});
