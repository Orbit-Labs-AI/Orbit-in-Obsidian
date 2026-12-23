import { execFileSync } from "node:child_process";
import path from "node:path";
import { inputName, previousInputs, stamp } from "../../../orbit-testkit/impact.mjs";
import { environmentWithoutGit } from "../../../orbit-testkit/quiet-git.cjs";

function changedSince(root, ref) {
  const env = environmentWithoutGit();
  const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const base = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").trim();
  const changes = git("diff", "--no-renames", "--name-status", "-z", base, "--").split("\0");
  const names = new Set(git("ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean));
  const files = new Set(names);
  for (let i = 0; i + 1 < changes.length; i += 2) {
    files.add(changes[i + 1]);
    if (changes[i] !== "M") names.add(changes[i + 1]);
  }
  for (const name of names) files.add(path.posix.dirname(name));
  return files;
}

const bundle = /^Obsidian\/[^/]+\/(main\.js|styles\.css)$/;
const affectsBundles = name => name.startsWith("Obsidian/") && !/\/(test|docs)(\/|$)|\.md$/.test(name);

export function affectedTests(root, files, { changed, modules = [] }) {
  if (!changed && !modules.length) return files;
  const changes = changed ? changedSince(root, changed) : new Set();
  const targets = modules.map(file => {
    const name = inputName(root, path.resolve(file));
    if (!name) throw new Error("--module needs a path in the repository: " + file);
    return name;
  });
  const rebuild = [...changes, ...targets].some(affectsBundles);
  const current = new Map();
  const affected = ([name, value]) => {
    if (changes.has(name) || targets.some(target => target === "." || name === target || name.startsWith(target + "/"))) return true;
    if (rebuild && bundle.test(name)) return true;
    if (!current.has(name)) current.set(name, stamp(path.join(root, name)));
    return !value || value !== current.get(name);
  };
  return files.filter(file => {
    const inputs = previousInputs(root, inputName(root, file));
    return !inputs || Object.entries(inputs).some(affected);
  });
}
