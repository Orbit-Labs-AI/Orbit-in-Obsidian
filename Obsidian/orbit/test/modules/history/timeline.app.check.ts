import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

const run = promisify(execFile);
const shots = process.env["ORBIT_GATE_OUT"];
const path = "Projects/Plan.md";
const env = { PATH: process.env.PATH, HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const app = await openOrbitApp({ name: "history-timeline", deadlineMs: 155_000, seedFiles: { [path]: "# Plan\n\nAlpha line.\nBeta line.\nGamma line.\n" } });
const hand = new Hand((method, params) => app.host.cdp!.send(method, params), shots && join(shots, "history-"), 30_000);
const git = async (args: string[], at?: string) => (await run("git", args, { cwd: app.vault, env: at ? { ...env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : env, timeout: 15_000 })).stdout.trim();

try {
  await git(["init", "-q", "-b", "main"]);
  for (const [key, value] of [["user.name", "Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"]]) await git(["config", key!, value!]);
  const drafts = ["# Plan\n\nAlpha line.\n", "# Plan\n\nAlpha line.\nBeta line.\n", "# Plan\n\nAlpha line.\nBeta line.\nGamma line.\n"];
  const tips: string[] = [];
  for (const [index, text] of drafts.entries()) {
    await writeFile(join(app.vault, path), text);
    await git(["add", path]);
    await git(["commit", "-qm", "draft " + (index + 1)], `2026-12-29T${String(index + 9).padStart(2, "0")}:00:00 +0000`);
    tips.push(await git(["rev-parse", "HEAD"]));
  }
  const first = tips[0]!, second = tips[1]!;

  await app.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await app.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 800, deviceScaleFactor: 1, mobile: false });
  await hand.run(asked => {
    const { app } = window as any;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    void app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(asked));
  }, path);
  await hand.until("the note is open", asked => (window as any).app.workspace.getActiveFile()?.path === asked, path);
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:history.open"));
  await hand.until("the timeline lists the first two versions", (one, two) => {
    const page = document.querySelector<HTMLElement>(".orbit-page");
    return !!page && !!page.querySelector('[data-id="git:' + one + '"]') && !!page.querySelector('[data-id="git:' + two + '"]');
  }, first, second);
  await hand.picture("timeline");

  const compare = async (version: string, added: string) => {
    await hand.reach("open Git version " + version, id => document.querySelector('.orbit-page [data-id="git:' + id + '"]'), version);
    await hand.until("the comparison shows " + added, line => [...document.querySelectorAll<HTMLElement>('.orbit-page [data-id^="edit:"]')]
      .some(row => row.innerText.includes(line)), added);
  };
  await compare(first, "Alpha line.");
  await hand.until("the restore control is offered", () => [...document.querySelectorAll<HTMLElement>(".orbit-page button, .orbit-page [role=button]")]
    .some(one => one.innerText.trim() === "Restore this version"));
  await hand.picture("diff-and-restore");
  await hand.reach("Back to the timeline", () => [...document.querySelectorAll<HTMLElement>(".orbit-page button, .orbit-page [role=button]")]
    .find(one => one.innerText.trim() === "Back"));
  await compare(second, "Beta line.");
  assert.deepEqual(app.host.consoleErrors.slice(0, 3), []);
  console.log("history.note-timeline: compare the first Git version, see Restore, go back and compare the second version.");
} catch (error) {
  if (app.host.cdp) await hand.picture("failure");
  throw error;
} finally {
  const clean = await app.close();
  assert.ok(clean.dirGone && clean.allPidsGone);
}
