import { lstatSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveHostPackageDir, sdkPath } from "../test/host.mjs";

if (!sdkPath) {
  throw new Error("Pi SDK required to link host types; set PI_SDK_PATH to its dist/index.js");
}

const root = fileURLToPath(new URL("..", import.meta.url));
const nodeModules = resolve(root, "node_modules");

const packages = [
  "@earendil-works/pi-coding-agent",
  "@earendil-works/pi-ai",
  "@earendil-works/pi-tui",
  "typebox",
  "@types/node",
];

function linkPackage(pkgName) {
  const target = resolveHostPackageDir(pkgName);
  const linkPath = join(nodeModules, ...pkgName.split("/"));
  mkdirSync(dirname(linkPath), { recursive: true });
  try {
    const stat = lstatSync(linkPath);
    if (stat.isSymbolicLink()) rmSync(linkPath, { force: true });
    else return;
  } catch {
    /* link does not exist yet */
  }
  symlinkSync(target, linkPath, "dir");
}

for (const pkgName of packages) {
  linkPackage(pkgName);
}
