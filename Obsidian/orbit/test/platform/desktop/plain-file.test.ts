import { rejects } from "node:assert/strict";
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { requirePlainFile } from "../../../src/platform/desktop/paths.ts";

test("a plugin build file has one name, a regular file and no link in its directory chain", {
  tags: ["system.verified-build-delivery"],
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-build-path-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "vault"), folder = join(root, "plugin");
  await mkdir(folder, { recursive: true });
  const file = join(folder, "main.js");
  await writeFile(file, "one");
  await writeFile(join(dir, "outside"), "outside");
  await requirePlainFile(root, "plugin/main.js");
  await symlink(folder, join(root, "indirect"), process.platform === "win32" ? "junction" : "dir");
  await symlink(file, join(root, "link.js"), "file");
  for (const path of ["indirect/main.js", "link.js", "plugin", "absent", "../outside", "plugin/../plugin/main.js", "/plugin/main.js", "plugin\\main.js", "C:plugin/main.js"]) {
    await rejects(requirePlainFile(root, path), path);
  }
  await link(file, join(dir, "second"));
  await rejects(requirePlainFile(root, "plugin/main.js"));
});
