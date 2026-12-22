import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { absolutePath, compareSites } from "./source-walk.mjs";
import { lowerJsonFile, lowersRatchets } from "./ratchet.mjs";

export const repoPath = file => absolutePath(`../${file}`);
export const read = file => readFileSync(repoPath(file), "utf8");
const ignored = new Set(["docs/archive", "Obsidian/orbit-personal"]);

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
export const pages = repoFiles.filter(file => file.endsWith(".md"));
export const documents = pages.filter(file => !/(?:^|\/)CHANGELOG(?:[.-]|$)/i.test(file));
export const isChinese = file => file.startsWith("docs/human/zh-CN/") || file.endsWith(".zh-CN.md");
export function pairOf(file) {
  if (file.startsWith("docs/human/en-US/")) return file.replace("/en-US/", "/zh-CN/");
  if (file.startsWith("docs/human/zh-CN/")) return file.replace("/zh-CN/", "/en-US/");
  return isChinese(file) ? file.replace(/\.zh-CN\.md$/, ".md") : file.replace(/\.md$/, ".zh-CN.md");
}

export const inlineCode = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
export const codeOf = text => [...text.matchAll(inlineCode)].map(match => match[2]);
export function markdown(text) {
  const lines = [];
  let fence;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(raw);
    if (fence) {
      if (mark?.[1].startsWith(fence.mark) && !mark[2].trim()) fence = null;
      else fence.code += `${raw}\n`;
    } else if (mark) {
      fence = { line, text: "", mark: mark[1], language: mark[2].trim(), code: "" };
      lines.push(fence);
    } else {
      const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(raw);
      lines.push({ line, text: raw, heading: heading?.[2].replace(/\s+#+$/, ""), depth: heading?.[1].length });
    }
  }
  return lines;
}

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
