"use strict";
const stripFrontmatter = text => {
  const m = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text);
  return m ? {
    body: text.slice(m[0].length), removed: true
  } : {
    body: text, removed: false };
    };
function cleanSegment(text, stats) {
  return text
    .replace(/%%[\s\S]*?%%/g, () => { stats.comments++; return ""; })
    .replace(/<!--[\s\S]*?-->/g, () => { stats.comments++; return ""; })
    .replace(/\[([^\]|\n]+)(?:\|\d{2,4})?\]\((https?:\/\/[^\s)]+)\s+"card"\)/gi, (_, lbl, u) => {
      stats.cards++;
      return `[${lbl.trim()}](${u})`; })
    .replace(/!\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g, (_, _t, alt) => { stats.wikilinks++; return alt ? alt.trim() : ""; })
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, target, alias) => { stats.wikilinks++; return (alias || target.split("#")[0].split("/").pop()).trim(); });
}
function preparePublishPayload(rawMarkdown, fallbackTitle = "Untitled") {
  const stats = { frontmatter: 0, comments: 0, cards: 0, wikilinks: 0 }, fm = stripFrontmatter(String(rawMarkdown || ""));
  if (fm.removed) stats.frontmatter = 1;
  const cleaned = fm.body.split(/(^```[\s\S]*?^```|^~~~[\s\S]*?^~~~|`[^`\n]+`)/gm).map((p, i) => (i % 2 === 1 ? p : cleanSegment(p, stats))).join("").replace(/\n{3,}/g, "\n\n").trim();
  const h1 = /^#\s+(.+)$/m.exec(cleaned);
  return { title: h1 ? h1[1].trim() : String(fallbackTitle || "Untitled").trim(), body: h1 ? cleaned.replace(/^#\s+.+\r?\n?/, "").trim() : cleaned, stripped: stats };
}
module.exports = { stripFrontmatter, preparePublishPayload };
