import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { GitChoice, Recording } from "../../../../src/contracts/git-backup.ts";
import { createDesk } from "../../../../src/platform/desktop/git-backup/desk.ts";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";
import { projection } from "../../../../src/platform/host/storage.ts";
import { simpleGuard } from "../git-carrier/simple-guard.ts";
import { handClock, shared } from "../git-carrier/two.ts";

const backup: GitChoice = { backup: true, sync: false, runner: "orbit", branch: "", interval: 10, program: "", probe: null };
const sync = { ...backup, backup: false, sync: true };

async function device(t: TestContext) {
  const { at, folder, server, road } = await shared(t);
  const { root, device } = await folder("Ann"), { clock, pass } = handClock();
  let opens = 0, checks = 0;
  const options = { root, configDir: ".obsidian", clock, deviceDir: async () => { opens++; return device; } };
  const carrier = new GitCarrier(options), local = projection(), life = new AbortController();
  const states: Recording[] = [], saves = new Set<() => void>();
  const desk = createDesk({ carrier, options, local, mixed: () => false, paused: () => false,
    scope: async () => "c".repeat(64), sign: async line => ({ line, key: "key", signature: "sig" }),
  }, () => ({
    async approved() { checks++; return "d".repeat(64); },
    async review() { return { backup: null, ignore: null, restore: null, lock: null }; }, async confirm() { return false; },
  }), () => ({
    async worktrees() { throw new Error("unsolicited worktree read"); },
    async saves() { throw new Error("unsolicited history read"); },
  }));
  const ended = carrier.start({ brought() { assert.fail("nothing to bring back"); } }, life.signal);
  const changed = () => { states.push(desk.status()); for (const show of saves) show(); };
  const use = (choice: GitChoice, guard = simpleGuard) => desk.use(choice, guard, changed, life.signal);
  t.after(async () => { life.abort(); await desk.close(); await ended; });
  const settled = async () => {
    if (desk.status().phase === "working") await new Promise<void>(resolve => {
      const show = () => { if (desk.status().phase !== "working") { saves.delete(show); resolve(); } };
      saves.add(show);
    });
    return desk.status().phase;
  };
  const edit = async (text: string) => { await writeFile(join(root, "Plan.md"), text); carrier.touched("Plan.md"); };
  const there = (...args: string[]) => at(server, ...args);
  return { at, root, carrier, local, desk, states, use, pass, settled, edit, there, road,
    cost: () => ({ opens, checks }), now: () => desk.now(t.signal) };
}

test("no writer starts for dual, invalid, disabled or handed-back device settings", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { carrier, use, pass, now, cost } = await device(t);
  carrier.use(true, simpleGuard);
  for (const choice of [{ ...backup, sync: true }, { ...backup, interval: 0 }, { ...backup, backup: false }, { ...backup, runner: "obsidian-git" as const }]) {
    use(choice);
    carrier.online();
    carrier.nudge();
    await pass(60_000);
    assert.equal((await now()).last, null);
    assert.equal(carrier.kind, "folder");
    assert.equal(cost().opens, 0);
  }
});

test("the existing edit window, hold and reconnect drive backup without announcing delivery or polling", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { carrier, desk, use, pass, edit, there, now, cost, settled, road } = await device(t);
  use(backup);
  const [one, two] = await Promise.all([now(), now()]);
  assert.equal(one.phase, "settled", one.says?.en);
  assert.equal(one.last?.commit, two.last?.commit);
  assert.equal(carrier.kind, "folder");
  assert.equal(carrier.arrived({ path: "Plan.md", bytes: 4, sum: "abcd" }), "not-yet");
  const first = cost();
  await pass(3_600_000);
  assert.deepEqual(cost(), first);
  await edit("second");
  await pass(2_999);
  assert.equal(desk.status().phase, "working");
  assert.deepEqual(cost(), first);
  await pass(1);
  assert.equal(await settled(), "settled");
  assert.equal(await there("show", "orbit/history:Plan.md"), "second");
  const hold = new AbortController();
  await carrier.hold({ en: "Move", zh: "移动" }, hold.signal);
  await edit("while held");
  await pass(3_000);
  assert.equal(desk.status().phase, "paused");
  assert.equal(await there("show", "orbit/history:Plan.md"), "second");
  hold.abort();
  await pass(1);
  assert.equal(await settled(), "settled");
  assert.equal(await there("show", "orbit/history:Plan.md"), "while held");
  await road.close("Ann");
  await edit("offline");
  const failed = await now();
  assert.notEqual(failed.phase, "settled");
  assert.equal(failed.waiting, 1);
  await road.reopen("Ann");
  carrier.online();
  await pass(1);
  assert.equal(await settled(), "settled");
  assert.equal(await there("show", "orbit/history:Plan.md"), "offline");
});

test("a later edit backs up the note touched before an unfinished merge stopped the last round", { tags: ["git.live-backup", "git.safe-stops"] }, async t => {
  const { at, root, carrier, desk, use, pass, now, settled, there } = await device(t);
  use(backup);
  assert.equal((await now()).phase, "settled");

  const merge = join(root, ".git", "MERGE_HEAD");
  await writeFile(merge, await at(root, "rev-parse", "HEAD") + "\n");
  await writeFile(join(root, "NoteA.md"), "must be backed up\n");
  carrier.touched("NoteA.md");
  await pass(3_000);
  assert.equal(await settled(), "stopped");
  assert.equal(desk.status().cause, "unfinished");

  await rm(merge);
  await writeFile(join(root, "NoteB.md"), "later note\n");
  carrier.touched("NoteB.md");
  await pass(3_000);
  assert.equal(await settled(), "settled");
  assert.equal(desk.status().waiting, 0);
  assert.equal(await there("show", "orbit/history:NoteB.md"), "later note");
  assert.equal(await there("show", "orbit/history:NoteA.md"), "must be backed up");
});

test("a mode switch cancels a journaled send and waits for the old owner to release the worktree", { tags: ["git.live-backup", "git.auto-cycle", "git.safe-stops"] }, async t => {
  const { carrier, desk, local, root, use, now, there } = await device(t);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const save = local.write;
  local.write = async changes => { await save(changes); entered.resolve(); await release.promise; };
  carrier.use(true, simpleGuard);
  use(backup);
  const running = now();
  await entered.promise;
  use(sync);
  try {
    assert.equal(carrier.kind, "folder");
    assert.ok((await readFile(join(root, ".git/.orbit-owner"))).length);
  } finally { release.resolve(); }
  await running;
  await now();
  assert.equal(carrier.kind, "git");
  await carrier.now(t.signal);
  assert.equal(await there("for-each-ref", "refs/heads/orbit/"), "");
  assert.equal(desk.latest(), null);
});

test("createDesk ignore confirmation invalidates carrier rules via touched(.gitignore) without wiping guard lookup", { tags: ["git.gitignore-block"] }, async t => {
  const { setup } = await import("../../../../src/platform/desktop/git-backup/setup.ts");
  const { folder } = await shared(t);
  const { root, device } = await folder("Ann"), { clock } = handClock();
  const options = { root, configDir: ".obsidian", clock, deviceDir: async () => device };
  const carrier = new GitCarrier(options), local = projection(), life = new AbortController();
  t.after(() => life.abort());
  const touched: string[] = [];
  const origTouched = carrier.touched.bind(carrier);
  carrier.touched = (path, opts) => {
    touched.push(path);
    return origTouched(path, opts);
  };
  let activeLookup: ((path: string) => boolean | null) | undefined = path => path === "secret.md";
  const guard = { ...simpleGuard, ignoresChanged(read?: (path: string) => boolean | null) { activeLookup = read; } };
  const desk = createDesk({
    carrier, options, local, mixed: () => false, paused: () => false,
    scope: async () => "c".repeat(64), sign: async line => ({ line, key: "key", signature: "sig" }),
  }, setup, () => ({
    async worktrees() { throw new Error("unsolicited"); },
    async saves() { throw new Error("unsolicited"); },
  }));
  t.after(() => desk.close());
  desk.use(backup, guard, () => {}, life.signal);
  const review = (await desk.review(t.signal, true)).ignore!;
  assert.ok(review);
  assert.equal(await desk.confirm("ignore", review.version, t.signal), true);
  assert.ok(touched.includes(".gitignore"));
  assert.equal(typeof activeLookup, "function");
  assert.equal(activeLookup?.("secret.md"), true);
});
