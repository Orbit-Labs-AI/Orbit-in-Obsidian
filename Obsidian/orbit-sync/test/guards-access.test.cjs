"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AccessPart, BLOB_BATCH_BYTES } = require("../src/engine-access");

function blobStore(sizes) {
  const runs = [];
  const content = (spec, size) => Buffer.alloc(size, spec.length % 26 + 97);
  const git = {
    run: async (args, { input }) => {
      const specs = input.toString("utf8").split("\n").filter(Boolean);
      if (args[1] === "--batch-check") return { stdout: Buffer.from(specs.map(spec => (sizes.has(spec) ? `abc123 blob ${sizes.get(spec)}` : `${spec} missing`)).join("\n") + "\n") };
      runs.push({ specs, bytes: specs.reduce((sum, spec) => sum + (sizes.get(spec) || 0), 0) });
      return { stdout: Buffer.concat(specs.flatMap(spec => (sizes.has(spec) ? [Buffer.from(`abc123 blob ${sizes.get(spec)}\n`), content(spec, sizes.get(spec)), Buffer.from("\n")] : [Buffer.from(`${spec} missing\n`)]))) };
    },
  };
  const part = Object.assign(Object.create(AccessPart.prototype), { git, blobAt: async () => null });
  return { part, runs, content };
}

test("One Git process returns at most 200 blobs and BLOB_BATCH_BYTES of them, so no read exceeds what a process may return", async () => {
  const sizes = new Map(Array.from({ length: 10 }, (_, index) => [`HEAD:n${index}.md`, 60]));
  for (let index = 0; index < 450; index++) sizes.set(`HEAD:small${index}.md`, 1);
  const { part, runs, content } = blobStore(sizes);
  const blobs = await part.catBlobs([...sizes.keys()], { maxBytes: 100, batchBytes: 250 });
  assert.equal(blobs.size, sizes.size);
  assert.ok(runs.every(run => run.bytes <= 250 && run.specs.length <= 200), JSON.stringify(runs.map(run => [run.specs.length, run.bytes])));
  assert.deepEqual(runs.flatMap(run => run.specs), [...sizes.keys()]);
  assert.deepEqual(blobs.get("HEAD:n3.md"), content("HEAD:n3.md", 60));
  assert.ok(BLOB_BATCH_BYTES <= 128 * 1048576);
});

test("A blob over the read limit is never read, and a missing one is left out", async () => {
  const sizes = new Map([["HEAD:a.md", 40], ["HEAD:big.canvas", 101], ["HEAD:b.md", 40]]);
  const { part, runs } = blobStore(sizes);
  const blobs = await part.catBlobs(["HEAD:a.md", "HEAD:big.canvas", "HEAD:gone.md", "HEAD:b.md"], { maxBytes: 100 });
  assert.deepEqual([...blobs.keys()], ["HEAD:a.md", "HEAD:b.md"]);
  assert.deepEqual(runs.map(run => run.specs), [["HEAD:a.md", "HEAD:b.md"]]);
});

test("A blob larger than the batch limit travels alone", async () => {
  const sizes = new Map([["HEAD:a.md", 10], ["HEAD:large.md", 90], ["HEAD:b.md", 10]]);
  const { part, runs } = blobStore(sizes);
  const blobs = await part.catBlobs([...sizes.keys()], { maxBytes: 100, batchBytes: 50 });
  assert.equal(blobs.size, 3);
  assert.deepEqual(runs.map(run => run.specs), [["HEAD:a.md"], ["HEAD:large.md"], ["HEAD:b.md"]]);
});

test("The audit judges each version of the edit rules by the maintainers in force when it was committed, so a hand-over keeps the former maintainer's rules", async () => {
  const { scratchRepos, engineFor } = require("./engine-helpers.cjs");
  const s = scratchRepos();
  try {
    const RULES_FILE = "Tools/obsidian/access.json";
    s.commitAs(s.bob, "rules by the former maintainer", { [RULES_FILE]: JSON.stringify({ schema: 1, enforce: true, rules: { "产品/": { owners: ["maint"], editors: [] } } }) });
    s.commitAs(s.maint, "later work", { "notes/later.md": "later\n" });
    const head = s.head(s.maint);
    const today = await engineFor(s, s.maint).rulesByCommit([head], head, { path: RULES_FILE, admins: ["maint"] });
    assert.equal(today.get(head), null, "by today's list alone the former maintainer's version is a member's");
    const handedOver = { key: "chain:test", allows: commit => ["bob", "maint"].includes(commit.login) };
    const inForce = await engineFor(s, s.maint).rulesByCommit([head], head, { path: RULES_FILE, admins: ["maint"], authority: handedOver });
    assert.deepEqual(Object.keys(inForce.get(head)?.rules || {}), ["产品/"]);
  } finally { s.cleanup(); }
});
