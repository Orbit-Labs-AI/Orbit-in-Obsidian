import { statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkDistribution } from "../Obsidian/orbit/scripts/distribution.ts";
import { checkProvenance } from "./provenance-guard.mjs";

async function checkRulesets() {
  const { rulesets } = await import("./rulesets.mjs");
  const unreviewed = new Set(["main", "next", "orbit-collab", "orbit-personal"].map(name => "refs/heads/" + name));
  let verified = false;
  for (const row of rulesets) {
    const refs = row.conditions?.ref_name;
    if (!row.name?.trim() || row.target !== "branch" || row.enforcement !== "active" || row.bypass_actors?.length !== 0 ||
        !Array.isArray(refs?.include) || !refs.include.length || refs.exclude?.length !== 0 || !Array.isArray(row.rules)) {
      throw new Error(`Invalid branch ruleset: ${row.name ?? "unnamed"}`);
    }
    for (const { type, parameters } of row.rules) {
      if (type === "pull_request" && parameters?.required_approving_review_count >= 1) {
        for (const ref of refs.include) unreviewed.delete(ref);
      }
      if (type === "required_status_checks" && refs.include.includes("refs/heads/next") &&
          parameters?.required_status_checks?.some(check => check.context === "Verify")) verified = true;
    }
  }
  const errors = [];
  if (unreviewed.size) errors.push(`Missing pull request review: ${[...unreviewed].join(", ")}`);
  if (!verified) errors.push("Missing required Verify check on next");
  return { errors };
}

async function run(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: {
      "check-public": { type: "boolean" }, ledger: { type: "string" }, json: { type: "boolean" },
    } }));
    if (!values["check-public"]) throw new Error("Missing --check-public");
    if (values.ledger !== undefined && !statSync(values.ledger, { throwIfNoEntry: false })?.isFile()) {
      throw new Error("Expected a ledger file");
    }
  } catch (error) {
    console.error(error.message);
    console.error("Usage: node scripts/public-readiness.mjs --check-public [--ledger FILE] [--json]");
    return 2;
  }

  const errors = [];
  const checks = {
    provenance: () => checkProvenance({ ledgerPath: values.ledger }),
    distribution: () => checkDistribution(resolve(import.meta.dirname, "../Obsidian/orbit")),
    rulesets: checkRulesets,
  };
  for (const [name, check] of Object.entries(checks)) {
    try {
      const result = await check();
      for (const error of result.errors) errors.push(`${name}: ${error}`);
    } catch (error) {
      errors.push(`${name}: ${error.message}`);
    }
  }
  const ok = errors.length === 0;
  if (values.json) console.log(JSON.stringify({ ok, errors }));
  else if (ok) console.log("Public readiness checks passed: provenance, distribution and local rulesets.");
  else console.error(errors.join("\n"));
  return ok ? 0 : 1;
}

if (import.meta.main) process.exitCode = await run(process.argv.slice(2));
