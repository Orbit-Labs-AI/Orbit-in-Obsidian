// An edit that arrived in a shared folder without the right is held with both answers: node test/modules/sync/incoming-rights.app.check.ts [held] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";
import { attempt, call, git, makeHand, ready, sleep, still, waitFor } from "../../e2e/walk-kit.ts";

export const appParts = ["held"] as const;
const { shots } = appCheckArgs(appParts);

const ORIGINAL = "Original budget kept safe by maintainer.\n";
const M1 = "Member unauthorized change one.\n";
const M2 = "Member unauthorized change two.\n";
const OPEN_BEFORE = "Welcome page v1.\n";
const OPEN_AFTER = "Welcome page edited openly by member.\n";

const appTmp = await mkdtemp(join(process.env["ORBIT_E2E_TMP"] ?? tmpdir(), "incoming-rights-"));
const server = join(appTmp, "server.git"), cloneDir = join(appTmp, "member-clone");
await mkdir(appTmp, { recursive: true });

const session = await openOrbitApp({
  name: "incoming-maintainer", deadlineMs: 300_000,
  seedFiles: {
    "Orbit-Ob/team.json": '{"schema":1}\n',
    "Finance/Budget.md": ORIGINAL,
    "Open/Welcome.md": OPEN_BEFORE,
  },
});
await git(appTmp, "init", "-q", "--bare", "-b", "main", server);
await git(session.vault, "init", "-q", "-b", "main");
for (const [key, value] of [["user.name", "Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"]]) await git(session.vault, "config", key!, value!);
await git(session.vault, "add", "--", "Orbit-Ob/team.json", "Finance/Budget.md", "Open/Welcome.md");
await git(session.vault, "commit", "-qm", "seed");
await git(session.vault, "remote", "add", "origin", server);
await git(session.vault, "push", "-q", "-u", "origin", "main");

const hand = makeHand(session, shots, "incoming-rights-", 12_000);
const settle = () => still(hand);
const ask = (name: string, input: unknown, press = true) => call(hand, name, input, press);
let lastSyncNow: any = null, lastTeamStatus: any = null, relaunchDoneAt = 0;
const diagnose = async (label: string, pushAt = 0) => {
  const disk = await readFile(join(session.vault, "Finance/Budget.md"), "utf8").catch(error => "ERR: " + String(error));
  const serverMain = await git(server, "show", "main:Finance/Budget.md").catch(error => "ERR: " + String(error));
  const localHead = await git(session.vault, "rev-parse", "HEAD").catch(() => "ERR");
  const localLog = await git(session.vault, "log", "-3", "--format=%h %ci %s", "HEAD").catch(() => "ERR");
  const serverHead = await git(server, "rev-parse", "main").catch(() => "ERR");
  const serverLog = await git(server, "log", "-3", "--format=%h %ci %s", "main").catch(() => "ERR");
  const trackingHead = await git(session.vault, "rev-parse", "refs/remotes/origin/main").catch(() => "ERR");
  const trackingLog = await git(session.vault, "log", "-3", "--format=%h %ci %s", "refs/remotes/origin/main").catch(() => "ERR");
  const freshSync = await attempt(hand, "sync.now", {});
  const freshTeam = await attempt(hand, "guard.team-status", {}, false);
  console.log("INCOMING_DIAG " + JSON.stringify({
    label, disk, serverMain, localHead, localLog, trackingHead, trackingLog, serverHead, serverLog,
    lastSyncNow, freshSync, lastTeamStatus, freshTeam,
    restartDoneToPushMs: pushAt && relaunchDoneAt ? pushAt - relaunchDoneAt : null, sincePushMs: pushAt ? Date.now() - pushAt : null,
  }));
};
const activeText = () => hand.run(() => (document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content") ?? document.querySelector<HTMLElement>(".workspace-leaf.mod-active") ?? document.body).innerText);

async function syncNow(rounds = 16): Promise<any> {
  let now: any = null;
  for (let i = 0; i < rounds; i += 1) {
    const answer = await attempt(hand, "sync.now", {});
    now = answer.ok ? answer.out : { error: answer.message };
    await settle();
    if (now?.phase === "settled") {
      await sleep(300);
      const again = await attempt(hand, "sync.now", {});
      if (again.ok && again.out?.phase === "settled") { lastSyncNow = again.out; return again.out; }
    }
    await sleep(400);
  }
  lastSyncNow = now;
  return now;
}

const openSyncPage = async () => {
  await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); app.commands.executeCommandById("orbit:sync.open"); });
  await hand.until("sync page", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-page"));
  await sleep(400);
};
const heldRows = async () => (await ask("sync.held", { offset: 0 }, false)).files as any[];
const memberPush = async (rel: string, text: string, label: string) => {
  await git(cloneDir, "fetch", "-q", "origin");
  await git(cloneDir, "reset", "--hard", "-q", "origin/main");
  await writeFile(join(cloneDir, rel), text, "utf8");
  await git(cloneDir, "add", "--", rel);
  await git(cloneDir, "commit", "-qm", label);
  await git(cloneDir, "push", "-q", "origin", "main");
};
const pressOnRow = async (rowText: string, btnWords: string) => {
  const finder = (rowText: string, btnWords: string) => {
    const active = document.querySelector<HTMLElement>(".workspace-leaf.mod-active") ?? document.body;
    const buttons = [...active.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]") && (one.innerText.replace(/\s+/g, " ").trim() === btnWords || one.getAttribute("aria-label") === btnWords));
    for (const btn of buttons) {
      let box: HTMLElement | null = btn.parentElement;
      for (let depth = 0; box && depth < 8; depth += 1, box = box.parentElement) if (box !== active && box.innerText.includes(rowText) && box.innerText.length < 1500) return btn;
    }
    return buttons.length === 1 ? buttons[0]! : null;
  };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await openSyncPage();
    await hand.until("the row offers " + btnWords, (rowText: string, btnWords: string) => {
      const active = document.querySelector<HTMLElement>(".workspace-leaf.mod-active") ?? document.body;
      return [...active.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length > 0 && (one.innerText.replace(/\s+/g, " ").trim() === btnWords || one.getAttribute("aria-label") === btnWords));
    }, rowText, btnWords).catch(() => {});
    await hand.reach(`${rowText} ${btnWords}`, finder, rowText, btnWords).catch(() => {});
    await sleep(300);
    const stale = (await activeText()).includes("文件刚刚有变化");
    if (!stale) return;
  }
};

const steps: [string, () => Promise<void>][] = [
  ["setup signed team with maintainer and protected folder, and hold member's unauthorized edit", async () => {
    await hand.run(() => localStorage.setItem("language", "zh"));
    await session.relaunch({ enableOrbit: false });
    await ready(hand, "orbit:sync.open");
    await pastFirstPage(hand);
    await settle();
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind), "team");
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; for (const id of ["guard", "identity", "access", "document", "sync", "orbit"]) { try { await orbit.part(id).start(); } catch {} } await orbit.still(); });
    await ask("config.update", { for: "device", set: { "sync.git": true } });
    await syncNow(10);
    let teamStatus = await ask("guard.team-status", {}, false);
    lastTeamStatus = teamStatus;
    for (const end = Date.now() + 35_000; Date.now() < end && teamStatus?.canBegin !== true && teamStatus?.verified !== true; await sleep(700)) {
      await syncNow(1);
      await settle();
      teamStatus = await ask("guard.team-status", {}, false);
      lastTeamStatus = teamStatus;
    }
    console.log("team status before begin: " + JSON.stringify({ verified: teamStatus?.verified, canBegin: teamStatus?.canBegin, maintainers: teamStatus?.maintainers, diverged: teamStatus?.diverged, founders: teamStatus?.founders, person: await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.person) }));
    if (teamStatus?.verified !== true) {
      await ask("guard.begin-team", { folder: "" });
    }
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(100)) {
      if (await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.role() === "maintainer")) break;
      await settle();
    }
    assert.equal(await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.role()), "maintainer", "verified maintainer role");
    const person = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.person);

    await ask("config.update", { for: "team", set: { "guard.private-folder": "", "access.enforce-rules": true } });
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:sync.open"); });
    await hand.until("sync page", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-page"));
    const gitOn = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active button")].some(one => one.getClientRects().length && one.innerText.trim() === "用 Git 同步这个仓库"));
    if (gitOn) await hand.press("switch Git on", "用 Git 同步这个仓库");
    else await ask("config.update", { for: "device", set: { "sync.git": true } });
    await syncNow(20);

    let ruleSet = false, lastRuleError = "";
    for (const end = Date.now() + 40_000; Date.now() < end; await sleep(700)) {
      await ask("document.ensure-key", { path: "Finance/Budget.md" }).catch(() => null);
      try { await ask("access.update", { path: "Finance", owners: { add: [person] }, edits: "owners" }); ruleSet = true; break; }
      catch (error) { lastRuleError = String(error); await syncNow(1); }
    }
    assert.ok(ruleSet, "access.update succeeded once guard ignore lookup warmed: " + lastRuleError);
    await syncNow(20);
    assert.equal(await git(server, "show", "main:Finance/Budget.md"), ORIGINAL.trim(), "remote starts with maintainer's original");

    await git(appTmp, "clone", "-q", server, cloneDir);
    for (const [key, value] of [["user.name", "Bob"], ["user.email", "2+bob@users.noreply.github.com"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"]]) await git(cloneDir, "config", key!, value!);

    await memberPush("Finance/Budget.md", M1, "bob changes budget");
    await openSyncPage();
    const syncButton = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active button")].some(one => one.getClientRects().length && one.innerText.trim() === "立即同步"));
    if (syncButton) await hand.press("sync now", "立即同步");
    let held: any[] = [];
    for (const end = Date.now() + 25_000; Date.now() < end; await sleep(500)) {
      await syncNow(2);
      held = await heldRows();
      if (held.some(row => row.path === "Finance/Budget.md")) break;
    }
    const row = held.find(item => item.path === "Finance/Budget.md");
    assert.ok(row, "Sync held the unauthorized change: " + JSON.stringify(held));
    assert.equal(await readFile(join(session.vault, "Finance/Budget.md"), "utf8"), ORIGINAL, "maintainer's disk text unchanged");
    assert.ok(row.actions.includes("send") && row.actions.includes("take"), "maintainer can take back or keep: " + JSON.stringify(row));
    console.log("held row info: " + JSON.stringify(row.incoming) + " says: " + JSON.stringify(row.says));

    const shown = () => hand.run(() => [document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "", document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content")?.innerText ?? ""].join("\n"));
    let compared = false;
    for (let attempt = 0; attempt < 3 && !compared; attempt += 1) {
      await pressOnRow("Finance/Budget.md", "对比");
      for (const end = Date.now() + 4_000; Date.now() < end; await sleep(200)) {
        const t = await shown();
        if (t.includes("Member unauthorized change one") && t.includes("Original budget kept safe")) { compared = true; break; }
      }
    }
    const pageText = await shown();
    assert.ok(pageText.includes("Member unauthorized change one") && pageText.includes("Original budget kept safe"), "comparison shows both versions in words: " + pageText.slice(0, 500));
    assert.ok(pageText.includes("未知作者") || pageText.includes("Unknown author"), "author shown as unknown rather than guessed from email: " + pageText.slice(0, 500));
    assert.ok(pageText.includes("退回修改") && pageText.includes("采用到达版本"), "two answers offered in Chinese");
    await hand.picture("01-held-compare");
  }],

  ["Take it back restores remote text and survives restart", async () => {
    let gone = false;
    for (let attempt = 0; attempt < 3 && !gone; attempt += 1) {
      await pressOnRow("Finance/Budget.md", "退回修改");
      for (const end = Date.now() + 12_000; Date.now() < end; await sleep(500)) {
        await syncNow(3);
        const remoteText = await git(server, "show", "main:Finance/Budget.md").catch(() => "");
        const held = await heldRows();
        if (remoteText === ORIGINAL.trim() && !held.some(r => r.path === "Finance/Budget.md")) { gone = true; break; }
      }
    }
    assert.ok(gone, "after Take it back remote has her text and nothing waits");
    assert.equal(await readFile(join(session.vault, "Finance/Budget.md"), "utf8"), ORIGINAL);

    await session.relaunch({ enableOrbit: false });
    await ready(hand, "orbit:sync.open");
    relaunchDoneAt = Date.now();
    await settle();
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await openSyncPage();
    assert.deepEqual((await heldRows()).filter(r => r.path === "Finance/Budget.md"), [], "still nothing held after restart");
    assert.equal(await readFile(join(session.vault, "Finance/Budget.md"), "utf8"), ORIGINAL);
    await hand.picture("02-after-take-back-restart");
  }],

  ["Keep it adopts member's text and keeps the earlier version openable", async () => {
    const pushAt = Date.now();
    await memberPush("Finance/Budget.md", M2, "bob changes budget again");
    let held: any[] = [];
    for (const end = Date.now() + 25_000; Date.now() < end; await sleep(500)) {
      await syncNow(2);
      held = await heldRows();
      if (held.some(row => row.path === "Finance/Budget.md")) break;
    }
    const row = held.find(item => item.path === "Finance/Budget.md");
    if (!row) await diagnose("second unauthorized change held", pushAt);
    assert.ok(row, "second unauthorized change held");
    assert.equal(await readFile(join(session.vault, "Finance/Budget.md"), "utf8"), ORIGINAL, "disk unchanged before Keep it");

    await pressOnRow("Finance/Budget.md", "对比");
    await hand.picture("03-before-keep");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await pressOnRow("Finance/Budget.md", "采用到达版本");
      for (const end = Date.now() + 12_000; Date.now() < end; await sleep(300)) {
        if ((await readFile(join(session.vault, "Finance/Budget.md"), "utf8")) === M2) break;
      }
      if ((await readFile(join(session.vault, "Finance/Budget.md"), "utf8")) === M2) break;
    }
    assert.equal(await readFile(join(session.vault, "Finance/Budget.md"), "utf8"), M2, "member's text adopted on disk");
    await syncNow(12);

    const versions = await ask("guard.list-versions", {});
    const candidates = versions.versions.filter((v: { path: string }) => v.path === "Finance/Budget.md");
    let foundOld = false;
    for (const v of candidates.slice(0, 8)) {
      const shown = await ask("guard.show-version", { id: v.id });
      if (shown.text === ORIGINAL) { foundOld = true; console.log("kept version opened: " + v.id + " reason " + v.reason); break; }
    }
    assert.ok(foundOld, "the version before Keep it can still be opened: " + JSON.stringify(candidates));
    assert.deepEqual((await heldRows()).filter(r => r.path === "Finance/Budget.md"), [], "nothing waits after Keep it");
    await hand.picture("04-after-keep");
  }],

  ["an ordinary edit in an open folder by somebody with the right comes in without a question", async () => {
    await memberPush("Open/Welcome.md", OPEN_AFTER, "open folder edit");
    let arrived = false;
    for (const end = Date.now() + 25_000; Date.now() < end; await sleep(500)) {
      await syncNow(2);
      if (await readFile(join(session.vault, "Open/Welcome.md"), "utf8") === OPEN_AFTER) { arrived = true; break; }
    }
    assert.ok(arrived, "allowed edit arrived on disk without question");
    assert.deepEqual((await heldRows()).filter(r => r.path === "Open/Welcome.md"), [], "allowed edit is not held");
    await openSyncPage();
    const t = await activeText();
    assert.ok(!t.includes("Open/Welcome.md"), "Sync page asks nothing about the allowed edit");
    await hand.picture("05-allowed-edit");
  }],
];

steps.push(["an ordinary edit inside a folder explicitly open to everyone also comes in without a question", async () => {
  await ask("access.update", { path: "Finance", edits: "everyone" });
  await syncNow(12);
  const text = "Budget edited under everyone rule by member.\n";
  await memberPush("Finance/Budget.md", text, "everyone rule edit");
  let arrived = false;
  for (const end = Date.now() + 25_000; Date.now() < end; await sleep(500)) {
    await syncNow(2);
    if (await readFile(join(session.vault, "Finance/Budget.md"), "utf8") === text) { arrived = true; break; }
  }
  assert.ok(arrived, "edit under explicit everyone rule arrived without question");
  assert.deepEqual((await heldRows()).filter(r => r.path === "Finance/Budget.md"), [], "nothing held under everyone rule");
  await openSyncPage();
  assert.ok(!(await activeText()).includes("Finance/Budget.md"), "Sync page asks nothing");
  await hand.picture("06-everyone-rule-edit");
}]);

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  await ready(hand, "orbit:sync.open");
  await pastFirstPage(hand);
  for (const [name, fn] of steps) {
    const t0 = Date.now();
    try { await fn(); console.log(`PASS ${name} (${Date.now() - t0} ms)`); }
    catch (error) {
      failed += 1;
      console.log(`FAIL ${name}: ${(error as Error)?.stack ?? error}`);
      await hand.failure(name, error).catch(() => {});
      break;
    }
  }
} finally {
  await session.close().catch(() => {});
  await rm(appTmp, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
