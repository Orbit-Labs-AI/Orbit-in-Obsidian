import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test, type TestContext } from "node:test";
import { Refusal } from "../../../src/kernel/index.ts";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";

const programFile = join(import.meta.dirname, "program.mjs"), skip = process.platform === "win32";
const refusedAs = (code: string) => (error: unknown): boolean => error instanceof Refusal && error.code === code;

/** A computer on which Obsidian was opened from the Dock: PATH names only the folders of the system. */
function dock(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "orbit-home-"))), had = { HOME: process.env.HOME, PATH: process.env.PATH }, life = new AbortController();
  Object.assign(process.env, { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" });
  const proc = createDesktopProcesses({ signal: life.signal, vault: join(home, "Vault") });
  mkdirSync(join(home, "Vault"));
  t.after(async () => { life.abort(); await proc.dispose(); Object.assign(process.env, had); rmSync(home, { recursive: true, force: true }); });
  const put = (path: string, target: string): string => { const at = join(home, path); mkdirSync(dirname(at), { recursive: true }); symlinkSync(target, at); return at; };
  put(".local/bin/node", process.execPath);
  return { home, put, service: proc.service, signal: life.signal, inspect: async (program: string) => {
    const told = await proc.service.run({ program, args: ["inspect", "x"] }, life.signal);
    return { at: told.program, args: JSON.parse(new TextDecoder().decode(told.out)).args as string[] };
  } };
}

test("a program that installs itself in its own folder is found although Obsidian was opened from the Dock", { skip, tags: ["agent.programs"] }, async t => {
  const { home, put, inspect } = dock(t), at = put(".local/bin/codex", programFile);
  assert.deepEqual(await inspect("codex"), { at, args: ["x"] });
  const next = join(home, "codex-2.mjs");
  symlinkSync(programFile, next);
  unlinkSync(at);
  symlinkSync(next, at);
  assert.deepEqual(await inspect(at), { at, args: ["x"] });
});

test("the Pi process boundary refuses token export even for an otherwise valid profile", { skip, tags: ["agent.programs"] }, async t => {
  const { put, service, signal } = dock(t), program = put(".local/bin/pi", programFile);
  for (const action of [["check", "--credentials"], ["print-api-key"], ["print-bearer-token"]]) {
    const args = ["--agent-dir", "~/.orbit-pi-12345678901234567890", "auth", ...action, "--provider", "openai-codex"];
    await assert.rejects(service.run({ program, args }, signal), refusedAs("forbidden"));
  }
});

test("a Pi profile or credential path pointing into the vault never starts the program", { skip, tags: ["agent.programs"] }, async t => {
  const { home, put, service, signal } = dock(t), program = put(".local/bin/pi", programFile);
  const folder = ".orbit-pi-12345678901234567890", args = ["--agent-dir", "~/" + folder, "auth", "check", "--provider", "openai-codex", "--json", "--no-refresh"];
  const link = put(folder, join(home, "Vault"));
  await assert.rejects(service.run({ program, args }, signal), refusedAs("forbidden"));
  unlinkSync(link);
  mkdirSync(join(home, folder), { recursive: true });
  for (const name of ["auth.json", "oauth.json", "models.json", "settings.json"]) {
    const fileLink = put(folder + "/" + name, join(home, "Vault", name));
    await assert.rejects(service.run({ program, args }, signal), refusedAs("forbidden"), name);
    unlinkSync(fileLink);
  }
});

test("Pi cli.js, node wrappers, unscoped RPC, and missing profile folders are refused at the process boundary", { skip, tags: ["agent.programs"] }, async t => {
  const { home, put, service, signal } = dock(t);
  const piScript = join(home, ".pi/agent/install/releases/1.12.0/dist/cli.js");
  mkdirSync(dirname(piScript), { recursive: true });
  writeFileSync(piScript, "process.stdout.write(JSON.stringify({ argv: process.argv.slice(2) }));\n");
  await assert.rejects(service.run({ program: piScript, args: ["auth", "print-bearer-token", "--provider", "openai-codex"] }, signal), refusedAs("forbidden"));
  await assert.rejects(service.run({ program: "node", args: [piScript, "auth", "print-api-key", "--provider", "openai-codex"] }, signal), refusedAs("forbidden"));
  const piBin = put(".local/bin/pi", programFile);
  await assert.rejects(async () => { await service.open({ program: piBin, args: ["--mode", "rpc", "--no-session"] }, signal).ended; }, refusedAs("forbidden"));
  await assert.rejects(async () => { await service.open({ program: piBin, args: ["--agent-dir", "~/.orbit-pi-12345678901234567890", "--mode", "rpc"] }, signal).ended; }, refusedAs("forbidden"));
  await assert.rejects(service.run({ program: piBin, args: ["--agent-dir", "~/.orbit-pi-12345678901234567890", "--no-extensions", "--no-mcp", "--offline", "--list-models"] }, signal), refusedAs("forbidden"));
});

test("Pi is found where its own installer puts it, behind the script that starts the current release", { skip, tags: ["agent.programs"] }, async t => {
  const { home, put, service, signal, inspect } = dock(t), root = join(home, ".pi/agent");
  put(".pi/agent/install/releases/1.12.0/node_modules/.bin/pi", programFile);
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "bin/pi"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  writeFileSync(join(root, "install/current-version"), "1.12.0\n");
  const version = await service.run({ program: "pi", args: ["--version"] }, signal);
  assert.equal(version.program, join(root, "bin/pi"));
  assert.equal(new TextDecoder().decode(version.out), "1.12.0\n");
  await assert.rejects(inspect("pi"), refusedAs("forbidden"));
  writeFileSync(join(root, "install/current-version"), "../../../../elsewhere\n");
  await assert.rejects(service.run({ program: "pi", args: ["--version"] }, signal), refusedAs("forbidden"));
});

test("a launcher script is refused with a reason, and a program that isn't there is called missing", { skip, tags: ["agent.programs"] }, async t => {
  const { home, inspect } = dock(t);
  await assert.rejects(inspect("agy"), refusedAs("missing"));
  writeFileSync(join(home, ".local/bin/agy"), "#!/bin/sh\necho 1.6.5\n", { mode: 0o755 });
  await assert.rejects(inspect("agy"), refusedAs("forbidden"));
});

test("a program runs in a folder of its own that holds only what it was given and goes with it, also after Stop", { skip, tags: ["agent.programs"] }, async t => {
  const { home, put, service, signal } = dock(t), program = put(".local/bin/codex", programFile);
  for (const how of ["ends", "stops"]) {
    const stop = new AbortController(), handle = service.open({ program, args: [how === "ends" ? "pipe" : "ready"], files: { "door.json": "secret" } }, AbortSignal.any([signal, stop.signal])), folder = await handle.folder!;
    assert.ok(relative(home, folder).startsWith(".."));
    assert.ok(existsSync(join(folder, "door.json")));
    if (how === "ends") { await handle.closeInput!(); await handle.ended; }
    else { stop.abort(); await assert.rejects(handle.ended, refusedAs("stopped")); }
    assert.equal(existsSync(folder), false, how);
  }
  await assert.rejects(service.open({ program, args: ["exit"], files: { "../out": "x" } }, signal).ended, refusedAs("failed"));
});
