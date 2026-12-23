"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Signing, keyName } = require("../src/signing");
const { fakeClock } = require("./engine-helpers.cjs");

function signerAlone(answer) {
  const clock = fakeClock(1000), told = [], calls = [];
  const signing = new Signing({
    clock, limitMs: 30000, required: () => false, record() {}, tell: detail => told.push(detail),
    config: async () => ({ "gpg.format": "ssh", "user.signingkey": "key", "commit.gpgsign": "true" }),
    git: { async trimmed(args) { calls.push(args.includes("-S")); return answer(args.includes("-S"), clock); } },
  });
  return { signing, clock, told, calls };
}

test("a key that keeps Git waiting is tried again only after ten times as long", async () => {
  const { signing, clock, calls } = signerAlone((isSigned, clock) => { if (!isSigned) return "commit"; clock.sleep(30000); throw new Error("Git timed out"); });
  assert.deepEqual(await signing.commit(["tree"], { sign: true }), { commit: "commit", signed: false });
  clock.sleep(299000);
  assert.equal((await signing.mode()).failing, true);
  assert.deepEqual(calls, [true, false], "no new try before that");
  clock.sleep(1000);
  await signing.mode();
  assert.deepEqual(calls, [true, false, true, false]);
});

test("a computer that slept while Git waited for the key tries again after five minutes, not after ten times the length of its sleep", async () => {
  let isAnswered = false;
  const { signing, clock } = signerAlone((isSigned, clock) => { if (!isSigned || isAnswered) return "commit"; clock.sleep(8 * 3600000); throw new Error("Git timed out"); });
  assert.deepEqual(await signing.commit(["tree"], { sign: true }), { commit: "commit", signed: false });
  isAnswered = true;
  clock.sleep(299000);
  assert.equal((await signing.mode()).failing, true);
  clock.sleep(1000);
  assert.equal((await signing.mode()).failing, false);
});

test("a commit that Git cannot write without a signature either is an error of its own, not one of the key", async () => {
  const { signing, told } = signerAlone(isSigned => { throw new Error(isSigned ? "No space left on device, signed" : "No space left on device"); });
  await assert.rejects(signing.commit(["tree"], { sign: true }), /signed/);
  assert.deepEqual([signing.failure, told], [null, []]);
});

test("the name of a key is its file, its comment, the end of its text, the command that finds it or the address it belongs to", () => {
  const names = [{ "user.signingkey": "~/.ssh/id_ed25519.pub" }, { "user.signingkey": "key::ssh-ed25519 AAAAC3NzaC1lZDI1NTE5 desk key" }, { "user.signingkey": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5" }, { "gpg.ssh.defaultkeycommand": "ssh-add -L", "user.email": "a@b.c" }, { "user.email": "a@b.c" }].map(keyName);
  assert.deepEqual(names, ["~/.ssh/id_ed25519.pub", "desk key", "ssh-ed25519 …aC1lZDI1NTE5", "gpg.ssh.defaultKeyCommand", "a@b.c"]);
});
