#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { translatePrompt } from "./core.mjs";
import { formatPreview } from "./preview.mjs";

export function finalResponse(jsonLines) {
  let last;
  for (const line of jsonLines.split("\n")) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === "message_end" && event.message?.role === "assistant") last = event.message;
  }
  if (!last) throw new Error("Translation backend returned no assistant response");
  return last;
}

// External agents reuse the installed Pi provider/authentication, but run NO
// extensions, tools, context files, or persistent sessions. Never spawn Claude
// or Codex from their own hooks. No auth.json parsing or credential copying.
export async function completeWithPi(context, { signal, config }) {
  const managed = join(homedir(), ".pi/agent/bin/pi");
  const binary = process.env.AGENT_TRANSLATE_PI || (existsSync(managed) ? managed : "pi");
  const args = [
    "--mode", "json", "--no-session", "--no-extensions", "--no-mcp",
    "--no-tools", "--no-skills", "--no-prompt-templates", "--no-themes",
    "--no-context-files", "--no-approve", "--offline", "--thinking", "off",
    "--system-prompt", context.systemPrompt,
  ];
  if (config.model) args.push("--provider", config.provider, "--model", config.model);

  return await new Promise((resolveResult, reject) => {
    const child = spawn(binary, args, {
      cwd: tmpdir(),
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      signal,
      killSignal: "SIGKILL",
      env: { ...process.env, AGENT_TRANSLATE_DISABLE: "1" },
    });
    let stdout = "";
    let outputBytes = 0;
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > 8 * 1024 * 1024) {
        child.kill("SIGKILL");
        reject(new Error("Translation backend output exceeded its limit"));
        return;
      }
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-1000); });
    child.on("error", reject);
    child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") reject(error);
    });
    child.on("close", (code) => {
      if (code !== 0) {
        // Do not copy backend diagnostics (which may contain sensitive input)
        // into another agent's transcript.
        reject(new Error(`Pi translation backend exited ${code ?? "on a signal"}${stderr ? "; check Pi login/model configuration" : ""}`));
        return;
      }
      try { resolveResult(finalResponse(stdout)); } catch (error) { reject(error); }
    });
    // Input goes through stdin, never shell interpolation or process arguments.
    child.stdin.end(context.messages[0].content[0].text);
  });
}

export async function main(args = process.argv.slice(2)) {
  if (args.includes("--help")) {
    process.stdout.write([
      "Usage: node cli.mjs [--json] < input",
      "  default: plain prompt stdin; translated prompt stdout, original + translation preview stderr",
      "  --json:  plain prompt stdin; {status,text?,error?,usage?} stdout",
      "English bypasses translation locally. No confirmation is requested.",
      "Failure: exit 1, NO prompt on stdout (JSON mode emits status without text).",
      "Use before submitting to an agent, NOT as a Claude/Codex context-only hook.",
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
