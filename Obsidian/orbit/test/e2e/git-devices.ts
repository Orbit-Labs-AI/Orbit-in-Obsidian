import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { openOrbitApp, type OrbitAppSession } from "./app.ts";
import { pastFirstPage } from "./hand.ts";

const run = promisify(execFile);
const env = { PATH: process.env.PATH, HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
export const git = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env, timeout: 15_000 })).stdout.trim();

export const call = (app: OrbitAppSession, operation: string, input: object = {}, press = false): Promise<any> => app.host.eval(async (operation: string, input: object, press: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return JSON.parse(JSON.stringify((await orbit.me.call(orbit.named(operation), input, press ? { press: orbit.press() } : {})).out ?? null));
}, operation, input, press);

export async function write(app: OrbitAppSession, path: string, text: string | null) {
  await app.host.eval(async (path: string, text: string | null) => {
    const { vault } = (window as any).app, file = vault.getFileByPath(path);
    if (text === null) await vault.delete(file);
    else if (file) await vault.modify(file, text);
    else await vault.create(path, text);
  }, path, text);
}

export function waitFor(apps: readonly OrbitAppSession[]) {
  return async function until<T>(what: string, look: () => Promise<T | false | undefined>): Promise<T> {
    for (const end = Date.now() + 8_000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
      const found = await look();
      if (found) return found;
    }
    throw new Error("never: " + what + "; " + JSON.stringify(await Promise.all(apps.map(app => call(app, "sync.status", {})))));
  };
}

export async function twoDevices<T>(
  files: Record<string, string>,
  withGit: boolean,
  check: (ann: OrbitAppSession, ben: OrbitAppSession, tmp: string, server: string) => Promise<T>,
) {
  const tmp = await mkdtemp(join(process.env.ORBIT_E2E_TMP ?? tmpdir(), "orbit-two-")), server = join(tmp, "server.git"), seed = join(tmp, "seed");
  const apps: OrbitAppSession[] = [], errors: unknown[] = [];
  try {
    if (withGit) {
      await git(tmp, "init", "-q", "--bare", "-b", "main", server);
      await mkdir(seed);
      await git(seed, "init", "-q", "-b", "main");
      for (const [key, value] of [["user.name", "Seed"], ["user.email", "seed@example.invalid"], ["core.autocrlf", "false"]]) await git(seed, "config", key!, value!);
      for (const [path, words] of Object.entries(files)) await writeFile(join(seed, path), words);
      await git(seed, "add", "-A");
      await git(seed, "commit", "-qm", "first");
      await git(seed, "push", "-q", server, "main");
    }
    const open = async (name: string) => {
      const app = await openOrbitApp({ name: "two-" + name, tmp, deadlineMs: 155_000, ...(!withGit && { seedFiles: files }) });
      apps.push(app);
      if (withGit) {
        const road = join(tmp, name + ".git");
        await symlink(server, road, "junction");
        await git(app.vault, "init", "-q", "-b", "main");
        for (const [key, value] of [["user.name", name], ["user.email", name.toLowerCase() + "@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"], ["core.hooksPath", ".git/hooks"], ["remote.origin.url", road], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]]) await git(app.vault, "config", key!, value!);
        await git(app.vault, "fetch", "-q", "origin");
        await git(app.vault, "checkout", "-q", "-B", "main", "--track", "origin/main");
      }
      await app.launch({ enableOrbit: true });
      await pastFirstPage(app).catch(error => { throw new Error(name + " doesn't stand: " + app.host.consoleErrors.join("\n").slice(0, 1_500), { cause: error }); });
      return app;
    };
    const [ann, ben] = await Promise.allSettled([open("Ann"), open("Ben")]);
    if (ann.status === "rejected") throw ann.reason;
    if (ben.status === "rejected") throw ben.reason;
    return await check(ann.value, ben.value, tmp, server);
  } catch (error) {
    errors.push(error);
    throw error;
  } finally {
    const ends = await Promise.allSettled(apps.map(async app => {
      const end = await app.close();
      assert.ok(end.dirGone && end.allPidsGone, app.name + " did not close cleanly");
    }));
    for (const end of ends) if (end.status === "rejected") errors.push(end.reason);
    try { await rm(tmp, { recursive: true, force: true }); } catch (error) { errors.push(error); }
    if (errors.length > 1) throw new AggregateError(errors, "Device check and cleanup failures", { cause: errors[0] });
    if (errors.length) throw errors[0];
  }
}
