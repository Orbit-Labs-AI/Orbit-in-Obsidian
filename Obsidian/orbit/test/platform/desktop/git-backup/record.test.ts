import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { BackupCheckpoint } from "../../../../src/contracts/git-backup.ts";
import { projection } from "../../../../src/platform/host/storage.ts";
import { Recorder, type RecordHost } from "../../../../src/platform/desktop/git-backup/record.ts";
import { simpleGuard } from "../git-carrier/simple-guard.ts";
import { clock, shared } from "../git-carrier/two.ts";

const binding = "c".repeat(64), vault = "d".repeat(64);
const history = "orbit/history";
const refs = "refs/orbit/backup/" + binding + "/history/";

async function lab(t: TestContext) {
  const { folder, seed, at, server, road } = await shared(t, { "Plan.md": "old", ".gitignore": "local.md\n" });
  const there = (...args: string[]) => at(server, ...args);
  const tip = (branch = history) => there("rev-parse", "refs/heads/" + branch);
  const log: string[] = [];
  const live = new Set<Recorder>();
  t.after(() => Promise.all([...live].map(one => one.close())));
  let prepare = async (_: (path: string, text: string) => Promise<void>) => {};
  const before = (run: typeof prepare) => { prepare = run; };
  async function writer(name: string, mixed = false) {
    const { root, device } = await folder(name);
    const write = async (path: string, text: string) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    };
    const git = (...args: string[]) => at(root, ...args);
    const read = (path: string) => readFile(join(root, path));
    const local = projection();
    const source: RecordHost = {
      options: { root, configDir: ".obsidian", deviceDir: async () => device, clock: clock() },
      guard: { ...simpleGuard }, local, program: "", mixed: () => mixed, paused: () => false,
      approved: async () => binding, scope: async () => vault, prepare: async () => { await prepare(write); },
      async sign(line) { log.push(line); return { line, signature: "signed", key: "writer" }; },
    };
    function start() {
      const recorder = new Recorder(source);
      live.add(recorder);
      return recorder;
    }
    const save = local.write;
    const interrupt = (check: (entry: BackupCheckpoint) => Promise<void>) => {
      local.write = async put => {
        const state = [...put.values()][0] as BackupCheckpoint;
        if (state.pending) await save(put);
        await check(state);
        if (!state.pending) await save(put);
      };
    };
    return { root, start, source, write, git, read, interrupt, restore: () => { local.write = save; } };
  }
  return { writer, log, there, tip, seed, at, road, before };
}

test("two computers keep independent roots and never move the staged index, checkout or upstream", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, log, there, tip, seed, at } = await lab(t);
  const a = await writer("Alice"), b = await writer("Bob");
  await a.write("Plan.md", "staged");
  await a.git("add", "Plan.md");
  const index = await a.read(".git/index"), head = await a.git("rev-parse", "HEAD");
  await a.write("Plan.md", "mine");
  await a.write("local.md", "ignored");
  await a.write("Orbit-Ob/private/draft.md", "secret");
  await a.write("Forbidden.md", "remote policy");
  await b.write("Plan.md", "yours");
  await writeFile(join(seed, ".gitignore"), "Forbidden.md\n");
  await at(seed, "commit", "-am", "more exclusions");
  await at(seed, "push", "origin", "main");
  const upstream = await tip("main"), first = a.start(), second = b.start();
  await first.run(t.signal);
  const saved = await tip();
  assert.equal(await there("ls-tree", "--name-only", "-r", saved), "Plan.md");
  assert.equal(await there("show", saved + ":Plan.md"), "mine");
  await second.run(t.signal);
  const branch = second.checkpoint?.branch;
  assert.match(branch!, /^orbit\/device\//);
  assert.equal(await there("show", branch + ":Plan.md"), "yours");
  assert.equal(await there("rev-list", "--count", branch!), "1");
  assert.equal(await tip(), saved);
  assert.equal(await tip("main"), upstream);
  assert.equal(await a.git("rev-parse", "HEAD"), head);
  assert.equal(await a.git("branch", "--show-current"), "main");
  assert.ok(index.equals(await a.read(".git/index")));
  assert.equal((await a.read("Plan.md")).toString(), "mine");
  assert.equal(JSON.parse(log[0]!).commit, saved);
  assert.equal(JSON.parse(log[0]!).partial, true);
  await first.run(t.signal);
  assert.equal(log.length, 2);
  await a.write("Plan.md", "again");
  await first.run(t.signal, { paths: ["Plan.md"] });
  assert.equal(await there("rev-parse", history + "^"), saved);
  assert.equal(await a.git("rev-parse", refs + "confirmed"), await tip());
});

test("Sync never proves deletion; a vanished remote is not recreated, even after restart", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, there, tip } = await lab(t);
  const a = await writer("Alice", true);
  const one = a.start();
  await one.run(t.signal);
  const branch = one.checkpoint!.branch;
  assert.match(branch, /^orbit\/device\//);
  const saved = await tip(branch);
  await rm(join(a.root, "Plan.md"));
  await one.run(t.signal, { deleted: ["Plan.md"] });
  assert.equal(await tip(branch), saved);
  await one.close();
  await there("update-ref", "-d", "refs/heads/" + branch, saved);
  await a.write("Plan.md", "restored");
  const next = a.start();
  await next.run(t.signal);
  assert.notEqual(next.checkpoint!.branch, branch);
  assert.equal(await there("for-each-ref", "refs/heads/" + branch), "");
  assert.equal(await a.git("show", saved + ":Plan.md"), "old");
});

test("only an explicit deletion of the previously observed blob can remove a note outside mixed mode", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, tip, there } = await lab(t);
  const a = await writer("Alice"), one = a.start();
  await a.write("Keep.md", "kept");
  await one.run(t.signal);
  const saved = await tip();
  await rm(join(a.root, "Plan.md"));
  await one.run(t.signal);
  assert.equal(await tip(), saved);
  await a.write("Plan.md", "old");
  await one.run(t.signal);
  await rm(join(a.root, "Plan.md"));
  await one.run(t.signal, { paths: ["Plan.md"], deleted: ["Plan.md"] });
  assert.equal(await there("ls-tree", "--name-only", history), "Keep.md");
  assert.equal(await there("show", saved + ":Plan.md"), "old");
});

test("a kill before publication leaves a proposal, not a receipt; restart scans changed bytes", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, log, there } = await lab(t);
  const a = await writer("Alice");
  const one = a.start();
  const stop = new AbortController();
  a.interrupt(async entry => { if (entry.pending) stop.abort(); });
  await assert.rejects(one.run(stop.signal));
  await one.close();
  assert.equal(log.length, 0);
  assert.equal(await there("for-each-ref", "refs/heads/" + history), "");
  assert.equal(await a.git("show", refs + "pending:Plan.md"), "old");
  a.restore();
  await a.write("Plan.md", "after");
  const next = a.start();
  await next.run(t.signal);
  assert.equal(await there("show", next.checkpoint!.branch + ":Plan.md"), "after");
  assert.equal(log.length, 1);
});

test("a lost answer confirms only the journaled candidate, even if a colleague advanced it", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, there, tip, at, seed } = await lab(t);
  const a = await writer("Alice"), one = a.start();
  a.interrupt(async entry => { if (entry.confirmed && !entry.pending) throw new Error("quit"); });
  await assert.rejects(one.run(t.signal), /quit/);
  await one.close();
  const saved = await tip();
  await at(seed, "fetch", "origin", history);
  await at(seed, "switch", "--detach", "FETCH_HEAD");
  await writeFile(join(seed, "Their.md"), "not mine");
  await at(seed, "add", "Their.md");
  await at(seed, "commit", "-m", "someone else");
  await at(seed, "push", "origin", "HEAD:refs/heads/" + history);
  const foreign = await tip();
  const proven: string[] = [];
  a.interrupt(async entry => { if (entry.receipt) proven.push(JSON.parse(entry.receipt.line).commit); });
  const next = a.start();
  await next.run(t.signal);
  assert.ok(proven.includes(saved));
  assert.ok(!proven.includes(foreign));
  assert.notEqual(next.checkpoint!.branch, history);
  assert.equal(await tip(), foreign);
  assert.equal(await there("rev-list", "--count", next.checkpoint!.branch), "1");
  await assert.rejects(a.read("Their.md"), { code: "ENOENT" });
});

test("a collision in the approval window never takes a foreign parent", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, tip, there } = await lab(t);
  const a = await writer("Alice");
  const other = await tip("main");
  a.interrupt(async entry => {
    if (entry.pending && entry.branch === history) await there("update-ref", "refs/heads/" + history, other);
  });
  const one = a.start();
  await one.run(t.signal);
  assert.equal(await tip(), other);
  assert.match(one.checkpoint!.branch, /^orbit\/device\//);
  assert.equal(await there("rev-list", "--count", one.checkpoint!.branch), "1");
});

test("six competing creations exhaust the retry budget without replacing any winner", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, log, there, tip } = await lab(t);
  const a = await writer("Alice"), other = await tip("main");
  const branches = new Set<string>();
  a.interrupt(async entry => {
    if (entry.pending) {
      branches.add(entry.branch);
      await there("update-ref", "refs/heads/" + entry.branch, other);
    }
  });
  await assert.rejects(a.start().run(t.signal), { kind: "rejected" });
  assert.equal(branches.size, 6);
  for (const branch of branches) assert.equal(await tip(branch), other);
  assert.equal(log.length, 0);
});

for (const what of ["binding", "hold", "guard", "owner", "bytes", "rules"] as const) {
  test("no publication or confirmation when " + what + " changes after the proposal", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
    const { writer, log, there, seed, at } = await lab(t);
    const a = await writer("Alice"), one = a.start();
    a.interrupt(async entry => {
      if (!entry.pending) return;
      if (what === "binding") a.source.approved = async () => null;
      if (what === "hold") a.source.paused = () => true;
      if (what === "guard") Object.assign(a.source.guard, { generation: 2 });
      if (what === "owner") await a.write(".git/.orbit-owner", "another owner");
      if (what === "bytes") await a.write("Plan.md", "edited meanwhile");
      if (what === "rules") {
        await writeFile(join(seed, ".gitignore"), "Plan.md\n");
        await at(seed, "commit", "-am", "do not publish");
        await at(seed, "push", "origin", "main");
      }
    });
    await assert.rejects(one.run(t.signal));
    assert.equal(await there("for-each-ref", "refs/heads/" + history), "");
    assert.equal(log.length, 0);
  });
}

test("a missing vault identity and two recorders cannot produce a false receipt", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { writer, log, tip } = await lab(t);
  const a = await writer("Alice"), first = a.start(), second = a.start();
  a.source.scope = async () => null;
  await first.run(t.signal);
  assert.equal(first.checkpoint!.confirmed!.commit, await tip());
  assert.equal(first.checkpoint!.receipt, null);
  await assert.rejects(second.run(t.signal), /locked/);
  assert.equal(log.length, 0);
});

test("a backup runs what the store registered before it takes the shared log", { tags: ["git.live-backup"] }, async t => {
  const { writer, there, tip, before } = await lab(t);
  const a = await writer("Alice");
  await a.write("Orbit-Ob/log/dev/w-1-1.0123456789abcdef0123.jsonl", "secret tab\n");
  before(async write => { await write("Orbit-Ob/log/dev/w-1-1.0123456789abcdef0123.jsonl", "scrubbed\n"); });
  await a.start().run(t.signal);
  const files = await there("ls-tree", "--name-only", "-r", await tip());
  assert.match(files, /Orbit-Ob\/log\//);
  assert.equal(await there("show", (await tip()) + ":Orbit-Ob/log/dev/w-1-1.0123456789abcdef0123.jsonl"), "scrubbed");
});
