import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BUILD_FILES, CHECKSUMS_FILE } from "../Obsidian/installer/editions.mjs";
import { zipArchive } from "../Obsidian/installer/package-release.mjs";
import { isOrbitVersion } from "./release-draft.mjs";

const NOTICES_FILE = "THIRD_PARTY_NOTICES.txt";
const SHORT_SHA = /^[0-9a-f]{7,40}$/;

function isRegularFile(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  return Boolean(stat?.isFile()) && !stat.isSymbolicLink();
}

function insideGitWorkTree(folder) {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) {
      const workTree = insideGitWorkTree(realpathSync(at));
      if (workTree) return workTree;
    }
    if (dirname(at) === at) return null;
  }
}

function resolveShortSha(sha, env) {
  const raw = sha || env.GITHUB_SHA || execFileSync("git", ["rev-parse", "--short=9", "HEAD"], { encoding: "utf8", timeout: 10000 }).trim();
  const normalized = raw.trim().toLowerCase();
  if (!SHORT_SHA.test(normalized)) throw new Error(`Invalid commit SHA for main package artifact: ${raw}`);
  return normalized.slice(0, 9);
}

export function stageMainPackage({
  out,
  from = "Obsidian/orbit/dist",
  notices = "Obsidian/orbit/THIRD_PARTY_NOTICES.txt",
  sha = "",
  allowInsideRepo = false,
  env = process.env,
  writeOutput = (key, value) => {
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`);
  },
  log = console.log
}) {
  if (!out) throw new Error("Usage: node scripts/stage-main-package.mjs --out <folder> [--from <dist>] [--notices <file>] [--sha <sha>]");
  const target = resolve(out);
  if (!allowInsideRepo) {
    const workTree = insideGitWorkTree(target);
    if (workTree) throw new Error(`${target} is inside the Git work tree ${workTree}; stage artifacts outside the repository`);
  }
  const targetStat = lstatSync(target, { throwIfNoEntry: false });
  if (targetStat && (!targetStat.isDirectory() || readdirSync(target).length)) {
    throw new Error(`Expected an empty staging folder: ${target}`);
  }

  const shortSha = resolveShortSha(sha, env);
  const artifactName = `orbit-main-${shortSha}`;
  const zipName = `${artifactName}.zip`;

  const staged = new Map();
  for (const name of BUILD_FILES) {
    const source = join(resolve(from), name);
    if (!isRegularFile(source)) throw new Error(`Missing built package file: ${source}`);
    const data = readFileSync(source);
    if (!data.length) throw new Error(`Empty built package file: ${source}`);
    staged.set(name, data);
  }

  const noticePath = resolve(notices);
  if (!isRegularFile(noticePath)) throw new Error(`Missing third-party notices file: ${noticePath}`);
  const noticeData = readFileSync(noticePath);
  if (!noticeData.length) throw new Error(`Empty third-party notices file: ${noticePath}`);
  staged.set(NOTICES_FILE, noticeData);

  const manifest = JSON.parse(staged.get("manifest.json").toString("utf8"));
  if (manifest?.id !== "orbit" || !isOrbitVersion(manifest.version)) {
    throw new Error(`Unexpected manifest metadata in ${join(resolve(from), "manifest.json")}`);
  }

  const zipData = zipArchive([
    { name: "orbit/" },
    ...Array.from(staged, ([name, data]) => ({ name: `orbit/${name}`, data }))
  ]);
  staged.set(zipName, zipData);

  mkdirSync(target, { recursive: true });
  const names = [...staged.keys()].sort();
  const sums = [];
  for (const name of names) {
    const data = staged.get(name);
    writeFileSync(join(target, name), data, { flag: "wx", mode: 0o644 });
    sums.push(`${createHash("sha256").update(data).digest("hex")}  ${name}`);
  }
  writeFileSync(join(target, CHECKSUMS_FILE), `${sums.join("\n")}\n`, { flag: "wx", mode: 0o644 });

  writeOutput("short_sha", shortSha);
  writeOutput("artifact_name", artifactName);
  log(`Staged ${artifactName} (${manifest.version}) in ${target}: ${[...names, CHECKSUMS_FILE].join(", ")}`);
  return { out: target, shortSha, artifactName, zipName, version: manifest.version, files: [...names, CHECKSUMS_FILE] };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        out: { type: "string" },
        from: { type: "string" },
        notices: { type: "string" },
        sha: { type: "string" }
      },
      allowPositionals: false
    });
    stageMainPackage(values);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
