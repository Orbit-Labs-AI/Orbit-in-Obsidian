import { themeFiles, type ThemeFile } from "../../contracts/services.ts";
import { digest } from "../../kernel/index.ts";
import { minAppVersion, sheet, version } from "./theme.ts";

type Version = { readonly version: string; readonly minAppVersion: string };
type Files = Readonly<Record<ThemeFile, string>>;

const firstLine = /^\/\* Orbit (\d+\.\d+\.\d+) ([0-9a-z]{20}): [^\n]*\*\/\n/;
const signed = (version: string, sheet: string) => `/* Orbit ${version} ${digest(sheet)}: Orbit's own look for Obsidian, light and dark. What you change in this file stays as you leave it. */\n${sheet}`;
const manifest = ({ version, minAppVersion }: Version) => JSON.stringify({ name: "Orbit", version, minAppVersion, author: "Orbit Labs", authorUrl: "https://github.com/Orbit-Labs-AI" }, null, 2) + "\n";

/** The look that this build of Orbit carries, as it stands in the folder of its theme. */
export const carried: Files = { "theme.css": signed(version, sheet), "manifest.json": manifest({ version, minAppVersion }) };

/** Each file says itself which version of the look it is, on every device and for every later build. Undefined: somebody has changed it since. */
const versionIn: { readonly [File in ThemeFile]: (text: string) => string | undefined } = {
  "theme.css": text => {
    const [line = "", version, sum] = firstLine.exec(text) ?? [];
    return sum === digest(text.slice(line.length)) ? version : undefined;
  },
  "manifest.json": text => {
    try { const said = JSON.parse(text) as Version; return text === manifest(said) ? said.version : undefined; }
    catch { return undefined; }
  },
};

const isBefore = (one: string, two: string) => {
  const [a, b] = [one, two].map(version => version.split(".").map(Number)) as [number[], number[]], at = a.findIndex((part, index) => part !== b[index]);
  return at >= 0 && a[at]! < b[at]!;
};

/** What is missing or older has to be written. What somebody has changed is kept, and what a newer Orbit on another device has written stays. */
export function due(there: Readonly<Record<ThemeFile, string | null>>): { readonly write: Partial<Files>; readonly kept: readonly ThemeFile[] } {
  const write: Partial<Record<ThemeFile, string>> = {}, kept: ThemeFile[] = [];
  for (const file of themeFiles) {
    const text = there[file]?.replaceAll("\r\n", "\n"), found = text === undefined ? undefined : versionIn[file](text);
    if (text === undefined || found !== undefined && isBefore(found, version)) write[file] = carried[file];
    else if (found === undefined) kept.push(file);
  }
  return { write, kept };
}
