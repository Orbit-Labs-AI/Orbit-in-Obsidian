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
const markdownNoticeEn = "THIRD_PARTY_NOTICES.md";
const markdownNoticeZh = "THIRD_PARTY_NOTICES.zh-CN.md";
const divider = "----------------------------------------------------------------";

export type LockfilePackageNotice = {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly dev: boolean;
  readonly optional: boolean;
  readonly bundled: boolean;
};

export type LockfileNoticeSummary = {
  readonly totalEntries: number;
  readonly packages: readonly LockfilePackageNotice[];
};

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

function cell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function collectLockfilePackages(
  repoRoot: string,
  bundledPackages: readonly BundledPackageNotice[],
): LockfileNoticeSummary {
  const lockPath = join(repoRoot, "package-lock.json");
  if (!existsSync(lockPath)) throw new Error(`package-lock.json is missing at ${lockPath}`);
  const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as {
    packages?: Record<string, { version?: unknown; license?: unknown; dev?: unknown; optional?: unknown }>;
  };
  const bundledIds = new Set(bundledPackages.map(pkg => `${pkg.name}@${pkg.version}`));
  const byId = new Map<string, { name: string; version: string; license: string; dev: boolean; optional: boolean; bundled: boolean }>();
  let totalEntries = 0;

  for (const [pkgPath, entry] of Object.entries(parsed.packages ?? {})) {
    if (!pkgPath) continue;
    totalEntries += 1;
    const marker = "node_modules/";
    const idx = pkgPath.lastIndexOf(marker);
    const name = idx === -1 ? pkgPath : pkgPath.slice(idx + marker.length);
    const version = typeof entry.version === "string" && entry.version.trim() ? entry.version.trim() : "unknown";
    const license = typeof entry.license === "string" && entry.license.trim() ? entry.license.trim() : "UNKNOWN";
    const dev = entry.dev === true;
    const optional = entry.optional === true;
    const id = `${name}@${version}`;
    const existing = byId.get(id);
    if (existing) {
      existing.dev = existing.dev && dev;
      existing.optional = existing.optional && optional;
      if (existing.license === "UNKNOWN" && license !== "UNKNOWN") existing.license = license;
    } else {
      byId.set(id, { name, version, license, dev, optional, bundled: bundledIds.has(id) });
    }
  }

  const packages = [...byId.values()].sort((a, b) => compareAscii(a.name, b.name) || compareAscii(a.version, b.version));
  return { totalEntries, packages };
}

function licenseCounts(packages: readonly LockfilePackageNotice[]): readonly (readonly [string, number])[] {
  const counts = new Map<string, number>();
  for (const pkg of packages) counts.set(pkg.license, (counts.get(pkg.license) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || compareAscii(a[0], b[0]));
}

function scopeLabel(pkg: LockfilePackageNotice, lang: "en" | "zh"): string {
  if (pkg.bundled) return lang === "en" ? "bundled" : "已打包";
  if (pkg.dev && pkg.optional) return lang === "en" ? "dev, optional" : "开发、可选";
  if (pkg.dev) return lang === "en" ? "dev" : "开发";
  if (pkg.optional) return lang === "en" ? "runtime, optional" : "未打包运行时、可选";
  return lang === "en" ? "unbundled runtime" : "未打包运行时";
}

export function renderNoticesMarkdown(
  staticEntries: readonly StaticNoticeEntry[],
  bundledPackages: readonly BundledPackageNotice[],
  lockfile: LockfileNoticeSummary,
  lang: "en" | "zh",
): string {
  const isZh = lang === "zh";
  const counts = licenseCounts(lockfile.packages);
  const bundledCount = bundledPackages.length;
  const devCount = lockfile.packages.filter(pkg => !pkg.bundled && pkg.dev).length;
  const otherCount = lockfile.packages.length - bundledCount - devCount;

  const lines: string[] = isZh
    ? [
      "# 第三方声明",
      "",
      "[English](THIRD_PARTY_NOTICES.md) | 简体中文",
      "",
      "本文件由 `npm run notices`（`Obsidian/orbit/scripts/notices.ts`）根据 `package-lock.json`、`Obsidian/orbit/scripts/notices/static.json` 以及 `main.js` 和内嵌 Worker 的 esbuild 构建元数据自动生成，并由 `npm run check:notices` 校验是否最新。所有已打包依赖与内置数据表的完整许可原文见 `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`。",
      "",
      "## 摘要",
      "",
      "| 项目 | 数量 |",
      "| --- | ---: |",
      `| 内置静态数据表 | ${staticEntries.length} |`,
      `| 打包进插件的 npm 包 | ${bundledCount} |`,
      `| ` + "`package-lock.json`" + ` 解析条目总数 | ${lockfile.totalEntries} |`,
      `| 去重后的 npm 包（` + "`name@version`" + `） | ${lockfile.packages.length} |`,
      `| 未打包的开发与构建依赖 | ${devCount} |`,
      `| 其他未打包依赖 | ${otherCount} |`,
      "",
      "## 内置静态数据",
      "",
      "| 名称 | 版本 | 使用位置 | 许可证 | 来源 |",
      "| --- | --- | --- | --- | --- |",
      ...staticEntries.map(entry =>
        `| ${cell(entry.name)} | ${cell(entry.version)} | ` + "`" + entry.usedIn + "`" + ` | ` + "`" + entry.license + "`" + ` | ${cell(entry.sources.join(", "))} |`,
      ),
      "",
      "## 打包进插件的 npm 包",
      "",
      "| 包名 | 版本 | 许可证 | 作者或版权 | 来源 |",
      "| --- | --- | --- | --- | --- |",
      ...bundledPackages.map(pkg => {
        const owner = pkg.copyright.length ? pkg.copyright.join("; ") : (pkg.author ?? "—");
        return `| ` + "`" + pkg.name + "`" + ` | ` + "`" + pkg.version + "`" + ` | ` + "`" + pkg.license + "`" + ` | ${cell(owner)} | ${cell(pkg.source)} |`;
      }),
      "",
      "## 锁文件许可证分布",
      "",
      "| 许可证 | 包数量 |",
      "| --- | ---: |",
      ...counts.map(([lic, count]) => `| ` + "`" + lic + "`" + ` | ${count} |`),
      "",
      "## `package-lock.json` 完整清单",
      "",
      "| 包名 | 版本 | 许可证 | 用途范围 |",
      "| --- | --- | --- | --- |",
      ...lockfile.packages.map(pkg =>
        `| ` + "`" + pkg.name + "`" + ` | ` + "`" + pkg.version + "`" + ` | ` + "`" + pkg.license + "`" + ` | ${scopeLabel(pkg, "zh")} |`,
      ),
    ]
    : [
      "# Third-Party Notices",
      "",
      "English | [简体中文](THIRD_PARTY_NOTICES.zh-CN.md)",
      "",
      "This file is generated by `npm run notices` (`Obsidian/orbit/scripts/notices.ts`) from `package-lock.json`, `Obsidian/orbit/scripts/notices/static.json`, and the esbuild metafiles of `main.js` and its embedded workers, and verified by `npm run check:notices`. Full verbatim license texts for all bundled dependencies and static data tables live in `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`.",
      "",
      "## Summary",
      "",
      "| Metric | Count |",
      "| --- | ---: |",
      `| Static data tables | ${staticEntries.length} |`,
      `| Bundled npm packages | ${bundledCount} |`,
      `| Resolved entries in ` + "`package-lock.json`" + ` | ${lockfile.totalEntries} |`,
      `| Unique npm packages (` + "`name@version`" + `) | ${lockfile.packages.length} |`,
      `| Unbundled dev and build packages | ${devCount} |`,
      `| Other unbundled packages | ${otherCount} |`,
      "",
      "## Static data attributions",
      "",
      "| Name | Version | Used in | License | Source |",
      "| --- | --- | --- | --- | --- |",
      ...staticEntries.map(entry =>
        `| ${cell(entry.name)} | ${cell(entry.version)} | ` + "`" + entry.usedIn + "`" + ` | ` + "`" + entry.license + "`" + ` | ${cell(entry.sources.join(", "))} |`,
      ),
      "",
      "## Bundled npm packages",
      "",
      "| Package | Version | License | Author or copyright | Source |",
      "| --- | --- | --- | --- | --- |",
      ...bundledPackages.map(pkg => {
        const owner = pkg.copyright.length ? pkg.copyright.join("; ") : (pkg.author ?? "—");
        return `| ` + "`" + pkg.name + "`" + ` | ` + "`" + pkg.version + "`" + ` | ` + "`" + pkg.license + "`" + ` | ${cell(owner)} | ${cell(pkg.source)} |`;
      }),
      "",
      "## Lockfile license breakdown",
      "",
      "| License | Packages |",
      "| --- | ---: |",
      ...counts.map(([lic, count]) => `| ` + "`" + lic + "`" + ` | ${count} |`),
      "",
      "## Complete `package-lock.json` inventory",
      "",
      "| Package | Version | License | Scope |",
      "| --- | --- | --- | --- |",
      ...lockfile.packages.map(pkg =>
        `| ` + "`" + pkg.name + "`" + ` | ` + "`" + pkg.version + "`" + ` | ` + "`" + pkg.license + "`" + ` | ${scopeLabel(pkg, "en")} |`,
      ),
    ];

  return `${lines.join("\n").trimEnd()}\n`;
}

export function verifyNoticesMarkdown(
  repoRoot: string,
  dir: string,
  metafiles: readonly Metafile[],
  options: NoticeOptions = {},
) {
  const staticEntries = options.staticEntries ?? staticNotices();
  const bundled = collectBundledPackages(dir, metafiles);
  const lockfile = collectLockfilePackages(repoRoot, bundled);
  const targets = [
    { file: markdownNoticeEn, expected: renderNoticesMarkdown(staticEntries, bundled, lockfile, "en") },
    { file: markdownNoticeZh, expected: renderNoticesMarkdown(staticEntries, bundled, lockfile, "zh") },
  ];
  for (const { file, expected } of targets) {
    const absPath = join(repoRoot, file);
    if (!existsSync(absPath)) throw new Error(`${file} is missing. Run "npm run notices" to generate it.`);
    const actual = readFileSync(absPath, "utf8").replace(/\r\n?/g, "\n");
    if (actual !== expected) {
      throw new Error(`${file} is out of date (differs at line ${firstDiffLine(actual, expected)}). Run "npm run notices" to update it.`);
    }
  }
  return { lockfileEntries: lockfile.totalEntries, uniquePackages: lockfile.packages.length };
}

export async function writeNoticesMarkdown(repoRoot: string, dir: string, options: NoticeOptions = {}) {
  const { compileBundle } = await import("./build.ts");
  const { metafiles } = await compileBundle(dir);
  const staticEntries = options.staticEntries ?? staticNotices();
  const bundled = collectBundledPackages(dir, metafiles);
  const lockfile = collectLockfilePackages(repoRoot, bundled);
  writeFileSync(join(repoRoot, markdownNoticeEn), renderNoticesMarkdown(staticEntries, bundled, lockfile, "en"), "utf8");
  writeFileSync(join(repoRoot, markdownNoticeZh), renderNoticesMarkdown(staticEntries, bundled, lockfile, "zh"), "utf8");
  return { lockfileEntries: lockfile.totalEntries, uniquePackages: lockfile.packages.length };
}

async function runCli() {
  try {
    const { values } = parseArgs({ options: { check: { type: "boolean" }, dir: { type: "string" } } });
    const targetDir = values.dir ? resolve(values.dir) : orbitRoot;
    const updateRootMarkdown = !values.dir;
    const repoRoot = resolve(orbitRoot, "../..");
    if (values.check) {
      const { compileBundle } = await import("./build.ts");
      const { metafiles } = await compileBundle(targetDir);
      const result = verifyNotices(targetDir, metafiles);
      if (updateRootMarkdown) {
        const md = verifyNoticesMarkdown(repoRoot, targetDir, metafiles);
        console.log(`${noticeFileName}, ${markdownNoticeEn}, and ${markdownNoticeZh} are up to date (${result.staticCount} static data notices, ${result.bundledCount} bundled packages, ${md.lockfileEntries} lockfile entries, ${result.bytes} bytes)`);
      } else {
        console.log(`${noticeFileName} is up to date (${result.staticCount} static data notices, ${result.bundledCount} bundled packages, ${result.bytes} bytes)`);
      }
    } else {
      const result = await writeNotices(targetDir);
      if (updateRootMarkdown) {
        const md = await writeNoticesMarkdown(repoRoot, targetDir);
        console.log(`Wrote ${noticeFileName}, ${markdownNoticeEn}, and ${markdownNoticeZh} (${result.staticCount} static data notices, ${result.bundledCount} bundled packages, ${md.lockfileEntries} lockfile entries, ${result.bytes} bytes)`);
      } else {
        console.log(`Wrote ${noticeFileName} (${result.staticCount} static data notices, ${result.bundledCount} bundled packages, ${result.bytes} bytes)`);
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (isEntryPoint(import.meta)) void runCli();
