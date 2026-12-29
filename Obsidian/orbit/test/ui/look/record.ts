// Writes down what the look rests on, from the installed Obsidian: node test/ui/look/record.ts [recorded-themes-dir], after a change of map.json or a new Obsidian.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { make, modes, readMap } from "../../../scripts/look/make.ts";
import { bareObsidian, placesOf } from "./browser.ts";

const cssFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? cssFiles(join(dir, entry.name)) : entry.name.endsWith(".css") ? [join(dir, entry.name)] : []);
const uiRoot = fileURLToPath(new URL("../../..", import.meta.url));
const hostUsed = [...new Set(cssFiles(join(uiRoot, "src/ui")).flatMap(file => [...readFileSync(file, "utf8").matchAll(/var\(\s*(--(?!orbit-)[a-z0-9-]+)/g)].map(match => match[1]!)))].sort();
const bodyVars = (css: string): Record<string, string> => {
  const block = /^body \{\n([\s\S]*?)\n\}/m.exec(css)?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/^ {2}(--[\w-]+): (.*);$/gm)].map(match => [match[1]!, match[2]!]));
};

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
    const theme = themes[`orbit-${mode}`]!, wanted = [...new Set([...Object.keys(theme), ...hostUsed])].sort(), next: Record<string, string> = {};
    const seen = await bare.page.run((mode, names) => { document.body.className = `theme-${mode} mod-macos obsidian-app`; const seen = getComputedStyle(document.body); return names.map(name => seen.getPropertyValue(name).replace(/\s+/g, " ").trim()); }, mode, wanted);
    wanted.forEach((name, at) => { const value = seen[at]; if (name.startsWith("--") && value) { next[name] = value; if (theme[name] !== value) changed += 1; } });
    for (const [name, value] of Object.entries(theme)) if (!(name in next)) next[name] = value;
    themes[`orbit-${mode}`] = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  }

  const hostDir = process.argv.slice(2).find(one => !one.startsWith("--"));
  if (hostDir) {
    for (const name of Object.keys(themes)) {
      if (name.startsWith("orbit-")) continue;
      const source = join(hostDir, `${name}.css`);
      if (!existsSync(source)) throw new Error(`No recorded theme ${source}`);
      const body = bodyVars(readFileSync(source, "utf8")), theme = themes[name]!;
      for (const variable of hostUsed) if (!(variable in theme) && body[variable]) { theme[variable] = body[variable]!; changed += 1; }
    }
  }

  writeFileSync(file, JSON.stringify(themes, null, 1) + "\n");
  console.log(`test/ui/host/themes.json: ${changed} values of Orbit's look are new`);
} finally { await bare.close(); }
