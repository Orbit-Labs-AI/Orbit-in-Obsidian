"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { scratchRepos, engineFor, gitWith } = require("./engine-helpers.cjs");

const NOTE = "notes/a.md";
const COMMIT_PHASES = new Set(["commit", "access", "protect"]);

function device(s, { hooks = {}, settings = {} } = {}) {
  const at = { step: -1, count: 0, ran: 0, act: null };
  const git = gitWith(s.env, s.bob, args => {
    if (!COMMIT_PHASES.has(at.engine.phase)) return null;
    return at.count++ === at.step ? at.act(args) : null;
  });
  at.engine = engineFor(s, s.bob, { git, hooks, settings: { branch: "collab", ...settings } });
  at.edit = (text, file = NOTE) => { s.write(s.bob, file, text); at.engine.touch(file); };
  at.commit = async (step = -1, act = null) => {
    Object.assign(at, { step, act, count: 0 });
    await at.engine.cycle("change");
    at.ran = at.count;
    return at.engine.status();
  };
  return at;
}

async function atEveryCommand(bob, run) {
  await bob.commit();
  bob.edit("a\nundisturbed\n");
  await bob.commit();
  let commands = bob.ran;
  assert.ok(commands > 3, "the commit step runs several Git commands");
  for (let step = 0; step < commands; step++) {
    await run(step);
    commands = Math.max(commands, bob.ran);
  }
}

const lockError = s => Object.assign(new Error("locked"), { code: 128, stderr: `fatal: Unable to create '${s.bob}/.git/index.lock': File exists.` });

test("a commit step that fails at any of its commands is tried again, and Sync says synced only when the edit has arrived", async () => {
  const s = scratchRepos();
  try {
    const bob = device(s);
    await atEveryCommand(bob, async step => {
      const text = `a\nedit ${step}\n`;
      bob.edit(text);
      const failed = await bob.commit(step, () => lockError(s));
      if (failed.state === "synced") assert.equal(s.remoteText(NOTE), text, `command ${step} failed and the state is synced`);
      await bob.engine.cycle("timer");
      assert.equal(bob.engine.status().state, "synced", bob.engine.status().detail);
      assert.equal(s.remoteText(NOTE), text, `the retry after command ${step} commits`);
    });
  } finally { s.cleanup(); }
});
