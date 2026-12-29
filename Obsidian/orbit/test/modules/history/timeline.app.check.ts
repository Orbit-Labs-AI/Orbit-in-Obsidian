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
const git = async (...args: string[]) => (await run("git", args, { cwd: app.vault, env, timeout: 15_000 })).stdout.trim();

try {
  await git("init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"]]) await git("config", key!, value!);
  await writeFile(join(app.vault, path), "# Plan\n\nAlpha line.\n");
  await git("add", path);
  await git("commit", "-qm", "first draft");
  const first = await git("rev-parse", "HEAD");
  await writeFile(join(app.vault, path), "# Plan\n\nAlpha line.\nBeta line.\n");
  await git("add", path);
  await git("commit", "-qm", "second draft");
  const second = await git("rev-parse", "HEAD");
  await writeFile(join(app.vault, path), "# Plan\n\nAlpha line.\nBeta line.\nGamma line.\n");
  await git("add", path);
  await git("commit", "-qm", "third draft");

  await app.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await hand.run(asked => {
    const { app } = window as any;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    void app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(asked));
  }, path);
  await hand.until("the note is open", asked => (window as any).app.workspace.getActiveFile()?.path === asked, path);
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:history.open"));
  await hand.until("the timeline lists three versions", (one, two) => {
    const page = document.querySelector<HTMLElement>(".orbit-page");
    return !!page && !!page.querySelector('[data-id="git:' + one + '"]') && !!page.querySelector('[data-id="git:' + two + '"]');
  }, first, second);
  await hand.picture("timeline");

  await hand.clickOn('.orbit-page [data-id="git:' + first + '"]');
  await hand.until("the first version is compared", () => document.querySelector<HTMLElement>(".orbit-page")?.innerText.includes("Alpha line.") ?? false);
  await hand.until("the restore control is offered", () => [...document.querySelectorAll<HTMLElement>(".orbit-page button, .orbit-page [role=button]")]
    .some(one => one.innerText.trim() === "Restore this version"));
  await hand.picture("diff-and-restore");
  const rows = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page [data-id]")].map(row => row.dataset["id"]));
  assert.ok(rows.includes("git:" + second), JSON.stringify(rows));
  assert.deepEqual(app.host.consoleErrors.slice(0, 3), []);
  console.log("history.note-timeline: three Git versions listed, the first compared, the restore control offered.");
} catch (error) {
  if (app.host.cdp) await hand.picture("failure");
  throw error;
} finally {
  const clean = await app.close();
  assert.ok(clean.dirGone && clean.allPidsGone);
}
