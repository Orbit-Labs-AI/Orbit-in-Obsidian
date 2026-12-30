import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { absolutePath, compareSites } from "./source-walk.mjs";
import { lowerJsonFile, lowersRatchets } from "./ratchet.mjs";

export const repoPath = file => absolutePath(`../${file}`);
export const read = file => readFileSync(repoPath(file), "utf8");
export const RETIRED_PLUGIN_FOLDERS = Object.freeze([
  "diagrams", "orbit-board", "orbit-collab-core", "orbit-comments", "orbit-core",
  "orbit-decisions", "orbit-identity", "orbit-notify", "orbit-personal",
  "orbit-projects", "orbit-sync", "orbit-testkit", "split-explorer", "tweet-card",
]);
export const isRetiredPluginDoc = file => RETIRED_PLUGIN_FOLDERS.some(folder => file.startsWith(`Obsidian/${folder}/`));
const ignored = new Set(["docs/archive", "Obsidian/orbit-personal", "Obsidian/orbit/skills/obsidian-skills"]);
export const PROVENANCE_LEDGER_DOCS = new Set(["docs/provenance.md", "docs/provenance.zh-CN.md"]);

function filesIn(directory) {
  const files = [];
  for (const entry of readdirSync(repoPath(directory), { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".github") continue;
    const file = directory ? `${directory}/${entry.name}` : entry.name;
    if (ignored.has(file) || entry.name === "node_modules" || entry.name === "coverage") continue;
    if (entry.isFile()) files.push(file);
    else if (entry.isDirectory()) files.push(...filesIn(file));
  }
  return files;
}

export const repoFiles = filesIn("").sort();
export const archiveFiles = (function archiveFilesIn(directory) {
  const files = [];
  for (const entry of readdirSync(repoPath(directory), { withFileTypes: true })) {
    const file = `${directory}/${entry.name}`;
    if (entry.isFile()) files.push(file);
    else if (entry.isDirectory()) files.push(...archiveFilesIn(file));
  }
  return files;
})("docs/archive").sort();
export const pages = repoFiles.filter(file => file.endsWith(".md"));
export const documents = pages.filter(file => !/(?:^|\/)CHANGELOG(?:[.-]|$)/i.test(file));
export { anchors, blocks, boldSites, codeOf, inlineCode, isChinese, markdown, pairOf, pairSites } from "../../../orbit/scripts/docs/pairs.ts";

const cells = line => line.trim().slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll("\\|", "|"));
export function tables(lines) {
  const result = [];
  let table;
  for (const { text, line } of lines) {
    if (!/^\s*\|.*\|\s*$/.test(text)) { table = null; continue; }
    const row = cells(text);
    if (!table) {
      table = { line, header: row, rows: [] };
      result.push(table);
    } else if (!row.every(cell => /^:?-+:?$/.test(cell))) table.rows.push({ line, cells: row });
  }
  return result;
}

export function rowSites(file, topic, expected, rows) {
  const { fresh, gone } = compareSites(expected.map(key => ({ file, key })), rows.map(({ line, key }) => ({ file, line, key })));
  return [
    ...fresh.map(site => ({ ...site, key: `unexpected ${topic}: ${site.key}` })),
    ...gone.map(site => ({ ...site, line: 1, key: `missing ${topic}: ${site.key}` })),
  ];
}

const allowlist = fileURLToPath(new URL("../docs-allowlist.json", import.meta.url));
export function checkDocs(t, check, sites) {
  const before = existsSync(allowlist) ? JSON.parse(readFileSync(allowlist, "utf8"))[check] : null;
  const allowed = Object.entries(before ?? {}).flatMap(([file, keys]) =>
    Object.entries(keys).flatMap(([key, count]) => Array(count).fill({ file, key })));
  const { fresh, gone } = compareSites(allowed, sites);
  if (gone.length && lowersRatchets()) {
    lowerJsonFile(allowlist, sections => {
      for (const { file, key } of gone) {
        const entries = sections[check][file];
        if (!--entries[key]) delete entries[key];
        if (!Object.keys(entries).length) delete sections[check][file];
      }
      if (!Object.keys(sections[check]).length) delete sections[check];
      return Object.keys(sections).length ? sections : null;
    });
  }
  t.diagnostic(`${check}: ${sites.length} site(s), ${fresh.length} new, ${gone.length} gone`);
  assert.ok(!fresh.length, fresh.map(({ file, line, key, note }) => `${file}:${line}  ${key}${note ? ` (${note})` : ""}`).join("\n"));
}
