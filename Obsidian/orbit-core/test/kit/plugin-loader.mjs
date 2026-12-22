import loader from "../../../orbit-testkit/loader.cjs";
import { createObsidianStub } from "./vault-stub.mjs";

export const { OBSIDIAN_ROOT } = loader;

export function createTestSandbox(obsidian = createObsidianStub(), options = {}) {
  return loader.createSandbox(obsidian, options);
}

export function loadWithObsidian(relPath, obsidian = createObsidianStub(), options = {}) {
  return createTestSandbox(obsidian, options).source(relPath);
}

export function createCollabRequire(obsidian = createObsidianStub()) {
  return createTestSandbox(obsidian).source;
}
