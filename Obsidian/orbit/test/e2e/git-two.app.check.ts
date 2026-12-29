import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { openOrbitApp, type OrbitAppSession } from "./app.ts";
import { pastFirstPage } from "./hand.ts";

const run = promisify(execFile), began = Date.now();
const env = { PATH: process.env.PATH, HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env, timeout: 15_000 })).stdout.trim();
const said = (words: string) => console.log(`${((Date.now() - began) / 1000).toFixed(1)} s  ${words}`);

const call = (app: OrbitAppSession, operation: string, input: object): Promise<any> => app.host.eval(async (operation: string, input: object) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return JSON.parse(JSON.stringify((await orbit.me.call(orbit.named(operation), input)).out ?? null));
}, operation, input);

async function reads(app: OrbitAppSession, thread: string, comment: string, words: string): Promise<void> {
  const file = (await git(server, "grep", "-l", "-F", words, "main", "--", "Orbit/log")).slice(5);
  assert.ok(file.startsWith("Orbit/log/"));
  await until(app.name + " confirms the received record", async () => (await call(app, "sync.status", { file })).file.at === "elsewhere");
  said(app.name + " has the same record as the server");
  await app.host.cdp!.send("Page.bringToFront");
  await until(app.name + " reads " + words, async () => {
    if (!(await call(app, "comment.open", { thread, comment }).catch(() => null))) return false;
    return app.host.eval((words: string) => document.body.innerText.includes(words), words);
  });
  const picture = await app.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  if (process.env.ORBIT_E2E_SHOTS) await writeFile(join(process.env.ORBIT_E2E_SHOTS, app.name + ".png"), picture.data, "base64");
}

async function until<T>(what: string, look: () => Promise<T | false | undefined>): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error("never: " + what + "; " + JSON.stringify(await Promise.all(apps.map(app => call(app, "sync.status", {})))));
}

const tmp = await mkdtemp(join(process.env.ORBIT_E2E_TMP ?? tmpdir(), "orbit-two-")), server = join(tmp, "server.git"), seed = join(tmp, "seed");
const apps: OrbitAppSession[] = [];
try {
  await git(tmp, "init", "-q", "--bare", "-b", "main", server);
  await mkdir(seed);
  await git(seed, "init", "-q", "-b", "main");
  await writeFile(join(seed, "Plan.md"), "# Plan\n\nWe go on Friday.\n");
  await git(seed, "add", "-A");
  await git(seed, "-c", "user.name=Seed", "-c", "user.email=seed@example.invalid", "commit", "-qm", "first");
  await git(seed, "push", "-q", server, "main");
  const [ann, ben] = await Promise.all(["Ann", "Ben"].map(async name => {
    const app = await openOrbitApp({ name: "two-" + name, tmp, deadlineMs: 110_000 });
    apps.push(app);
    await git(app.vault, "init", "-q", "-b", "main");
    for (const [key, value] of [["user.name", name], ["user.email", name.toLowerCase() + "@example.invalid"], ["commit.gpgSign", "false"], ["core.hooksPath", ".git/hooks"], ["remote.origin.url", server], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]]) await git(app.vault, "config", key!, value!);
    await git(app.vault, "fetch", "-q", "origin");
    await git(app.vault, "checkout", "-q", "-B", "main", "--track", "origin/main");
    await app.launch({ enableOrbit: true });
    await pastFirstPage(app).catch(error => { throw new Error(name + " doesn't stand: " + app.host.consoleErrors.join("\n").slice(0, 1_500), { cause: error }); });
    return app;
  })) as [OrbitAppSession, OrbitAppSession];
  said("two isolated Obsidians stand");
  assert.equal((await call(ann, "sync.status", {})).phase, "not-set-up");
  for (const app of [ann, ben]) {
    const guard = await call(app, "guard.status", {});
    if (guard.setup) await call(app, guard.setup.operation, guard.setup.input);
    assert.equal((await call(app, "guard.status", {})).setup, null);
  }
  await Promise.all([ann, ben].map(app => call(app, "config.update", { set: { "sync.git": true }, for: "device" })));
  for (const app of [ann, ben]) said("switched on: " + JSON.stringify(await until("settled", async () => {
    const now = await call(app, "sync.now", {});
    return now.phase === "settled" && now;
  })));
  const { file: item } = await call(ann, "document.ensure-key", { path: "Plan.md" });
  const { thread, comment } = await call(ann, "comment.create", { on: { item }, text: "Friday or Saturday?" });
  const place = await until("the act has arrived", async () => {
    const log = await readdir(join(ann.vault, "Orbit/log"), { recursive: true });
    const states = await Promise.all(log.filter(name => name.endsWith(".jsonl")).map(name => call(ann, "sync.status", { file: "Orbit/log/" + name.replaceAll("\\", "/") })));
    return states.length && states.every(({ file }) => file?.at === "elsewhere") && states.length;
  });
  said(place + " record files are elsewhere, without a command");
  await call(ben, "sync.now", {});
  await reads(ben, thread, comment, "Friday or Saturday?");
  said("Ben reads what Ann wrote");
  const reply = await call(ben, "comment.reply", { thread, text: "Saturday it is." });
  await until("the answer has left", async () => (await call(ben, "sync.now", {})).phase === "settled");
  await call(ann, "sync.now", {});
  await reads(ann, thread, reply.comment, "Saturday it is.");
  said("Ann reads the answer");
  await writeFile(join(ann.vault, "Page.md"), "from Ann\n");
  await until("the page is elsewhere", async () => (await call(ann, "sync.status", { file: "Page.md" }).catch(() => null))?.file?.at === "elsewhere");
  await call(ben, "sync.now", {});
  const waits = await call(ben, "sync.status", { file: "Page.md" });
  assert.equal(waits.file.at, "held-back");
  said("a page goes out by itself; at Ben's it waits: " + waits.file.says.en);
  assert.equal((await git(server, "ls-tree", "-r", "--name-only", "main")).split("\n").some(name => name.startsWith(".obsidian") || name.includes("private")), false);
  for (const app of [ann, ben]) assert.deepEqual(app.host.consoleErrors.filter((one: string) => /orbit/i.test(one)), []);
  said("done");
} finally {
  const ends = await Promise.allSettled(apps.map(app => app.close()));
  for (const end of ends) if (end.status === "rejected") console.error(end.reason);
  await rm(tmp, { recursive: true, force: true });
}
