import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { lab } from "./lab.ts";
import { paths, populate } from "./scale.ts";
import { type GitRepository } from "../../../../src/platform/desktop/git/index.ts";
import { openLocalGit as openGit } from "./lab.ts";

test("20,000 commits, 1,501 pages and all line authors fit the Git process budgets", { timeout: 150000 }, async t => {
  const fixture = await lab(t);
  const { root, home, at } = fixture;
  const initial = await populate(fixture, 20000);
  const wanted = new Map(paths.map(path => [path, [1, 2]]));
  const runs: Record<string, number> = {};
  const sizes: Record<string, number> = {};
  let starts = 0, bytes = 0;
  function budget(repo: GitRepository, name: string, max: number) {
    const stats = repo.stats;
    runs[name] = stats.starts - starts;
    sizes[name] = stats.bytesIn + stats.bytesOut - bytes;
    assert.ok(runs[name]! <= max, name + " started " + runs[name] + " Git processes");
    starts = stats.starts;
    bytes = stats.bytesIn + stats.bytesOut;
  }
  const reader = await openGit(root);
  t.after(() => reader.dispose());
  assert.equal(await reader.head(), initial);
  let count = 0, lines = 0;
  for await (const commit of reader.history(initial, { lines: wanted })) {
    assert.equal(commit.author.name, "Author " + ((19999 - count) % 5));
    count++;
    for (const credit of commit.credits ?? []) {
      assert.ok(wanted.has(credit.path));
      if (credit.line === 2) assert.equal(credit.author?.name, "Author 0");
      lines++;
    }
  }
  assert.equal(count, 20000);
  assert.equal(lines, 3002);
  budget(reader, "cold", 5);
  const latest = await populate(fixture, 100, initial);
  assert.equal(await reader.head(), latest);
  let changes = 0;
  for await (const commit of reader.history(latest, { after: initial })) {
    assert.equal(commit.diffs[0]!.changes[0]!.status, "M");
    changes++;
  }
  assert.equal(changes, 100);
  budget(reader, "catchUp", 2);
  let objects = 0;
  for await (const row of reader.objects(paths.slice(0, 1000).map(path => ({ path, oid: latest })))) {
    assert.ok(row?.bytes.toString().endsWith(paths[objects] + "\n"));
    objects++;
  }
  assert.equal(objects, 1000);
  budget(reader, "objects", 1);
  await reader.dispose();
  starts = bytes = 0;
  const writer = await openGit(root);
  t.after(() => writer.dispose());
  assert.equal(await writer.head(), latest);
  for await (const item of writer.history(latest, { after: latest })) assert.fail(item.oid);
  budget(writer, "restart", 5);
  const remote = join(home, "backup");
  await at(home, "clone", "-q", "--bare", root, remote);
  const fresh = await writer.build(latest, [{ path: paths[0]!, bytes: Buffer.from("one new page\n") }],
    { author: { name: "Recorder", email: "recorder@example.invalid" }, message: "one" });
  assert.ok(fresh);
  await writer.push(remote, "main", fresh);
  budget(writer, "recordAndPush", 6);
  assert.ok(sizes.recordAndPush! < 4096);
  assert.equal(await at(remote, "show", "main:" + paths[0]), "one new page");
  const close = await writer.watch(() => {});
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  t.mock.timers.tick(3600_000);
  t.mock.timers.reset();
  close();
  budget(writer, "quietHour", 0);
  assert.equal(writer.stats.active, 0);
  t.diagnostic(JSON.stringify({ runs, sizes }));
});
