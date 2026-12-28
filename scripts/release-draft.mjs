import { execFileSync } from "node:child_process";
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

export function verifyFiles(tag, folder) {
  releaseLine(tag);
  const required = new Set(["main.js", "manifest.json"]);
  if (!lstatSync(folder).isDirectory()) throw new Error("Expected a new bundle directory");
  for (const file of readdirSync(folder)) {
    const stat = lstatSync(join(folder, file));
    if ((!required.delete(file) && file !== "styles.css") || !stat.isFile() || !stat.size) {
      throw new Error(`Unexpected, empty or linked asset: ${file}`);
    }
  }
  if (required.size) throw new Error(`Missing ${[...required].join(", ")}`);
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json")));
  if (manifest.id !== "orbit" || manifest.version !== tag) throw new Error("Wrong plugin or version in manifest");
}

if (import.meta.main) {
  const [mode, tag, folder] = process.argv.slice(2);
  if (mode === "source" && tag && !folder) verifySource(tag);
  else if (mode === "files" && tag && folder) verifyFiles(tag, folder);
  else throw new Error("Usage: node scripts/release-draft.mjs source TAG | files TAG DIRECTORY");
}
