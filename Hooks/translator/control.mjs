#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { CONFIG_URL, loadConfig, validateConfig } from "./shared/core.mjs";
import { assertFileSnapshot, atomicWrite, isMainModule, readFileSnapshot, withFileLock } from "./shared/file-update.mjs";
import { modeSummary, modeValue } from "./shared/modes.mjs";
import { FIELDS } from "./shared/features.mjs";

export function configure(args) {
  const [feature = "status", action = "toggle", ...extra] = args;
  const fields = { ...FIELDS, cache: "cacheEnabled" };
  if (extra.length || (feature === "status" && args.length > 1) || (feature !== "status" && !fields[feature])) throw new Error("Usage: translator status | install [options] | input|instruction|output|cache [on|off|toggle|status]");
  const path = process.env.TRANSLATOR_CONFIG || fileURLToPath(CONFIG_URL);
  if (feature !== "status" && action !== "status") {
    modeValue(action, false); // Reject invalid commands before creating a lock.
    withFileLock(path, (target, assertLocked) => {
      const before = readFileSnapshot(target);
      const overrides = before ? JSON.parse(before.bytes) : {};
      const effective = validateConfig(overrides);
      if (process.env.TRANSLATOR_DISABLE === "1") effective.enabled = false;
      const next = { ...overrides, [fields[feature]]: modeValue(action, effective[fields[feature]]) };
      atomicWrite(target, JSON.stringify(next, null, 2) + "\n", {
        mode: before?.mode ?? 0o600, createOnly: before === null,
        beforeCommit: () => { assertLocked(); assertFileSnapshot(target, before); },
      });
    });
  }
  const config = loadConfig(path);
  return `${modeSummary(config, process.env.TRANSLATOR_DISABLE === "1")} · History reuse ${config.cacheEnabled ? "ON" : "OFF"}\nGlobal defaults: ${path}\nSession slash-command overrides take precedence.\n`;
}
if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "install") {
    // One `translator` command: the npm entry and the local link share it.
    const { main } = await import("./scripts/install.mjs");
    main(args.slice(1)).catch((error) => { console.error(`Error: ${error.message}`); process.exitCode = 1; });
  } else {
    try { process.stdout.write(configure(args)); }
    catch (error) { process.stderr.write(error.message + "\n"); process.exitCode = 1; }
  }
}
