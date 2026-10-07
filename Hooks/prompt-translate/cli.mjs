#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { translatePrompt } from "./shared/core.mjs";
import { formatPreview } from "./shared/preview.mjs";
import { completeWithPi } from "./pi/backend.mjs";
export { completeWithPi, finalResponse } from "./pi/backend.mjs";

export async function main(args = process.argv.slice(2)) {
  if (args.includes("--help")) {
    process.stdout.write([
      "Usage: node cli.mjs [--json] < input",
      "  default: plain prompt stdin; translated prompt stdout, original + translation preview stderr",
      "  --json:  plain prompt stdin; {status,text?,error?,usage?} stdout",
      "English bypasses translation locally. No confirmation is requested.",
      "Failure: exit 1, NO prompt on stdout (JSON mode emits status without text).",
      "Use before submitting to an agent, NOT as a Claude/Codex context-only hook.",
      "Backend: installed Pi (Claude's native backend is available only inside its plugin).",
      "Configuration: ~/.agents/hooks/prompt-translate/config.json",
      "",
    ].join("\n"));
    return;
  }
  if (args.length > 1 || args.some((arg) => arg !== "--json")) {
    throw new Error("Use no arguments, --json, or --help. Native Claude/Codex hooks cannot safely replace prompts.");
  }
  const text = readFileSync(0, "utf8");
  const result = await translatePrompt(text, { complete: completeWithPi });
  const failed = result.status === "failed" || result.status === "cancelled";
  if (failed) process.exitCode = 1;
  if (args[0] === "--json") {
    process.stdout.write(JSON.stringify(result) + "\n");
  } else {
    if (result.status === "translated") {
      process.stderr.write(formatPreview({ original: text, translated: result.text }) + "\n\n");
    } else if (failed) {
      process.stderr.write(formatPreview({ original: text, error: `Prompt NOT sent: ${result.error}` }) + "\n\n");
    }
    if (!failed) process.stdout.write(result.text);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`[prompt-translation] ${error.message}\n`);
    process.exitCode = 1;
  });
}
