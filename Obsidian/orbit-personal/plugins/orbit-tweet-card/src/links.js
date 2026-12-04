"use strict";
const POST_URL = /^https?:\/\/(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/(?:#!\/)?(i\/web|i|\w{1,20})\/status(?:es)?\/(\d{1,20})(?:[/?#]\S*)?$/i;
const GH_URL = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/(pull|issues)\/(\d+))?(?:[/?#]\S*)?$/i;
const BARE_URL = /^https?:\/\/[^\s<>()]+$/i, PREFIX = String.raw`(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?)`;
const MD_LINE = new RegExp(`^${PREFIX}\\[([^\\]\\n]*)\\]\\(<?(https?:\\/\\/[^\\s<>()]+)>?(?:\\s+"([^"\\n]*)")?\\)\\s*$`);
const BARE_LINE = new RegExp(`^${PREFIX}(<?)(https?:\\/\\/[^\\s<>]+)(>?)\\s*$`);
const MIN_W = 280, MAX_W = 900, clampWidth = w => Math.round(Math.min(MAX_W, Math.max(MIN_W, Number(w) || 520)));
function classifyUrl(raw) {
  const url = String(raw || "").trim(), xm = POST_URL.exec(url);
  if (xm) return { kind: "x", handle: /^i(?:\/web)?$/i.test(xm[1]) ? "" : xm[1], id: xm[2], url };
  const gm = GH_URL.exec(url);
  if (gm) return {
    kind: "github", repo: gm[1].replace(/\.git$/i, ""), itemKind: gm[2] ? (gm[2].toLowerCase() === "pull" ? "pr" : "issue") : "repo", number: gm[3] ? +gm[3] : null, url };
  try { const u = new URL(url);
  if (u.protocol === "http:" || u.protocol === "https:") return {
    kind: "web", host: u.hostname.replace(/^www\./, ""), url: u.href };
  } catch {}
  return null;
}
function shortLabel(raw) {
  const info = classifyUrl(raw); if (!info) return String(raw || "").trim();
  if (info.kind === "x") return info.handle ? `@${info.handle}/${info.id.slice(-6)}` : `x.com/status/${info.id}`;
  if (info.kind === "github") return info.number ? `${info.repo}#${info.number}` : info.repo;
  try { const u = new URL(info.url), seg = u.pathname.replace(/\/+$/, "").split("/").filter(Boolean).slice(0, 2).join("/"), s = seg
    ? `${info.host}/${seg}` : info.host; return s.length > 48 ? `${s.slice(0, 45)}...` : s; } catch { return info.host; }
}
function formatPastedUrl(raw, { emptyLine = false } = {}) {
  const text = String(raw || "").trim(); if (!BARE_URL.test(text) || !classifyUrl(text)) return null;
  const label = shortLabel(text); return emptyLine ? `[${label}](${text} "card")` : `[${label}](${text})`;
}
const splitLabelWidth = rawLabel => {
  const m = /^(.*?)\|(\d{2,4})$/.exec(String(rawLabel || ""));
  return m ? {
    label: m[1].trim(), width: clampWidth(+m[2])
  } : {
    label: String(rawLabel || ""), width: null };
    };
function parseCardLine(line) {
  const text = String(line || ""), md = MD_LINE.exec(text);
  if (md) {
    const info = classifyUrl(md[3]); if (!info) return null;
    const { label, width } = splitLabelWidth(md[2]);
    return { prefix: md[1], label: label || shortLabel(md[3]), width, url: md[3], isCard: (md[4] || "").toLowerCase() === "card", ...info,
      start: md[1].length, end: text.trimEnd().length };
  }
  const bare = BARE_LINE.exec(text);
  if (bare && (bare[2] === "<") === (bare[4] === ">")) {
    const info = classifyUrl(bare[3]); if (!info || info.kind !== "x") return null;
    return { prefix: bare[1], label: shortLabel(bare[3]), width: null, url: bare[3], isCard: true, bare: true, ...info, start: bare[1].length,
      end: bare[1].length + bare[2].length + bare[3].length + bare[4].length };
  }
  return null;
}
const buildCardMarkdown = ({ prefix = "", label, width = null, url, isCard = true }) => `${prefix}[${isCard && width
  ? `${label}|${clampWidth(width)}` : label}](${url}${isCard ? " \"card\"" : ""})`;
const switchLineMode = (line, mode = null) => {
  const p = parseCardLine(line);
  if (!p) return null;
  const isCard = mode === "card" ? true : mode === "link" ? false : !p.isCard;
  return {
    line: buildCardMarkdown({ ...p, isCard }), mode: isCard ? "card" : "link", url: p.url };
    };
const resizeCardLine = (line, width) => {
  const p = parseCardLine(line);
  if (!p) return null;
  const w = clampWidth(width);
  return {
    line: buildCardMarkdown({ ...p, width: w, isCard: true }), width: w, url: p.url };
    };
module.exports = {
  MIN_W, MAX_W, clampWidth, classifyUrl, shortLabel, formatPastedUrl, splitLabelWidth, parseCardLine, buildCardMarkdown, switchLineMode, resizeCardLine };
