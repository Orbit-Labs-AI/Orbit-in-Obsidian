"use strict";

const nodePath = require("node:path");
const { isTaken, takeTurn, vaultLockOf } = require("./holds");
const { VaultFiles } = require("./vault-files");

const CLOCK = { now: () => Date.now(), monotonic: () => performance.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) };

async function returnPages({ fs, root }) {
  if (isTaken(root)) return [];
  const gitDir = nodePath.join(root, ".git"), done = await takeTurn(root, CLOCK);
  let unlock = null;
  try {
    unlock = await vaultLockOf({ fs, clock: CLOCK, gitDir }).take(0);
    return unlock ? (await new VaultFiles({ fs, clock: CLOCK, root, gitDir }).returnTaken()).back : [];
  } finally {
    await unlock?.();
    done();
  }
}

module.exports = { returnPages };
