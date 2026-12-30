import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Answer } from "../../../src/contracts/metrics.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import { startOrbitTeam, type GuardCall } from "../../kit/two-host/team-guard.ts";

const draft = "Notes/Draft.md", journal = "Private/Journal.md", history = "Notes/History.md";
const session = await openOrbitApp({
  name: "metrics-writing",
  seedFiles: { "Collaboration/team/marker.json": "{}", [draft]: "", [journal]: "", [history]: "Harbour fees\n" },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));
const run = promisify(execFile);
const git = (...args: string[]) => run("git", args, {
  cwd: session.vault, timeout: 15_000,
  env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" },
});
const call = <T>(id: string, input: object) => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out as T;
}, id, input);
const read = (who: "me" | "everyone") => call<Answer>("metrics.list", {
  who, days: 7, metrics: ["metrics.words", "metrics.commits"], also: ["days"],
});
const totals = async (who: "me" | "everyone") => (await read(who)).figures.map(figure => figure.value);

async function write(path: string, text: string, expected: number) {
  await hand.run(async path => {
    const { vault, workspace } = (window as any).app;
    const leaf = workspace.getLeaf(false);
    await leaf.openFile(vault.getFileByPath(path), { state: { mode: "source", source: true } });
    leaf.view.editor.focus();
  }, path);
  await hand.type(text);
  await hand.until("saved and counted " + path, async (path, text, expected) => {
    const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
    if ((await app.vault.adapter.read(path)).trim() !== text) return false;
    const { out } = await orbit.me.call(orbit.named("metrics.list"), { who: "me", days: 7, metrics: ["metrics.words"] });
    return out.figures[0].value === expected;
  }, path, text, expected);
}

try {
  await git("init", "-q", "-b", "main");
  await git("config", "core.autocrlf", "false");
  await git("config", "user.name", "Ann");
  await git("config", "user.email", "ann@example.invalid");
  await git("add", "--", history);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(12, 0, 0, 0);
  await git("commit", "--date=" + yesterday.toISOString(), "-qm", "Record the harbour fees");
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  assert.equal(await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind), "team");
  await call("config.update", { for: "device", set: { "sync.git": true } });
  await session.relaunch({ enableOrbit: true });
  await hand.until("Orbit running after relaunch", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await pastFirstPage(hand);
  const teamCall: GuardCall = (operation, input = {}, press = false) => hand.run(async (operation: string, input: Record<string, unknown>, withPress: boolean) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    try {
      const res = await orbit.me.call(orbit.named(operation), input, withPress ? { press: orbit.press() } : {});
      return { ok: true, value: JSON.parse(JSON.stringify(res?.out ?? null)) };
    } catch (error: any) {
      return { ok: false, code: error?.code, error: error?.says?.en ? (error.code ?? "refused") + ": " + error.says.en : String(error?.message ?? error) };
    }
  }, operation, input, press);
  const founded = await startOrbitTeam(teamCall, { folder: "Private", canFound: true });
  assert.ok(founded.configured, JSON.stringify(founded));
  await call("config.update", { for: "device", set: { "sync.git": false } });
  await hand.until("shared privacy lookup ready", () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const gp = orbit.part("guard").of.points.find((p: any) => p.id === "guard.transfer");
    let code: any;
    const stop = orbit.me.items(gp, (items: any[]) => { code = code ?? items[0]?.code; });
    stop();
    return code?.privacy?.("Notes/Draft.md") === "shared";
  });
  await hand.until("the existing notes form a baseline", async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("metrics.list"), { who: "me", metrics: ["metrics.vault-notes"], also: ["now"] });
    return out.now?.[0]?.n >= 3;
  });
  await write(draft, "Three boats arrived", 3);
  await write(journal, "My own quiet afternoon", 7);
  assert.deepEqual(await totals("everyone"), [3, 0]);
  console.log("✔ the writer sees seven words and the team sees only the three shared words");

  const counted = await call<{ commits: number; from: Answer["from"] | null }>("metrics.run-count", {});
  assert.equal(counted.commits, 1);
  assert.ok(counted.from);
  assert.deepEqual(await totals("me"), [9, 1]);
  const team = await read("everyone");
  assert.deepEqual(team.figures.map(figure => figure.value), [5, 1]);
  assert.equal(team.coverage.history, "read");
  assert.equal(team.figures[0]!.days![team.days!.indexOf(counted.from)], 2);
  assert.equal((await call<{ commits: number }>("metrics.run-count", {})).commits, 0);
  assert.deepEqual(await totals("everyone"), [5, 1]);
  console.log("✔ Git adds two earlier words and one commit, only once");

  await call("metrics.open", { who: "everyone", days: 7 });
  const details = '.orbit-page button[data-fold="details"]';
  const headline = (words: string) => document.querySelector(".orbit-page .orbit-metric-value")?.firstChild?.textContent?.trim() === words;
  await hand.until("the team's writing total", headline, "5");
  await hand.reach("show daily details", selector => document.querySelector(selector), details);
  const row = `.orbit-disclosure-body [data-id="${counted.from}"]`;
  await hand.until("the daily row shows the shared words", selector => {
    const day = document.querySelector<HTMLElement>(selector);
    if (!day) return false;
    const cell = day.querySelectorAll('[role="gridcell"]')[1];
    return cell ? cell.textContent?.trim() === "2" : /(?:Written|写入)\s*2\b/.test(day.innerText);
  }, row);
  await hand.reach("choose yesterday", selector => document.querySelector(selector), row);
  await hand.until("the day filter", () => document.querySelector(".orbit-page-counts .orbit-filter-chip"));
  await hand.until("only yesterday's words", headline, "2");
  await hand.picture("daily-writing");
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  console.log("✔ selecting the day shows the shared daily count");
} finally {
  const clean = await session.close();
  assert.ok(clean.dirGone && clean.allPidsGone && clean.allPortsClosed);
}
