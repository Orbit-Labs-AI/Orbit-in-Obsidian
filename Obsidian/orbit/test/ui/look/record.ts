// Writes down what the look rests on, from the installed Obsidian: node test/ui/look/record.ts, after a change of map.json or a new Obsidian.
import { readFileSync, writeFileSync } from "node:fs";
import { make, modes, readMap } from "../../../scripts/look/make.ts";
import { bareObsidian, placesOf } from "./browser.ts";

const map = readMap(), names = [...new Set([...map.groups, ...map.scopes].flatMap(({ set }) => Object.keys(set)))].sort();
const bare = await bareObsidian();
try {
  const places = await placesOf(bare, names.filter(name => bare.known.has(name)));
  const lines = Object.entries(places).map(([name, all]) => `    ${JSON.stringify(name)}: ${JSON.stringify(all)}`);
  writeFileSync(new URL("../../../scripts/look/obsidian.json", import.meta.url), `{\n  "version": ${JSON.stringify(bare.version)},\n  "places": {\n${lines.join(",\n")}\n  }\n}\n`);
  console.log(`scripts/look/obsidian.json: Obsidian ${bare.version} has ${lines.length} of our ${names.length} variables`);

  /** The look as the proofs of the components wear it. */
  const file = new URL("../host/themes.json", import.meta.url), themes = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, string>>;
  await bare.wear(make(map, { version: bare.version, places }).css);
  let changed = 0;
  for (const mode of modes) {
    const theme = themes[`orbit-${mode}`]!;
    const seen = await bare.page.run((mode, names) => { document.body.className = `theme-${mode} mod-macos obsidian-app`; const seen = getComputedStyle(document.body); return names.map(name => seen.getPropertyValue(name).replace(/\s+/g, " ").trim()); }, mode, Object.keys(theme));
    Object.keys(theme).forEach((name, at) => { if (name.startsWith("--") && seen[at] && seen[at] !== theme[name]) { theme[name] = seen[at]; changed += 1; } });
  }
  writeFileSync(file, JSON.stringify(themes, null, 1) + "\n");
  console.log(`test/ui/host/themes.json: ${changed} values of Orbit's look are new`);
} finally { await bare.close(); }
