import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";

export const pluginManifest = JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version: "0.1.0-dev.24" });

export function fixture(t: TestContext, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "orbit-package-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, source] of Object.entries(files)) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  return root;
}

export function linkDependencies(root: string) {
  symlinkSync(join(import.meta.dirname, "../../../../node_modules"), join(root, "node_modules"), "junction");
}
