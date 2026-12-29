import { discoverApps, type AppCase, type Check } from "./apps.ts";
import { selectTests } from "./test.ts";

const touch = "test/e2e/touch.app.check.ts";
export const pair: AppCase = { file: "test/kit/two-host/run.ts", part: "full" };
export type Result = Pick<Check, "file" | "part" | "state" | "why"> & {
  durationMs: number; host?: string; tries?: Check["tries"]; evidence?: Evidence;
};
export type Evidence = {
  expected: string; actual: string; at: string; page: string; lastChange: string;
  kind: "check" | "person" | "unclassified"; picture?: string;
};

export function planPackage(dir: string, files: string[]) {
  const all = discoverApps(dir);
  const relevant = files.filter(file => /\.(?:[cm]?[jt]s|css|json)$/.test(file) &&
    (file.startsWith("src/") || file.endsWith(".app.check.ts") || file.startsWith("test/modules/") && !file.endsWith(".test.ts")));
  const selected = selectTests(dir, relevant, [...new Set(all.map(one => one.file))]);
  const changed = all.filter(one => selected.tests.includes(one.file));
  const always = new Set([touch, "test/e2e/person.app.check.ts", "test/ui/centre.app.check.ts"]);
  const unchanged = all.filter(one => !changed.includes(one) && !always.has(one.file));
  const walks: AppCase[] = [
    ...all.filter(one => !changed.includes(one) && always.has(one.file)),
    ...["update", "share", "team"].map(name => ({ file: "test/e2e/package/" + name + ".ts", part: null })),
    ...["en", "zh"].flatMap(language => ["phone", "tablet", "desktop"].map(form => ({
      file: "test/e2e/package/look.ts", part: language + "-" + form,
    }))),
  ];
  return { changed, unchanged, walks };
}

export function summarize(results: Result[]) {
  const files = [...Map.groupBy(results, one => one.file)].map(([file, group]) => {
    const states = new Set(group.map(one => one.state));
    const status = states.has("failed") ? "fail" : states.has("missing") ? "skip" : states.has("moody") ? "slow" : "pass";
    return { file, status, durationMs: group.reduce((sum, one) => sum + one.durationMs, 0) };
  });
  const count = (state: Result["state"]) => results.filter(one => one.state === state).length;
  const missing = count("missing"), failed = count("failed");
  return { files, ready: Boolean(files.length && !missing && !failed), failed, missing, moody: count("moody") };
}
