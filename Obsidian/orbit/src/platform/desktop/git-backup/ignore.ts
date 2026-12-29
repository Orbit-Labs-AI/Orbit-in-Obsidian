import { privateFolders } from "../../../shared/orbit-root.ts";
import type { Guard } from "../../../contracts/guard.ts";
import type { GitCarrierOptions } from "../git-carrier/index.ts";
import { changed, file, fingerprint, object } from "./automation.ts";

const begin = "# BEGIN Orbit Sync: shared Obsidian files (written by Orbit Sync on maintainer devices; edit outside this block)";
const end = "# END Orbit Sync";
const quote = (name: string) => name.replace(/[\\*?[\]!#]/g, "\\$&").replace(/ +$/, spaces => "\\ ".repeat(spaces.length));
const safe = (name: unknown): name is string => typeof name === "string" && !!name && !name.startsWith(".") && !/[/\\\x00-\x1f]/.test(name);

function block(directory: string, plugins: readonly string[], appearance: Record<string, unknown>, eol: string) {
  const d = quote(directory), lines = [begin, ...privateFolders.map(folder => "/" + folder), d + "/*"];
  for (const name of ["app", "appearance", "community-plugins", "core-plugins", "types"]) lines.push("!" + d + "/" + name + ".json");
  if (plugins.length) lines.push("!" + d + "/plugins/", d + "/plugins/*");
  for (const id of [...new Set(plugins)].sort()) {
    const plugin = d + "/plugins/" + id;
    lines.push("!" + plugin + "/", plugin + "/*");
    for (const name of ["main.js", "manifest.json", "styles.css"]) lines.push("!" + plugin + "/" + name);
  }
  const theme = appearance["cssTheme"], snippets = appearance["enabledCssSnippets"];
  if (safe(theme)) {
    const folder = d + "/themes/" + quote(theme);
    lines.push("!" + d + "/themes/", d + "/themes/*", d + "/themes/*/*", "!" + folder + "/", folder + "/*",
      "!" + folder + "/theme.css", "!" + folder + "/manifest.json");
  }
  if (Array.isArray(snippets) && snippets.length) {
    lines.push("!" + d + "/snippets/", d + "/snippets/*");
    for (const name of [...new Set(snippets.filter(safe))].sort()) lines.push("!" + d + "/snippets/" + quote(name) + ".css");
  }
  return [...lines, end].join(eol);
}

export async function ignorePlan(options: GitCarrierOptions) {
  const { root, configDir } = options;
  if (!/^\.[a-zA-Z0-9._-]+$/.test(configDir) || configDir === "..") changed();
  const [rules, enabled, appearance] = await Promise.all([
    file(root, ".gitignore"), file(root, configDir + "/community-plugins.json"), file(root, configDir + "/appearance.json"),
  ]);
  const plugins: unknown = JSON.parse(enabled.before ?? "[]");
  if (!Array.isArray(plugins) || !plugins.every(id => typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(id))) changed();
  const before = rules.before ?? "", eol = before.includes("\r\n") ? "\r\n" : "\n";
  const managed = block(configDir, plugins, object(appearance.before ?? "{}"), eol);
  const start = before.indexOf(begin), stop = before.indexOf(end);
  if ((start < 0) !== (stop < 0) || start >= 0 && (stop < start || start !== before.lastIndexOf(begin) || stop !== before.lastIndexOf(end)
    || start > 0 && before[start - 1] !== "\n" || !/^(?:\r?\n|$)/.test(before.slice(stop + end.length)))) changed();
  const next = start < 0 ? before + (before && !before.endsWith("\n") ? eol : "") + managed + eol
    : before.slice(0, start) + managed + before.slice(stop + end.length);
  if (next === before) return null;
  return {
    stamp: fingerprint(rules.before, next),
    async write(guard: Guard, check: () => void, afterWrite?: () => void) {
      if (rules.before !== null) await guard.beforeWrite(".gitignore", Buffer.from(before), "takeover");
      check();
      await rules.write(next, check);
      afterWrite?.();
    },
  };
}
