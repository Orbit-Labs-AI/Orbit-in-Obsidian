import { writeFileSync } from "node:fs";
import { bareObsidian, placesOf } from "./browser.ts";
import { readMap } from "../../../scripts/look/make.ts";

/** Writes down where the installed Obsidian sets our variables: node test/ui/look/record.ts, after a new variable in map.json or a new Obsidian. */
const map = readMap(), names = [...new Set([...map.groups, ...map.scopes].flatMap(({ set }) => Object.keys(set)))].sort();
const bare = await bareObsidian();
try {
  const places = await placesOf(bare, names.filter(name => bare.known.has(name)));
  const lines = Object.entries(places).map(([name, all]) => `    ${JSON.stringify(name)}: ${JSON.stringify(all)}`);
  writeFileSync(new URL("../../../scripts/look/obsidian.json", import.meta.url), `{\n  "version": ${JSON.stringify(bare.version)},\n  "places": {\n${lines.join(",\n")}\n  }\n}\n`);
  console.log(`Obsidian ${bare.version}: ${lines.length} of ${names.length} variables are its own`);
} finally { await bare.close(); }
