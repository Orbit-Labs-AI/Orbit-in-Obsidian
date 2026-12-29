import { globSync } from "node:fs";
import { join, resolve, sep } from "node:path";

export const PACKAGE_TEST_PATTERN = "test/**/*.test.{ts,mts,cts,js,mjs,cjs}";

export function discoverTestFiles(dir: string) {
  return globSync(PACKAGE_TEST_PATTERN, { cwd: dir }).map(file => file.split(sep).join("/")).sort();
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
