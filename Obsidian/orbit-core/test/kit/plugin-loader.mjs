import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createObsidianStub } from "./vault-stub.mjs";

const require = createRequire(import.meta.url);
const kitDir = path.dirname(fileURLToPath(import.meta.url));
export const OBSIDIAN_ROOT = path.resolve(kitDir, "../../..");
const loader = require(path.join(OBSIDIAN_ROOT, "orbit-collab-core/test/load.cjs"));

export function createTestSandbox(obsidian = createObsidianStub(), options = {}) {
  return loader.createSandbox(obsidian, options);
}

export function loadWithObsidian(relPath, obsidian = createObsidianStub(), options = {}) {
  const file = path.isAbsolute(relPath) ? relPath : path.join(OBSIDIAN_ROOT, relPath);
  return loader.loadLocal(file, obsidian, options);
}

export function createCollabRequire(obsidian = createObsidianStub()) {
  const sandbox = createTestSandbox(obsidian);
  return relPath => sandbox.require(path.isAbsolute(relPath) ? relPath : path.join(OBSIDIAN_ROOT, relPath));
}
