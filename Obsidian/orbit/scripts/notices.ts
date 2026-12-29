import { isEntryPoint } from "./entry.ts";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { Metafile } from "esbuild";
import { APPROVED_LICENSES } from "./licenses.ts";

const orbitRoot = resolve(import.meta.dirname, "..");
const noticesDataDir = fileURLToPath(new URL("./notices", import.meta.url));
const noticeFileName = "THIRD_PARTY_NOTICES.txt";
const divider = "----------------------------------------------------------------";

export type StaticNoticeEntry = {
  readonly name: string;
  readonly version: string;
  readonly usedIn: string;
  readonly data: string;
  readonly sources: readonly string[];
  readonly license: string;
  readonly licenseUrl?: string;
  readonly copyright?: readonly string[];
  readonly notice?: string;
};

export type BundledPackageNotice = {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly source: string;
  readonly author?: string;
  readonly copyright: readonly string[];
  readonly notice?: string;
  readonly licenseText?: string;
};

export type NoticeOptions = {
  readonly staticEntries?: readonly StaticNoticeEntry[];
};

type ParsedLicense =
  | { readonly copyright: readonly string[]; readonly body: string; readonly verbatim?: undefined }
  | { readonly copyright: readonly string[]; readonly body?: undefined; readonly verbatim: string };

type RawPackageJson = Record<string, unknown>;

const bodyStartPatterns: Readonly<Record<string, RegExp>> = {
  MIT: /^[ \t]*Permission is hereby granted, free of charge,/im,
  ISC: /^[ \t]*Permission to use, copy, modify, and\/or distribute/im,
  "0BSD": /^[ \t]*Permission to use, copy, modify, and\/or distribute/im,
  "BSD-2-Clause": /^[ \t]*Redistribution and use in source and binary forms,/im,
  "BSD-3-Clause": /^[ \t]*Redistribution and use in source and binary forms,/im,
};

const canonicalLicenseFiles: Readonly<Record<string, string>> = {
  "Apache-2.0": "Apache-2.0.txt",
  MIT: "MIT.txt",
  "Unicode-3.0": "Unicode-3.0.txt",
};

const compareAscii = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const normalizeComparison = (text: string) => text.replace(/\r\n?/g, "\n").replace(/\s+/g, " ").trim();

function normalizeText(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").split("\n").map(line => line.replace(/[ \t]+$/g, "")).join("\n").replace(/^\n+|\n+$/g, "");
}

function dedent(text: string): string {
  const lines = text.split("\n");
  const indents = lines.filter(line => line.trim().length > 0).map(line => line.match(/^[ ]*/)?.[0].length ?? 0);
  const min = indents.length ? Math.min(...indents) : 0;
  return min > 0 ? lines.map(line => line.slice(min)).join("\n") : text;
}

function indentBlock(text: string, prefix: string): string {
  return text.split("\n").map(line => (line.length ? `${prefix}${line}` : "")).join("\n");
}

function readStringOrField(raw: unknown, field: string): string | undefined {
  if (typeof raw === "string") return raw.trim() || undefined;
  if (raw && typeof raw === "object" && field in raw) {
    const val = (raw as Record<string, unknown>)[field];
    if (typeof val === "string") return val.trim() || undefined;
  }
  return undefined;
}

export function formatBanner(noticesText: string): string {
  const escaped = noticesText.replace(/\r\n?/g, "\n").replaceAll("*/", "* /").trimEnd();
  return escaped ? `/*!\n${escaped}\n*/` : "";
}

export function staticNotices(): readonly StaticNoticeEntry[] {
  return JSON.parse(readFileSync(join(noticesDataDir, "static.json"), "utf8")) as StaticNoticeEntry[];
}

function loadCanonicalLicenses() {
  const map = new Map<string, { readonly norm: string; readonly text: string }>();
  for (const [id, file] of Object.entries(canonicalLicenseFiles)) {
    const text = normalizeText(readFileSync(join(noticesDataDir, file), "utf8"));
    map.set(id, { norm: normalizeComparison(text), text });
  }
  return map;
}

function packageRootFromPath(absPath: string): string | undefined {
  const normalized = absPath.replaceAll("\\", "/");
  const marker = "/node_modules/";
  const idx = normalized.lastIndexOf(marker);
  if (idx === -1) return undefined;
  const prefix = absPath.slice(0, idx + marker.length);
  const [first, second] = normalized.slice(idx + marker.length).split("/");
  if (!first) return undefined;
  return first.startsWith("@") ? (second ? join(prefix, first, second) : undefined) : join(prefix, first);
}

function normalizeRepoUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return "";
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) return `https://github.com/${url}`;
  if (url.startsWith("github:")) return `https://github.com/${url.slice(7)}`;
  if (url.startsWith("gitlab:")) return `https://gitlab.com/${url.slice(7)}`;
  if (url.startsWith("bitbucket:")) return `https://bitbucket.org/${url.slice(10)}`;
  if (url.startsWith("git+")) url = url.slice(4);
  if (url.startsWith("git://")) url = `https://${url.slice(6)}`;
  const scp = /^git@([^:]+):(.+)$/.exec(url);
  if (scp?.[1] && scp[2]) url = `https://${scp[1]}/${scp[2]}`;
  if (url.startsWith("ssh://git@")) url = `https://${url.slice(10)}`;
  return url.replace(/\.git$/, "");
}

function extractSource(pkg: RawPackageJson, name: string): string {
  const repoUrl = normalizeRepoUrl(readStringOrField(pkg.repository, "url") ?? "");
  const repoDir = pkg.repository && typeof pkg.repository === "object"
    ? readStringOrField((pkg.repository as Record<string, unknown>).directory, "") ?? ""
    : "";
  if (repoUrl) return repoDir ? `${repoUrl} (${repoDir})` : repoUrl;
  const homepage = readStringOrField(pkg.homepage, "");
  return homepage ?? `https://www.npmjs.com/package/${name}`;
}

function licenseRank(fileName: string): number {
  const lower = fileName.toLowerCase();
  const order = ["license", "license.txt", "license.md", "license.markdown"];
  const idx = order.indexOf(lower);
  return idx !== -1 ? idx : lower.startsWith("licence") ? 4 : 5;
}

function readPackageFiles(pkgDir: string): { readonly licenseFile?: string; readonly noticeText?: string } {
  const licenseCandidates: string[] = [];
  const noticeFiles: string[] = [];
  for (const name of readdirSync(pkgDir).sort(compareAscii)) {
    try {
      if (!statSync(join(pkgDir, name)).isFile()) continue;
    } catch {
      continue;
    }
    if (/^(?:licen[cs]e|copying)(?:\.(?:txt|md|markdown))?$/i.test(name)) licenseCandidates.push(name);
    else if (/^notice(?:\.(?:txt|md|markdown))?$/i.test(name)) noticeFiles.push(name);
  }
  licenseCandidates.sort((a, b) => licenseRank(a) - licenseRank(b) || compareAscii(a, b));
  const licenseName = licenseCandidates[0];
  const licenseFile = licenseName ? normalizeText(readFileSync(join(pkgDir, licenseName), "utf8")) : undefined;
  const notices = noticeFiles.map(name => normalizeText(readFileSync(join(pkgDir, name), "utf8"))).filter(Boolean);
  const noticeText = notices.length ? notices.join("\n\n") : undefined;
  return { ...(licenseFile ? { licenseFile } : {}), ...(noticeText ? { noticeText } : {}) };
}

function splitLicenseText(spdx: string, rawText: string): ParsedLicense {
  const clean = normalizeText(rawText);
  if (spdx === "Apache-2.0") {
    const start = clean.search(/Apache License\s*\n\s*Version 2\.0/i);
    const endMarker = "END OF TERMS AND CONDITIONS";
    const end = start === -1 ? -1 : clean.indexOf(endMarker, start);
    if (start !== -1 && end !== -1) {
      const before = clean.slice(0, start).trim();
      const terms = clean.slice(start, end + endMarker.length).trim();
      const after = clean.slice(end + endMarker.length).trim();
      const beforeLines = before ? before.split("\n").map(line => line.trim()).filter(Boolean) : [];
      const beforeOk = beforeLines.every(line => /^copyright\b|^[=\-*_]{3,}$/i.test(line));
      const afterOk = !after || /^APPENDIX:\s*How to apply the Apache License/i.test(after);
      if (beforeOk && afterOk) {
        const copyright = [
          ...beforeLines.filter(line => /^copyright\b/i.test(line)),
          ...after.split("\n").map(line => line.trim()).filter(line => /^copyright\b/i.test(line)),
        ].filter(line => !/\[yyyy\]|\[name of copyright owner\]/i.test(line));
        return { copyright, body: terms };
      }
    }
    return { copyright: [], verbatim: clean };
  }

  const pattern = bodyStartPatterns[spdx];
  if (!pattern) return { copyright: [], body: clean };
  const match = pattern.exec(clean);
  if (!match) return { copyright: [], verbatim: clean };
  const copyright = clean
    .slice(0, match.index)
    .split("\n")
    .map(line => line.trim())
    .filter(line => line.length > 0 && !/^[=\-*_]{3,}$/.test(line))
    .filter(line => !/^#{0,3}\s*(?:the\s+)?(?:mit|isc|0bsd|bsd(?:[- ][23][- ]clause)?)\s+licen[cs]e(?:\s*\([^)]+\))?\s*$/i.test(line));
  return { copyright, body: dedent(clean.slice(match.index).trim()) };
}

export function collectBundledPackages(dir: string, metafiles: readonly Metafile[]): BundledPackageNotice[] {
  const realDir = resolve(dir);
  const packageRoots = new Set<string>();
  for (const metafile of metafiles) {
    for (const output of Object.values(metafile.outputs)) {
      for (const inputKey of Object.keys(output.inputs)) {
        if (!/^[a-zA-Z]:[\\/]/.test(inputKey) && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(inputKey)) continue;
        const abs = resolve(realDir, inputKey);
        const rel = relative(realDir, abs).replaceAll("\\", "/");
        if (!rel.startsWith("..") && !rel.startsWith("node_modules/")) continue;
        const pkgRoot = packageRootFromPath(abs);
        if (pkgRoot) packageRoots.add(pkgRoot);
      }
    }
  }

  const byId = new Map<string, BundledPackageNotice>();
  for (const pkgRoot of [...packageRoots].sort(compareAscii)) {
    const manifestPath = join(pkgRoot, "package.json");
    if (!existsSync(manifestPath)) {
      throw new Error(`Bundled dependency at ${relative(realDir, pkgRoot) || pkgRoot} is missing package.json`);
    }
    const pkg = JSON.parse(readFileSync(manifestPath, "utf8")) as RawPackageJson;
    const name = readStringOrField(pkg.name, "") ?? "";
    const version = readStringOrField(pkg.version, "") ?? "";
    if (!name || !version) {
      throw new Error(`Bundled dependency at ${relative(realDir, pkgRoot) || pkgRoot} is missing name or version in package.json`);
    }
    const license = readStringOrField(pkg.license, "type");
    if (!license) throw new Error(`Bundled package ${name}@${version} has no license declared in package.json`);
    if (!APPROVED_LICENSES.has(license)) {
      throw new Error(`Bundled package ${name}@${version} uses unapproved license "${license}" (approved: ${[...APPROVED_LICENSES].join(", ")})`);
    }
    const id = `${name}@${version}`;
    if (byId.has(id)) continue;
    const { licenseFile, noticeText } = readPackageFiles(pkgRoot);
    const parsed = licenseFile ? splitLicenseText(license, licenseFile) : undefined;
    const author = readStringOrField(pkg.author, "name");
    byId.set(id, {
      name,
      version,
      license,
      source: extractSource(pkg, name),
      ...(author ? { author } : {}),
      copyright: parsed?.copyright ?? [],
      ...(noticeText ? { notice: noticeText } : {}),
      ...(licenseFile ? { licenseText: licenseFile } : {}),
    });
  }

  return [...byId.values()].sort((a, b) => compareAscii(a.name, b.name) || compareAscii(a.version, b.version));
}

export function renderNotices(
  staticEntries: readonly StaticNoticeEntry[],
  bundledPackages: readonly BundledPackageNotice[],
): string {
  const canonical = loadCanonicalLicenses();
  const usedShared = new Map<string, string>();
  const dynamicGroups = new Map<string, { readonly spdx: string; readonly norm: string; readonly text: string; count: number }>();

  const parsedByPkg = bundledPackages.map(pkg => {
    const parsed = pkg.licenseText ? splitLicenseText(pkg.license, pkg.licenseText) : undefined;
    if (parsed?.body) {
      const norm = normalizeComparison(parsed.body);
      const builtin = canonical.get(pkg.license);
      if (!builtin || builtin.norm !== norm) {
        const key = `${pkg.license}\0${norm}`;
        const existing = dynamicGroups.get(key);
        if (existing) existing.count += 1;
        else dynamicGroups.set(key, { spdx: pkg.license, norm, text: parsed.body, count: 1 });
      }
    }
    return { pkg, parsed };
  });

  const sharedDynamicBySpdx = new Map<string, { readonly norm: string; readonly text: string }>();
  const dynamicConflicts = new Set<string>();
  for (const group of dynamicGroups.values()) {
    if (group.count < 2) continue;
    if (dynamicConflicts.has(group.spdx) || sharedDynamicBySpdx.has(group.spdx)) {
      sharedDynamicBySpdx.delete(group.spdx);
      dynamicConflicts.add(group.spdx);
      continue;
    }
    sharedDynamicBySpdx.set(group.spdx, { norm: group.norm, text: group.text });
  }

  const lines: string[] = [
    "THIRD-PARTY NOTICES FOR ORBIT IN OBSIDIAN (Obsidian/orbit/)",
    "===========================================================",
    "",
    "This file is generated by `npm run notices` from the static third-party",
    "data attributions and the npm packages actually bundled into `main.js`",
    "and its embedded workers.",
  ];

  if (staticEntries.length) {
    lines.push("", divider, "STATIC DATA ATTRIBUTIONS", divider);
    for (const [index, entry] of staticEntries.entries()) {
      const pad = " ".repeat(`${index + 1}. `.length);
      lines.push("", `${index + 1}. ${entry.name} (${entry.version})`, `${pad}Used in: ${entry.usedIn}`, `${pad}Data: ${entry.data}`);
      for (const [i, src] of entry.sources.entries()) lines.push(i === 0 ? `${pad}Source: ${src}` : `${pad}        ${src}`);
      lines.push(`${pad}License: ${entry.licenseUrl ? `${entry.license} (${entry.licenseUrl})` : entry.license}`);
      if (entry.copyright?.length) lines.push(`${pad}Copyright:`, ...entry.copyright.map(line => `${pad}  ${line}`));
      if (entry.notice) lines.push(`${pad}Notice:`, indentBlock(normalizeText(entry.notice), `${pad}  `));
      const builtin = canonical.get(entry.license);
      if (!builtin) throw new Error(`Static notice "${entry.name}" references license "${entry.license}" without a canonical text file`);
      usedShared.set(entry.license, builtin.text);
      lines.push(`${pad}License text: See LICENSE TEXT: ${entry.license} below.`);
    }
  }

  lines.push("", divider, "BUNDLED NPM PACKAGES", divider);
  if (!parsedByPkg.length) lines.push("", "(none)");
  for (const [index, { pkg, parsed }] of parsedByPkg.entries()) {
    const pad = " ".repeat(`${index + 1}. `.length);
    lines.push("", `${index + 1}. ${pkg.name}@${pkg.version}`, `${pad}License: ${pkg.license}`, `${pad}Source: ${pkg.source}`);
    if (pkg.copyright.length) lines.push(`${pad}Copyright:`, ...pkg.copyright.map(line => `${pad}  ${line}`));
    else if (pkg.author) lines.push(`${pad}Author: ${pkg.author}`);
    if (pkg.notice) lines.push(`${pad}Notice:`, indentBlock(pkg.notice, `${pad}  `));
    const builtin = canonical.get(pkg.license);
    if (!parsed) {
      if (builtin) {
        usedShared.set(pkg.license, builtin.text);
        lines.push(`${pad}License text: See LICENSE TEXT: ${pkg.license} below.`);
      }
    } else if (parsed.body) {
      const norm = normalizeComparison(parsed.body);
      const dynamicShared = sharedDynamicBySpdx.get(pkg.license);
      if (builtin && builtin.norm === norm) {
        usedShared.set(pkg.license, builtin.text);
        lines.push(`${pad}License text: See LICENSE TEXT: ${pkg.license} below.`);
      } else if (dynamicShared && dynamicShared.norm === norm) {
        usedShared.set(pkg.license, dynamicShared.text);
        lines.push(`${pad}License text: See LICENSE TEXT: ${pkg.license} below.`);
      } else {
        lines.push(`${pad}License text:`, indentBlock(parsed.body, `${pad}  `));
      }
    } else if (parsed.verbatim) {
      lines.push(`${pad}License text:`, indentBlock(parsed.verbatim, `${pad}  `));
    }
  }

  if (usedShared.size) {
    lines.push("", divider, "LICENSE TEXTS", divider);
    for (const spdx of [...usedShared.keys()].sort(compareAscii)) {
      lines.push("", `=== ${spdx} ===`, "", usedShared.get(spdx)!);
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function parseBundledPackageIds(text: string): string[] {
  const header = `${divider}\nBUNDLED NPM PACKAGES\n${divider}`;
  const start = text.indexOf(header);
  if (start === -1) return [];
  const after = text.slice(start + header.length);
  const nextSection = after.indexOf(`\n${divider}\n`);
  const body = nextSection === -1 ? after : after.slice(0, nextSection);
  return [...body.matchAll(/^\d+\.\s+((?:@[^/\s]+\/)?[^@\s]+@\S+)$/gm)].map(m => m[1]!).filter(Boolean);
}

function firstDiffLine(actual: string, expected: string): number {
  const a = actual.split("\n");
  const b = expected.split("\n");
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i + 1;
  return 1;
}

export function verifyNotices(dir: string, metafiles: readonly Metafile[], options: NoticeOptions = {}) {
  const staticEntries = options.staticEntries ?? staticNotices();
  const bundled = collectBundledPackages(dir, metafiles);
  const expected = renderNotices(staticEntries, bundled);
  const noticePath = join(dir, noticeFileName);
  if (!existsSync(noticePath)) throw new Error(`${noticeFileName} is missing. Run "npm run notices" to generate it.`);
  const actual = readFileSync(noticePath, "utf8").replace(/\r\n?/g, "\n");
  if (actual !== expected) {
    const actualIds = parseBundledPackageIds(actual);
    const expectedIds = bundled.map(pkg => `${pkg.name}@${pkg.version}`);
    const actualSet = new Set(actualIds);
    const expectedSet = new Set(expectedIds);
    const missing = expectedIds.filter(id => !actualSet.has(id));
    const extra = actualIds.filter(id => !expectedSet.has(id));
    const details = [
      ...(missing.length ? [`missing: ${missing.join(", ")}`] : []),
      ...(extra.length ? [`extra: ${extra.join(", ")}`] : []),
    ];
    if (!details.length) details.push(`differs at line ${firstDiffLine(actual, expected)}`);
    throw new Error(`${noticeFileName} is out of date (${details.join("; ")}). Run "npm run notices" to update it.`);
  }
  return { bundledCount: bundled.length, staticCount: staticEntries.length, bytes: Buffer.byteLength(expected, "utf8") };
}

async function buildNotices(dir: string, options: NoticeOptions = {}) {
  const { compileBundle } = await import("./build.ts");
  const { metafiles } = await compileBundle(dir);
  const staticEntries = options.staticEntries ?? staticNotices();
  const bundled = collectBundledPackages(dir, metafiles);
  const text = renderNotices(staticEntries, bundled);
  return { text, metafiles, bundledCount: bundled.length, staticCount: staticEntries.length, bytes: Buffer.byteLength(text, "utf8") };
}

export async function generateNotices(dir = orbitRoot, options: NoticeOptions = {}): Promise<string> {
  return (await buildNotices(dir, options)).text;
}

export async function writeNotices(dir = orbitRoot, options: NoticeOptions = {}) {
  const result = await buildNotices(dir, options);
  writeFileSync(join(dir, noticeFileName), result.text, "utf8");
  return { bundledCount: result.bundledCount, staticCount: result.staticCount, bytes: result.bytes };
}

async function runCli() {
  try {
    const { values } = parseArgs({ options: { check: { type: "boolean" }, dir: { type: "string" } } });
    const targetDir = values.dir ? resolve(values.dir) : orbitRoot;
    if (values.check) {
      const { compileBundle } = await import("./build.ts");
      const { metafiles } = await compileBundle(targetDir);
      const result = verifyNotices(targetDir, metafiles);
      console.log(`${noticeFileName} is up to date (${result.staticCount} static data notices, ${result.bundledCount} bundled packages, ${result.bytes} bytes)`);
    } else {
      const result = await writeNotices(targetDir);
      console.log(`Wrote ${noticeFileName} (${result.staticCount} static data notices, ${result.bundledCount} bundled packages, ${result.bytes} bytes)`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (isEntryPoint(import.meta)) void runCli();
