import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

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

// Optional isolated Pi backend for the standalone CLI and Claude's explicit
// claudeBackend=pi mode. Never read/copy credentials or launch Claude recursively.
export async function completeWithPi(context, { signal, config }) {
  const managed = join(homedir(), ".pi/agent/bin/pi");
  const binary = process.env.AGENT_TRANSLATE_PI || (existsSync(managed) ? managed : "pi");
  const args = [
    "--mode", "json", "--no-session", "--no-extensions", "--no-mcp",
    "--no-tools", "--no-skills", "--no-prompt-templates", "--no-themes",
    "--no-context-files", "--no-approve", "--offline", "--thinking", config.thinkingLevel,
    "--system-prompt", context.systemPrompt,
    // An explicit append list replaces APPEND_SYSTEM.md discovery in Pi 1.0.4.
    // The empty argument adds no text; --no-context-files alone is insufficient.
    "--append-system-prompt", "",
  ];
  if (config.model) args.push("--provider", config.provider, "--model", config.model);
  return await new Promise((resolveResult, reject) => {
    const child = spawn(binary, args, {
      cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"], shell: false,
      signal, killSignal: "SIGKILL",
      env: { ...process.env, AGENT_TRANSLATE_DISABLE: "1" },
    });
    let stdout = "", outputBytes = 0, stderr = "";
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
    child.stdin.on("error", (error) => { if (error.code !== "EPIPE") reject(error); });
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Pi translation backend exited ${code ?? "on a signal"}${stderr ? "; check Pi login/model configuration" : ""}`));
        return;
      }
      try { resolveResult(finalResponse(stdout)); } catch (error) { reject(error); }
    });
    child.stdin.end(context.messages[0].content[0].text);
  });
}
