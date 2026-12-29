import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { guardReasons, guardStatus, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { guardGit, teamGuardStatus } from "../../../src/contracts/guard-team.ts";
import { gitCarries } from "../../../src/contracts/sync.ts";
import { offer, updateSettings } from "../../../src/kernel/index.ts";
import { DesktopGuard } from "../../../src/platform/desktop/guard-git.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("a status read and a check in the same sentence as the maintainer's choice never wait for the refresh", { tags: ["guard.private-folder"] }, async t => {
  const world = new World(176), device = new Device(world, modules.filter(m => m.of.id === "guard"), "me");
  device.setup = () => ({ person: "ada", workspace: { kind: "team", name: "Vault" } });
  const orbit = await device.open();
  t.after(() => device.close());
  let guard: Guard | undefined;
  orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(orbit.still());
  ok(guard, "A carrier cannot start without the guard");
  ok((await world.finish(orbit.me.call(guardStatus, {}))).out.setup, "the team choice is unconfirmed");

  let settled = false;
  const updating = orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }, { press: orbit.press() }).then(() => { settled = true; });
  for (let step = 0; step < 200 && !settled; step++) await world.run(world.now + 0.25);
  ok(settled, "the choice is committed");
  const answered = async <T>(work: PromiseLike<T>) => {
    let done = false;
    const result = work.then(value => { done = true; return value; });
    for (let i = 0; !done && i < 100; i++) await world.run(world.now);
    ok(done, "the read is answered before the clock moves");
    return result;
  };
  const immediate = (await answered(orbit.me.call(guardStatus, {}))).out;
  strictEqual(immediate.setup, null);
  await answered(guard.going([{ path: "a", tracked: false, ignored: null, gone: false }], new AbortController().signal));
  const row = (await answered(orbit.me.call(guardStatus, {}))).out.held.find(one => one.path === "a");
  ok(row);
  strictEqual(row.why, "unknown");
  strictEqual(row.role, "person");
  deepStrictEqual(row.says, guardReasons.unknown);

  await world.finish(updating);
  await world.finish(orbit.still());
  strictEqual((await world.finish(orbit.me.call(guardStatus, {}))).out.setup, null);
});

test("turning Git sync on reads the roster in Git in the same session, and turning it off keeps what is proven", { tags: ["guard.maintainer-chain"] }, async t => {
  const repo = await mkdtemp(join(tmpdir(), "orbit-guard-fresh-"));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await mkdir(join(repo, "Tools/obsidian"), { recursive: true });
  await writeFile(join(repo, "Tools/obsidian/sync.json"), JSON.stringify({ schema: 1, maintainers: ["maint"] }) + "\n");
  const git = (args: string[]) => promisify(execFile)("git", args, { cwd: repo, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } });
  await git(["init", "-q", "-b", "collab"]);
  await git(["config", "user.name", "maint"]);
  await git(["config", "user.email", "maint@users.noreply.github.com"]);
  await git(["config", "commit.gpgsign", "false"]);
  await git(["add", "-A"]);
  await git(["commit", "-q", "-m", "seed"]);

  const world = new World(177), device = new Device(world, modules.filter(m => ["guard", "access", "identity", "config", "sync"].includes(m.of.id)), "maint");
  const base = device.setup();
  device.setup = () => ({
    ...base, workspace: { kind: "team", name: "Studio" }, environment: { device: "computer" },
    services: [...base.services ?? [], offer(guardGit, new DesktopGuard(repo, { now: () => world.now }, () => undefined))],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  const settle = async <T>(work: PromiseLike<T>) => {
    let done = false;
    const result = work.then(value => { done = true; return value; }, error => { done = true; throw error; });
    for (let i = 0; !done && i < 400; i++) {
      await world.run(world.now + 1);
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    ok(done, "the work ends while Git answers");
    return result;
  };
  const team = async () => (await settle(orbit.me.call(teamGuardStatus, {}))).out;
  const proven = async () => {
    for (let i = 0; i < 100 && (await team()).verified !== true; i++) await world.run(world.now + 1);
    return (await team()).verified;
  };
  strictEqual((await team()).verified, null, "nothing is proven while Git sync is off");
  await settle(orbit.me.call(updateSettings, { for: "device", set: { [gitCarries.id]: true } }, { press: orbit.press() }));
  strictEqual(await proven(), true, "the roster in Git is read in the same session");
  deepStrictEqual((await team()).maintainers, ["maint"]);
  await settle(orbit.me.call(updateSettings, { for: "device", set: { [gitCarries.id]: false } }, { press: orbit.press() }));
  strictEqual(await proven(), true, "switching Git sync off keeps what is proven");
});
