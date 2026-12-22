import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { posix as path } from "node:path";

import { checkDocs, inlineCode, markdown, pages, pairOf, read, repoPath } from "./helpers/docs.mjs";

function anchors(lines) {
  const found = new Set();
  for (const { text, heading } of lines) {
    if (heading) {
      const name = heading.replace(/<[^>]+>/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "")
        .trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");
      let slug = name;
      for (let n = 1; found.has(slug); n++) slug = `${name}-${n}`;
      found.add(slug);
    }
    for (const match of text.replace(inlineCode, "").matchAll(/<a\s+(?:id|name)=["']([^"']+)["']/gi)) found.add(match[1]);
  }
  return found;
}

function linkSites(files, readPage, exists) {
  const sites = [], targets = new Map();
  const documents = new Map(files.map(file => [file, markdown(readPage(file))]));
  for (const [file, lines] of documents) {
    const pair = pairOf(file);
    let reciprocal = false;
    for (const { text, line } of lines) {
      const links = text.replace(inlineCode, "").matchAll(/(?:\]\(\s*|^\s*\[[^\]]+\]:\s*)(?:<([^>]+)>|((?:[^\s()]|\([^()\s]*\))+))/g);
      for (const match of links) {
        const href = (match[1] ?? match[2]).replace(/^https:\/\/github\.com\/Orbit-Labs-AI\/Orbit-in-Obsidian\/(?:blob|tree)\/orbit-collab\//i, "/");
        if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue;
        const [url, fragment = ""] = href.split("#");
        let target, anchor;
        try {
          const relative = decodeURIComponent(url.split("?")[0]).replaceAll("\\", "/");
          target = relative.startsWith("/") ? path.normalize(relative).slice(1) : relative ? path.join(path.dirname(file), relative) : file;
          anchor = decodeURIComponent(fragment);
        } catch {
          sites.push({ file, line, key: `invalid link ${href}` });
          continue;
        }
        if (/^docs\/archive(?:\/|$)/.test(target)) sites.push({ file, line, key: `link into the archive: ${href}` });
        else if (/^\.\.(?:\/|$)/.test(target) || !exists(target)) sites.push({ file, line, key: `missing file: ${href}` });
        else if (anchor && target.endsWith(".md")) {
          if (!targets.has(target)) targets.set(target, anchors(documents.get(target) ?? markdown(readPage(target))));
          if (!targets.get(target).has(anchor)) sites.push({ file, line, key: `missing heading: ${href}` });
        }
        if (target === pair) reciprocal = true;
      }
    }
    if (documents.has(pair) && !reciprocal) sites.push({ file, line: 1, key: `no language link to ${pair}` });
  }
  return sites;
}

describe("links in active pages and changelogs", () => {
  it("finds a planted broken file, heading, archive link and missing language link, not a code example or duplicate heading", () => {
    const sample = {
      "docs/start.md": [
        "[中文](start.zh-CN.md#%E9%A1%B5)", "[file](absent.md)", "[heading](#hidden)", "[archive](../docs/%61rchive/old.md)",
        "```md", "## Hidden", "[not a link](absent.md)", "```", "## A `name`", "## A name", "[here](#a-name-1)",
        "[external](https://example.org/)", "`[example](no.md)`", "[photo](<a b.png>)",
        "[archived](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/archive/old.md)",
      ].join("\n"),
      "docs/start.zh-CN.md": "# 页",
    };
    assert.deepEqual(linkSites(Object.keys(sample), file => sample[file], file => file in sample || file === "docs/a b.png").map(site => site.key), [
      "missing file: absent.md", "missing heading: #hidden", "link into the archive: ../docs/%61rchive/old.md",
      "link into the archive: /docs/archive/old.md", "no language link to docs/start.md",
    ]);
  });

  it("local links resolve to files and headings outside the archive and each pair links both ways", t => {
    checkDocs(t, "links", linkSites(pages, read, file => existsSync(repoPath(file))));
  });
});
