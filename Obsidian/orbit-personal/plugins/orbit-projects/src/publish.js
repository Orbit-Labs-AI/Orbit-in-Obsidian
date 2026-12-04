"use strict";
const stripFrontmatter = text => {
  const m = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text);
  return m
    ? { body: text.slice(m[0].length), removed: true }
    : { body: text, removed: false };
};
function cleanSegment(text, stats) {
  return text
    .replace(/%%[\s\S]*?%%/g, () => {
      stats.comments++;
      return "";
    })
    .replace(/<!--[\s\S]*?-->/g, () => {
      stats.comments++;
      return "";
    })
    .replace(/\[([^\]|\n]+)(?:\|\d{2,4})?\]\((https?:\/\/[^\s)]+)\s+"card"\)/gi, (_, lbl, u) => {
      stats.cards++;
      return `[${lbl.trim()}](${u})`;
    })
    .replace(/!\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g, (_, _t, alt) => {
      stats.wikilinks++;
      return alt ? alt.trim() : "";
    })
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, target, alias) => {
      stats.wikilinks++;
      return (alias || target.split("#")[0].split("/").pop()).trim();
    });
}
function splitFencedSegments(text) {
  const lines = String(text || "").match(/[^\n]*\n|[^\n]+/g) || [];
  const segs = [];
  let fence = null;
  const push = (code, line) => {
    const last = segs[segs.length - 1];
    if (last && last.code === code) last.text += line;
    else segs.push({ code, text: line });
  };
  for (const line of lines) {
    const bare = line.replace(/\r?\n$/, "");
    if (!fence) {
      const m = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(bare);
      if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
        fence = { ch: m[1][0], len: m[1].length };
        push(true, line);
        continue;
      }
      push(false, line);
    } else {
      push(true, line);
      const closeRe = fence.ch === "`" ? /^[ \t]{0,3}(`{3,})[ \t]*$/ : /^[ \t]{0,3}(~{3,})[ \t]*$/;
      const cm = closeRe.exec(bare);
      if (cm && cm[1].length >= fence.len) fence = null;
    }
  }
  return segs;
}
function cleanNonCode(text, stats) {
  return text
    .split(/(`[^`\n]+`)/g)
    .map((part, idx) => (idx % 2 === 1 ? part : cleanSegment(part, stats)))
    .join("");
}
function preparePublishPayload(rawMarkdown, fallbackTitle = "Untitled") {
  const stats = { frontmatter: 0, comments: 0, cards: 0, wikilinks: 0 };
  const fm = stripFrontmatter(String(rawMarkdown || ""));
  if (fm.removed) stats.frontmatter = 1;
  const segs = splitFencedSegments(fm.body).map(seg => ({
    code: seg.code,
    text: seg.code ? seg.text : cleanNonCode(seg.text, stats),
  }));
  let title = "";
  for (const seg of segs) {
    if (seg.code) continue;
    const m = /^#[ \t]+([^\r\n]+)(?:\r?\n)?/m.exec(seg.text);
    if (m) {
      title = m[1].trim();
      seg.text = seg.text.slice(0, m.index) + seg.text.slice(m.index + m[0].length);
      break;
    }
  }
  const body = segs
    .map(seg => (seg.code ? seg.text : seg.text.replace(/(?:\r?\n){3,}/g, "\n\n")))
    .join("")
    .trim();
  return {
    title: title || String(fallbackTitle || "Untitled").trim(),
    body,
    stripped: stats,
  };
}
module.exports = { stripFrontmatter, preparePublishPayload };
