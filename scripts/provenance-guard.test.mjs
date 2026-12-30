import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkAdaptedLedger,
  checkCommitLedgerPolicy,
  checkForbiddenReferences,
  checkLockfileLicenses,
  checkProvenance,
  checkSkillsAttribution,
  evaluateSpdxLicense,
  runProvenanceCli,
} from "./provenance-guard.mjs";

const guardScript = fileURLToPath(new URL("provenance-guard.mjs", import.meta.url));
const repoRoot = resolve(dirname(guardScript), "..");

function createFixture(t, files) {
  const dir = mkdtempSync(join(tmpdir(), "orbit-provenance-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

function baseRepoFiles(overrides = {}) {
  return {
    "package.json": JSON.stringify({
      name: "@orbit-labs-ai/orbit-in-obsidian",
      license: "MIT",
      dependencies: { preact: "11.3.0" },
    }, null, 2),
    "package-lock.json": JSON.stringify({
      name: "@orbit-labs-ai/orbit-in-obsidian",
      lockfileVersion: 3,
      packages: {
        "": { name: "@orbit-labs-ai/orbit-in-obsidian", license: "MIT" },
        "node_modules/preact": { version: "11.3.0", license: "MIT", resolved: "https://registry.npmjs.org/preact/-/preact-11.3.0.tgz" },
      },
    }, null, 2),
    "Obsidian/orbit/package.json": JSON.stringify({
      name: "@orbit-labs-ai/orbit",
      license: "MIT",
    }, null, 2),
    "Obsidian/orbit/src/main.ts": "export const ready = true;\n",
    "Obsidian/orbit/THIRD_PARTY_NOTICES.txt": "THIRD-PARTY DATA NOTICES\n",
    "scripts/helper.mjs": "export const ok = true;\n",
    ...overrides,
  };
}

test("live repository passes provenance guard cleanly via API and CLI", () => {
  const report = checkProvenance({ rootDir: repoRoot });
  assert.equal(report.ok, true, report.errors.join("\n"));
  assert.ok(report.scannedFiles > 50);
  assert.ok(report.checks.lockfileLicenses.checkedPackages > 0);
  assert.equal(report.checks.skillsAttribution.bundled, true);
  assert.equal(report.checks.skillsAttribution.ok, true);
  assert.deepEqual(report.checks.skillsAttribution.errors, []);
  assert.equal(report.checks.adaptedLedger.checked, true);
  assert.equal(report.checks.adaptedLedger.adaptedCount, 2);
  assert.equal(report.checks.adaptedLedger.ledgerPath, join(repoRoot, "docs/provenance.md"));

  const proc = spawnSync(process.execPath, [guardScript, "--json"], { encoding: "utf8" });
  assert.equal(proc.status, 0, proc.stderr);
  const parsed = JSON.parse(proc.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.checks.adaptedLedger.checked, true);
  assert.equal(parsed.checks.adaptedLedger.adaptedCount, 2);

  const out = [];
  const err = [];
  const cliExit = runProvenanceCli(
    ["--root", repoRoot, "--ledger", join(repoRoot, "docs/provenance.md")],
    { stdout: message => out.push(message), stderr: message => err.push(message) },
  );
  assert.equal(cliExit, 0, err.join("\n"));
  assert.match(out.at(-1), /Provenance guard passed: \d+ files, \d+ lockfile packages, ledger 2 adapted/);
});

test("detects every forbidden third-party AGPL and Beaver token across orbit, scripts, and installer", t => {
  const tokens = [
    ["@beaver/core", "Obsidian/orbit/src/agent.ts"],
    ["@alphainz/bridge", "Obsidian/orbit/scripts/build.ts"],
    ["beaver.css", "Obsidian/orbit/src/ui/styles.css"],
    ["alphainz-root", "Obsidian/orbit/test/ui.test.ts"],
    ["ALPHAINZ_PACKAGES", "scripts/build-helper.mjs"],
    ["ALPHAINO_DIR", "Obsidian/installer/install.sh"],
    ["assistant-runtime.js", "Obsidian/orbit/src/workers/agent.ts"],
  ];

  for (const [token, relPath] of tokens) {
    const dir = createFixture(t, baseRepoFiles({ [relPath]: `const ref = "${token}";\n` }));
    const res = checkForbiddenReferences(dir);
    assert.equal(res.ok, false, `Expected failure for ${token} in ${relPath}`);
    assert.match(res.errors[0], new RegExp(relPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("forbidden token scan covers docs except the exact committed provenance ledger files", t => {
  const ledgerText = "# Provenance\n\nNames @beaver/core, @alphainz/ui and beaver.css on purpose.\n";
  const allowed = createFixture(t, baseRepoFiles({
    "docs/provenance.md": ledgerText,
    "docs/provenance.zh-CN.md": ledgerText,
    "docs/provenance-manifest.csv": "note\n\"binds @beaver/* aliases\"\n",
  }));
  const ok = checkForbiddenReferences(allowed);
  assert.equal(ok.ok, true, ok.errors.join("\n"));

  for (const [rel, content] of [
    ["docs/notes.md", "Never cite @beaver/core in docs.\n"],
    ["docs/provenance-extra.md", "Never cite @alphainz/ui.\n"],
    ["Obsidian/orbit/src/extra.ts", 'export const name = "beaver.css";\n'],
  ]) {
    const bad = createFixture(t, baseRepoFiles({ "docs/provenance.md": ledgerText, [rel]: content }));
    const res = checkForbiddenReferences(bad);
    assert.equal(res.ok, false, `Expected failure for ${rel}`);
    assert.match(res.errors[0], new RegExp(rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("forbids dynamic plugin loading via new Function in production and build scripts, tolerates test harness and binary files", t => {
  const prodCases = [
    ["Obsidian/orbit/src/loader.ts", "export const run = (src: string) => new Function('module', src)();\n"],
    ["Obsidian/orbit/scripts/load.ts", "export const fn = new globalThis.Function('return 1');\n"],
    ["scripts/release-helper.mjs", "export const fn = Reflect.construct(Function, ['return 1']);\n"],
    ["Obsidian/installer/helper.mjs", "export const fn = new (Function)('return 1');\n"],
    ["Obsidian/orbit/src/bare-loader.ts", "export const fn = Function('return 1')();\n"],
  ];

  for (const [relPath, code] of prodCases) {
    const dir = createFixture(t, baseRepoFiles({ [relPath]: code }));
    const res = checkForbiddenReferences(dir);
    assert.equal(res.ok, false, `Expected dynamic loader failure in ${relPath}`);
    assert.match(res.errors[0], /forbidden dynamic plugin loading/);
  }

  const allowedDir = createFixture(t, baseRepoFiles({
    "Obsidian/orbit/test/kit/parts.ts": "export const run = (code: string) => new Function('module', code);\n",
    "Obsidian/orbit/src/fixture.bin": Buffer.from([0x00, 0x01, ...Buffer.from("@beaver/binary")]),
  }));
  const allowed = checkForbiddenReferences(allowedDir);
  assert.equal(allowed.ok, true, allowed.errors.join("\n"));
});

test("SPDX license evaluator enforces permissive-only policy and flags copyleft expressions", () => {
  for (const good of [
    "MIT",
    "ISC",
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "0BSD",
    "CC0-1.0",
    "BlueOak-1.0.0",
    "Unlicense",
    "(MIT OR GPL-3.0-only)",
    "(Apache-2.0 AND MIT)",
    "Apache-2.0 WITH LLVM-exception",
  ]) {
    const verdict = evaluateSpdxLicense(good);
    assert.equal(verdict.approved, true, `Expected approved: ${good}`);
    assert.equal(verdict.copyleft, false);
  }

  for (const copyleft of [
    "AGPL-3.0-only",
    "AGPL-3.0-or-later",
    "GPL-3.0-only",
    "LGPL-2.1-or-later",
    "SSPL-1.0",
    "MPL-2.0",
    "(MIT AND AGPL-3.0-only)",
    "(GPL-2.0-only OR AGPL-3.0-only)",
    "GPL-3.0-only WITH Classpath-exception-2.0",
  ]) {
    const verdict = evaluateSpdxLicense(copyleft);
    assert.equal(verdict.approved, false, `Expected rejection: ${copyleft}`);
    assert.equal(verdict.copyleft, true, `Expected copyleft flag: ${copyleft}`);
  }

  for (const bad of ["", null, undefined, "UNLICENSED", "Proprietary", "(MIT AND"]) {
    const verdict = evaluateSpdxLicense(bad);
    assert.equal(verdict.approved, false);
  }
});

test("lockfile license checker rejects copyleft, unapproved, forbidden scopes, and non-MIT own manifests", t => {
  const dir = createFixture(t, baseRepoFiles({
    "Obsidian/orbit/package.json": JSON.stringify({
      name: "@orbit-labs-ai/orbit",
      license: "AGPL-3.0-only",
      dependencies: { "@beaver/sdk": "1.0.0", helper: "github:Alphainfix/AlphainO" },
    }),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "@orbit-labs-ai/orbit-in-obsidian", license: "MIT" },
        "node_modules/bad-agpl": { version: "1.0.0", license: "AGPL-3.0-only" },
        "node_modules/no-lic": { version: "1.0.0" },
        "node_modules/@alphainz/ui": {
          version: "0.1.0",
          license: "MIT",
          resolved: "https://github.com/Alphainfix/AlphainZ/archive/main.tgz",
        },
        "packages/linked": { link: true, resolved: "../local" },
      },
    }),
  }));

  const res = checkLockfileLicenses(dir);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some(e => /expected own package license "MIT"/.test(e)));
  assert.ok(res.errors.some(e => /forbidden dependency "@beaver\/sdk"/.test(e)));
  assert.ok(res.errors.some(e => /forbidden source specifier.*AlphainO/.test(e)));
  assert.ok(res.errors.some(e => /copyleft license forbidden.*"node_modules\/bad-agpl"/.test(e)));
  assert.ok(res.errors.some(e => /unapproved or missing license.*"node_modules\/no-lic"/.test(e)));
  assert.ok(res.errors.some(e => /forbidden package "node_modules\/@alphainz\/ui"/.test(e)));
  assert.ok(res.errors.some(e => /forbidden resolved source.*AlphainZ/.test(e)));
  assert.ok(res.errors.some(e => /unexpected local or linked dependency/.test(e)));
  assert.ok(res.errors.some(e => /dependency "helper" in dependencies is missing from lockfile/.test(e)));
});

test("verifies obsidianmd/obsidian-skills MIT attribution only when bundled", t => {
  const unbundled = createFixture(t, baseRepoFiles());
  const resNone = checkSkillsAttribution(unbundled);
  assert.equal(resNone.ok, true);
  assert.equal(resNone.bundled, false);

  const missingNotices = createFixture(t, baseRepoFiles({
    "Obsidian/orbit/src/skills/obsidian-markdown/SKILL.md": "---\nname: obsidian-markdown\n---\n",
  }));
  const resBad = checkSkillsAttribution(missingNotices);
  assert.equal(resBad.ok, false);
  assert.equal(resBad.bundled, true);
  assert.equal(resBad.errors.length, 2);

  const complete = createFixture(t, baseRepoFiles({
    "Obsidian/orbit/src/skills/obsidian-markdown/SKILL.md": "---\nname: obsidian-markdown\n---\n",
    "Obsidian/orbit/src/skills/LICENSE": "MIT License\nCopyright (c) Steph Ango\nPermission is hereby granted, free of charge, to any person obtaining a copy...",
    "Obsidian/orbit/THIRD_PARTY_NOTICES.txt": "obsidianmd/obsidian-skills — Copyright Steph Ango — License: MIT\n",
  }));
  const resGood = checkSkillsAttribution(complete);
  assert.equal(resGood.ok, true, resGood.errors.join("\n"));
  assert.equal(resGood.bundled, true);
});

test("Adapted-File Ledger accepts empty ledger and fully attested rows, rejects missing consent or Beaver checks", () => {
  const emptyLedger = [
    "## 7. Adapted-File Ledger (Dev.24 Active Tracking)",
    "",
    "| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    "| *(none yet)* | — | — | — | — | — | — |",
  ].join("\r\n");

  const emptyRes = checkAdaptedLedger(emptyLedger);
  assert.equal(emptyRes.ok, true, emptyRes.errors.join("\n"));
  assert.equal(emptyRes.adaptedCount, 0);

  const attestedLedger = [
    "## 7. Adapted-File Ledger",
    "| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    "| `Obsidian/orbit/src/modules/agent/tool_asks.ts` | `plugin/src/agents/tool_asks.ts` | `0b90227d` (v0.0.4) | Founder-written | yes | #130 | yes (https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/main/MIT_CONSENT.md) |",
  ].join("\n");

  const attestedRes = checkAdaptedLedger(attestedLedger);
  assert.equal(attestedRes.ok, true, attestedRes.errors.join("\n"));
  assert.equal(attestedRes.adaptedCount, 1);
  assert.equal(attestedRes.rows[0].target, "Obsidian/orbit/src/modules/agent/tool_asks.ts");
  assert.match(attestedRes.rows[0].consent, /MIT_CONSENT\.md/);

  const badLedger = [
    "## 7. Adapted-File Ledger",
    "| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    "| `Obsidian/orbit/src/modules/agent/asks.ts` | `plugin/src/agents/asks.ts` | `0b90227d` | Founder-written | no | #130 | yes |",
    "| `scripts/outside.mjs` | — | badsha | Founder-written | yes | #131 | pending |",
  ].join("\n");

  const badRes = checkAdaptedLedger(badLedger);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.adaptedCount, 2);
  assert.ok(badRes.errors.some(e => /Beaver Imports Stripped/.test(e)));
  assert.ok(badRes.errors.some(e => /MIT Consent Recorded must cite an archived reference/.test(e)));
  assert.ok(badRes.errors.some(e => /target path must lie under Obsidian\/orbit\//.test(e)));
  assert.ok(badRes.errors.some(e => /Source Commit must be a 7-40 char git SHA/.test(e)));

  assert.equal(checkAdaptedLedger("# No table here").ok, false);
});

test("Adapted-File Ledger accepts explicit zero-Beaver confirmations and rejects bare N/A, none, no, pending or tbd", () => {
  const header = [
    "## 7. Adapted-File Ledger (Dev.24 Active Tracking)",
    "| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  const ledgerWith = cell => [
    ...header,
    "| `Obsidian/orbit/src/shared/rewrite.ts` | `Obsidian/orbit-personal/plugins/orbit-assistant/src/edit-review.js` | `268481163` | Alphainfix-original (MIT consent) | " + cell + " | `agent/own-tools` | Yes (`PR #23 #issuecomment-8173720791`, 2026-12-29) |",
  ].join("\n");

  for (const good of [
    "N/A (zero Beaver code)",
    "N/A (no Beaver code)",
    "N/A (zero Beaver imports)",
    "N/A - zero Beaver code",
    "n/a (0 Beaver code)",
    "zero Beaver code",
    "No Beaver imports",
  ]) {
    const res = checkAdaptedLedger(ledgerWith(good));
    assert.equal(res.ok, true, `${good}: ${res.errors.join("; ")}`);
    assert.equal(res.adaptedCount, 1);
  }
  for (const bad of ["N/A", "n/a", "none", "no", "pending", "tbd", "", "no, Beaver imports remain", "unstripped", "N/A (Beaver code present)"]) {
    const res = checkAdaptedLedger(ledgerWith(bad));
    assert.equal(res.ok, false, `${bad} must be rejected`);
    assert.ok(res.errors.some(e => /Beaver Imports Stripped/.test(e)));
  }
});

test("Adapted-File Ledger rejects negation, pending, extra-text and unclosed-paren bypasses in Beaver confirmation cells", () => {
    const header = [
      "## 7. Adapted-File Ledger",
      "| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
      "| --- | --- | --- | --- | --- | --- | --- |",
    ];
    const ledgerWith = cell => [...header, `| \`Obsidian/orbit/src/shared/rewrite.ts\` | \`plugin/src/edits/review.ts\` | \`268481163\` | Alphainfix-original | ${cell} | \`agent/own-tools\` | Yes (\`PR #23 #issuecomment-8173720791\`, 2026-12-29) |`].join("\n");
    const bypasses = [
      "no Beaver imports stripped",
      "No Beaver code stripped",
      "0 Beaver imports stripped",
      "zero Beaver imports stripped",
      "N/A (no Beaver imports stripped)",
      "N/A (zero Beaver code; still imports @beaver/ui)",
      "N/A (zero Beaver code, pending review)",
      "N/A (no Beaver code — not stripped)",
      "N/A (zero Beaver code",
      "Yes (not stripped)",
      "Yes, pending",
      "N/A (still uses Beaver)",
      "no Beaver stripped",
      "not stripped",
    ];
    for (const cell of bypasses) {
      const res = checkAdaptedLedger(ledgerWith(cell));
      assert.equal(res.ok, false, `${cell} must be rejected`);
      assert.ok(res.errors.some(e => /Beaver Imports Stripped/.test(e)), cell);
    }
    for (const clean of ["Yes", "Stripped", "Verified", "True", "Yes (checked)", "N/A (zero Beaver code)"]) {
      const res = checkAdaptedLedger(ledgerWith(clean));
      assert.equal(res.ok, true, `${clean}: ${res.errors.join("; ")}`);
    }
  });

test("Adapted-File Ledger accepts the real round provenance.md section 7 rows with zero-Beaver wording", () => {
  const realRows = [
    "## 7. Adapted-File Ledger (Dev.24 Active Tracking)",
    "",
    "| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    "| `Obsidian/orbit/src/modules/alphaino/kept-passage.ts` | `Obsidian/orbit-personal/plugins/orbit-assistant/src/kept-selection.js` (PR #23; CSS Highlight helpers adapted) | `268481163` (PR #23) | Alphainfix-original (MIT consent) | N/A (zero Beaver code) | `agent/chat-shelf` | Yes (`PR #23 #issuecomment-8173720791`, 2026-12-29) |",
    "| `Obsidian/orbit/src/shared/rewrite.ts` | `Obsidian/orbit-personal/plugins/orbit-assistant/src/edit-review.js` (PR #23; rewrite-risk thresholds and line-multiset check adapted) | `268481163` (PR #23) | Alphainfix-original (MIT consent) | N/A (zero Beaver code) | `agent/own-tools` | Yes (`PR #23 #issuecomment-8173720791`, 2026-12-29) |",
  ].join("\n");
  const res = checkAdaptedLedger(realRows);
  assert.equal(res.ok, true, res.errors.join("\n"));
  assert.equal(res.adaptedCount, 2);
});

test("adapted ledger rejects placeholder targets and omitted or unconsented adapted files", t => {
  const header = [
    "## 7. Adapted-File Ledger",
    "| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  const placeholderTarget = checkAdaptedLedger([
    ...header,
    "|  | `plugin/src/agents/asks.ts` | `0b90227d` | Founder-written | N/A (zero Beaver code) | #130 | yes (https://example.org/consent) |",
  ].join("\n"));
  assert.equal(placeholderTarget.ok, false);
  assert.ok(placeholderTarget.errors.some(error => /missing Target Path/.test(error)));

  const committed = readFileSync(join(repoRoot, "docs/provenance.md"), "utf8");
  const targets = {
    "Obsidian/orbit/src/modules/alphaino/kept-passage.ts": "export const kept = true;\n",
    "Obsidian/orbit/src/shared/rewrite.ts": "export const risk = true;\n",
  };
  const unconsented = createFixture(t, baseRepoFiles({
    ...targets,
    "docs/provenance.md": committed.replace("Yes (`PR #23 #issuecomment-8173720791`, 2026-12-29)", "pending"),
  }));
  const consent = checkProvenance({ rootDir: unconsented });
  assert.equal(consent.ok, false);
  assert.ok(consent.errors.some(error => /MIT Consent Recorded/.test(error)));

  const omitted = createFixture(t, baseRepoFiles({
    ...targets,
    "docs/provenance.md": committed.split("\n").filter(line => !line.startsWith("| `Obsidian/orbit/src/shared/rewrite.ts`")).join("\n"),
  }));
  const missing = checkProvenance({ rootDir: omitted });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some(error => /missing adapted file "Obsidian\/orbit\/src\/shared\/rewrite\.ts"/.test(error)));
});

test("commit ledger policy flags AlphainO citations without clean-room note when ledger is empty", () => {
  const flagged = checkCommitLedgerPolicy([
    { sha: "1234567890abcdef", message: "feat(agent): adapt AlphainO permission checks" },
  ], 0);
  assert.equal(flagged.ok, false);
  assert.match(flagged.errors[0], /1234567890ab.*clean-room/);

  const cleanRoom = checkCommitLedgerPolicy([
    { sha: "abcdef1234567890", message: "feat(agent): implement AlphainO worker clean-room from behavior only" },
  ], 0);
  assert.equal(cleanRoom.ok, true);

  const withLedger = checkCommitLedgerPolicy([
    { sha: "1234567890abcdef", message: "feat(agent): adapt AlphainO permission checks" },
  ], 1);
  assert.equal(withLedger.ok, true);
});

test("CLI exit codes: 0 on pass, 1 on provenance violation, 2 on invalid arguments or missing files", t => {
  const out = [];
  const err = [];
  const io = { stdout: m => out.push(m), stderr: m => err.push(m) };

  const badDir = createFixture(t, baseRepoFiles({
    "Obsidian/orbit/src/bad.ts": 'import x from "@beaver/core";\n',
  }));
  assert.equal(runProvenanceCli(["--root", badDir], io), 1);
  assert.match(err.at(-1), /@beaver\//);

  const cleanDir = createFixture(t, baseRepoFiles({
    "ledger.md": [
      "## 7. Adapted-File Ledger",
      "| Target Path | Source Path | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| *(none yet)* | — | — | — | — | — | — |",
    ].join("\n"),
  }));
  assert.equal(runProvenanceCli(["--root", cleanDir, "--ledger", join(cleanDir, "ledger.md"), "--json"], io), 0);
  const json = JSON.parse(out.at(-1));
  assert.equal(json.ok, true);
  assert.equal(json.checks.adaptedLedger.checked, true);

  assert.equal(runProvenanceCli(["--unknown-flag"], io), 2);
  assert.equal(runProvenanceCli(["extra-positional"], io), 2);
  assert.equal(runProvenanceCli(["--root", cleanDir, "--ledger", join(cleanDir, "does-not-exist.md")], io), 2);
  assert.equal(runProvenanceCli(["--root", join(cleanDir, "no-such-dir")], io), 2);
});
