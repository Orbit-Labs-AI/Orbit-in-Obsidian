import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createExtensionLoader, hostSkip, resolveHostDep } from "./host.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test("extension entry point and core modules load cleanly", { skip: hostSkip }, async () => {
  const jiti = await createExtensionLoader();
  const ext = await jiti.import(path.join(root, "extensions/index.ts"));
  assert.equal(typeof ext.default, "function");

  const { bridgeRealm, __resetRealmForTests } = await jiti.import(path.join(root, "src/runtime.ts"));
  const realmA = bridgeRealm();
  const realmB = bridgeRealm();
  assert.equal(realmA, realmB);
  await __resetRealmForTests();
});

test("getPackageVersion matches package.json version", { skip: hostSkip }, async () => {
  const jiti = await createExtensionLoader();
  const { getPackageVersion } = await jiti.import(path.join(root, "src/version.ts"));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(getPackageVersion(), pkg.version);
});

test("serializeToolSchema strips symbols and safely clones TypeBox schemas", { skip: hostSkip }, async () => {
  const jiti = await createExtensionLoader();
  const { Type } = await import(resolveHostDep("typebox"));
  const { serializeToolSchema } = await jiti.import(path.join(root, "src/bridge-catalog.ts"));

  const schema = Type.Object({ query: Type.String(), count: Type.Optional(Type.Number()) });
  const out = serializeToolSchema(schema);
  assert.equal(out.type, "object");
  assert.equal(out.properties.query.type, "string");
  assert.equal(Object.getOwnPropertySymbols(out).length, 0);
});

test("writeJsonAtomic preserves symlinks and leaves no leftover temp files", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { writeJsonAtomic } = await jiti.import(path.join(root, "src/atomic-write.ts"));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-agy-atomic-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const realTarget = path.join(tmpDir, "real.json");
  const symlinkPath = path.join(tmpDir, "link.json");
  fs.writeFileSync(realTarget, "{}");
  fs.symlinkSync(realTarget, symlinkPath);

  writeJsonAtomic(symlinkPath, { ok: true, seq: 1 }, { mode: 0o600, dirMode: 0o700 });
  writeJsonAtomic(symlinkPath, { ok: true, seq: 2 }, { mode: 0o600, dirMode: 0o700 });

  assert.equal(fs.lstatSync(symlinkPath).isSymbolicLink(), true, "symlink stays intact");
  assert.deepEqual(JSON.parse(fs.readFileSync(realTarget, "utf8")), { ok: true, seq: 2 });
  const leftovers = fs.readdirSync(tmpDir).filter((name) => name.endsWith(".tmp"));
  assert.deepEqual(leftovers, []);
});

test("legacy antigravity-bridge state migrates non-destructively to pi-antigravity", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { bridgeDir, legacyBridgeDir, migrateLegacyBridgeState, loadConfig, configPath } = await jiti.import(
    path.join(root, "src/config.ts"),
  );

  const tmpAgent = fs.mkdtempSync(path.join(os.tmpdir(), "pi-agy-migrate-"));
  t.after(() => fs.rmSync(tmpAgent, { recursive: true, force: true }));

  const legacyDir = legacyBridgeDir(tmpAgent);
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(
    path.join(legacyDir, "config.json"),
    JSON.stringify({ engine: "acp", bridgeTools: "codemode", defaultModel: "gemini-4-neon" }),
  );
  fs.writeFileSync(path.join(legacyDir, "models-cache.json"), JSON.stringify({ raw: "", savedAt: 1 }));

  const res = migrateLegacyBridgeState(tmpAgent);
  assert.deepEqual(res.migrated.sort(), ["config.json", "models-cache.json"]);
  assert.equal(fs.existsSync(path.join(bridgeDir(tmpAgent), "config.json")), true);
  assert.equal(fs.existsSync(path.join(legacyDir, "config.json")), true, "legacy config stays intact");
  const leftovers = fs.readdirSync(bridgeDir(tmpAgent)).filter((name) => name.endsWith(".tmp"));
  assert.deepEqual(leftovers, [], "no temporary migration files remain");

  const loaded = loadConfig(configPath(tmpAgent));
  assert.equal(loaded.engine, "acp");
  assert.equal(loaded.bridgeTools, "codemode");

  // Running migration a second time is a no-op and does not overwrite edits
  fs.writeFileSync(path.join(bridgeDir(tmpAgent), "config.json"), JSON.stringify({ engine: "acp", bridgeTools: "all" }));
  const res2 = migrateLegacyBridgeState(tmpAgent);
  assert.deepEqual(res2.migrated, []);
  assert.equal(loadConfig(configPath(tmpAgent)).bridgeTools, "all");
});

test("patchBackupDir falls back to legacy antigravity-bridge backup directory", { skip: hostSkip }, async (t) => {
  const jiti = await createExtensionLoader();
  const { patchBackupDir } = await jiti.import(path.join(root, "src/patch-cleanup.ts"));

  const tmpAgent = fs.mkdtempSync(path.join(os.tmpdir(), "pi-agy-patch-"));
  t.after(() => fs.rmSync(tmpAgent, { recursive: true, force: true }));

  const prev = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = tmpAgent;
  t.after(() => {
    if (prev === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prev;
  });

  const legacyBackup = path.join(tmpAgent, "antigravity-bridge", "pi-patch-backup");
  fs.mkdirSync(legacyBackup, { recursive: true });
  assert.equal(patchBackupDir(), legacyBackup);

  const currentBackup = path.join(tmpAgent, "pi-antigravity", "pi-patch-backup");
  fs.mkdirSync(currentBackup, { recursive: true });
  assert.equal(patchBackupDir(), currentBackup);
});

test("history projection and sync plan remain deterministic", { skip: hostSkip }, async () => {
  const jiti = await createExtensionLoader();
  const { projectHistory } = await jiti.import(path.join(root, "src/history-projection.ts"));
  const { planHistorySync } = await jiti.import(path.join(root, "src/history-sync.ts"));

  const projection = projectHistory([
    { role: "user", content: [{ type: "text", text: "Hello" }], timestamp: 1 },
  ]);
  const plan = planHistorySync(projection);
  assert.equal(plan.kind, "rebuild");
  assert.equal(plan.currentUser.length, 1);
});
