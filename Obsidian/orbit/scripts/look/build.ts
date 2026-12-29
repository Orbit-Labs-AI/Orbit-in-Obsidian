import { isEntryPoint } from "../entry.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parse, write } from "./color.ts";
import { make, modes, readMap, readRecorded } from "./make.ts";

/** The colors that a picture of a window is drawn with, beside the accent: src/ui/parts/window-sample. */
const sampled = ["--background-primary", "--background-secondary", "--background-modifier-border", "--menu-background", "--text-muted", "--text-normal"];
const target = new URL("../../src/modules/ui/theme.ts", import.meta.url);

/** The text of theme.ts, and what is wrong with the map or the tokens. */
export function buildLook(there = existsSync(target) ? readFileSync(target, "utf8") : null) {
  const map = readMap(), { css, values, problems } = make(map, readRecorded());
  const samples = modes.map(mode => {
    const all = values[mode], accent = `hsl(${["h", "s", "l"].map(part => all["--accent-" + part]).join(", ")})`;
    return `  ${mode}: { ${[...sampled.map(name => [name, write(parse(all[name]!))]), ["--interactive-accent", accent], ["--text-on-accent", all["--text-on-accent"]!]].map(([name, value]) => `"${name}": "${value}"`).join(", ")} },`;
  });
  if (/[`\\]|\$\{/.test(css)) throw new Error("the style sheet holds a sign that a template cannot");
  const { version, minAppVersion } = map.theme, text = `/** Orbit's own look for Obsidian. Made by scripts/look/build.ts from the map and the tokens there: change those and run it, never this file. */
export const version = "${version}";
export const minAppVersion = "${minAppVersion}";

export const samples = {
${samples.join("\n")}
} as const;

export const sheet = \`${css}\`;
`;
  const sheetOf = (file: string) => file.slice(file.indexOf("export const sheet"));
  const raised = there === null || !there.includes(`export const version = "${version}";`) || sheetOf(there) === sheetOf(text);
  return { text, there, problems: raised ? problems : [...problems, `the look has changed and is still called ${version}: raise the version in map.json, or nobody who has the look gets the new one`] };
}

if (isEntryPoint(import.meta)) {
  const check = process.argv.includes("--check"), { text, there, problems } = buildLook(), wrong = [...problems];
  if (check && text !== there) wrong.push("src/modules/ui/theme.ts is stale: run node Obsidian/orbit/scripts/look/build.ts");
  if (!check && !wrong.length) writeFileSync(target, text);
  for (const problem of wrong) console.error("✗ " + problem);
  if (wrong.length) process.exitCode = 1;
  else console.log(`look: ${Buffer.byteLength(text)} bytes — ${check ? "up to date" : "written"}`);
}
