#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { CONFIG_URL, loadConfig, validateConfig } from "./shared/core.mjs";
import { assertFileSnapshot, atomicWrite, isMainModule, readFileSnapshot, withFileLock } from "./shared/file-update.mjs";
import { modeSummary, modeValue } from "./shared/modes.mjs";

export function configure(args) {
  const [feature = "status", action = "toggle", ...extra] = args;
  const fields = { input: "enabled", language: "appendLanguageInstruction", output: "outputEnabled", cache: "cacheEnabled" };
  if (extra.length || (feature === "status" && args.length > 1) || (feature !== "status" && !fields[feature])) throw new Error("Usage: agent-translate status | input|language|output|cache [on|off|toggle|status]");
  const path = process.env.AGENT_TRANSLATE_CONFIG || fileURLToPath(CONFIG_URL);
  if (feature !== "status" && action !== "status") {
    modeValue(action, false); // Reject invalid commands before creating a lock.
    withFileLock(path, (target, assertLocked) => {
      const before = readFileSnapshot(target);
      const overrides = before ? JSON.parse(before.bytes) : {};
      const effective = validateConfig(overrides);
      if (process.env.AGENT_TRANSLATE_DISABLE === "1") effective.enabled = false;
      const next = { ...overrides, [fields[feature]]: modeValue(action, effective[fields[feature]]) };
      atomicWrite(target, JSON.stringify(next, null, 2) + "\n", {
        mode: before?.mode ?? 0o600, createOnly: before === null,
        beforeCommit: () => { assertLocked(); assertFileSnapshot(target, before); },
      });
    });
  }
  const config = loadConfig(path);
  return `${modeSummary(config)} · history reuse ${config.cacheEnabled ? "ON" : "OFF"}\nGlobal defaults: ${path}\nSession slash-command overrides take precedence.\n`;
}
if (isMainModule(import.meta.url)) {
  try { process.stdout.write(configure(process.argv.slice(2))); }
  catch (error) { process.stderr.write(error.message + "\n"); process.exitCode = 1; }
}
