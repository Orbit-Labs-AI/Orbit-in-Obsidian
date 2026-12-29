import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseLegacySyncJson } from "../../../src/modules/guard/old-turn.ts";
import { makeOrbitSeed } from "./seed.ts";
import { ensureTeamGuard, type GuardCall, type GuardCallOutcome, type GuardSetupDescriptor } from "./team-guard.ts";

interface Recorded {
  op: string;
  input: Record<string, unknown>;
  press: boolean;
}

function harness(options: {
  setup: GuardSetupDescriptor | null;
  teamStatus?: GuardCallOutcome<{ canBegin?: boolean; verified?: boolean | null; maintainers?: string[] }>;
  begin?: GuardCallOutcome;
  update?: GuardCallOutcome;
  clearsOnBegin?: boolean;
  clearsOnUpdate?: boolean;
  statusFails?: boolean;
}) {
  const calls: Recorded[] = [];
  let setup = options.setup;
  const call: GuardCall = async <T = unknown>(operation: string, input: Record<string, unknown>, press: boolean): Promise<GuardCallOutcome<T>> => {
    calls.push({ op: operation, input, press });
    if (operation === "guard.status") {
      if (options.statusFails) return { ok: false, error: "guard unavailable" } as GuardCallOutcome<T>;
      return { ok: true, value: { setup } } as GuardCallOutcome<T>;
    }
    if (operation === "guard.team-status") {
      return (options.teamStatus ?? { ok: false, error: "unknown operation guard.team-status" }) as GuardCallOutcome<T>;
    }
    if (operation === "guard.begin-team") {
      const res = options.begin ?? { ok: true, value: null };
      if (res.ok && options.clearsOnBegin !== false) setup = null;
      return res as GuardCallOutcome<T>;
    }
    if (operation === "config.update") {
      const res = options.update ?? { ok: true, value: null };
      if (res.ok && options.clearsOnUpdate !== false) setup = null;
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
  await assert.rejects(ensureTeamGuard(call, { canFound: false }), /vault privacy stays unknown/);
  assert.equal(calls.some(c => c.op === "guard.begin-team"), false);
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
