import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

export const APPROVED_LICENSES = Object.freeze(new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "CC0-1.0",
  "BlueOak-1.0.0",
  "Unlicense",
]));

const COPYLEFT_RE = /^(?:A?GPL|LGPL|SSPL|EUPL|MPL|CDDL|EPL|CPL|OSL|CPAL|CC-BY-SA)(?:$|-|\.)/i;
const FORBIDDEN_PACKAGE_RE = /(?:^|\/)@(?:beaver|alphainz)\//i;
const FORBIDDEN_REPO_URL_RE = /\b(?:alphaino|alphainz|beaver-zotero)\b/i;

export const FORBIDDEN_TOKENS = Object.freeze([
  { id: "beaver-pkg", label: "@beaver/", pattern: /@beaver\//i },
  { id: "alphainz-pkg", label: "@alphainz/", pattern: /@alphainz\//i },
  { id: "beaver-css", label: "beaver.css", pattern: /\bbeaver\.css\b/i },
  { id: "alphainz-root", label: "alphainz-root", pattern: /\balphainz-root\b/i },
  { id: "alphainz-env", label: "ALPHAINZ_PACKAGES", pattern: /\bALPHAINZ_PACKAGES\b/ },
  { id: "alphaino-env", label: "ALPHAINO_DIR", pattern: /\bALPHAINO_DIR\b/ },
  { id: "assistant-runtime", label: "assistant-runtime.js", pattern: /\bassistant-runtime\.js\b/i },
]);

const DYNAMIC_LOADER_RULES = Object.freeze([
  {
    id: "new-function",
    label: "new Function",
    pattern: /\bnew\s+(?:(?:globalThis|window|self)\s*\.\s*)?\(?\s*Function\s*\)?\s*\(/,
  },
  {
    id: "call-function",
    label: "Function(...)",
    pattern: /(?:^|[^.\w$])(?:(?:globalThis|window|self)\s*\.\s*)?Function\s*\(/,
  },
  {
    id: "reflect-function",
    label: "Reflect.construct(Function, ...)",
    pattern: /\bReflect\s*\.\s*construct\s*\(\s*(?:(?:globalThis|window|self)\s*\.\s*)?Function\b/,
  },
]);

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "coverage", "test-results", "playwright-report"]);
const SELF_FILES = new Set(["scripts/provenance-guard.mjs", "scripts/provenance-guard.test.mjs"]);
export const COMMITTED_LEDGER_PATH = "docs/provenance.md";
export const LEDGER_FILES = Object.freeze(new Set([
  COMMITTED_LEDGER_PATH,
  "docs/provenance.zh-CN.md",
  "docs/provenance-manifest.csv",
]));
export const REQUIRED_ADAPTED_TARGETS = Object.freeze([
  "Obsidian/orbit/src/modules/alphaino/kept-passage.ts",
  "Obsidian/orbit/src/shared/rewrite.ts",
]);
const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".pdf", ".docx",
  ".zip", ".tgz", ".gz", ".woff", ".woff2", ".ttf", ".otf", ".eot", ".mp3", ".mp4", ".wasm",
]);
const SKILL_DIR_RE = /(?:^|\/)obsidian-skills(?:\/|$)|(?:^|\/)skills\/(?:obsidian-markdown|json-canvas|obsidian-bases|obsidian-cli|defuddle)(?:\/|\.)/i;
const SKILL_REF_RE = /obsidianmd\/obsidian-skills/i;

function toPosix(filePath) {
  return filePath.split(sep).join("/");
}

function isBinaryBuffer(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function hasBinaryExtension(relPosix) {
  const dot = relPosix.lastIndexOf(".");
  if (dot < 0) return false;
  return BINARY_EXTS.has(relPosix.slice(dot).toLowerCase());
}

function collectFiles(rootDir, relDir) {
  const start = join(rootDir, relDir);
  if (!existsSync(start)) return [];
  const stat = lstatSync(start);
  if (!stat.isDirectory()) return [];
  const results = [];
  const stack = [start];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = toPosix(relative(rootDir, full));
      results.push({ full, rel });
    }
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

function isProductionLoaderTarget(rel) {
  return rel.startsWith("Obsidian/orbit/src/")
    || rel.startsWith("Obsidian/orbit/scripts/")
    || rel.startsWith("Obsidian/orbit/server/")
    || rel.startsWith("scripts/")
    || rel.startsWith("Obsidian/installer/");
}

function findLineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function checkForbiddenReferences(rootDir) {
  const roots = ["Obsidian/orbit", "scripts", "Obsidian/installer", "docs"];
  const files = roots.flatMap(dir => collectFiles(rootDir, dir));
  const errors = [];
  let scannedFiles = 0;

  for (const { full, rel } of files) {
    if (SELF_FILES.has(rel) || LEDGER_FILES.has(rel) || hasBinaryExtension(rel)) continue;
    const raw = readFileSync(full);
    if (isBinaryBuffer(raw)) continue;
    scannedFiles += 1;
    const text = raw.toString("utf8");

    for (const rule of FORBIDDEN_TOKENS) {
      const match = rule.pattern.exec(text);
      if (match) {
        const line = findLineNumber(text, match.index);
        errors.push(`${rel}:${line}: forbidden provenance reference "${rule.label}"`);
      }
    }

    if (isProductionLoaderTarget(rel)) {
      for (const rule of DYNAMIC_LOADER_RULES) {
        const match = rule.pattern.exec(text);
        if (match) {
          const line = findLineNumber(text, match.index);
          errors.push(`${rel}:${line}: forbidden dynamic plugin loading via "${rule.label}"`);
        }
      }
    }
  }

  return { ok: errors.length === 0, scannedFiles, errors };
}

function tokenizeSpdx(expr) {
  const tokens = [];
  const re = /\(|\)|\bAND\b|\bOR\b|\bWITH\b|[^\s()]+/g;
  for (const match of expr.matchAll(re)) tokens.push(match[0]);
  return tokens;
}

export function evaluateSpdxLicense(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    return { approved: false, copyleft: false, reason: "missing" };
  }
  const tokens = tokenizeSpdx(raw.trim());
  let pos = 0;

  function parseOr() {
    let left = parseAnd();
    while (pos < tokens.length && tokens[pos] === "OR") {
      pos += 1;
      const right = parseAnd();
      const approved = left.approved || right.approved;
      const copyleft = !approved && (left.copyleft || right.copyleft);
      left = { approved, copyleft };
    }
    return left;
  }

  function parseAnd() {
    let left = parsePrimary();
    while (pos < tokens.length && tokens[pos] === "AND") {
      pos += 1;
      const right = parsePrimary();
      const approved = left.approved && right.approved;
      const copyleft = left.copyleft || right.copyleft;
      left = { approved, copyleft };
    }
    return left;
  }

  function parsePrimary() {
    if (pos >= tokens.length) return { approved: false, copyleft: false, invalid: true };
    const token = tokens[pos];
    if (token === "(") {
      pos += 1;
      const inner = parseOr();
      if (tokens[pos] !== ")") return { approved: false, copyleft: false, invalid: true };
      pos += 1;
      return inner;
    }
    if (token === ")" || token === "AND" || token === "OR" || token === "WITH") {
      return { approved: false, copyleft: false, invalid: true };
    }
    pos += 1;
    if (pos < tokens.length && tokens[pos] === "WITH") {
      pos += 1;
      if (pos >= tokens.length || tokens[pos] === ")" || tokens[pos] === "AND" || tokens[pos] === "OR") {
        return { approved: false, copyleft: false, invalid: true };
      }
      pos += 1;
    }
    const base = token.endsWith("+") ? token.slice(0, -1) : token;
    if (COPYLEFT_RE.test(base)) return { approved: false, copyleft: true };
    if (APPROVED_LICENSES.has(base)) return { approved: true, copyleft: false };
    return { approved: false, copyleft: false };
  }

  const result = parseOr();
  if (result.invalid || pos !== tokens.length) {
    return { approved: false, copyleft: COPYLEFT_RE.test(raw), reason: "unparseable" };
  }
  return {
    approved: result.approved,
    copyleft: !result.approved && result.copyleft,
    reason: result.approved ? "approved" : result.copyleft ? "copyleft" : "unapproved",
  };
}

function readJsonFile(fullPath, relPath, errors) {
  try {
    return JSON.parse(readFileSync(fullPath, "utf8"));
  } catch (error) {
    errors.push(`${relPath}: invalid JSON (${error.message})`);
    return null;
  }
}

export function checkLockfileLicenses(rootDir) {
  const errors = [];
  const manifests = [];
  const lockfiles = [];
  let checkedPackages = 0;

  for (const rel of ["package.json", "Obsidian/orbit/package.json"]) {
    const full = join(rootDir, rel);
    if (!existsSync(full)) continue;
    manifests.push(rel);
    const data = readJsonFile(full, rel, errors);
    if (!data) continue;
    if (data.name && data.license !== "MIT") {
      errors.push(`${rel}: expected own package license "MIT", found ${JSON.stringify(data.license ?? null)}`);
    }
    for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      const deps = data[section];
      if (!deps || typeof deps !== "object") continue;
      for (const [dep, spec] of Object.entries(deps)) {
        if (FORBIDDEN_PACKAGE_RE.test(dep)) {
          errors.push(`${rel}: forbidden dependency "${dep}" in ${section}`);
        }
        if (typeof spec === "string" && FORBIDDEN_REPO_URL_RE.test(spec)) {
          errors.push(`${rel}: forbidden source specifier for "${dep}" (${spec})`);
        }
      }
    }
  }

  const lockedPackages = new Set();
  for (const rel of ["package-lock.json", "Obsidian/orbit/package-lock.json"]) {
    const full = join(rootDir, rel);
    if (!existsSync(full)) continue;
    lockfiles.push(rel);
    const lock = readJsonFile(full, rel, errors);
    if (!lock) continue;
    const packages = lock.packages;
    if (!packages || typeof packages !== "object") {
      errors.push(`${rel}: missing "packages" map in lockfile`);
      continue;
    }
    for (const [pkgPath, entry] of Object.entries(packages)) {
      if (!pkgPath) continue;
      checkedPackages += 1;
      lockedPackages.add(pkgPath);
      if (entry?.link || !pkgPath.startsWith("node_modules/")) {
        errors.push(`${rel}: unexpected local or linked dependency "${pkgPath}"`);
        continue;
      }
      if (FORBIDDEN_PACKAGE_RE.test(pkgPath)) {
        errors.push(`${rel}: forbidden package "${pkgPath}"`);
      }
      if (typeof entry?.resolved === "string" && FORBIDDEN_REPO_URL_RE.test(entry.resolved)) {
        errors.push(`${rel}: forbidden resolved source for "${pkgPath}" (${entry.resolved})`);
      }
      const verdict = evaluateSpdxLicense(entry?.license);
      if (!verdict.approved) {
        const display = entry?.license ?? "missing";
        if (verdict.copyleft) {
          errors.push(`${rel}: copyleft license forbidden for "${pkgPath}" (${display})`);
        } else {
          errors.push(`${rel}: unapproved or missing license for "${pkgPath}" (${display})`);
        }
      }
    }
  }

  if (manifests.includes("package.json") && !lockfiles.includes("package-lock.json")) {
    const rootManifest = readJsonFile(join(rootDir, "package.json"), "package.json", []);
    const hasDeps = rootManifest && ["dependencies", "devDependencies", "optionalDependencies"]
      .some(k => rootManifest[k] && Object.keys(rootManifest[k]).length > 0);
    if (hasDeps) errors.push("package-lock.json: missing root lockfile for declared npm dependencies");
  } else if (lockfiles.length > 0) {
    for (const rel of manifests) {
      const data = readJsonFile(join(rootDir, rel), rel, []);
      if (!data) continue;
      for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
        const deps = data[section];
        if (!deps || typeof deps !== "object") continue;
        for (const dep of Object.keys(deps)) {
          if (!lockedPackages.has(`node_modules/${dep}`)) {
            errors.push(`${rel}: dependency "${dep}" in ${section} is missing from lockfile`);
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, checkedPackages, lockfiles, manifests, errors };
}

function findSkillLicense(rootDir, skillRelFiles) {
  const checkedDirs = new Set();
  const orbitRoot = resolve(rootDir, "Obsidian/orbit");
  for (const rel of skillRelFiles) {
    let dir = dirname(resolve(rootDir, rel));
    while (dir.startsWith(orbitRoot + sep)) {
      if (!checkedDirs.has(dir)) {
        checkedDirs.add(dir);
        for (const candidate of ["LICENSE", "LICENSE.md", "LICENSE.txt"]) {
          const full = join(dir, candidate);
          if (!existsSync(full)) continue;
          const text = readFileSync(full, "utf8");
          if (/Steph Ango/i.test(text) && /Permission is hereby granted, free of charge/i.test(text)) {
            return toPosix(relative(rootDir, full));
          }
        }
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

export function checkSkillsAttribution(rootDir) {
  const orbitFiles = collectFiles(rootDir, "Obsidian/orbit")
    .filter(({ rel }) => !rel.startsWith("Obsidian/orbit/test/") && rel !== "Obsidian/orbit/THIRD_PARTY_NOTICES.txt");
  const matched = [];

  for (const { full, rel } of orbitFiles) {
    if (hasBinaryExtension(rel)) continue;
    if (SKILL_DIR_RE.test(rel)) {
      matched.push(rel);
      continue;
    }
    if (rel.startsWith("Obsidian/orbit/src/") || rel.startsWith("Obsidian/orbit/skills/")) {
      const raw = readFileSync(full);
      if (!isBinaryBuffer(raw) && SKILL_REF_RE.test(raw.toString("utf8"))) {
        matched.push(rel);
      }
    }
  }

  if (matched.length === 0) {
    return { ok: true, bundled: false, files: [], errors: [] };
  }

  const errors = [];
  const licenseFile = findSkillLicense(rootDir, matched);
  if (!licenseFile) {
    errors.push("Obsidian/orbit: bundled obsidianmd/obsidian-skills files require Steph Ango's verbatim MIT LICENSE alongside the skills");
  }

  const noticesPath = join(rootDir, "Obsidian/orbit/THIRD_PARTY_NOTICES.txt");
  if (!existsSync(noticesPath)) {
    errors.push("Obsidian/orbit/THIRD_PARTY_NOTICES.txt: missing notices file required for bundled obsidianmd/obsidian-skills");
  } else {
    const notices = readFileSync(noticesPath, "utf8");
    if (!/obsidian-skills/i.test(notices) || !/Steph Ango/i.test(notices) || !/\bMIT\b/.test(notices)) {
      errors.push("Obsidian/orbit/THIRD_PARTY_NOTICES.txt: must preserve Steph Ango / obsidian-skills MIT attribution");
    }
  }

  return { ok: errors.length === 0, bundled: true, files: matched, errors };
}

function splitMarkdownRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return null;
  const inner = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let buf = "";
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] === "\\" && inner[i + 1] === "|") {
      buf += "|";
      i += 1;
    } else if (inner[i] === "|") {
      cells.push(buf.trim());
      buf = "";
    } else {
      buf += inner[i];
    }
  }
  cells.push(buf.trim());
  return cells;
}

function stripCell(cell) {
  let text = String(cell ?? "").trim();
  while (
    (text.startsWith("**") && text.endsWith("**") && text.length >= 4)
    || (text.startsWith("__") && text.endsWith("__") && text.length >= 4)
    || (text.startsWith("*") && text.endsWith("*") && text.length >= 2)
    || (text.startsWith("_") && text.endsWith("_") && text.length >= 2)
    || (text.startsWith("`") && text.endsWith("`") && text.length >= 2)
  ) {
    const step = (text.startsWith("**") || text.startsWith("__")) ? 2 : 1;
    text = text.slice(step, -step).trim();
  }
  return text.replace(/`([^`]+)`/g, "$1").trim();
}

function isPlaceholder(value) {
  const clean = stripCell(value);
  return !clean || /^(?:\(none(?:\s+yet)?\)|none|n\/a|—|-+|tbd|todo|\?)$/i.test(clean);
}

function hasBalancedParens(value) {
  let depth = 0;
  for (const char of value) {
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

const zeroBeaverClause = /^(?:(?:n\/a\s*\(\s*(?:zero|no|none|without|0)\s+(?:third[- ]party\s+)?@?beaver\s+(?:code|imports?|files?|dependencies)\s*\))|(?:n\/a\s*[—–:-]\s*(?:zero|no|none|without|0)\s+(?:third[- ]party\s+)?@?beaver\s+(?:code|imports?|files?|dependencies))|(?:(?:zero|no|none|without|0)\s+(?:third[- ]party\s+)?@?beaver\s+(?:code|imports?|files?|dependencies)))$/i;
const beaverNegation = /\b(?:not|never|no|none|pending|tbd|todo|unstripped|unverified|missing|still|remain|remains|remaining|left|keep|keeps|kept|present|unremoved|awaiting|waiting|except|but|unless|imported)\b|@(?:beaver|alphainz)/i;

function confirmsBeaverStripped(value) {
  const clean = stripCell(value);
  if (!hasBalancedParens(clean)) return false;
  if (/^(?:yes|true|verified|stripped)\b/i.test(clean)) return !beaverNegation.test(clean);
  return zeroBeaverClause.test(clean);
}

function hasArchivedConsentReference(cell) {
  const clean = stripCell(cell);
  if (isPlaceholder(clean)) return false;
  if (/^(?:no|false|pending|unverified|missing)\b/i.test(clean)) return false;
  const hasRef = /https?:\/\/\S+|#\d+|\b(?:commit|pr|issue|signed|file:)\s*[\w./#-]+/i.test(clean);
  const affirmative = /^(?:yes|recorded|approved|verified|granted|signed)\b/i.test(clean) || /^https?:\/\//i.test(clean);
  return affirmative && hasRef;
}

export function checkAdaptedLedger(markdown, options = {}) {
  const requireConsent = options.requireConsent ?? true;
  const requiredTargets = options.requiredTargets ?? [];
  const lines = String(markdown).split(/\r?\n/);
  const errors = [];
  const rows = [];

  let sectionStart = lines.findIndex(line => /^##\s+7\b/i.test(line.trim()));
  if (sectionStart < 0) sectionStart = 0;

  let headerIndex = -1;
  let headers = null;
  for (let i = sectionStart; i < lines.length; i += 1) {
    if (i > sectionStart && /^##\s+/.test(lines[i].trim())) break;
    const cells = splitMarkdownRow(lines[i]);
    if (!cells || cells.length < 5) continue;
    const joined = cells.join(" ").toLowerCase();
    if (joined.includes("target path") && joined.includes("mit consent")) {
      headerIndex = i;
      headers = cells.map(c => c.toLowerCase());
      break;
    }
  }

  if (headerIndex < 0 || !headers) {
    errors.push("Adapted-File Ledger: missing section 7 table with Target Path and MIT Consent columns");
    return { ok: false, adaptedCount: 0, rows: [], errors };
  }

  const col = key => headers.findIndex(h => h.includes(key));
  const iTarget = col("target path");
  const iSource = col("source path");
  const iCommit = col("source commit");
  const iBeaver = col("beaver");
  const iConsent = col("mit consent");

  if ([iTarget, iSource, iCommit, iBeaver, iConsent].some(idx => idx < 0)) {
    errors.push("Adapted-File Ledger: table must include Target Path, Source Path, Source Commit, Beaver Imports Stripped, and MIT Consent Recorded columns");
    return { ok: false, adaptedCount: 0, rows: [], errors };
  }

  let dataIndex = headerIndex + 1;
  if (dataIndex < lines.length && /^\|\s*:?-{3,}/.test(lines[dataIndex].trim())) {
    dataIndex += 1;
  }

  let rowNum = 0;
  for (let i = dataIndex; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("|")) break;
    const cells = splitMarkdownRow(trimmed);
    if (!cells) break;
    const target = stripCell(cells[iTarget] ?? "");
    const source = stripCell(cells[iSource] ?? "");
    const commit = stripCell(cells[iCommit] ?? "");
    const beaver = stripCell(cells[iBeaver] ?? "");
    const consent = stripCell(cells[iConsent] ?? "");
    if ([target, source, commit, beaver, consent].every(isPlaceholder)) continue;
    rowNum += 1;
    rows.push({ row: rowNum, target, source, commit, beaver, consent });

    if (isPlaceholder(target)) {
      errors.push(`Adapted-File Ledger row ${rowNum}: missing Target Path`);
    } else if (!target.startsWith("Obsidian/orbit/")) {
      errors.push(`Adapted-File Ledger row ${rowNum} (${target}): target path must lie under Obsidian/orbit/`);
    }
    if (isPlaceholder(source)) {
      errors.push(`Adapted-File Ledger row ${rowNum} (${target}): missing Source Path`);
    }
    if (isPlaceholder(commit) || !/\b[0-9a-f]{7,40}\b/i.test(commit)) {
      errors.push(`Adapted-File Ledger row ${rowNum} (${target}): Source Commit must be a 7-40 char git SHA`);
    }
    if (!confirmsBeaverStripped(beaver)) {
      errors.push(`Adapted-File Ledger row ${rowNum} (${target}): Beaver Imports Stripped must be confirmed ("yes" or an explicit zero-Beaver statement)`);
    }
    if (requireConsent && !hasArchivedConsentReference(consent)) {
      errors.push(`Adapted-File Ledger row ${rowNum} (${target}): MIT Consent Recorded must cite an archived reference (URL, PR/issue #id, commit SHA, or signed file)`);
    }
  }

  for (const required of requiredTargets) {
    if (!rows.some(row => row.target === required)) {
      errors.push(`Adapted-File Ledger: missing adapted file "${required}"`);
    }
  }

  return { ok: errors.length === 0, adaptedCount: rows.length, rows, errors };
}

export function checkCommitLedgerPolicy(commits, adaptedCount) {
  const errors = [];
  if (adaptedCount > 0) {
    return { ok: true, commitCount: commits.length, errors };
  }
  for (const commit of commits) {
    const text = String(commit.message ?? "");
    if (/\balphaino\b/i.test(text) && !/\bclean[-\s]room\b/i.test(text)) {
      const shortSha = String(commit.sha ?? "unknown").slice(0, 12);
      errors.push(`Commit ${shortSha}: mentions AlphainO without stating "clean-room" while Adapted-File Ledger is empty`);
    }
  }
  return { ok: errors.length === 0, commitCount: commits.length, errors };
}

function readGitCommits(rootDir, range) {
  const raw = execFileSync("git", ["log", "--format=%H%x1f%B%x1e", range], {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30000,
  });
  return raw.split("\x1e").map(chunk => chunk.trim()).filter(Boolean).map(chunk => {
    const sepIndex = chunk.indexOf("\x1f");
    if (sepIndex < 0) return { sha: "", message: chunk };
    return { sha: chunk.slice(0, sepIndex).trim(), message: chunk.slice(sepIndex + 1).trim() };
  });
}

export function checkProvenance(options = {}) {
  const rootDir = resolve(options.rootDir ?? resolve(import.meta.dirname, ".."));
  const forbiddenReferences = checkForbiddenReferences(rootDir);
  const lockfileLicenses = checkLockfileLicenses(rootDir);
  const skillsAttribution = checkSkillsAttribution(rootDir);

  let ledgerPath = options.ledgerPath;
  if (ledgerPath === undefined && options.defaultLedger !== false) {
    const committed = join(rootDir, COMMITTED_LEDGER_PATH);
    if (existsSync(committed)) ledgerPath = committed;
  }

  let adaptedLedger = { ok: true, checked: false, ledgerPath: null, adaptedCount: 0, rows: [], errors: [] };
  if (ledgerPath !== undefined) {
    const fullLedger = resolve(ledgerPath);
    if (!existsSync(fullLedger) || !lstatSync(fullLedger).isFile()) {
      throw new Error(`Ledger file not found: ${fullLedger}`);
    }
    const markdown = readFileSync(fullLedger, "utf8");
    const requiredTargets = REQUIRED_ADAPTED_TARGETS.filter(target => existsSync(join(rootDir, target)));
    const ledgerResult = checkAdaptedLedger(markdown, { requireConsent: options.requireConsent ?? true, requiredTargets });
    adaptedLedger = { ...ledgerResult, checked: true, ledgerPath: fullLedger };
  }

  let commitLedgerPolicy = { ok: true, checked: false, commitCount: 0, errors: [] };
  if (options.commits || options.commitRange) {
    const commits = options.commits ?? readGitCommits(rootDir, options.commitRange);
    const commitResult = checkCommitLedgerPolicy(commits, adaptedLedger.adaptedCount);
    commitLedgerPolicy = { ...commitResult, checked: true };
  }

  const errors = [
    ...forbiddenReferences.errors,
    ...lockfileLicenses.errors,
    ...skillsAttribution.errors,
    ...adaptedLedger.errors,
    ...commitLedgerPolicy.errors,
  ];

  return {
    ok: errors.length === 0,
    rootDir,
    scannedFiles: forbiddenReferences.scannedFiles,
    checks: {
      forbiddenReferences,
      lockfileLicenses,
      skillsAttribution,
      adaptedLedger,
      commitLedgerPolicy,
    },
    errors,
  };
}

export function runProvenanceCli(argv, io = {}) {
  const stdout = io.stdout ?? (msg => console.log(msg));
  const stderr = io.stderr ?? (msg => console.error(msg));
  const usage = "Usage: node scripts/provenance-guard.mjs [--root DIR] [--ledger FILE] [--commits BASE..HEAD] [--json]";

  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        root: { type: "string" },
        ledger: { type: "string" },
        commits: { type: "string" },
        json: { type: "boolean", default: false },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    stderr(`${error.message}\n${usage}`);
    return 2;
  }

  const rootDir = resolve(parsed.values.root ?? resolve(import.meta.dirname, ".."));
  if (!existsSync(rootDir) || !lstatSync(rootDir).isDirectory()) {
    stderr(`Root directory not found: ${rootDir}`);
    return 2;
  }

  let ledgerPath;
  if (parsed.values.ledger !== undefined) {
    ledgerPath = resolve(parsed.values.ledger);
    if (!existsSync(ledgerPath) || !lstatSync(ledgerPath).isFile()) {
      stderr(`Ledger file not found: ${ledgerPath}`);
      return 2;
    }
  }

  let report;
  try {
    report = checkProvenance({
      rootDir,
      ledgerPath,
      commitRange: parsed.values.commits,
    });
  } catch (error) {
    stderr(error.message);
    return 2;
  }

  if (parsed.values.json) {
    stdout(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    const ledgerSummary = report.checks.adaptedLedger.checked
      ? `, ledger ${report.checks.adaptedLedger.adaptedCount} adapted`
      : "";
    stdout(`Provenance guard passed: ${report.scannedFiles} files, ${report.checks.lockfileLicenses.checkedPackages} lockfile packages${ledgerSummary}`);
  } else {
    stderr(`Provenance guard failed (${report.errors.length} issue${report.errors.length === 1 ? "" : "s"}):\n- ${report.errors.join("\n- ")}`);
  }

  return report.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = runProvenanceCli(process.argv.slice(2));
}
