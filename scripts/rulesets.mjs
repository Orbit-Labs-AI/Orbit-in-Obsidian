import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const folder = new URL("../.github/rulesets/", import.meta.url);
export const rulesets = readdirSync(folder).filter(file => file.endsWith(".json"))
  .map(file => JSON.parse(readFileSync(new URL(file, folder))));

function request(method, path, data) {
  const args = ["api", "--method", method, "repos/Orbit-Labs-AI/Orbit-in-Obsidian" + path];
  if (data) args.push("--input", "-");
  return JSON.parse(execFileSync("gh", args, { input: JSON.stringify(data), timeout: 30000 }));
}

export function apply(api) {
  const repo = api("GET", "");
  if (repo.visibility !== "public" || !repo.permissions?.admin) {
    throw new Error("A repository administrator can apply these rules only after the repository is public");
  }
  const current = api("GET", "/rulesets?includes_parents=false&per_page=100");
  if (current.length === 100) throw new Error("Review the full ruleset list before updating it");
  const updates = rulesets.map(ruleset => {
    const matches = current.filter(row => row.name === ruleset.name);
    if (matches.length > 1) throw new Error("Ambiguous ruleset: " + ruleset.name);
    return { id: matches[0]?.id, ruleset };
  });
  for (const { id, ruleset } of updates) {
    if (id) api("PUT", "/rulesets/" + id, ruleset);
    else api("POST", "/rulesets", ruleset);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (!args.length) console.log(JSON.stringify(rulesets, null, 2));
  else if (args.join(" ") === "--apply") apply(request);
  else throw new Error("Usage: node scripts/rulesets.mjs [--apply]");
}
