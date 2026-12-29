import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { dev23, packages } from "./measure/size.ts";

function extract(root: string) {
  const archive = join(root, "old.tar");
  const cwd = resolve(import.meta.dirname, "../../..");
  execFileSync("git", ["archive", "-o", archive, dev23, "Obsidian"], { cwd, timeout: 30_000 });
  execFileSync("tar", ["-xf", archive, "-C", root], { timeout: 30_000 });
  return join(root, "Obsidian");
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    legacy: { type: "string" },
  } });
  const base = process.env["ORBIT_E2E_TMP"] ?? tmpdir();
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, "orbit-cost-"));
  try {
    const { sizes } = await packages(values.legacy ?? extract(root));
    console.log(JSON.stringify({ dev23, sizes }, null, 2));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
