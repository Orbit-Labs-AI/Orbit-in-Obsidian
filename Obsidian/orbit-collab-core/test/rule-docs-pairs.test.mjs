import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hash } from "node:crypto";

import { checkDocs, codeOf, isChinese, markdown, pages, pairOf, read } from "./helpers/docs.mjs";

function blocks(text) {
  const out = [];
  let paragraph;
  for (const row of markdown(text)) {
    const { text, line, depth, mark } = row;
    const list = /^\s*([-*+]|\d+[.)])\s+/.exec(text);
    if (mark) out.push({ kind: `fence ${row.language}`, line, text: row.code, fenced: true });
    else if (depth) out.push({ kind: `h${depth}`, line, text });
    else if (/^\s*\|/.test(text)) {
      if (!/^\s*\|[\s:|-]+\|\s*$/.test(text)) out.push({ kind: "row", line, text });
    } else if (/^>/.test(text)) out.push({ kind: "quote", line, text });
    else if (text.trim() && text !== "---") {
      if (paragraph && !list) paragraph.text += `\n${text}`;
      else {
        const kind = !list ? "paragraph" : /\d/.test(list[1]) ? "ordered item" : "item";
        paragraph = { kind, line, text: text.slice(list?.[0].length ?? 0) };
        out.push(paragraph);
      }
      continue;
    }
    paragraph = null;
  }
  return out;
}

const numbers = text => (text.replace(/\]\([^)]*\)/g, "]").match(/\d+(?:[.,:]\d+)*/g) ?? []).map(n => n.replaceAll(",", "")).sort().join(" ");
const code = block => block.fenced ? `${block.kind} ${hash("sha256", block.text).slice(0, 12)}` : JSON.stringify(codeOf(block.text).sort());

function pairSites(files, readPage) {
  const sites = [];
  for (const file of files) {
    const pair = pairOf(file);
    if (!files.includes(pair)) {
      if (file.startsWith(".github/") && /^#+ .*[\p{Script=Han}]/mu.test(readPage(file))) continue;
      sites.push({ file, line: 1, key: `missing ${pair}` });
      continue;
    }
    if (isChinese(file)) continue;
    const en = blocks(readPage(file)), zh = blocks(readPage(pair));
    for (let i = 0; i < Math.max(en.length, zh.length); i++) {
      const a = en[i], b = zh[i];
      const site = { file, line: a?.line ?? "end", note: `${pair}:${b?.line ?? "end"}` };
      if (!a || !b || a.kind !== b.kind) {
        sites.push({ ...site, key: `block: ${a?.kind ?? "missing"} / ${b?.kind ?? "missing"}` });
        continue;
      }
      const left = numbers(a.text), right = numbers(b.text);
      if (left !== right) sites.push({ ...site, key: `numbers: [${left}] / [${right}]` });
      const enCode = code(a), zhCode = code(b);
      if (enCode !== zhCode) sites.push({ ...site, key: `code: ${enCode} / ${zhCode}` });
    }
  }
  return sites;
}

describe("active documents in English and Simplified Chinese", () => {
  it("finds a missing English or Chinese page, a changed heading, number, code span, shell command and dropped item", () => {
    const guide = "docs/human/en-US/orbit-collab/sample.md";
    const sample = {
      "lost.md": "", "other.zh-CN.md": "",
      [guide]: "# Page\n\nWait 10 s.\n\n- `doIt()`\n\n```sh\nrun a\n```\n\n- next",
      [pairOf(guide)]: "## 页面\n\n等待 20 秒。\n\n- `didIt()`\n\n```sh\nrun b\n```",
    };
    assert.deepEqual(pairSites(Object.keys(sample), file => sample[file]).map(site => site.key.split(":")[0]), [
      "missing lost.zh-CN.md", "missing other.md", "block", "numbers", "code", "code", "block",
    ]);
    assert.equal(pairOf(guide), "docs/human/zh-CN/orbit-collab/sample.md");
    for (const file of [guide, "docs/agent/guide.md", "Obsidian/orbit-board/CHANGELOG-0.0.md"]) assert.equal(pairOf(pairOf(file)), file);
  });

  it("each active page has its partner with the same blocks, numbers and code", t => {
    assert.ok(pages.includes("README.md") && pages.includes("Obsidian/orbit-board/CHANGELOG.md"));
    assert.ok(!pages.some(file => /^(?:docs\/archive|Obsidian\/orbit-personal)\//.test(file)));
    checkDocs(t, "pairs", pairSites(pages, read));
  });
});
