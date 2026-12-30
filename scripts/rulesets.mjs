import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const folder = new URL("../.github/rulesets/", import.meta.url);
export const rulesets = readdirSync(folder).filter(file => file.endsWith(".json"))
  .map(file => JSON.parse(readFileSync(new URL(file, folder))));

function reviewed(p) {
  return Number.isInteger(p?.required_approving_review_count) && p.required_approving_review_count >= 1 &&
    p.dismiss_stale_reviews_on_push === true && p.require_last_push_approval === true &&
    p.required_review_thread_resolution === true && Array.isArray(p.allowed_merge_methods) &&
    p.allowed_merge_methods.length === 1 && p.allowed_merge_methods[0] === "merge";
}

export function validateRulesets(list) {
  if (!Array.isArray(list) || !list.length) throw new Error("Expected a non-empty ruleset list");
  let hasReview = false;
  const names = new Set();
  let verified = false;
  for (const row of list) {
    const refs = row?.conditions?.ref_name;
    const invalid = () => new Error(`Invalid branch ruleset: ${row?.name ?? "unnamed"}`);
    if (typeof row?.name !== "string" || !row.name.trim() || names.has(row.name) ||
        row.target !== "branch" || row.enforcement !== "active" ||
        !Array.isArray(row.bypass_actors) || row.bypass_actors.length ||
        !Array.isArray(refs?.include) || refs.include.length !== 1 || refs.include[0] !== "refs/heads/main" ||
        !Array.isArray(refs.exclude) || refs.exclude.length ||
        !Array.isArray(row.rules) || !row.rules.length) throw invalid();
    names.add(row.name);
    const types = new Set(row.rules.map(rule => rule?.type));
    if (types.size !== row.rules.length) throw invalid();
    for (const rule of row.rules) {
      if (!rule?.type || typeof rule.type !== "string") throw invalid();
      const { type, parameters } = rule;
      if (type === "pull_request") {
        if (!types.has("deletion") || !types.has("non_fast_forward") || !reviewed(parameters)) throw invalid();
        hasReview = true;
      }
      if (type === "required_status_checks") {
        const checks = parameters?.required_status_checks;
        if (verified || parameters?.strict_required_status_checks_policy !== true || !Array.isArray(checks) || checks.length !== 1 ||
            checks[0]?.context !== "Verify" || checks[0].integration_id !== 15368) throw new Error("Invalid required Verify check on main");
        verified = true;
      }
    }
  }
  if (!hasReview) throw new Error("Missing pull request review on main");
  if (!verified) throw new Error("Missing required Verify check on main");
  return list;
}

function request(method, path, data) {
  const args = ["api", "--method", method, "repos/Orbit-Labs-AI/Orbit-in-Obsidian" + path];
  if (data) args.push("--input", "-");
  return JSON.parse(execFileSync("gh", args, { input: JSON.stringify(data), timeout: 30000 }));
}

export function apply(api) {
  validateRulesets(rulesets);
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
  if (!args.length) console.log(JSON.stringify(validateRulesets(rulesets), null, 2));
  else if (args.join(" ") === "--apply") apply(request);
  else throw new Error("Usage: node scripts/rulesets.mjs [--apply]");
}
