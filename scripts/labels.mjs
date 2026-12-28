import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const repository = "Orbit-Labs-AI/Orbit-in-Obsidian";
export const labels = JSON.parse(readFileSync(new URL("../.github/labels.json", import.meta.url)));

export function changes(wanted, current) {
  const existing = new Map(current.map(label => [label.name.toLowerCase(), label]));
  const seen = new Set();
  const plan = [];
  for (const { name, color, description } of wanted) {
    if (!name || name.length > 50 || !/^[0-9a-f]{6}$/i.test(color) ||
        !description || description.length > 100 || seen.has(name.toLowerCase())) {
      throw new Error(`Invalid or duplicate label: ${name}`);
    }
    seen.add(name.toLowerCase());
    const before = existing.get(name.toLowerCase());
    if (!before) {
      plan.push({ method: "POST", path: "", body: { name, color, description } });
    } else if (before.name !== name || before.color.toLowerCase() !== color.toLowerCase() ||
               before.description !== description) {
      plan.push({ method: "PATCH", path: "/" + encodeURIComponent(before.name), body: { new_name: name, color, description } });
    }
  }
  return plan;
}

export function synchronize(args, execute = execFileSync) {
  if (args.length && args.join(" ") !== "--apply") throw new Error("Usage: node scripts/labels.mjs [--apply]");
  const endpoint = `repos/${repository}/labels`;
  const pages = execute("gh", ["api", "--paginate", "--slurp", endpoint + "?per_page=100"], { timeout: 30000 });
  const plan = changes(labels, JSON.parse(pages).flat());
  for (const { method, path, body } of plan) {
    console.log(method, body.new_name ?? body.name);
    if (args.length) {
      execute("gh", ["api", "--method", method, endpoint + path, "--input", "-"], {
        input: JSON.stringify(body), timeout: 30000
      });
    }
  }
  console.log(`${plan.length} label(s) ${args.length ? "synchronized" : "would change"}`);
}

if (import.meta.main) synchronize(process.argv.slice(2));
