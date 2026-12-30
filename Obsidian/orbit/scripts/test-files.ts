import { globSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

export const PACKAGE_TEST_PATTERN = "test/**/*.test.{ts,mts,cts,js,mjs,cjs}";

export function discoverTestFiles(dir: string) {
  return globSync(PACKAGE_TEST_PATTERN, { cwd: dir }).map(file => file.split(sep).join("/")).sort();
}

// Module files over ten seconds in round 4a5bb2bc22, until --times supplies a newer measurement.
const longFiles = new Set([
  "agent/rpc", "alphaino/shelf", "anchor/kernel", "board/page",
  "board/views.page", "config/pages", "decision/rights", "detail/page",
  "diagram/full-view", "export/page", "forge/publish", "git/scenarios",
  "graph/map.page", "guard/found-team", "guard/git-guards", "guard/incoming-rights",
  "guard/teams-exam", "identity/admin-revoke", "identity/devices", "identity/view.page",
  "lifecycle/finds", "metrics/page", "system/care/remote",
].map(name => `test/modules/${name}.test.ts`));

export function quickModuleTest(dir: string, file: string, times: ReadonlyMap<string, number>) {
  if (!file.startsWith("test/modules/")) return false;
  const took = times.get(file);
  if (took === undefined ? longFiles.has(file) : took > 10_000) return false;
  const source = readFileSync(join(dir, file), "utf8");
  return !/\b(?:openChrome|provePages|openObsidian|launchObsidian)\s*\(|\b(?:execFile|spawn)(?:Sync)?\(\s*["']git["']/.test(source);
}

export function namedTests(dir: string, filters: string[]) {
  const tests = discoverTestFiles(dir);
  if (!filters.length) return tests;
  const selected = new Set<string>();
  for (const filter of filters) {
    const name = filter.split(sep).join("/");
    const exact = tests.find(file => file === name || resolve(filter) === join(dir, file));
    const matches = exact ? [exact] : tests.filter(file => file.includes(name));
    if (!matches.length) throw new Error(`No test matches ${filter}`);
    for (const file of matches) selected.add(file);
  }
  return tests.filter(file => selected.has(file));
}
