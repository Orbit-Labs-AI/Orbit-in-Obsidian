import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync, readFileSync, renameSync, symlinkSync, truncateSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { projection } from "../../../../src/platform/host/storage.ts";
import { Recorder, type RecordHost } from "../../../../src/platform/desktop/git-backup/record.ts";
import { simpleGuard } from "../git-carrier/simple-guard.ts";
import { clock, shared } from "../git-carrier/two.ts";

const history = "refs/heads/orbit/history";
const note = "笔记.md";

function raw(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, timeout: 4_000, stdio: ["ignore", "pipe", "pipe"] });
}

function git(cwd: string, ...args: string[]) {
  return raw(cwd, ...args).toString().trimEnd();
}

function write(dir: string, path: string, text: string | Buffer) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

async function home(t: TestContext) {
  const { home: root, server: remote, folder } = await shared(t, { [note]: "manual" });
  return { root, remote, folder, t };
}

interface Round {
  onSign?: (line: string) => void;
  changedVault?: boolean;
  restart?: boolean;
}

async function computer({ folder, t }: Awaited<ReturnType<typeof home>>, name = "first") {
  const { root: dir, device } = await folder(name);
  let round: Round = {};
  const source: RecordHost = {
    options: { root: dir, configDir: ".obsidian", deviceDir: async () => device, clock: clock() },
    local: projection(), program: "", mixed: () => false, paused: () => false,
    guard: {
      ...simpleGuard,
      async going(files, signal) {
        const held = new Map(await simpleGuard.going(files, signal));
        for (const { path } of files) if (path.startsWith("excluded/")) held.set(path, "excluded");
        return held;
      },
    },
    approved: async () => (round.changedVault ? "b" : "a").repeat(64),
    scope: async () => "d".repeat(64), prepare: async () => {},
    async sign(line) {
      round.onSign?.(line);
      return { line, key: name, signature: "signed" };
    },
  };
  let recorder = new Recorder(source);
  t.after(() => recorder.close());
  async function run(options: Round = {}) {
    round = options;
    if (options.restart) {
      await recorder.close();
      recorder = new Recorder(source);
    }
    await recorder.run(t.signal);
  }
  return { dir, run };
}

function tips(remote: string) {
  return git(remote, "for-each-ref", "--format=%(objectname)", "refs/heads/orbit/").split("\n").filter(Boolean);
}

function rootSnapshot(remote: string, tip: string) {
  assert.equal(git(remote, "rev-list", "--parents", "-1", tip), tip);
}

test("a backup uses the working note, leaving the staged version, index, branch and HEAD alone", async t => {
  const repo = await home(t);
  const { dir, run } = await computer(repo);
  write(dir, note, "staged");
  git(dir, "add", "--", note);
  write(dir, note, "still typing");
  const index = join(dir, ".git", "index");
  const before = readFileSync(index);
  const head = git(dir, "rev-parse", "HEAD");
  await run();
  assert.equal(git(dir, "symbolic-ref", "HEAD"), "refs/heads/main");
  assert.equal(git(dir, "rev-parse", "HEAD"), head);
  assert.ok(before.equals(readFileSync(index)), "backup rewrote the user's index");
  assert.equal(git(dir, "show", ":" + note), "staged");
  assert.equal(readFileSync(join(dir, note), "utf8"), "still typing");
  const tip = git(repo.remote, "rev-parse", history);
  rootSnapshot(repo.remote, tip);
  assert.equal(git(repo.remote, "show", tip + ":" + note), "still typing");
});

test("private, newly ignored and excluded bytes stay out of both object stores", async t => {
  const repo = await home(t);
  const { dir, run } = await computer(repo);
  write(dir, "draft.md", "used to be public");
  await run();
  write(dir, ".gitignore", "/draft.md\n*.env\n");
  const held = ["Orbit-Ob/private/日记.md", "draft.md", "local.env", "excluded/today.md"];
  for (const path of held) write(dir, path, "not for backup: " + path);
  write(dir, note, "allowed edit");
  await run();
  assert.equal(git(repo.remote, "show", history + ":" + note), "allowed edit");
  for (const path of held) {
    const blob = git(dir, "hash-object", "--no-filters", "--", path);
    for (const database of [dir, repo.remote]) {
      assert.throws(() => raw(database, "cat-file", "-e", blob), { status: 1 }, path);
    }
  }
});

test("a link replacing a folder retains the old subtree, not its target, while a small binary still goes", async t => {
  const repo = await home(t);
  const { dir, run } = await computer(repo);
  write(dir, "资料/before.md", "old folder");
  await run();
  renameSync(join(dir, "资料"), join(repo.root, "previous"));
  write(repo.root, "outside/other.md", "out of scope");
  symlinkSync(join(repo.root, "outside"), join(dir, "资料"), "junction");
  const pixels = Buffer.from([0, 128, 255, 13, 10, 0]);
  write(dir, "相片.png", pixels);
  write(dir, "large.bin", "");
  truncateSync(join(dir, "large.bin"), 50 * 1024 * 1024 + 1);
  await run();
  const names = git(repo.remote, "ls-tree", "-rz", "--name-only", history).split("\0");
  assert.ok(!names.includes("large.bin") && !names.includes("资料/other.md"));
  assert.equal(git(repo.remote, "show", history + ":资料/before.md"), "old folder");
  assert.ok(raw(repo.remote, "show", history + ":相片.png").equals(pixels));
});

test("two computers starting together keep both snapshots and neither takes the other's work", async t => {
  const repo = await home(t);
  const a = await computer(repo);
  const b = await computer(repo, "second");
  write(a.dir, note, "first computer");
  write(b.dir, note, "second computer");
  await Promise.all([a.run(), b.run()]);
  const heads = tips(repo.remote);
  assert.equal(heads.length, 2);
  for (const tip of heads) rootSnapshot(repo.remote, tip);
  assert.deepEqual(heads.map(tip => git(repo.remote, "show", tip + ":" + note)).sort(), ["first computer", "second computer"]);
  assert.equal(readFileSync(join(a.dir, note), "utf8"), "first computer");
  assert.equal(readFileSync(join(b.dir, note), "utf8"), "second computer");
});

test("a server rewind to an earlier confirmed version requires a fresh, complete root, not a fast-forward", async t => {
  const repo = await home(t);
  const { dir, run } = await computer(repo);
  write(dir, "unchanged.md", "must survive");
  await run();
  const first = git(repo.remote, "rev-parse", history);
  write(dir, note, "second");
  await run();
  const second = git(repo.remote, "rev-parse", history);
  assert.notEqual(first, second);
  git(repo.remote, "update-ref", history, first, second);
  write(dir, note, "third");
  await run();
  assert.equal(git(repo.remote, "rev-parse", history), first);
  const fresh = tips(repo.remote).find(id => id !== first);
  assert.ok(fresh);
  rootSnapshot(repo.remote, fresh);
  assert.equal(git(repo.remote, "show", fresh + ":" + note), "third");
  assert.equal(git(repo.remote, "show", fresh + ":unchanged.md"), "must survive");
  assert.ok(git(dir, "for-each-ref", "--contains", second, "refs/orbit/backup/"), "previous checkpoint lost");
});

test("changing origin or the vault binding cannot reuse an earlier approval", async t => {
  const repo = await home(t);
  const { dir, run } = await computer(repo);
  await run();
  const previous = tips(repo.remote);
  assert.equal(previous.length, 1);
  const other = await home(t);
  write(dir, note, "not approved here");
  git(dir, "remote", "set-url", "origin", other.remote);
  await assert.rejects(run(), { kind: "moved" });
  assert.deepEqual(tips(other.remote), []);
  git(dir, "remote", "set-url", "origin", repo.remote);
  await assert.rejects(run({ changedVault: true }), { kind: "moved" });
  assert.deepEqual(tips(repo.remote), previous);
});

test("a locked remote ref earns no false receipt and does not strand the edit", async t => {
  const repo = await home(t);
  const { dir, run } = await computer(repo);
  await run();
  const old = git(repo.remote, "rev-parse", history);
  write(dir, note, "later");
  const lock = history + ".lock";
  write(repo.remote, lock, "another writer");
  let signed: string | undefined;
  try {
    await run({ onSign: line => { signed = JSON.parse(line).commit; } });
  } catch (error) {
    assert.match(String(error), /rejected|locked|failed|unavailable|unknown/);
  }
  if (signed) assert.ok(tips(repo.remote).includes(signed) && signed !== old);
  assert.equal(git(repo.remote, "rev-parse", history), old);
  assert.equal(readFileSync(join(repo.remote, lock), "utf8"), "another writer");
  unlinkSync(join(repo.remote, lock));
  await run();
  const tip = tips(repo.remote).find(id => id !== old);
  assert.ok(tip);
  assert.equal(git(repo.remote, "show", tip + ":" + note), "later");
  if (signed) assert.equal(tip, signed);
  else assert.equal(git(repo.remote, "rev-parse", tip + "^"), old);
});

test("interruption at signing after publication recovers the same commit and preserves the following edit", async t => {
  const repo = await home(t);
  const { dir, run } = await computer(repo);
  await run();
  const old = git(repo.remote, "rev-parse", history);
  write(dir, note, "sent before interruption");
  let interrupted = false;
  const stop = new Error("interrupted while signing");
  await run({ onSign: () => { interrupted = true; throw stop; } }).catch((error: unknown) => {
    if (error !== stop) throw error;
  });
  assert.ok(interrupted);
  const sent = git(repo.remote, "rev-parse", history);
  assert.equal(git(repo.remote, "rev-parse", sent + "^"), old);
  assert.equal(git(repo.remote, "show", sent + ":" + note), "sent before interruption");
  write(dir, note, "written while offline");
  await run({ restart: true });
  await run();
  assert.deepEqual(tips(repo.remote), [git(repo.remote, "rev-parse", history)]);
  assert.equal(git(repo.remote, "rev-parse", history + "^"), sent);
  assert.equal(git(repo.remote, "show", history + ":" + note), "written while offline");
});
