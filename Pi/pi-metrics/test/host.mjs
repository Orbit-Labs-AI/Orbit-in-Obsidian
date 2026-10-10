import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function findSdk() {
  if (process.env.PI_SDK_PATH) return process.env.PI_SDK_PATH;
  try {
    const root = join(homedir(), ".pi/agent/install");
    const version = readFileSync(join(root, "current-version"), "utf8").trim();
    const file = join(root, "releases", version, "node_modules/@earendil-works/pi-coding-agent/dist/index.js");
    if (existsSync(file)) return file;
  } catch { /* Optional host tests report their skip explicitly. */ }
  try { return fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")); } catch { return undefined; }
}

export const sdkPath = findSdk();
export const hostSkip = sdkPath ? false : "Pi SDK not found; set PI_SDK_PATH to its dist/index.js";

/** Follow Node's search roots: npm/pnpm can nest dependencies rather than install siblings. */
export function resolveHostPackage(sdkEntry, name) {
  sdkEntry = realpathSync(sdkEntry);
  if (name === "pi-coding-agent") return sdkEntry;
  const packageName = `@earendil-works/${name}`;
  const roots = createRequire(sdkEntry).resolve.paths(packageName) ?? [];
  for (const root of roots) {
    const entry = join(root, packageName, "dist/index.js");
    // Pi's exports are import-only, so require.resolve(packageName) cannot resolve them.
    if (existsSync(entry)) return realpathSync(entry);
  }
  throw new Error(`Cannot find ${packageName} next to the Pi SDK. Check PI_SDK_PATH and the host installation.`);
}

export function hostPackage(name) {
  if (!sdkPath) throw new Error(hostSkip);
  return resolveHostPackage(sdkPath, name);
}

/** Node's test loader mirrors the host-provided imports used by Pi's extension loader. */
export function hostImports() {
  if (!sdkPath) throw new Error(hostSkip);
  return registerHooks({
    resolve(specifier, context, next) {
      if (/^@earendil-works\/pi-(coding-agent|ai|tui)$/.test(specifier)) {
        return next(pathToFileURL(hostPackage(specifier.split("/")[1])).href, context);
      }
      return next(specifier, context);
    },
  });
}
