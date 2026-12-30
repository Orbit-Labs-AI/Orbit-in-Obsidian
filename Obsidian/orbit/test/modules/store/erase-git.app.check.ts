// Erasing a task for good with Git on, in the real Obsidian: node test/modules/store/erase-git.app.check.ts [git-on] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";
import { call, closeOrbitLayers, findButton, foundBytes, git, indexedDbHoldings, makeHand, needles, ready, skipState, snapshotFiles, still, waitFor } from "../../e2e/walk-kit.ts";

export const appParts = ["git-on"] as const;
const { shots } = appCheckArgs(appParts);
const GIT_PHRASE = "GITZEBRA-5522-UNIQUE";
const COMMENT_PHRASE = "Git 里的凭证-7741。";
const TITLE = "Git 任务";
const phrases = [...needles(GIT_PHRASE, "phrase"), ...needles(COMMENT_PHRASE, "comment")];

const session = await openOrbitApp({ name: "erase-git", deadlineMs: 240_000, seedFiles: { "Notes/Keep.md": "# Keep\n" } });
const appTmp = await mkdtemp(join(process.env["ORBIT_E2E_TMP"] ?? tmpdir(), "erase-git-remote-"));
const server = join(appTmp, "remote.git");
await git(appTmp, "init", "-q", "--bare", "-b", "main", server);
await git(session.vault, "init", "-q", "-b", "main");
for (const [key, value] of [["user.name", "Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"]]) await git(session.vault, "config", key!, value!);
await git(session.vault, "add", "--", "Notes/Keep.md");
await git(session.vault, "commit", "-qm", "seed");
await git(session.vault, "remote", "add", "origin", server);
await git(session.vault, "fetch", "-q", "origin");
await git(session.vault, "push", "-q", "-u", "origin", "main");

const hand = makeHand(session, shots, "erase-git-", 12_000);
const settle = () => still(hand);
const closeDialogs = async () => {
  await closeOrbitLayers(hand);
  await hand.until("dialogs closed", () => !document.querySelector(".orbit-dialog, .orbit-menu, .orbit-popover, [role=menu], [role=alertdialog]"));
};
const board = async () => {
  await closeDialogs();
  await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); app.commands.executeCommandById("orbit:board.open"); });
  await hand.until("the board", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-page"));
};
const detail = async (item: string) => {
  await closeDialogs();
  await hand.run(async (item: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("detail.open"), { item }); }, item);
  await hand.until("the item dialog", () => !!document.querySelector(".orbit-dialog"));
};
const openErase = async () => {
  await hand.reach("all actions in detail dialog", findButton, ".orbit-dialog", "全部操作");
  await hand.until("the menu carries erase", () => [...document.querySelectorAll<HTMLElement>('.orbit-menu-line[data-line="store.erase-menu"]')].some(one => one.getClientRects().length > 0 && !one.closest("[inert]")));
  const menu = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]")).map(one => ({ id: one.dataset.line ?? "", words: one.innerText.trim(), danger: one.hasAttribute("data-danger") })));
  const erase = menu.findIndex(one => one.words === "彻底抹除…"), del = menu.findIndex(one => one.words === "删除");
  assert.ok(erase >= 0, "erase entry present: " + JSON.stringify(menu));
  assert.equal(del, erase + 1, "erase stands just before Delete: " + JSON.stringify(menu));
  assert.equal(erase, menu.length - 2, "erase and Delete close the menu");
  assert.ok(menu[erase]!.danger && menu[del]!.danger, "both in danger group");
  return menu;
};
const eraseDialog = async (title: string, expected: readonly string[]) => {
  await hand.until("the erase dialog", () => [...document.querySelectorAll<HTMLElement>('[role="alertdialog"]')].some(one => one.getClientRects().length > 0));
  const text = await hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="alertdialog"]')].filter(one => one.getClientRects().length > 0).map(one => one.innerText.replace(/\s+/g, " ").trim()).join("\n"));
  for (const one of [...expected, title, "取消", "彻底抹除"]) assert.ok(text.includes(one), "dialog missing " + one + ": " + text);
  return text;
};
const searchShows = async (phrase: string, title: string, present: boolean) => {
  await closeDialogs();
  const answer = await call(hand, "search.find", { words: phrase, meaning: false });
  assert.equal(answer.found.length > 0, present, "search.find " + (present ? "finds" : "returns nothing for") + " the phrase: " + JSON.stringify(answer.found).slice(0, 200));
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:search.open"); });
  await hand.until("search input", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-search .orbit-page-find input"));
  await hand.reach("search input", () => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-search .orbit-page-find input"));
  await hand.until("the search input holds focus", () => Boolean(document.activeElement?.matches(".workspace-leaf.mod-active .orbit-search .orbit-page-find input")));
  await hand.type(phrase);
  await hand.until("search results settle", (title: string) => {
    const root = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-search");
    if (!root) return false;
    return root.querySelector(".orbit-list-line, .orbit-empty-state") !== null || (root.textContent ?? "").includes(title);
  }, title);
  const text = await hand.run(() => document.querySelector(".workspace-leaf.mod-active .orbit-search")?.textContent ?? "");
  assert.equal(text.includes(title), present, "search page " + (present ? "shows" : "shows nothing for") + " the task: " + text.slice(0, 300));
};

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  await ready(hand, "orbit:board.open");
  await pastFirstPage(hand);
  await hand.run(() => localStorage.setItem("language", "zh"));
  await session.relaunch({ enableOrbit: false });
  await ready(hand, "orbit:board.open", "orbit:sync.open");
  await settle();
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:sync.open"); });
  await hand.until("the sync page", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-page"));
  if (await hand.run(() => Boolean([...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active button")].find(one => one.getClientRects().length > 0 && one.innerText.trim() === "用 Git 同步这个仓库")))) {
    await hand.press("switch Git on", "用 Git 同步这个仓库");
  }
  const syncUntil = async (what: string, test: () => Promise<boolean>) => {
    await waitFor(what, async () => { await call(hand, "sync.now", {}).catch(() => null); await settle(); return await test(); }, 35_000);
  };
  const { tasks: [target] } = await call(hand, "task.create", { title: TITLE, description: "核对编号 " + GIT_PHRASE + " 的账目", due: "2026-12-30" }, true);
  await call(hand, "comment.create", { on: { item: target }, text: COMMENT_PHRASE }, true);
  await syncUntil("task and comment words reach the remote", async () => await git(server, "grep", "-F", GIT_PHRASE, "main", "--").then(t => t.length > 0, () => false) && await git(server, "grep", "-F", COMMENT_PHRASE, "main", "--").then(t => t.length > 0, () => false));

  await searchShows(GIT_PHRASE, TITLE, true);
  const idbWords = [GIT_PHRASE, COMMENT_PHRASE, TITLE];
  console.log("IndexedDB before erasing: " + JSON.stringify(await indexedDbHoldings(hand, idbWords)));
  await board();
  await detail(target);
  await openErase();
  await hand.press("erase", "彻底抹除…");
  await eraseDialog(TITLE, ["与“删除”不同", "移到回收站", "Orbit 无法清除已进入 Git 历史或 GitHub 中的旧副本。"]);
  await hand.picture("git-on-dialog");
  const before = await snapshotFiles(session.vault, skipState);
  await hand.press("cancel", "取消");
  await hand.until("dialog closed", () => !document.querySelector('[role="alertdialog"]'));
  assert.deepEqual(await snapshotFiles(session.vault, skipState), before, "Cancel wrote nothing with Git on");

  await detail(target);
  await openErase();
  await hand.press("erase", "彻底抹除…");
  await eraseDialog(TITLE, ["彻底抹除"]);
  await hand.press("erase for good", "彻底抹除");
  await waitFor("the task is gone from the list", async () => (await call(hand, "task.list", { search: GIT_PHRASE })).tasks.length === 0, 15_000);
  await settle();
  await syncUntil("the remote main tree loses the phrase and the comment", async () => (await git(server, "grep", "-F", GIT_PHRASE, "main", "--").catch(() => "")) === "" && (await git(server, "grep", "-F", COMMENT_PHRASE, "main", "--").catch(() => "")) === "");

  assert.deepEqual(await foundBytes([session.vault], skipState, phrases), [], "working files and Orbit store no longer hold the phrase or its comment");
  const idbAfter = await indexedDbHoldings(hand, idbWords);
  assert.deepEqual(idbAfter.filter(hit => /^orbit[:\-]/.test(hit.database)), [], "Orbit IndexedDB holds no live record with the erased words: " + JSON.stringify(idbAfter));
  assert.equal(await git(server, "grep", "-F", GIT_PHRASE, "main", "--").catch(() => ""), "", "remote current tree no longer holds the phrase");
  assert.equal(await git(server, "grep", "-F", COMMENT_PHRASE, "main", "--").catch(() => ""), "", "remote current tree no longer holds the comment");
  const history = await git(server, "log", "--all", "-S", GIT_PHRASE, "--oneline");
  assert.ok(history.length > 0, "Git history still holds it, exactly as the dialog warned");

  await searchShows(GIT_PHRASE, TITLE, false);
  await session.relaunch({ enableOrbit: false });
  await ready(hand, "orbit:board.open");
  await settle();
  await board();
  const text = await hand.run(() => (document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content") ?? document.body).innerText);
  assert.ok(!text.includes(TITLE), "still gone after restart");
  assert.deepEqual((await indexedDbHoldings(hand, idbWords)).filter(hit => /^orbit[:\-]/.test(hit.database)), [], "Orbit IndexedDB still holds no live record with the erased words after restart");
  await hand.picture("git-on-after-restart");
  console.log("PASS erase-git: search sees the task before and not after; working files and remote main cleaned; Git history kept the old copy (as warned); cancel wrote nothing");
} catch (error) {
  failed = 1;
  console.log("FAIL " + ((error as Error)?.stack ?? error));
  await hand.failure("erase-git", error).catch(() => {});
} finally {
  await closeOrbitLayers(hand).catch(() => {});
  await session.close().catch(() => {});
  await rm(appTmp, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
