import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hostSkip, sdkPath } from "../test/host.mjs";

// Links the installed Pi SDK and the type packages it ships with into node_modules/, so an editor or
// language server resolves the host-provided imports the same way `npm run typecheck` does. The
// links are local and ignored by Git; npm does not install these peers for this package.
if (!sdkPath) throw new Error(`${hostSkip}; it is required to link the host types`);

const root = fileURLToPath(new URL("..", import.meta.url));
const nodeModules = resolve(root, "node_modules");
const packages = ["@earendil-works/pi-coding-agent", "@earendil-works/pi-ai", "@earendil-works/pi-tui", "@types/node"];

function hostPackageDir(name) {
  const sdk = realpathSync(sdkPath);
  for (const base of createRequire(sdk).resolve.paths(name) ?? []) {
    const dir = join(base, name);
    if (existsSync(join(dir, "package.json"))) return realpathSync(dir);
  }
  throw new Error(`Cannot find ${name} next to the Pi SDK. Check PI_SDK_PATH and the host installation.`);
}

function link(name) {
  const target = hostPackageDir(name);
  const path = join(nodeModules, ...name.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  try {
    if (!lstatSync(path).isSymbolicLink()) return;
    rmSync(path, { force: true });
  } catch {
    // The link does not exist yet.
  }
  symlinkSync(target, path, "dir");
}

for (const name of packages) link(name);
process.stdout.write(`Linked ${packages.length} host packages from ${dirname(sdkPath)} into node_modules/\n`);
