import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

const run = promisify(execFile);
const shots = process.env["ORBIT_GATE_OUT"];
const tmp = await mkdtemp(join(process.env["ORBIT_E2E_TMP"] ?? tmpdir(), "orbit-git-backup-"));
const server = join(tmp, "server.git"), other = join(tmp, "other");
const env = { PATH: process.env.PATH, HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env, timeout: 15_000 })).stdout.trim();
const app = await openOrbitApp({ name: "git-backup", tmp, deadlineMs: 155_000, seedFiles: { "Notes/Plan.md": "# Plan\n\nAlpha line.\n" } });
const hand = new Hand((method, params) => app.host.cdp!.send(method, params), shots && join(shots, "git-backup-"), 30_000);

const call = (id: string, input: object): Promise<any> => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return JSON.parse(JSON.stringify((await orbit.me.call(orbit.named(id), input)).out ?? null));
}, id, input);
const pageSays = (words: string) => hand.until("the page says " + words, words => document.querySelector<HTMLElement>(".orbit-page")?.innerText.includes(words) ?? false, words);
const settingSays = (words: string) => hand.until("the setting row says " + words, words => [...document.querySelectorAll<HTMLElement>(".orbit-settings-row")].some(row => row.innerText.includes(words)), words);
const settled = () => hand.until("the backup settled", async () => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const { out } = await orbit.me.call(orbit.named("git.backup-status"), {});
  return out.local?.phase === "settled" && !!out.local?.last?.commit;
});

try {
  await git(tmp, "init", "-q", "--bare", "-b", "main", server);
  await git(tmp, "clone", "-q", server, other);
  for (const [key, value] of [["user.name", "Ben"], ["user.email", "ben@example.invalid"], ["core.autocrlf", "false"]]) await git(other, "config", key!, value!);
  await writeFile(join(other, "Plan.md"), "# Plan\n");
  await git(other, "add", "-A");
  await git(other, "commit", "-qm", "first");
  await git(other, "push", "-q", "origin", "main");
  await git(app.vault, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"], ["core.hooksPath", ".git/hooks"], ["remote.origin.url", server], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]]) await git(app.vault, "config", key!, value!);
  await git(app.vault, "fetch", "-q", "origin");
  await git(app.vault, "checkout", "-q", "-B", "main", "--track", "origin/main");

  await app.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await hand.run(async () => {
    const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    await orbit.me.call(orbit.named("config.open"), { page: "sync", setting: "git.backup" });
  });
  await settingSays("Live backup with Git");
  await hand.picture("settings-off");
  await call("config.update", { set: { "git.backup": true }, for: "device" });
  const review = await call("git.review", {});
  assert.ok(review.backup, "the repository can be reviewed for backup");
  const approved = await hand.run(async (version: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("git.confirm-backup"), { version }, { press: orbit.press() })).out;
  }, review.backup.version);
  assert.equal(approved.accepted, true);

  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:git.backup-now"));
  await settled();
  const status = await call("git.backup-status", {});
  assert.equal(status.local.branch, "orbit/history");
  assert.match(await git(server, "log", "-1", "--format=%s", "orbit/history"), /^docs\(backup\): /);
  assert.ok((await git(server, "ls-tree", "-r", "--name-only", "orbit/history")).split("\n").includes("Notes/Plan.md"));
  await hand.picture("first-cycle");

  await mkdir(join(app.vault, "Private"));
  await writeFile(join(app.vault, "Private", "Diary.md"), "mine\n");
  await writeFile(join(app.vault, "Notes", "Plan.md"), "# Plan\n\nAlpha line.\nBeta line.\n");
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:git.backup-now"));
  await hand.until("the private file is held", async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("git.backup-status"), {});
    return out.local?.phase === "settled" && out.local?.held >= 1;
  });
  const holds = await call("git.list-backup-holds", {});
  assert.ok(holds.entries.some((entry: { path: string }) => entry.path === "Private/Diary.md"), JSON.stringify(holds.entries));
  assert.equal(await git(server, "show", "orbit/history:Notes/Plan.md"), "# Plan\n\nAlpha line.\nBeta line.");
  await hand.picture("held");

  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:git.open-backups"));
  await pageSays("Git backups");
  await hand.picture("backups");
  assert.deepEqual(app.host.consoleErrors.slice(0, 3), []);
  console.log("git.backup: settings, approval, a first cycle on orbit/history, a held private file and the backups page passed.");
} catch (error) {
  if (app.host.cdp) await hand.picture("failure");
  throw error;
} finally {
  const clean = await app.close();
  await rm(tmp, { recursive: true, force: true });
  assert.ok(clean.dirGone && clean.allPidsGone);
}
