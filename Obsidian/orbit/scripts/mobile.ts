import { isEntryPoint } from "./entry.ts";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const compiler = join(dirname(fileURLToPath(import.meta.resolve("typescript/package.json"))), "bin/tsc");
const desktop = "src/platform/desktop/";

export function mobileErrors(dir: string) {
  const { error, status, stdout, stderr } = spawnSync(
    process.execPath,
    [compiler, "-p", "tsconfig.mobile.json", "--pretty", "false"],
    { cwd: dir, encoding: "utf8", maxBuffer: 16_000_000 },
  );
  if (error) throw error;
  const found = stdout.split(/\n(?=\S)/).map(text => text.trimEnd()).filter(Boolean);
  if (status !== 0 && !found.length) throw new Error(`The type check for the phone ended with ${status}: ${stderr}`);
  return found.filter(text => !text.startsWith(desktop)).join("\n");
}

if (isEntryPoint(import.meta)) {
  const errors = mobileErrors(resolve(import.meta.dirname, ".."));
  if (errors) {
    console.error(errors);
    process.exitCode = 1;
  }
}
