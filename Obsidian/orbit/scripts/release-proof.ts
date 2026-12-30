import type { AppCase, Check } from "./apps.ts";

export const upgrades: AppCase[] = Array.from({ length: 10 }, () => ({ file: "test/e2e/package/upgrade.ts", part: null }));

export function appRow(checks: readonly Check[], planned: readonly AppCase[]) {
  const complete = planned.length > 0 && planned.length === checks.length && planned.every(({ file, part }, index) =>
    checks[index]?.file === "Obsidian/orbit/" + file && checks[index]?.part === part);
  const red = checks.flatMap(({ file, part, state }, index) => state === "passed" ? [] : [
    `${state} #${index + 1} ${file}${part ? " " + part : ""}`,
  ]);
  if (!complete) red.push("incomplete run");
  return { passed: !red.length, detail: [`${checks.length}/${planned.length}`, ...red].join("; ") };
}
