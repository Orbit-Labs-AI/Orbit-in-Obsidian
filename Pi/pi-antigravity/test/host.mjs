import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function findSdk() {
  if (process.env.PI_SDK_PATH) return process.env.PI_SDK_PATH;
  try {
    const root = join(homedir(), ".pi/agent/install");
    const version = readFileSync(join(root, "current-version"), "utf8").trim();
    const file = join(root, "releases", version, "node_modules/@earendil-works/pi-coding-agent/dist/index.js");
    if (existsSync(file)) return file;
  } catch {
    /* Optional host discovery falls through to import.meta.resolve. */
  }
  try {
    return fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
  } catch {
    return undefined;
  }
}

export const sdkPath = findSdk();
export const hostSkip = sdkPath ? false : "Pi SDK not found; set PI_SDK_PATH to its dist/index.js";

/** Follow Node's search roots from the resolved Pi SDK entry to a package directory.
 *  Works even when a package's "exports" field omits "./package.json" (e.g. typebox). */
export function resolveHostPackageDir(packageName, sdkEntry = sdkPath) {
  if (!sdkEntry) throw new Error(hostSkip);
  const resolvedSdk = realpathSync(sdkEntry);
  const roots = createRequire(resolvedSdk).resolve.paths(packageName) ?? [];
  for (const root of roots) {
    const dir = join(root, packageName);
    if (existsSync(join(dir, "package.json"))) return realpathSync(dir);
  }
  throw new Error(`Cannot find ${packageName} next to the Pi SDK. Check PI_SDK_PATH and the host installation.`);
}

/** Follow Node's search roots from the resolved Pi SDK entry. */
export function resolveHostPackage(sdkEntry, name) {
  const resolvedSdk = realpathSync(sdkEntry);
  if (name === "pi-coding-agent") return resolvedSdk;
  const dir = resolveHostPackageDir(`@earendil-works/${name}`, resolvedSdk);
  const entry = join(dir, "dist/index.js");
  if (existsSync(entry)) return realpathSync(entry);
  throw new Error(`Cannot find @earendil-works/${name}/dist/index.js next to the Pi SDK.`);
}

export function hostPackage(name) {
  if (!sdkPath) throw new Error(hostSkip);
  return resolveHostPackage(sdkPath, name);
}

/** Resolve a non-scoped dependency shipped alongside Pi (e.g. typebox, jiti). */
export function resolveHostDep(specifier) {
  if (!sdkPath) throw new Error(hostSkip);
  const req = createRequire(realpathSync(sdkPath));
  return req.resolve(specifier);
}

/** Locate a TypeScript compiler binary (PI_TSC_PATH, local Pi LSP/pi-lens install, or PATH). */
export function findTsc() {
  if (process.env.PI_TSC_PATH) return process.env.PI_TSC_PATH;
  const candidates = [
    join(homedir(), ".pi/agent/local/lsp/node_modules/typescript/bin/tsc"),
    join(homedir(), ".pi-lens/tools/node_modules/typescript/bin/tsc"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** Create a jiti loader configured identically to Pi's runtime TypeScript extension loader. */
export async function createExtensionLoader() {
  if (!sdkPath) throw new Error(hostSkip);
  const jitiDir = resolveHostPackageDir("jiti");
  const { createJiti } = await import(join(jitiDir, "lib/jiti.mjs"));
  return createJiti(import.meta.url, {
    alias: {
      "@earendil-works/pi-coding-agent": hostPackage("pi-coding-agent"),
      "@earendil-works/pi-ai": hostPackage("pi-ai"),
      "@earendil-works/pi-tui": hostPackage("pi-tui"),
      typebox: resolveHostDep("typebox"),
    },
  });
}
