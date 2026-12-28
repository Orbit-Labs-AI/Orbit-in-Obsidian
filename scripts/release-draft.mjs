import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 30000 }).trim();

export function releaseLine(tag) {
  if (!/^0\.1\.(?:0|[1-9]\d*)(?:-dev\.[1-9]\d*)?$/.test(tag)) throw new Error("Expected a bare Orbit version tag");
  return tag.includes("-dev.") ? "next" : "main";
}

export function verifySource(tag, read = git) {
  const branch = releaseLine(tag);
  const head = read("rev-parse", "HEAD");
  if (read("rev-parse", "--verify", `refs/tags/${tag}^{commit}`) !== head) throw new Error("Tag differs from checkout");
  const history = read("rev-list", "--first-parent", "refs/remotes/origin/" + branch);
  if (!history.split("\n").includes(head)) throw new Error(`Not on the first-parent history of ${branch}`);
  if (branch === "main" && read("show", "-s", "--format=%P", head).split(" ").length !== 2) {
    throw new Error("A stable release requires a merge commit on main");
  }
}

const sha256Hex = data => createHash("sha256").update(data).digest("hex");

function verifyFileMap(expected, actual, label) {
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) throw new Error(`Invalid ${label} in release.json`);
  const keys = Object.keys(expected).sort();
  const actualKeys = Object.keys(actual).sort();
  if (JSON.stringify(keys) !== JSON.stringify(actualKeys)) throw new Error(`Mismatched ${label} entries in release.json`);
  for (const key of keys) {
    const item = expected[key];
    if (!item || item.size !== actual[key].size || item.sha256 !== actual[key].sha256) {
      throw new Error(`Mismatched ${label} digest for ${key} in release.json`);
    }
  }
}

export function verifyFiles(tag, folder) {
  releaseLine(tag);
  if (!lstatSync(folder).isDirectory()) throw new Error("Expected a new bundle directory");
  const entries = readdirSync(folder).sort();
  const packaged = entries.includes("SHA256SUMS");
  const archive = `orbit-${tag}.zip`;
  const required = packaged
    ? new Set([
        "main.js", "manifest.json", archive, "release.json", "SHA256SUMS",
        "install.sh", "install.ps1", "Install-Orbit.command", "Install-Orbit.cmd",
        "orbit-installer-macos-linux.zip", "orbit-installer-windows.zip",
      ])
    : new Set(["main.js", "manifest.json"]);
  for (const file of entries) {
    const stat = lstatSync(join(folder, file));
    if ((!required.delete(file) && file !== "styles.css") || !stat.isFile() || !stat.size) {
      throw new Error(`Unexpected, empty or linked asset: ${file}`);
    }
  }
  if (required.size) throw new Error(`Missing ${[...required].join(", ")}`);
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  if (manifest.id !== "orbit" || manifest.version !== tag) throw new Error("Wrong plugin or version in manifest");
  if (!packaged) return;
  const digests = Object.fromEntries(
    entries.filter(file => file !== "SHA256SUMS").map(file => {
      const data = readFileSync(join(folder, file));
      return [file, { size: data.length, sha256: sha256Hex(data) }];
    }),
  );
  const sumLines = readFileSync(join(folder, "SHA256SUMS"), "utf8").trimEnd().split("\n");
  const listed = new Map();
  for (const line of sumLines) {
    const match = /^([0-9a-f]{64})  ([^\s/]+)$/.exec(line);
    if (!match || listed.has(match[2])) throw new Error(`Invalid SHA256SUMS line: ${line}`);
    listed.set(match[2], match[1]);
  }
  if (listed.size !== Object.keys(digests).length) throw new Error("SHA256SUMS file count mismatch");
  for (const [file, info] of Object.entries(digests)) {
    if (listed.get(file) !== info.sha256) throw new Error(`SHA256SUMS mismatch for ${file}`);
  }
  const descriptor = JSON.parse(readFileSync(join(folder, "release.json"), "utf8"));
  if (
    descriptor.schema !== 1 || descriptor.id !== "orbit" || descriptor.version !== tag
    || descriptor.tag !== `orbit-v${tag}` || descriptor.prerelease !== tag.includes("-")
    || descriptor.archive !== archive
  ) throw new Error("Invalid release.json metadata");
  const pluginNames = ["main.js", "manifest.json", ...(entries.includes("styles.css") ? ["styles.css"] : [])];
  verifyFileMap(descriptor.pluginFiles, Object.fromEntries(pluginNames.map(n => [n, digests[n]])), "pluginFiles");
  verifyFileMap(descriptor.assets, Object.fromEntries(Object.entries(digests).filter(([n]) => n !== "release.json")), "assets");
}

if (import.meta.main) {
  const [mode, tag, folder] = process.argv.slice(2);
  if (mode === "source" && tag && !folder) verifySource(tag);
  else if (mode === "files" && tag && folder) verifyFiles(tag, folder);
  else throw new Error("Usage: node scripts/release-draft.mjs source TAG | files TAG DIRECTORY");
}
