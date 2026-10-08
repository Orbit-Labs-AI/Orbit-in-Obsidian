#!/usr/bin/env node
// Claude Mods only allow relative imports inside the plugin directory. Ship an
// exact generated copy of the host-neutral scanner, never a separate algorithm.
import { readFileSync, writeFileSync } from "node:fs";

const source = new URL("../shared/literals.mjs", import.meta.url);
const target = new URL("../claude-code/hooks/literals.js", import.meta.url);
const expected = "// Generated from shared/literals.mjs; run npm run sync:literals. Do not edit.\n" + readFileSync(source, "utf8");
if (process.argv.slice(2).some((arg) => arg !== "--check")) throw new Error("Usage: sync-literals.mjs [--check]");
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== expected) throw new Error("Claude literal scanner is stale; run npm run sync:literals");
} else {
  writeFileSync(target, expected);
}
