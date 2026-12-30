// Sync in the real Obsidian: node test/modules/sync/sync.app.check.ts [alone|shared|deletions|own] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

export const appParts = ["alone", "shared", "deletions", "own"] as const;
const { part, shots } = appCheckArgs(appParts), language: string = "en", zh = language === "zh", run = promisify(execFile);
const say = (chinese: string, english: string) => zh ? chinese : english;
const env = { PATH: process.env.PATH, HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env, timeout: 15_000 })).stdout.trim();
const tmp = await mkdtemp(join(process.env.ORBIT_E2E_TMP ?? tmpdir(), "orbit-sync-face-")), server = join(tmp, "server.git"), other = join(tmp, "other");
const session = await openOrbitApp({ name: "sync-face-" + language + "-" + part, tmp, deadlineMs: 110_000 });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, language + "-"));
const wrong: string[] = [];

const call = (id: string, input: object): Promise<any> => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return JSON.parse(JSON.stringify((await orbit.me.call(orbit.named(id), input)).out ?? null));
}, id, input);
const bar = () => hand.run(() => {
  const el = document.querySelector<HTMLElement>('.orbit-status-item[data-status-id="sync.status-item"]');
  return el && el.style.display !== "none" ? { words: el.innerText, tone: el.dataset["tone"] } : null;
});
const barSays = (words: string) => hand.until("the status bar says " + words, words => document.querySelector<HTMLElement>('.orbit-status-item[data-status-id="sync.status-item"]')?.innerText.includes(words), words);
const pageSays = (words: string) => hand.until("the page says " + words, words => document.querySelector<HTMLElement>(".orbit-page")?.innerText.includes(words), words);
const failed = () => hand.run(() => [...document.querySelectorAll<HTMLElement>('.orbit-page [role="alert"]')].map(el => el.innerText));
const size = (width: number) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: width < 500 ? 780 : 860, deviceScaleFactor: 1, mobile: false });
async function alone() {
  assert.equal(await bar(), null, "nothing stands in the status bar of somebody who keeps his notes on one device");
  await open();
  await pageSays(say("这台设备上的修改不会同步到其他设备", "Changes stay on this device"));
  await pictures("none");
  assert.deepEqual(await failed(), [], "the clean page shows no error banner");
  assert.ok(!(await hand.run(() => document.querySelector<HTMLElement>(".orbit-page")!.innerText)).includes("the callback is over"), "the clean page never says that a callback is over");
  await hand.press("switch Git on", say("用 Git 同步这个仓库", "Sync this vault through Git"));
  await pageSays(say("先要有人把这个文件夹连到", "Somebody has to connect this folder"));
  await barSays(say("同步未就绪", "Sync isn't ready"));
  assert.equal((await bar())!.tone, "attention");
  await pictures("not-a-repository");
  await hand.press("give up Git", say("在这台设备上不用 Git", "Stop using Git on this device"));
  await pageSays(say("这台设备上的修改不会同步到其他设备", "Changes stay on this device"));
}
async function repository() {
  await git(tmp, "init", "-q", "--bare", "-b", "main", server);
  await git(tmp, "clone", "-q", server, other);
  for (const [key, value] of [["user.name", "Ben"], ["user.email", "ben@example.invalid"], ["core.autocrlf", "false"]]) await git(other, "config", key!, value!);
  await writeFile(join(other, "Plan.md"), "# Plan\n");
  await writeFile(join(other, "table.csv"), "a,b\n1,2\n");
  await writeFile(join(other, "names.csv"), "Ann\nBen\n");
  await git(other, "add", "-A");
  await git(other, "commit", "-qm", "first");
  await git(other, "push", "-q", "origin", "main");
  await git(session.vault, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"], ["core.hooksPath", ".git/hooks"], ["remote.origin.url", server], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]]) await git(session.vault, "config", key!, value!);
  await git(session.vault, "fetch", "-q", "origin");
  await git(session.vault, "checkout", "-q", "-B", "main", "--track", "origin/main");
}
async function shared() {
  await open();
  await hand.press("switch Git on", say("用 Git 同步这个仓库", "Sync this vault through Git"));
  await barSays(say("已同步", "Synced"));
  await pageSays(say("这里的修改都已发出", "Your changes are out"));
  await call("config.update", { set: { "sync.git": false }, for: "device" });
  await git(other, "pull", "-q", "--rebase", "origin", "main");
  await writeFile(join(other, "table.csv"), "a,b\n1,3\n");
  await git(other, "commit", "-qam", "theirs");
  await git(other, "push", "-q", "origin", "main");
  await mkdir(join(session.vault, "Private"));
  await writeFile(join(session.vault, "Private", "Diary.md"), "mine\n");
  await writeFile(join(session.vault, "table.csv"), "a,b\n1,4\n");
  await call("config.update", { set: { "sync.git": true }, for: "device" });
  await pageSays(say("立即同步", "Sync now"));
  await hand.press("sync now", say("立即同步", "Sync now"));
  const review = say("核对 1 处冲突", "Review 1 conflict");
  await pageSays(review);
  await barSays(say("1 项等你决定", "1 for you to decide"));
  assert.equal((await bar())!.tone, "attention");
  await pageSays(say("1 个文件只留在这台设备上", "1 file only on this device"));
  assert.equal(await hand.run(() => document.querySelector<HTMLElement>(".orbit-page")!.innerText.includes("Private/Diary.md")), false, "what stays here on purpose is one word until somebody opens it");
  await pictures("held");
  await hand.press("review the conflict", review);
  const reason = say("两边都修改了同一处，请选择要保留的版本。", "Both sides changed the same passage. Choose the version to keep.");
  const keep = say("保留文件当前内容", "Keep what is in the file"), otherVersion = say("采用另一个版本", "Use the other version");
  await hand.until("compare table.csv", reason => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes(reason), reason);
  await hand.picture("compare");
  assert.equal(await readFile(join(session.vault, "table.csv"), "utf8"), "a,b\n1,3\n", "the join put the remote edit in the file");
  const choices = await hand.run(reason => {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const text = dialog.innerText;
    const explanation = text.indexOf(reason);
    return {
      file: text.includes("table.csv"),
      versions: [...dialog.querySelectorAll<HTMLElement>(".orbit-pair-half")].map(half => ({
        explanationFirst: explanation >= 0 && explanation < text.indexOf(half.innerText),
        heading: half.querySelector<HTMLElement>(".orbit-pair-head")?.innerText.trim(),
        edit: half.querySelector<HTMLElement>(".orbit-diff-text")?.innerText.trim(),
        buttons: [...half.querySelectorAll<HTMLButtonElement>(".orbit-action-row button:enabled")]
          .filter(button => button.getClientRects().length).map(button => button.innerText.trim()),
      })),
    };
  }, reason);
  assert.deepEqual(choices, { file: true, versions: [
    { explanationFirst: true, heading: say("文件当前内容", "In the file now"), edit: "1,3", buttons: [keep] },
    { explanationFirst: true, heading: say("另一个版本", "Other version"), edit: "1,4", buttons: [otherVersion] },
  ] });
  await hand.press("take the other one", otherVersion);
  await hand.until("nothing waits for a person", words => !document.querySelector<HTMLElement>('.orbit-status-item[data-status-id="sync.status-item"]')!.innerText.includes(words), say("等你决定", "to decide"));
  assert.equal((await call("sync.status", {})).conflicts, 0);
  assert.equal(await readFile(join(session.vault, "table.csv"), "utf8"), "a,b\n1,4\n");

  await rm(server, { recursive: true });
  await hand.press("sync now", say("立即同步", "Sync now"));
  await pageSays(say("恢复联网后会自动继续", "goes on by itself once you are connected"));
  await writeFile(join(session.vault, "table.csv"), "a,b\n1,5\n");
  await barSays(say("离线，", "Offline, "));
  await pageSays(say("正等着发出", "waiting to be sent"));
  await pictures("away");
}
async function deletions() {
  await call("config.update", { set: { "guard.deletion-limit": 1 }, for: "team" });
  await open();
  await hand.press("switch Git on", say("用 Git 同步这个仓库", "Sync this vault through Git"));
  await barSays(say("已同步", "Synced"));
  const both = ["names.csv", "table.csv"];
  await Promise.all(both.map(name => rm(join(session.vault, name))));
  await hand.press("sync now", say("立即同步", "Sync now"));
  await pageSays(say("这台设备上删除了 2 个文件", "2 files deleted here"));
  await barSays(say("1 项等你决定", "1 for you to decide"));
  assert.equal(await hand.run(words => document.querySelector<HTMLElement>(".orbit-page")!.innerText.split(words).length - 1, "names.csv"), 0, "what is decided together isn't listed a second time");
  await pictures("deletions");
  await hand.press("restore", say("恢复文件", "Restore the files"));
  await hand.until("the question is settled", words => !document.querySelector<HTMLElement>(".orbit-page")!.innerText.includes(words), say("这台设备上删除了 2 个文件", "2 files deleted here"));
  for (const end = Date.now() + 5_000; both.some(name => !existsSync(join(session.vault, name))); await new Promise(done => setTimeout(done, 100))) assert.ok(Date.now() < end, "the files came back");
  const there = (await git(server, "ls-tree", "--name-only", "main")).split("\n");
  assert.ok(both.every(name => there.includes(name)), "nobody else lost them");
}
async function own() {
  await open();
  await hand.press("switch Git on", say("用 Git 同步这个仓库", "Sync this vault through Git"));
  await barSays(say("已同步", "Synced"));
  const diary = join(session.vault, "Private", "Diary.md");
  await mkdir(join(session.vault, "Private"));
  await writeFile(diary, "mine\n");
  await git(session.vault, "add", "-f", "Private/Diary.md");
  await git(session.vault, "commit", "-qm", "by hand");
  const head = await git(session.vault, "rev-parse", "HEAD");
  await hand.press("sync now", say("立即同步", "Sync now"));
  await pageSays(say("此分支有无法共享的本地提交", "This branch has commits of its own that can't be shared"));
  await barSays(say("1 项等你决定", "1 for you to decide"));
  await pictures("own");
  await hand.press("keep them here", say("保留我的分支", "Keep my branch"));
  await pageSays(say("这个分支保留着你自己的提交", "This branch keeps your own commits"));
  await hand.until("nothing waits for a person", words => !document.querySelector<HTMLElement>('.orbit-status-item[data-status-id="sync.status-item"]')!.innerText.includes(words), say("等你决定", "to decide"));
  assert.equal(await git(session.vault, "rev-parse", "HEAD"), head, "keeping them changes nothing");
  await hand.press("follow again", say("重新跟随", "Follow again"));
  for (const end = Date.now() + 8_000; await git(session.vault, "rev-parse", "HEAD") === head; await new Promise(done => setTimeout(done, 100))) assert.ok(Date.now() < end, "the branch follows the shared version again");
  assert.match(await git(session.vault, "branch", "--list", "orbit-kept-*", "--contains", head), /orbit-kept-/, "the commits lie on a branch of their own");
  assert.equal(await readFile(diary, "utf8"), "mine\n", "no file changes");
}
async function pictures(name: string) {
  for (const dark of [false, true]) {
    await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
    for (const width of [1100, 360]) {
      await size(width);
      await hand.run(() => new Promise<void>(done => setTimeout(() => requestAnimationFrame(() => done()), 250)));
      const wide = await hand.run(() => {
        const page = document.querySelector<HTMLElement>(".orbit-page")!, edge = page.getBoundingClientRect().right;
        return [...page.querySelectorAll<HTMLElement>("button, p, [role=row]")].filter(el => el.getBoundingClientRect().right > edge + 1).map(el => el.className + ": " + el.innerText.slice(0, 40));
      });
      wrong.push(...wide.map(one => name + " " + width + " " + one));
      await hand.picture(name + (dark ? "-dark-" : "-light-") + width);
    }
  }
  await size(1100);
}
const open = async () => {
  await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); app.commands.executeCommandById("orbit:sync.open"); });
  await hand.until("the page", () => !!document.querySelector(".orbit-page"));
};

try {
  if (part !== "alone") await repository();
  await session.launch({ enableOrbit: true });
  if (zh) { await hand.run(() => { localStorage.setItem("language", "zh"); }); await session.relaunch(); }
  await pastFirstPage(hand);
  await { alone, shared, deletions, own }[part as "alone"]();
  assert.deepEqual(wrong, []);
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  console.log(language + " " + part + ": passed");
} catch (error) {
  console.log(JSON.stringify(await call("sync.status", {}).catch(String)), await bar().catch(String));
  await hand.picture("failed");
  throw error;
} finally {
  const clean = await session.close();
  await rm(tmp, { recursive: true, force: true });
  assert.ok(clean.allPidsGone && clean.dirGone && clean.allPortsClosed);
}
