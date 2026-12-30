import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { parseLegacySyncJson } from "../../../src/modules/guard/old-turn.ts";
import { resolvePendingIdentity } from "./app.ts";
import { makeOrbitSeed } from "./seed.ts";
import { ensureTeamGuard, startOrbitTeam, type GuardCall, type GuardCallOutcome, type GuardSetupDescriptor } from "./team-guard.ts";

interface Recorded {
  op: string;
  input: Record<string, unknown>;
  press: boolean;
}

type TeamStatus = GuardCallOutcome<{ canBegin?: boolean; verified?: boolean | null; maintainers?: string[] }>;

function harness(options: {
  setup: GuardSetupDescriptor | null;
  teamStatus?: TeamStatus | readonly TeamStatus[];
  begin?: GuardCallOutcome;
  update?: GuardCallOutcome;
  clearsOnBegin?: boolean;
  clearsOnUpdate?: boolean;
  clearsOnSync?: boolean;
  statusFails?: boolean;
}) {
  const calls: Recorded[] = [];
  let setup = options.setup, teamCalls = 0;
  const call: GuardCall = async <T = unknown>(operation: string, input: Record<string, unknown>, press: boolean): Promise<GuardCallOutcome<T>> => {
    calls.push({ op: operation, input, press });
    if (operation === "guard.status") {
      if (options.statusFails) return { ok: false, error: "guard unavailable" } as GuardCallOutcome<T>;
      return { ok: true, value: { setup } } as GuardCallOutcome<T>;
    }
    if (operation === "guard.team-status") {
      const listed = Array.isArray(options.teamStatus) ? options.teamStatus : [options.teamStatus];
      const outcome = listed[Math.min(teamCalls, listed.length - 1)] ?? { ok: false, error: "unknown operation guard.team-status" };
      teamCalls++;
      return outcome as GuardCallOutcome<T>;
    }
    if (operation === "sync.now") {
      if (options.clearsOnSync) setup = null;
      return { ok: true, value: {} } as GuardCallOutcome<T>;
    }
    if (operation === "guard.begin-team") {
      const res = options.begin ?? { ok: true, value: null };
      if (res.ok && options.clearsOnBegin !== false) setup = null;
      return res as GuardCallOutcome<T>;
    }
    if (operation === "config.update") {
      const res = options.update ?? { ok: true, value: null };
      if (res.ok && options.clearsOnUpdate !== false && input.for === "team") setup = null;
      return res as GuardCallOutcome<T>;
    }
    return { ok: false, error: "unexpected operation " + operation } as GuardCallOutcome<T>;
  };
  return { call, calls };
}

const SETUP: GuardSetupDescriptor = {
  operation: "config.update",
  input: { for: "team", set: { "guard.private-folder": "" } },
};

test("team guard: an already configured vault makes no guard call beyond guard.status", async () => {
  const { call, calls } = harness({ setup: null });
  const outcome = await ensureTeamGuard(call);
  assert.deepEqual(outcome, { found: false, configured: true, method: "already-configured", canBegin: null });
  assert.deepEqual(calls, [{ op: "guard.status", input: {}, press: false }]);
});

test("team guard: a fresh team vault with canBegin founds the team through a window press of guard.begin-team", async () => {
  const { call, calls } = harness({ setup: SETUP, teamStatus: { ok: true, value: { canBegin: true, verified: null, maintainers: [] } } });
  const outcome = await ensureTeamGuard(call);
  assert.deepEqual(outcome, { found: true, configured: true, method: "begin-team", canBegin: true });
  assert.deepEqual(calls.map(c => [c.op, c.press]), [
    ["guard.status", false],
    ["guard.team-status", false],
    ["guard.begin-team", true],
    ["guard.status", false],
  ]);
  const begin = calls.find(c => c.op === "guard.begin-team")!;
  assert.deepEqual(begin.input, { folder: "" });
});

test("team guard: on an older build without guard.team-status it falls back to guard.status().setup config.update", async () => {
  const { call, calls } = harness({ setup: SETUP });
  const outcome = await ensureTeamGuard(call);
  assert.deepEqual(outcome, { found: false, configured: true, method: "config-update", canBegin: null });
  assert.deepEqual(calls.map(c => [c.op, c.press]), [
    ["guard.status", false],
    ["guard.team-status", false],
    ["guard.status", false],
    ["config.update", true],
    ["guard.status", false],
  ]);
  assert.deepEqual(calls.find(c => c.op === "config.update")!.input, SETUP.input);
});

test("team guard: a refused setup that leaves the vault unknown throws instead of being swallowed", async () => {
  const { call } = harness({
    setup: SETUP,
    update: { ok: false, code: "not-allowed", error: "not-allowed: Only a maintainer can change team settings." },
  });
  await assert.rejects(
    ensureTeamGuard(call),
    /guard.team-status unavailable: unknown operation guard.team-status; guard setup refused: not-allowed: Only a maintainer can change team settings.; vault privacy stays unknown/
  );
});

test("team guard: canBegin false with existing maintainers never calls begin-team and reports the refusal", async () => {
  const { call, calls } = harness({
    setup: SETUP,
    teamStatus: { ok: true, value: { canBegin: false, verified: true, maintainers: ["alice"] } },
    update: { ok: false, code: "not-allowed", error: "not-allowed: Only a maintainer can change team settings." },
  });
  await assert.rejects(ensureTeamGuard(call), /vault privacy stays unknown/);
  assert.equal(calls.some(c => c.op === "guard.begin-team"), false);
  assert.equal(calls.find(c => c.op === "guard.team-status")!.press, false);
});

test("team guard: a refused begin-team is named before the setup refusal", async () => {
  const { call } = harness({
    setup: SETUP,
    teamStatus: { ok: true, value: { canBegin: true, verified: null, maintainers: [] } },
    begin: { ok: false, error: "existing: A maintainer list exists" },
    update: { ok: false, code: "not-allowed", error: "not-allowed: Only a maintainer can change team settings." },
  });
  await assert.rejects(
    ensureTeamGuard(call),
    /guard.begin-team failed: existing: A maintainer list exists; guard setup refused: not-allowed: Only a maintainer can change team settings.; vault privacy stays unknown/
  );
});

test("team guard: a joining Mac never calls begin-team even when canBegin still reports true", async () => {
  const { call, calls } = harness({
    setup: SETUP,
    teamStatus: { ok: true, value: { canBegin: true, verified: null, maintainers: [] } },
    update: { ok: false, code: "not-allowed", error: "not-allowed: Only a maintainer can change team settings." },
  });
  await assert.rejects(ensureTeamGuard(call, { canFound: false, waitMs: 0 }), /vault privacy stays unknown/);
  assert.equal(calls.some(c => c.op === "guard.begin-team"), false);
});

test("team guard: a founder waits for guard.team-status to settle before founding", async () => {
  const { call, calls } = harness({
    setup: SETUP,
    teamStatus: [
      { ok: true, value: { canBegin: false, verified: null, maintainers: [] } },
      { ok: true, value: { canBegin: false, verified: null, maintainers: [] } },
      { ok: true, value: { canBegin: true, verified: null, maintainers: [] } },
    ],
  });
  const outcome = await ensureTeamGuard(call, { waitMs: 500, stepMs: 1 });
  assert.deepEqual(outcome, { found: true, configured: true, method: "begin-team", canBegin: true });
  assert.equal(calls.filter(c => c.op === "guard.team-status").length, 3);
  assert.deepEqual(calls.filter(c => c.op === "guard.begin-team" || c.op === "config.update").map(c => [c.op, c.press]), [["guard.begin-team", true]]);
});

test("team guard: a joiner triggers sync and waits for the founded roster to clear guard.status setup", async () => {
  const { call, calls } = harness({
    setup: SETUP,
    teamStatus: { ok: true, value: { canBegin: false, verified: null, maintainers: [] } },
    clearsOnSync: true,
  });
  const outcome = await ensureTeamGuard(call, { canFound: false, waitMs: 500, stepMs: 1 });
  assert.deepEqual(outcome, { found: false, configured: true, method: "already-configured", canBegin: false });
  assert.deepEqual(calls.map(c => c.op), ["guard.status", "guard.team-status", "sync.now", "guard.status"]);
  assert.equal(calls.some(c => c.op === "config.update" || c.op === "guard.begin-team"), false);
});

test("team guard: a joiner whose roster never arrives falls back to the refused setup instead of spinning", async () => {
  const { call, calls } = harness({
    setup: SETUP,
    teamStatus: { ok: true, value: { canBegin: false, verified: null, maintainers: [] } },
    update: { ok: false, code: "not-allowed", error: "not-allowed: Only a maintainer can change team settings." },
  });
  await assert.rejects(ensureTeamGuard(call, { canFound: false, waitMs: 5, stepMs: 1 }), /vault privacy stays unknown/);
  assert.ok(calls.some(c => c.op === "sync.now"));
  assert.equal(calls.some(c => c.op === "guard.begin-team"), false);
});

test("team start: sync.git is enabled before the team is founded and before any guard call", async () => {
  const { call, calls } = harness({ setup: SETUP, teamStatus: { ok: true, value: { canBegin: true, verified: null, maintainers: [] } } });
  const outcome = await startOrbitTeam(call);
  assert.equal(outcome.found, true);
  assert.equal(calls[0]!.op, "config.update");
  assert.deepEqual(calls[0]!.input, { set: { "sync.git": true }, for: "device" });
  assert.equal(calls[0]!.press, true);
  const configIndex = calls.findIndex(call => call.op === "config.update");
  const beginIndex = calls.findIndex(call => call.op === "guard.begin-team");
  assert.ok(configIndex === 0 && beginIndex > configIndex, JSON.stringify(calls.map(call => call.op)));
});

test("team start: a refused sync.git stops before founding", async () => {
  const calls: Recorded[] = [];
  const failing: GuardCall = async <T = unknown>(op: string, input: Record<string, unknown>, press: boolean): Promise<GuardCallOutcome<T>> => {
    calls.push({ op, input, press });
    return { ok: false, error: "not-allowed: device locked" } as GuardCallOutcome<T>;
  };
  await assert.rejects(startOrbitTeam(failing), /config\.update sync\.git failed: not-allowed: device locked/);
  assert.deepEqual(calls.map(call => call.op), ["config.update"]);
});

test("team start: both harnesses enable sync.git and found through startOrbitTeam", async () => {
  const here = resolve(import.meta.dirname);
  const app = await readFile(join(here, "app.ts"), "utf8");
  const peer = await readFile(join(here, "..", "..", "modules", "delivery", "two-macs.peer.ts"), "utf8");
  for (const source of [app, peer]) {
    assert.match(source, /startOrbitTeam\(/);
    assert.equal(source.includes("ensureTeamGuard("), false);
  }
  const appStart = app.indexOf("startOrbitTeam(");
  const peerStart = peer.indexOf("startOrbitTeam(");
  assert.ok(appStart > 0 && app.indexOf("sync.now", appStart) > appStart, "sync.git must be enabled before the first sync in app.ts");
  assert.ok(peerStart > 0 && peer.indexOf("syncSettled", peerStart) > peerStart, "sync.git must be enabled before the first sync in two-macs.peer.ts");
});

test("person identity: the joining side answers pendingIdentity as a new person", async () => {
  const choices: string[] = [];
  let ready = false;
  const held = globalThis as unknown as { window?: unknown };
  const prior = held.window;
  held.window = {
    app: {
      plugins: {
        plugins: {
          orbit: {
            ready: Promise.resolve().then(() => { ready = true; }),
            running: { pendingIdentity: { choose: async (choice: string) => { choices.push(choice); } } },
          },
        },
      },
    },
  };
  try {
    assert.equal(await resolvePendingIdentity(), true);
    assert.deepEqual(choices, ["new"]);
    assert.equal(ready, true);
    held.window = { app: { plugins: { plugins: { orbit: { running: {} } } } } };
    assert.equal(await resolvePendingIdentity(), false);
    assert.deepEqual(choices, ["new"]);
  } finally {
    if (prior === undefined) delete held.window;
    else held.window = prior;
  }
});

test("team guard: a guard.status failure is reported, not ignored", async () => {
  const { call } = harness({ setup: SETUP, statusFails: true });
  await assert.rejects(ensureTeamGuard(call), /guard.status failed: guard unavailable/);
});

test("makeOrbitSeed writes an empty legacy maintainer list that core/teams-open mayBegin accepts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-kit-seed-"));
  try {
    const pkg = join(dir, "pkg");
    await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, "manifest.json"), JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }));
    await writeFile(join(pkg, "main.js"), "module.exports = {};\n");
    await writeFile(join(pkg, "styles.css"), "body {}\n");
    const seedDir = join(dir, "seed");
    await mkdir(seedDir, { recursive: true });
    const seeded = await makeOrbitSeed(seedDir, pkg);
    const raw = execFileSync("git", ["-C", seeded.repository, "show", "collab:Tools/obsidian/sync.json"], { encoding: "utf8" });
    const parsed = parseLegacySyncJson(raw);
    assert.ok(parsed.ok, JSON.stringify(parsed));
    assert.deepEqual(parsed.value.maintainers, []);
    assert.equal(parsed.ok ? !parsed.value.maintainers.length : /^\s*\{\s*\}\s*$/.test(raw), true);
    assert.equal(JSON.parse(raw).schema, 1);
    const orbitLog = execFileSync("git", ["-C", seeded.repository, "ls-tree", "-r", "--name-only", "collab", "Orbit-Ob"], { encoding: "utf8" }).trim();
    assert.equal(orbitLog, "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
