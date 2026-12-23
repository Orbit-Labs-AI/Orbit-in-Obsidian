import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";

function readerOf(t, { root = "/vault" } = {}) {
  const clock = createClock(), made = [], calls = [];
  const git = { active: true, found: async () => "git" };
  class GitHistory {
    constructor(options) { Object.assign(this, options, { disposed: false }); made.push(this); }
    async blobs(specs) { calls.push(specs); return new Map(specs.map(spec => [spec, { text: spec }])); }
    dispose() { this.disposed = true; }
  }
  const sandbox = loader.createSandbox({}, { globals: clock.globals(), overrides: { "../../orbit-core/node/git-history": { GitHistory, gitBinary: () => git.found() } } });
  const { GitReader } = sandbox.source("orbit-notify/src/git-reader.js");
  const reader = new GitReader({ app: { vault: { adapter: { getBasePath: () => root } } }, active: () => git.active });
  t.after(() => { clock.assertIdle(); clock.dispose(); });
  return { clock, git, made, calls, reader };
}

describe("Notify's one reader of Git", () => {
  it("everybody who asks at the same time gets the same reader, and what they ask for in one turn is read in one call", async t => {
    const { clock, made, calls, reader } = readerOf(t);
    const [one, two] = await Promise.all([reader.open(), reader.open()]);
    assert.ok(one === two && made.length === 1 && one.root === "/vault");
    const answers = await clock.until(Promise.all([reader.blobs(["a:1", "a:2"]), reader.blobs(["a:2", "a:3"])]));
    assert.deepEqual([calls, answers.map(map => map.size)], [[["a:1", "a:2", "a:3"]], [3, 3]]);
    await clock.until(reader.blobs(["a:4"]));
    assert.deepEqual(calls[1], ["a:4"]);
  });

  it("a reader that was dropped, or could not be opened, is opened again when somebody asks next", async t => {
    const { git, made, reader } = readerOf(t);
    const first = await reader.open();
    reader.drop();
    assert.ok(first.disposed && await reader.open() === made[1] && !made[1].disposed);
    reader.drop();
    git.found = async () => { throw new Error("git is missing"); };
    await assert.rejects(reader.open(), /git is missing/);
    git.found = async () => "git";
    assert.ok(await reader.open() === made[2]);
    reader.drop();
  });

  it("a reader that is ready only after Notify has unloaded is closed at once and given to nobody", async t => {
    const { git, made, reader } = readerOf(t);
    const waiting = reader.open();
    git.active = false;
    reader.drop();
    await assert.rejects(waiting, /unloading/);
    assert.deepEqual(made.map(entry => entry.disposed), [true]);
  });

  it("a vault without a folder on this device has no reader", async t => {
    const { made, reader } = readerOf(t, { root: "" });
    await assert.rejects(reader.open(), /desktop vault folder/);
    assert.equal(made.length, 0);
  });
});
