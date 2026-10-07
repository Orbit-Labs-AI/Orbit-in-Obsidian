#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { chmodSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CONFIG_URL, loadConfig } from "./shared/core.mjs";
import { modeSummary, modeValue } from "./shared/modes.mjs";

export function configure(args) {
  const [feature = "status", action = "toggle", ...extra] = args;
  const fields = { input: "enabled", language: "appendLanguageInstruction", output: "outputEnabled", cache: "cacheEnabled" };
  if (extra.length || (feature === "status" && args.length > 1) || (feature !== "status" && !fields[feature])) throw new Error("Usage: agent-translate status | input|language|output|cache [on|off|toggle|status]");
  const path = process.env.AGENT_TRANSLATE_CONFIG || fileURLToPath(CONFIG_URL);
  const effective = loadConfig(path);
  if (feature !== "status" && action !== "status") {
    let overrides = {}, permissions = 0o600;
    try { overrides = JSON.parse(readFileSync(path, "utf8")); permissions = statSync(path).mode & 0o777; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const next = { ...overrides, [fields[feature]]: modeValue(action, effective[fields[feature]]) };
    const temp = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(next, null, 2) + "\n", { mode: permissions, flag: "wx", flush: true });
    renameSync(temp, path);
    chmodSync(path, permissions);
  }
  const config = loadConfig(path);
  return `${modeSummary(config)} · history reuse ${config.cacheEnabled ? "ON" : "OFF"}\nGlobal defaults: ${path}\nSession slash-command overrides take precedence.\n`;
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { process.stdout.write(configure(process.argv.slice(2))); }
  catch (error) { process.stderr.write(error.message + "\n"); process.exitCode = 1; }
}
