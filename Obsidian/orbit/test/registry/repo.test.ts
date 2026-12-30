import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { importStagingRegistry, verifyStagingParity } from "../../scripts/registry/import.ts";
import { loadRepoRegistry } from "../../scripts/registry/repo.ts";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const realRegistryDir = join(repoRoot, "Obsidian", "orbit", "registry");

function makeRepoFixture(prepare?: (root: string) => void): string {
  const root = mkdtempSync(join(tmpdir(), "orbit-registry-"));
  const orbitDir = join(root, "Obsidian", "orbit");
  const regDir = join(orbitDir, "registry");
  mkdirSync(regDir, { recursive: true });
  mkdirSync(join(orbitDir, "src", "modules"), { recursive: true });
  mkdirSync(join(orbitDir, "test"), { recursive: true });
  copyFileSync(join(realRegistryDir, "words.jsonl"), join(regDir, "words.jsonl"));
  copyFileSync(join(realRegistryDir, "modules.jsonl"), join(regDir, "modules.jsonl"));
  writeFileSync(join(regDir, "released-team.txt"), "team/orbit-demo/command/pin-note\n");
  writeFileSync(join(regDir, "released-personal.txt"), "personal/orbit-demo/command/pin\n");
  writeFileSync(join(regDir, "origins.txt"), "kernel/ops.dispatch\nsync/sync.conflict\n");
  writeFileSync(join(regDir, "old.jsonl"), [
    JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" }),
    JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" }),
  ].join("\n") + "\n");

  const put = (rel: string, body: string) => {
    const abs = join(root, rel);
    mkdirSync(resolve(abs, ".."), { recursive: true });
    writeFileSync(abs, body);
  };
  put("Obsidian/orbit-demo/manifest.json", JSON.stringify({ id: "orbit-demo" }) + "\n");
  put("Obsidian/orbit-demo/src/main.js", 'export function load(plugin) { plugin.addCommand({ id: "pin-note", name: "Pin" }); }\n');
  put("Obsidian/orbit/src/fixture.ts", "export const engines = {}, dispatch = {}, conflicts = {}, events = {}, jobs = {};\n");
  put("Obsidian/orbit/src/modules/runtime/features.ts", 'export const features = [{ id: "runtime.shared-engines", zh: "共用核心引擎", en: "Share core engines", what: "Share engines.", code: "src/fixture.ts#engines" }];\n');
  put("Obsidian/orbit/src/modules/ops/features.ts", 'export const features = [{ id: "ops.dispatch", zh: "统一操作分发", en: "Unified operation dispatch", what: "Dispatch ops.", code: "src/fixture.ts#dispatch" }];\n');
  put("Obsidian/orbit/src/modules/sync/features.ts", 'export const features = [{ id: "sync.conflict-card", zh: "冲突卡片", en: "Conflict card", what: "Show conflicts.", code: "src/fixture.ts#conflicts" }];\n');
  prepare?.(root);
  return root;
}

test("repository check:registry passes cleanly and leaves every feature unproven without zone quality reader", async () => {
  const res = await loadRepoRegistry(repoRoot);
  assert.deepEqual(res.errors, []);
  assert.equal(res.summary.proven, 0);
  assert.equal(res.summary.originsTotal, 1270);
  assert.equal(res.summary.originsUnmapped, 1270 - res.summary.originsOwned);
  assert.equal(res.summary.releasedTeam, 504);
  assert.equal(res.summary.awaitedPersonal, 285);
  assert.equal(Object.values(res.summary.unclaimedByPlugin).reduce((sum, n) => sum + n, 0), res.summary.releasedLive);
  assert.equal(Object.values(res.summary.platformsMissingByModule).reduce((sum, n) => sum + n, 0), res.summary.platformsMissing);
  assert.match(res.summary.proofReader, /awaiting zone quality/);

  const releaseRes = await loadRepoRegistry(repoRoot, { release: true });
  assert.ok(releaseRes.errors.length > 0);
  assert.match(releaseRes.errors.join("\n"), /no passing test proves it/);
  assert.doesNotMatch(releaseRes.errors.join("\n"), /released and gone|retire it with why/);
  assert.equal(res.summary.platformsMissing, 0);
});

test("every registered feature names its code, including the native Sync adapter and PDF header options", async () => {
  const { result: { rows } } = await loadRepoRegistry(repoRoot);
  const missing = rows.filter(row => !row.items.length);
  assert.equal(missing.length, 0, `No code link for ${missing.length} features, including ${missing.slice(0, 3).map(row => row.id)}`);
  const links = (id: string) => rows.find(row => row.id === id)!.items.map(item => item.at).join("\n");
  assert.match(links("obsidian-sync.adapter"), /obsidian-sync\/adapter\.ts#createObsidianSyncAdapter/);
  assert.match(links("export.pdf-header"), /export\/pdf\//);
});

test("feature links name real handlers and the controls behind shared settings and commands", async () => {
  const { result: { rows } } = await loadRepoRegistry(repoRoot);
  const items = (id: string) => rows.find(row => row.id === id)!.items;
  const paths = new Set(rows.flatMap(row => row.items.flatMap(item => item.handler ? [item.handler.split("#")[0]!] : [])));
  assert.deepEqual([...paths].filter(path => !existsSync(join(repoRoot, "Obsidian/orbit", path))), []);
  assert.ok(items("config.unified-settings").some(item => item.handler?.startsWith("src/modules/config/main.ts#")));
  assert.ok(items("board.about-note").some(item => item.id === "board.open-about-note"));
  assert.deepEqual(items("notify.commands").filter(item => item.kind === "command").map(item => item.id).sort(),
    ["activity.open", "inbox.open", "notify.send-test"]);
  assert.ok(items("diagram.team-settings").some(item => item.at === "src/platform/diagram-adapter.ts#createObsidianDiagramAdapter"));
  assert.ok(items("notify.managed-settings").some(item => item.at === "src/modules/config/rows.ts#SettingRowView"));
});

test("the private folder states when a Git team cannot write privately on a phone or tablet", async () => {
  const { result: { rows } } = await loadRepoRegistry(repoRoot);
  const row = rows.find(row => row.id === "guard.private-folder")!;
  assert.match(row.platforms === "all" ? "" : row.platforms?.mobile ?? "", /^another way: .*Git.*private/i);
  assert.match(row.platformsZh?.mobile ?? "", /Git/);
});

test("registry declares only real module folders and binds store.erase-shared to its shared erase operation", async () => {
  const res = await loadRepoRegistry(repoRoot);
  assert.deepEqual(res.errors, []);
  assert.equal(res.summary.modulesLoaded, res.summary.modulesTotal);
  const modules = readFileSync(join(realRegistryDir, "modules.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line) as { id: string; needs?: string[]; parts?: string[] });
  const moduleDir = join(repoRoot, "Obsidian", "orbit", "src", "modules");
  const folders = readdirSync(moduleDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(moduleDir, entry.name, "features.ts")))
    .map(entry => entry.name)
    .sort();
  assert.deepEqual(modules.map(m => m.id).sort(), folders);
  assert.ok(!modules.some(m => m.id === "index" || m.id === "semantic"));
  assert.deepEqual(modules.find(m => m.id === "search")?.parts, ["index", "semantic"]);
  for (const m of modules) for (const need of m.needs ?? []) assert.ok(modules.some(x => x.id === need), `${m.id} needs missing module ${need}`);

  const shared = res.result.rows.find(r => r.id === "store.erase-shared");
  assert.ok(shared, "store.erase-shared row exists");
  assert.equal(shared.state, "tested");
  assert.ok(shared.items.some(item => item.kind === "operation" && item.id === "store.erase"), "store.erase is bound to store.erase-shared");

  const words = readFileSync(join(realRegistryDir, "words.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line) as { id: string; module: string });
  for (const id of ["index", "semantic-search", "excerpt"]) {
    assert.equal(words.find(w => w.id === id)?.module, "search", `${id} belongs to search`);
  }
});

test("CLI entry runs cleanly, reports unmapped origins and unclaimed dev.23 counts, and blocks --release", () => {
  const script = join(repoRoot, "Obsidian", "orbit", "scripts", "registry.ts");
  const ok = spawnSync(process.execPath, [script], { cwd: repoRoot, encoding: "utf8", timeout: 45_000 });
  assert.equal(ok.status, 0, `error=${ok.error?.message ?? ""} signal=${ok.signal ?? ""} stderr=${ok.stderr}`);
  assert.match(ok.stdout, /\d+\/\d+ modules, \d+ features/);
  assert.match(ok.stdout, /\d+ unmapped/);
  assert.doesNotMatch(ok.stdout, /missing platforms \(\d+\):/);
  assert.match(ok.stdout, /proof: none/);

  const rel = spawnSync(process.execPath, [script, "--release", "--all"], { cwd: repoRoot, encoding: "utf8", timeout: 45_000 });
  assert.equal(rel.status, 1, `error=${rel.error?.message ?? ""} signal=${rel.signal ?? ""} stderr=${rel.stderr}`);
  assert.match(rel.stderr, /no passing test proves it/);
  assert.doesNotMatch(rel.stderr, /released and gone|retire it with why/);
  assert.doesNotMatch(rel.stderr, /give platforms.*before release/);
});

test("src/kernel/own.ts contract with id orbit routes operations and collections to ID-prefix modules and may serve any module's feature", async () => {
  const root = makeRepoFixture(dir => {
    const ownPath = join(dir, "Obsidian", "orbit", "src", "kernel", "own.ts");
    mkdirSync(resolve(ownPath, ".."), { recursive: true });
    writeFileSync(ownPath, `
export const own = {
  id: "orbit",
  fixed: true,
  words: { en: "Orbit", zh: "Orbit" },
  collections: [{ kind: "record", id: "config.settings", feature: "runtime.shared-engines" }],
  operations: {
    undo: { kind: "operation", id: "ops.dispatch", feature: "ops.dispatch", name: { en: "Dispatch", zh: "分发" } },
    resolveConflict: { kind: "operation", id: "ops.resolve-conflict", feature: "sync.conflict-card", name: { en: "Resolve conflict", zh: "解决冲突" } },
    updateSettings: { kind: "operation", id: "config.update", feature: "runtime.shared-engines", name: { en: "Change settings", zh: "修改设置" } },
  },
};
`);
  });
  try {
    const res = await loadRepoRegistry(root);
    assert.deepEqual(res.errors, []);
    const conflict = res.result.rows.find(r => r.id === "sync.conflict-card");
    assert.equal(conflict?.items[0]?.id, "ops.resolve-conflict");
    assert.equal(conflict?.items[0]?.at, "src/kernel/own.ts#operation:ops.resolve-conflict");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("refuses id orbit outside src/kernel/own.ts, unknown module contracts, bad orbit prefixes, unknown feature targets, and unknown module folders", async () => {
  const cases: readonly [string, (dir: string) => void, RegExp][] = [
    [
      "orbit contract outside src/kernel/own.ts",
      dir => {
        const p = join(dir, "Obsidian", "orbit", "src", "contracts", "orbit.ts");
        mkdirSync(resolve(p, ".."), { recursive: true });
        writeFileSync(p, 'export const bad = { id: "orbit", words: { en: "Orbit", zh: "Orbit" }, operations: {} };\n');
      },
      /only src\/kernel\/own\.ts may declare the "orbit" contract/,
    ],
    [
      "unknown module contract",
      dir => {
        const p = join(dir, "Obsidian", "orbit", "src", "contracts", "phantom.ts");
        mkdirSync(resolve(p, ".."), { recursive: true });
        writeFileSync(p, 'export const bad = { id: "phantom", name: { en: "Phantom", zh: "幽灵" }, operations: {} };\n');
      },
      /module "phantom" is not a registered module/,
    ],
    [
      "orbit declaration with non-module ID prefix",
      dir => {
        const p = join(dir, "Obsidian", "orbit", "src", "kernel", "own.ts");
        mkdirSync(resolve(p, ".."), { recursive: true });
        writeFileSync(p, 'export const own = { id: "orbit", words: { en: "Orbit", zh: "Orbit" }, operations: { x: { kind: "operation", id: "phantom.run", feature: "ops.dispatch", name: { en: "Run", zh: "运行" } } } };\n');
      },
      /route each orbit declaration to a registered module/,
    ],
    [
      "orbit declaration serving nonexistent feature",
      dir => {
        const p = join(dir, "Obsidian", "orbit", "src", "kernel", "own.ts");
        mkdirSync(resolve(p, ".."), { recursive: true });
        writeFileSync(p, 'export const own = { id: "orbit", words: { en: "Orbit", zh: "Orbit" }, operations: { x: { kind: "operation", id: "ops.resolve-conflict", feature: "sync.missing", name: { en: "Resolve", zh: "解决" } } } };\n');
      },
      /operation:ops\.resolve-conflict: name an existing feature, not sync\.missing/,
    ],
    [
      "unknown module features.ts folder",
      dir => {
        const p = join(dir, "Obsidian", "orbit", "src", "modules", "phantom", "features.ts");
        mkdirSync(resolve(p, ".."), { recursive: true });
        writeFileSync(p, "export const features = [];\n");
      },
      /phantom is not a registered module/,
    ],
    [
      "two contracts exported from one file",
      dir => {
        const p = join(dir, "Obsidian", "orbit", "src", "contracts", "ops.ts");
        mkdirSync(resolve(p, ".."), { recursive: true });
        writeFileSync(p, 'export const a = { id: "ops", name: { zh: "操作", en: "Operations" } }; export const b = { id: "ops", name: { zh: "操作二", en: "Operations two" } };\n');
      },
      /export only one Contract per file/,
    ],
    [
      "unsorted old.jsonl",
      dir => {
        writeFileSync(join(dir, "Obsidian", "orbit", "registry", "old.jsonl"), [
          JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" }),
          JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" }),
        ].join("\n") + "\n");
      },
      /old\.jsonl: keep rows in the order of their old keys/,
    ],
  ];

  for (const [label, mutate, expected] of cases) {
    const root = makeRepoFixture(mutate);
    try {
      const res = await loadRepoRegistry(root);
      assert.match(res.errors.join("\n"), expected, label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("treats unclaimed dev.23 keys as gone when old plugin source is removed or under --release, and counts unclaimed keys per old plugin", async () => {
  const buildScriptOnly = makeRepoFixture(dir => {
    rmSync(join(dir, "Obsidian", "orbit-demo", "src"), { recursive: true, force: true });
    writeFileSync(join(dir, "Obsidian", "orbit-demo", "build.mjs"), "export const build = true;\n");
    writeFileSync(join(dir, "Obsidian", "orbit-demo", "README.md"), "# gone\n");
  });
  try {
    const res = await loadRepoRegistry(buildScriptOnly);
    assert.match(res.errors.join("\n"), /team\/orbit-demo\/command\/pin-note: released and gone/);
  } finally {
    rmSync(buildScriptOnly, { recursive: true, force: true });
  }

  const stillWithSource = makeRepoFixture();
  try {
    const normal = await loadRepoRegistry(stillWithSource);
    assert.deepEqual(normal.errors, []);
    assert.deepEqual(normal.summary.unclaimedByPlugin, { "orbit-demo": 1 });

    const rel = await loadRepoRegistry(stillWithSource, { release: true });
    assert.match(rel.errors.join("\n"), /team\/orbit-demo\/command\/pin-note: released and gone/);
  } finally {
    rmSync(stillWithSource, { recursive: true, force: true });
  }
});

test("uses only the contract's own needs, accepts minimal/helper contract files, and reports missing frozen lists or broken imports with file paths", async () => {
  const missingNeed = makeRepoFixture(dir => {
    const contractsDir = join(dir, "Obsidian", "orbit", "src", "contracts");
    mkdirSync(contractsDir, { recursive: true });
    writeFileSync(join(contractsDir, "ops.ts"), `
export const dispatch = { kind: "operation", id: "ops.dispatch", feature: "ops.dispatch", name: { zh: "统一分发", en: "Unified dispatch" } };
export const opsContract = { id: "ops", name: { zh: "操作", en: "Operations" }, operations: { dispatch } };
`);
    writeFileSync(join(contractsDir, "host.ts"), `
import { dispatch } from "./ops.ts";
export const hostContract = { id: "host", name: { zh: "宿主适配", en: "Host adapter" }, gives: [{ kind: "button", id: "host.run", feature: "ops.dispatch", data: { kind: "button", invokes: dispatch } }] };
`);
  });
  try {
    const res = await loadRepoRegistry(missingNeed);
    assert.match(res.errors.join("\n"), /uses operation:ops\.dispatch in ops, which host does not need/);
  } finally {
    rmSync(missingNeed, { recursive: true, force: true });
  }

  const minimalAndHelper = makeRepoFixture(dir => {
    const contractsDir = join(dir, "Obsidian", "orbit", "src", "contracts");
    mkdirSync(contractsDir, { recursive: true });
    writeFileSync(join(contractsDir, "ops.ts"), 'export const opsContract = { id: "ops", name: { zh: "操作", en: "Operations" }, labels: { ok: { zh: "确定", en: "OK" } } };\n');
    writeFileSync(join(contractsDir, "shared-helper.ts"), 'export const helper = (x: number) => x + 1;\n');
  });
  try {
    const res = await loadRepoRegistry(minimalAndHelper);
    assert.deepEqual(res.errors, []);
  } finally {
    rmSync(minimalAndHelper, { recursive: true, force: true });
  }

  const missingFrozen = makeRepoFixture(dir => {
    rmSync(join(dir, "Obsidian", "orbit", "registry", "released-team.txt"));
  });
  try {
    await assert.rejects(() => loadRepoRegistry(missingFrozen), /registry\/released-team\.txt: missing required registry file/);
  } finally {
    rmSync(missingFrozen, { recursive: true, force: true });
  }

  const emptyFrozen = makeRepoFixture(dir => {
    writeFileSync(join(dir, "Obsidian", "orbit", "registry", "released-team.txt"), "\n");
  });
  try {
    await assert.rejects(() => loadRepoRegistry(emptyFrozen), /registry\/released-team\.txt: required registry file is empty/);
  } finally {
    rmSync(emptyFrozen, { recursive: true, force: true });
  }

  const emptyPersonal = makeRepoFixture(dir => {
    writeFileSync(join(dir, "Obsidian", "orbit", "registry", "released-personal.txt"), "");
  });
  try {
    await assert.rejects(() => loadRepoRegistry(emptyPersonal), /registry\/released-personal\.txt: required registry file is empty/);
  } finally {
    rmSync(emptyPersonal, { recursive: true, force: true });
  }

  const brokenImport = makeRepoFixture(dir => {
    const contractsDir = join(dir, "Obsidian", "orbit", "src", "contracts");
    mkdirSync(contractsDir, { recursive: true });
    writeFileSync(join(contractsDir, "ops.ts"), 'throw new Error("boom");\n');
  });
  try {
    await assert.rejects(() => loadRepoRegistry(brokenImport), /src\/contracts\/ops\.ts: boom/);
  } finally {
    rmSync(brokenImport, { recursive: true, force: true });
  }
});

test("reads contract-exported retired entries and refuses invalid or duplicate retirements", async () => {
  const validRetired = makeRepoFixture(dir => {
    rmSync(join(dir, "Obsidian", "orbit-demo", "src"), { recursive: true, force: true });
    const contractsDir = join(dir, "Obsidian", "orbit", "src", "contracts");
    mkdirSync(contractsDir, { recursive: true });
    writeFileSync(join(contractsDir, "ops.ts"), `
export const opsContract = { id: "ops", name: { zh: "操作", en: "Operations" } };
export const retired = [
  { key: "team/orbit-demo/command/pin-note", why: "Replaced by unified operations." },
];
`);
  });
  try {
    const res = await loadRepoRegistry(validRetired);
    assert.deepEqual(res.errors, []);
    assert.equal(res.summary.releasedClaimed, 1);
    assert.deepEqual(res.result.takeover, [
      { from: "team/orbit-demo/command/pin-note", why: "Replaced by unified operations." },
    ]);
  } finally {
    rmSync(validRetired, { recursive: true, force: true });
  }

  const badRetired = makeRepoFixture(dir => {
    const contractsDir = join(dir, "Obsidian", "orbit", "src", "contracts");
    mkdirSync(contractsDir, { recursive: true });
    writeFileSync(join(contractsDir, "ops.ts"), `
export const opsContract = { id: "ops", name: { zh: "操作", en: "Operations" } };
export const retired = [
  { key: "team/orbit-demo/command/pin-note", why: "" },
  { key: "team/orbit-demo/command/ghost", why: "Never existed." },
];
`);
  });
  try {
    const res = await loadRepoRegistry(badRetired);
    const out = res.errors.join("\n");
    assert.match(out, /team\/orbit-demo\/command\/pin-note: point it at an existing feature or say why it goes/);
    assert.match(out, /no released version has team\/orbit-demo\/command\/ghost/);
  } finally {
    rmSync(badRetired, { recursive: true, force: true });
  }
});

test("reads per-module registry/old/<module>.jsonl files and refuses unsorted or unknown module files", async () => {
  const perModule = makeRepoFixture(dir => {
    const regDir = join(dir, "Obsidian", "orbit", "registry");
    rmSync(join(regDir, "old.jsonl"));
    mkdirSync(join(regDir, "old"), { recursive: true });
    writeFileSync(join(regDir, "old", "ops.jsonl"), JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" }) + "\n");
    writeFileSync(join(regDir, "old", "sync.jsonl"), JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" }) + "\n");
  });
  try {
    const res = await loadRepoRegistry(perModule);
    assert.deepEqual(res.errors, []);
    assert.equal(res.summary.originsOwned, 2);
  } finally {
    rmSync(perModule, { recursive: true, force: true });
  }

  const badPerModule = makeRepoFixture(dir => {
    const regDir = join(dir, "Obsidian", "orbit", "registry");
    mkdirSync(join(regDir, "old"), { recursive: true });
    writeFileSync(join(regDir, "old", "phantom.jsonl"), JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" }) + "\n");
    writeFileSync(join(regDir, "old", "ops.jsonl"), [
      JSON.stringify({ old: "sync/b", to: "ops.dispatch" }),
      JSON.stringify({ old: "kernel/a", to: "ops.dispatch" }),
    ].join("\n") + "\n");
  });
  try {
    const res = await loadRepoRegistry(badPerModule);
    const out = res.errors.join("\n");
    assert.match(out, /registry\/old\/phantom\.jsonl: phantom is not a registered module/);
    assert.match(out, /registry\/old\/ops\.jsonl: keep rows in the order of their old keys/);
  } finally {
    rmSync(badPerModule, { recursive: true, force: true });
  }

  const emptyPerModule = makeRepoFixture(dir => {
    const regDir = join(dir, "Obsidian", "orbit", "registry");
    writeFileSync(join(regDir, "old.jsonl"), "");
    mkdirSync(join(regDir, "old"), { recursive: true });
    writeFileSync(join(regDir, "old", "ops.jsonl"), "");
    writeFileSync(join(regDir, "old", "sync.jsonl"), JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" }) + "\n");
  });
  try {
    const res = await loadRepoRegistry(emptyPerModule);
    assert.match(res.errors.join("\n"), /registry\/old\/ops\.jsonl: old origin file is empty/);
  } finally {
    rmSync(emptyPerModule, { recursive: true, force: true });
  }

  const emptyAllOld = makeRepoFixture(dir => {
    const regDir = join(dir, "Obsidian", "orbit", "registry");
    writeFileSync(join(regDir, "old.jsonl"), "");
  });
  try {
    const res = await loadRepoRegistry(emptyAllOld);
    assert.match(res.errors.join("\n"), /registry\/old: no old origin mappings found/);
  } finally {
    rmSync(emptyAllOld, { recursive: true, force: true });
  }
});

test("mapped old origins may only grow against HEAD, merge-base, and merge parents without conflicting across module branches", async () => {
  const root = makeRepoFixture(dir => {
    const regDir = join(dir, "Obsidian", "orbit", "registry");
    writeFileSync(join(regDir, "origins.txt"), "kernel/ops.dispatch\nsync/sync.conflict\nkernel/events.push\nkernel/jobs.run\n");
    writeFileSync(join(regDir, "old.jsonl"), "");
    mkdirSync(join(regDir, "old"), { recursive: true });
    writeFileSync(join(regDir, "old", "ops.jsonl"), JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" }) + "\n");
    writeFileSync(join(regDir, "old", "sync.jsonl"), JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" }) + "\n");
  });
  const gitEnv = (extra: Record<string, string> = {}) => ({
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
    ...extra,
  });
  const git = (...args: string[]) => {
    const run = spawnSync("git", args, { cwd: root, encoding: "utf8", env: gitEnv() });
    assert.equal(run.status, 0, `git ${args.join(" ")} failed: ${run.stderr}`);
    return run.stdout.trim();
  };
  try {
    git("init", "-b", "main");
    git("add", ".");
    git("commit", "-m", "base");

    assert.deepEqual((await loadRepoRegistry(root)).errors, []);

    const regDir = join(root, "Obsidian", "orbit", "registry");
    const opsOld = join(regDir, "old", "ops.jsonl");
    const savedOps = readFileSync(opsOld, "utf8");
    rmSync(opsOld);
    const uncommittedLoss = await loadRepoRegistry(root);
    assert.match(uncommittedLoss.errors.join("\n"), /1 old functions that have a place at HEAD have none here: kernel\/ops\.dispatch/);
    writeFileSync(opsOld, JSON.stringify({ old: "kernel/events.push", why: "Given up." }) + "\n");
    assert.match((await loadRepoRegistry(root)).errors.join("\n"), /have a place at HEAD have none here: kernel\/ops\.dispatch/);
    rmSync(opsOld);
    const originsFile = join(regDir, "origins.txt"), allOrigins = readFileSync(originsFile, "utf8");
    writeFileSync(originsFile, allOrigins.replace("kernel/ops.dispatch\n", ""));
    assert.match((await loadRepoRegistry(root)).errors.join("\n"), /have a place at HEAD have none here: kernel\/ops\.dispatch/);
    writeFileSync(originsFile, allOrigins);

    git("repack", "-ad");
    const tempIndex = join(root, ".git", "missing-blob.index");
    const withIndex = (...args: string[]) => {
      const run = spawnSync("git", args, { cwd: root, encoding: "utf8", env: gitEnv({ GIT_INDEX_FILE: tempIndex }) });
      assert.equal(run.status, 0, `git ${args.join(" ")} failed: ${run.stderr}`);
      return run.stdout.trim();
    };
    withIndex("read-tree", "HEAD");
    withIndex("update-index", "--cacheinfo", `100644,${"1".repeat(40)},Obsidian/orbit/registry/old/ops.jsonl`);
    const missingTree = withIndex("write-tree", "--missing-ok");
    rmSync(tempIndex, { force: true });
    const missingHead = git("commit-tree", missingTree, "-m", "missing old ops blob");
    git("update-ref", "--no-deref", "HEAD", missingHead);
    await assert.rejects(() => loadRepoRegistry(root), /Git cannot read/);
    git("symbolic-ref", "HEAD", "refs/heads/main");

    git("checkout", "-b", "topic-drop");
    git("add", "-A");
    git("commit", "-m", "drop ops origins");
    const committedLoss = await loadRepoRegistry(root);
    assert.match(committedLoss.errors.join("\n"), /at merge-base with main have none here: kernel\/ops\.dispatch/);
    git("branch", "-m", "main", "aside");
    assert.match((await loadRepoRegistry(root)).errors.join("\n"), /at HEAD\^1 have none here: kernel\/ops\.dispatch/);
    git("branch", "-m", "aside", "main");

    git("checkout", "main");
    git("checkout", "-b", "mod-events");
    mkdirSync(join(root, "Obsidian", "orbit", "src", "modules", "events"), { recursive: true });
    writeFileSync(join(root, "Obsidian", "orbit", "src", "modules", "events", "features.ts"), 'export const features = [{ id: "events.push", zh: "事件推送", en: "Event push", what: "Push events.", code: "src/fixture.ts#events" }];\n');
    writeFileSync(join(regDir, "old", "events.jsonl"), JSON.stringify({ old: "kernel/events.push", to: "events.push" }) + "\n");
    git("add", ".");
    git("commit", "-m", "add events");

    git("checkout", "main");
    git("checkout", "-b", "mod-jobs");
    mkdirSync(join(root, "Obsidian", "orbit", "src", "modules", "jobs"), { recursive: true });
    writeFileSync(join(root, "Obsidian", "orbit", "src", "modules", "jobs", "features.ts"), 'export const features = [{ id: "jobs.run", zh: "运行任务队列", en: "Run jobs", what: "Run jobs.", code: "src/fixture.ts#jobs" }];\n');
    writeFileSync(join(regDir, "old", "jobs.jsonl"), JSON.stringify({ old: "kernel/jobs.run", to: "jobs.run" }) + "\n");
    git("add", ".");
    git("commit", "-m", "add jobs");

    git("checkout", "-b", "good-merge");
    git("merge", "--no-ff", "mod-events", "-m", "merge events and jobs");
    const mergedOk = await loadRepoRegistry(root);
    assert.deepEqual(mergedOk.errors, []);
    assert.equal(mergedOk.summary.originsOwned, 4);

    git("checkout", "mod-jobs");
    git("checkout", "-b", "bad-merge");
    git("merge", "--no-commit", "--no-ff", "mod-events");
    rmSync(join(regDir, "old", "events.jsonl"));
    rmSync(join(regDir, "old", "ops.jsonl"));
    git("add", "-A");
    git("commit", "-m", "bad merge losing origins");
    const mergedLoss = await loadRepoRegistry(root);
    assert.match(mergedLoss.errors.join("\n"), /have none here: kernel\/ops\.dispatch/);
    assert.ok(savedOps.length > 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("removing a row for a released key in a follow-up commit is not treated as lost origin growth", async () => {
  const root = makeRepoFixture(dir => {
    const put = (rel: string, body: string) => {
      const abs = join(dir, rel);
      mkdirSync(resolve(abs, ".."), { recursive: true });
      writeFileSync(abs, body);
    };
    put("Obsidian/orbit/src/modules/ops/old.ts", 'export function readPinNote() { return "pin-note"; }\n');
    put("Obsidian/orbit/test/modules/ops/old.test.ts", 'import { test } from "node:test";\ntest("reads pin-note command", () => {});\n');
    const ops = JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" });
    const sync = JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" });
    const released = JSON.stringify({
      old: "team/orbit-demo/command/pin-note",
      reader: "Obsidian/orbit/src/modules/ops/old.ts#readPinNote",
      test: "Obsidian/orbit/test/modules/ops/old.test.ts#reads pin-note command",
    });
    writeFileSync(join(dir, "Obsidian", "orbit", "registry", "old.jsonl"), [ops, sync, released].join("\n") + "\n");
  });
  const gitEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const git = (...args: string[]) => {
    const run = spawnSync("git", args, { cwd: root, encoding: "utf8", env: gitEnv });
    assert.equal(run.status, 0, `git ${args.join(" ")} failed: ${run.stderr}`);
    return run.stdout.trim();
  };
  try {
    git("init", "-b", "main");
    git("add", ".");
    git("commit", "-m", "base with released row");
    assert.deepEqual((await loadRepoRegistry(root)).errors, []);

    const file = join(root, "Obsidian", "orbit", "registry", "old.jsonl");
    writeFileSync(file, [
      JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" }),
      JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" }),
    ].join("\n") + "\n");
    git("add", ".");
    git("commit", "-m", "leave released key open");

    const after = await loadRepoRegistry(root);
    assert.deepEqual(after.errors, []);
    const release = await loadRepoRegistry(root, { release: true });
    const out = release.errors.join("\n");
    assert.doesNotMatch(out, /have none here/);
    assert.match(out, /team\/orbit-demo\/command\/pin-note: released and gone/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unreadable test tags are reported alongside other registry errors instead of aborting the check", async () => {
  const root = makeRepoFixture(dir => {
    const testDir = join(dir, "Obsidian", "orbit", "test");
    writeFileSync(join(testDir, "bad-one.test.ts"), 'import { test } from "node:test"; const tags = ["ops.dispatch"]; test("a", { tags }, () => {});\n');
    writeFileSync(join(testDir, "bad-two.test.ts"), 'import { test } from "node:test"; test("b", { tags: ["bad tag"] }, () => {});\n');
    writeFileSync(join(testDir, "good.test.ts"), 'import { test } from "node:test"; test("c", { tags: ["ops.dispatch"] }, () => {});\n');
    mkdirSync(join(dir, "Obsidian", "orbit", "registry", "old"), { recursive: true });
    writeFileSync(join(dir, "Obsidian", "orbit", "registry", "old", "events.jsonl"), "");
  });
  try {
    const res = await loadRepoRegistry(root);
    const out = res.errors.join("\n");
    assert.match(out, /test\/bad-one\.test\.ts: line 1: write tags as an array of plain strings/);
    assert.match(out, /test\/bad-two\.test\.ts: line 1: invalid test tag/);
    assert.match(out, /registry\/old\/events\.jsonl: old origin file is empty/);
    assert.equal(res.summary.tested, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("registry/tools.jsonl is optional, allows shared at paths and valid replaces claims, and rejects invalid tool entries", async () => {
  const emptyRoot = makeRepoFixture(dir => {
    writeFileSync(join(dir, "Obsidian", "orbit", "registry", "tools.jsonl"), "\n  \n");
  });
  const validRoot = makeRepoFixture(dir => {
    const put = (rel: string, body: string) => {
      const abs = join(dir, rel);
      mkdirSync(resolve(abs, ".."), { recursive: true });
      writeFileSync(abs, body);
    };
    put("Obsidian/installer/install.sh", "#!/bin/sh\n");
    put("Obsidian/orbit/registry/tools.jsonl", [
      JSON.stringify({
        id: "ops.install-one",
        feature: "ops.dispatch",
        at: "Obsidian/installer/install.sh",
        zh: "安装动作一",
        en: "Installer action one",
        replaces: ["team/orbit-demo/command/pin-note"],
      }),
      JSON.stringify({
        id: "ops.install-two",
        feature: "sync.conflict-card",
        at: "Obsidian/installer/install.sh",
        zh: "安装动作二",
        en: "Installer action two",
      }),
    ].join("\n") + "\n");
    rmSync(join(dir, "Obsidian", "orbit-demo", "src", "main.js"));
  });
  const badRoot = makeRepoFixture(dir => {
    const put = (rel: string, body: string) => {
      const abs = join(dir, rel);
      mkdirSync(resolve(abs, ".."), { recursive: true });
      writeFileSync(abs, body);
    };
    put("Obsidian/installer/install.sh", "#!/bin/sh\n");
    put("Obsidian/orbit/registry/tools.jsonl", [
      "{not json",
      JSON.stringify({ id: "ops.dup", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: "一", en: "One" }),
      JSON.stringify({ id: "ops.dup", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: "二", en: "Two" }),
      JSON.stringify({ id: "ops.missing-at", feature: "ops.dispatch", at: "Obsidian/installer/missing.sh", zh: "缺脚本", en: "Missing script" }),
      JSON.stringify({ id: "ops.bad-dir", feature: "ops.dispatch", at: "Obsidian/installer", zh: "目录", en: "Directory" }),
      JSON.stringify({ id: "ops.bad-rel", feature: "ops.dispatch", at: "../escape.sh", zh: "越界", en: "Escape" }),
      JSON.stringify({ id: "ops.unknown-feature", feature: "ops.nope", at: "Obsidian/installer/install.sh", zh: "未知", en: "Unknown" }),
      JSON.stringify({ id: "ops.empty-desc", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: " ", en: "Empty" }),
      JSON.stringify({ id: "ops.extra", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: "多", en: "Extra", extra: 1 }),
      JSON.stringify({ id: "ops.bad-replaces", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: "键错", en: "Bad key", replaces: ["not-a-key"] }),
      JSON.stringify({ id: "ops.unknown-replaces", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: "未发", en: "Unreleased", replaces: ["team/orbit-demo/command/missing"] }),
      JSON.stringify({ id: "ops.claim-one", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: "占一", en: "Claim one", replaces: ["team/orbit-demo/command/pin-note"] }),
      JSON.stringify({ id: "ops.claim-two", feature: "ops.dispatch", at: "Obsidian/installer/install.sh", zh: "占二", en: "Claim two", replaces: ["team/orbit-demo/command/pin-note"] }),
    ].join("\n") + "\n");
  });
  try {
    const emptyRes = await loadRepoRegistry(emptyRoot);
    assert.deepEqual(emptyRes.errors, []);
    assert.equal(emptyRes.summary.tools, 0);

    const validRes = await loadRepoRegistry(validRoot);
    assert.deepEqual(validRes.errors, []);
    assert.equal(validRes.summary.tools, 2);
    assert.deepEqual(validRes.result.takeover, [{ from: "team/orbit-demo/command/pin-note", to: "feature:ops.dispatch" }]);

    const badRes = await loadRepoRegistry(badRoot);
    const out = badRes.errors.join("\n");
    assert.match(out, /registry\/tools\.jsonl:1:/);
    assert.match(out, /registry\/tools\.jsonl:3: duplicate tool id "ops\.dup"/);
    assert.match(out, /registry\/tools\.jsonl:4: at path "Obsidian\/installer\/missing\.sh" does not exist/);
    assert.match(out, /registry\/tools\.jsonl:5: at path "Obsidian\/installer" does not exist/);
    assert.match(out, /registry\/tools\.jsonl:6: at must be a repo-relative POSIX file path/);
    assert.match(out, /registry\/tools\.jsonl:7: unknown feature "ops\.nope"/);
    assert.match(out, /registry\/tools\.jsonl:8: give both a non-empty zh and en description/);
    assert.match(out, /registry\/tools\.jsonl:9: unknown field\(s\) extra/);
    assert.match(out, /registry\/tools\.jsonl:10: invalid replaces old key "not-a-key"/);
    assert.match(out, /tool:ops\.unknown-replaces: no released version has team\/orbit-demo\/command\/missing/);
    assert.match(out, /team\/orbit-demo\/command\/pin-note: claimed by tool:ops\.claim-one and by tool:ops\.claim-two/);
  } finally {
    rmSync(emptyRoot, { recursive: true, force: true });
    rmSync(validRoot, { recursive: true, force: true });
    rmSync(badRoot, { recursive: true, force: true });
  }
});

test("importStagingRegistry splits staging lists into features.ts and old/<module>.jsonl, refuses missing names or existing files without replace, and verifies parity", async () => {
  const root = makeRepoFixture();
  const staging = mkdtempSync(join(tmpdir(), "orbit-staging-"));
  try {
    mkdirSync(join(staging, "features"), { recursive: true });
    copyFileSync(join(realRegistryDir, "words.jsonl"), join(staging, "words.jsonl"));
    copyFileSync(join(realRegistryDir, "modules.jsonl"), join(staging, "modules.jsonl"));
    writeFileSync(join(staging, "features", "events.jsonl"), [
      JSON.stringify({
        id: "events.changed-paths",
        zh: "按路径推送变化",
        en: "Push changes by path",
        what: "Notify listeners when watched paths change.",
        solo: "same",
        level: "main",
        platforms: { mobile: "another way: wakes when the app returns to the foreground" },
        from: ["kernel/events.changed-paths"],
        fate: "keep",
      }),
      JSON.stringify({
        id: "events.legacy-poll",
        zh: "旧轮询接口",
        en: "Old polling interface",
        what: "Polled files on a timer.",
        solo: "same",
        level: "advanced",
        from: ["kernel/events.old-poll"],
        fate: "drop",
        why: "Replaced by push events.",
      }),
    ].join("\n") + "\n");

    const summary = importStagingRegistry({ stagingDir: staging, rootDir: root, modules: ["events"] });
    assert.deepEqual(summary, { modules: ["events"], features: 1, dropped: 1, oldLines: 2, oldFiles: 1 });

    const parity = await verifyStagingParity({ stagingDir: staging, rootDir: root, modules: ["events"] });
    assert.deepEqual(parity, { modules: 1, stagingFeatures: 1, repoFeatures: 1, stagingOld: 2, repoOld: 2, errors: [] });
    const writtenEvents = readFileSync(join(root, "Obsidian", "orbit", "src", "modules", "events", "features.ts"), "utf8");
    assert.match(writtenEvents, /"platforms":\{"mobile":"another way: wakes when the app returns to the foreground"\}/);

    writeFileSync(join(staging, "features", "jobs.jsonl"), "");
    assert.throws(() => importStagingRegistry({ stagingDir: staging, rootDir: root, modules: ["jobs"] }), /refusing empty feature list/);

    assert.throws(() => importStagingRegistry({ stagingDir: staging, rootDir: root, modules: [] }), /specify at least one module name/);

    const eventsFile = join(root, "Obsidian", "orbit", "src", "modules", "events", "features.ts");
    const sentinel = 'export const features = [{ id: "events.changed-paths", zh: "保留改写", en: "Keep edit", what: "Keep owner wording." }];\n';
    writeFileSync(eventsFile, sentinel);
    assert.throws(
      () => importStagingRegistry({ stagingDir: staging, rootDir: root, modules: ["events"] }),
      /events: src\/modules\/events\/features\.ts already exists; pass --replace to overwrite/,
    );
    assert.equal(readFileSync(eventsFile, "utf8"), sentinel);

    const cliScript = join(repoRoot, "Obsidian", "orbit", "scripts", "registry", "import.ts");
    const cliNoMod = spawnSync(process.execPath, [cliScript, staging], { cwd: root, encoding: "utf8" });
    assert.equal(cliNoMod.status, 1);
    assert.match(cliNoMod.stderr, /specify at least one module name/);
    assert.equal(readFileSync(eventsFile, "utf8"), sentinel);

    const replaced = importStagingRegistry({ stagingDir: staging, rootDir: root, modules: ["events"], replace: true });
    assert.deepEqual(replaced, { modules: ["events"], features: 1, dropped: 1, oldLines: 2, oldFiles: 1 });
    assert.notEqual(readFileSync(eventsFile, "utf8"), sentinel);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
  }
});

test("loadRepoRegistry checks lives-on reader/test files on disk and fails release check on invented reader or test", async () => {
  const make = (row: Record<string, unknown>) => makeRepoFixture(dir => {
    const put = (rel: string, body: string) => {
      const abs = join(dir, rel);
      mkdirSync(resolve(abs, ".."), { recursive: true });
      writeFileSync(abs, body);
    };
    rmSync(join(dir, "Obsidian", "orbit-demo", "src"), { recursive: true, force: true });
    put("Obsidian/orbit/src/modules/ops/old.ts", 'export function readPinNote() { return "pin-note"; }\n');
    put("Obsidian/orbit/test/modules/ops/old.test.ts", 'import { test } from "node:test";\ntest("reads pin-note command", { tags: ["ops.dispatch"] }, () => {});\n');
    writeFileSync(join(dir, "Obsidian", "orbit", "registry", "old.jsonl"), [
      JSON.stringify({ old: "kernel/ops.dispatch", to: "ops.dispatch" }),
      JSON.stringify({ old: "sync/sync.conflict", to: "sync.conflict-card" }),
      JSON.stringify(row),
    ].join("\n") + "\n");
  });

  const good = make({
    old: "team/orbit-demo/command/pin-note",
    reader: "Obsidian/orbit/src/modules/ops/old.ts#readPinNote",
    test: "Obsidian/orbit/test/modules/ops/old.test.ts#reads pin-note command",
  });
  const badReader = make({
    old: "team/orbit-demo/command/pin-note",
    reader: "Obsidian/orbit/src/modules/ops/invented.ts#fakeReader",
    test: "Obsidian/orbit/test/modules/ops/old.test.ts#reads pin-note command",
  });
  const badTest = make({
    old: "team/orbit-demo/command/pin-note",
    reader: "Obsidian/orbit/src/modules/ops/old.ts#readPinNote",
    test: "Obsidian/orbit/test/modules/ops/old.test.ts#invented case",
  });
  try {
    const okRes = await loadRepoRegistry(good);
    assert.deepEqual(okRes.errors, []);
    assert.equal(okRes.summary.releasedClaimed, 1);

    const redReader = await loadRepoRegistry(badReader, { release: true });
    assert.match(redReader.errors.join("\n"), /reader file "Obsidian\/orbit\/src\/modules\/ops\/invented\.ts" does not exist/);

    const redTest = await loadRepoRegistry(badTest, { release: true });
    assert.match(redTest.errors.join("\n"), /test probe "invented case" not found/);
  } finally {
    rmSync(good, { recursive: true, force: true });
    rmSync(badReader, { recursive: true, force: true });
    rmSync(badTest, { recursive: true, force: true });
  }
});
