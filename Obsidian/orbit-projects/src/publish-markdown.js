"use strict";

const { createHash } = require("crypto");
const { ORDER } = require("../../orbit-core/collab/property-order");
const { splitFrontmatter, parseYamlKeyLine } = require("../../orbit-core/markdown/frontmatter");
const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");
const { parseParenTarget, unesc } = require("../../orbit-core/markdown/link-target");
const { t } = require("../../orbit-core/runtime/i18n");

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const VAULT_SCHEME = /^(?:obsidian|file|app):/i;
const BARE_VAULT = /<(?:obsidian|file|app):[^>\s]*>|\b(?:obsidian|file|app):\/\/[^\s)>\]]*/gi;
const REF_DEF = /^ {0,3}\[(?!\^)(?:\\.|[^\\\]\n])+\]:[ \t]*(?:<([^>\n]*)>|(\S+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/;
const HTML_LINK = /<a\b([^>]{0,2000})>([\s\S]{0,2000}?)<\/a\s*>/gi;
const HTML_SRC = /<(img|video|audio|source|iframe|embed|object)\b([^>]{0,2000})>/gi;
const SUITE_KEYS = new Set([...ORDER, "author", "authors", "agent", "agents", "reviewed_by", "reviewed_at", "review_basis"]);

const extTarget = s => SCHEME.test(s) && !VAULT_SCHEME.test(s);
const baseName = s => { const p = String(s).split("#")[0].split("|")[0].split("/").pop().trim(); try { return decodeURIComponent(p); } catch { return p; } };
const vaultTarget = v => typeof v === "string" && v.trim() !== "" && !v.trim().startsWith("#") && !extTarget(v.trim());
const isEscaped = (s, i) => { let n = 0; while (i > 0 && s[--i] === "\\") n++; return (n & 1) === 1; };

function maskCodeSpans(text) {
  let marker = "\uE000OC_";
  while (text.includes(marker)) marker += "_";
  const spans = [];
  const chunks = text.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) {
    const ch = chunks[c];
    if (!ch.includes("`")) continue;
    let out = "";
    let pos = 0;
    for (let i = 0; i < ch.length;) {
      if (ch[i] !== "`") { i++; continue; }
      const s = i;
      while (ch[i] === "`") i++;
      const len = i - s;
      if (isEscaped(ch, s)) continue;
      let j = i;
      let end = -1;
      while (j < ch.length) {
        if (ch[j] !== "`") { j++; continue; }
        const cs = j;
        while (ch[j] === "`") j++;
        if (j - cs === len) { end = j; break; }
      }
      if (end < 0) continue;
      out += ch.slice(pos, s) + `${marker}${spans.push(ch.slice(s, end)) - 1}\uE001`;
      pos = i = end;
    }
    if (pos) chunks[c] = out + ch.slice(pos);
  }
  return { text: chunks.join(""), spans, marker };
}

function restoreCodeSpans(text, spans, marker) {
  if (!spans.length) return text;
  const esc = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`${esc}(\\d+)\uE001`, "g"), (m, idx) => spans[Number(idx)] ?? m);
}

function splitPage(body, report) {
  const parts = [];
  let lines = [];
  let pending = "";
  let fence = null;
  let open = "";
  const flush = (code = false) => {
    if (pending) { lines.push(pending); pending = ""; }
    if (lines.length) parts.push({ code, text: lines.join("\n") });
    lines = [];
  };
  for (const line of body.split("\n")) {
    if (fence) { lines.push(line); if (isFenceClose(line, fence)) { flush(true); fence = null; } continue; }
    const op = open ? null : parseFenceOpen(line);
    if (op) { flush(false); fence = op; lines.push(line); continue; }
    let rest = line;
    while (rest) {
      if (open) {
        const cl = rest.indexOf(open);
        if (cl < 0) { rest = ""; break; }
        rest = rest.slice(cl + open.length);
        open = "";
        continue;
      }
      const m = maskCodeSpans(rest);
      const hits = [["%%", "%%"], ["<!--", "-->"]].map(mk => [m.text.indexOf(mk[0]), mk]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]);
      if (!hits.length) { pending += rest; break; }
      const [s, pair] = hits[0];
      report.comments++;
      pending += restoreCodeSpans(m.text.slice(0, s), m.spans, m.marker);
      rest = restoreCodeSpans(m.text.slice(s + pair[0].length), m.spans, m.marker);
      open = pair[1];
    }
    if (!open) { lines.push(pending); pending = ""; }
  }
  flush(Boolean(fence));
  return parts;
}

function rewriteChunk(ch, report, stripAll = false) {
  const closeOf = Object.create(null);
  const stk = [];
  for (let i = 0; i < ch.length; i++) {
    if (ch[i] === "\\") i++;
    else if (ch[i] === "[") stk.push(i);
    else if (ch[i] === "]" && stk.length) closeOf[stk.pop()] = i;
  }
  const att = n => { report.attachments.push(n); return `(attachment: ${n})`; };
  let out = "";
  for (let i = 0; i < ch.length;) {
    if (!isEscaped(ch, i)) {
      if (ch.startsWith("![[", i) || ch.startsWith("[[", i)) {
        const emb = ch[i] === "!";
        const cl = ch.indexOf("]]", i + (emb ? 3 : 2));
        if (cl > 0 && !ch.slice(i + (emb ? 3 : 2), cl).includes("\n")) {
          const inner = ch.slice(i + (emb ? 3 : 2), cl);
          if (emb) out += att(baseName(inner));
          else {
            report.links++;
            const [tgt, alias] = inner.split("|");
            out += alias?.trim() || (() => {
              const [pg, ...hs] = tgt.split("#");
              return [pg.trim().split("/").pop().replace(/\.md$/i, ""), ...hs.map(x => x.trim())].filter(Boolean).join(" > ");
            })();
          }
          i = cl + 2;
          continue;
        }
      }
      const isImg = ch[i] === "!" && ch[i + 1] === "[" && ch[i + 2] !== "[";
      const isLnk = !isImg && ch[i] === "[" && ch[i + 1] !== "[" && !(i > 0 && ch[i - 1] === "!" && !isEscaped(ch, i - 1));
      if (isImg || isLnk) {
        const cl = closeOf[isImg ? i + 1 : i];
        const parsed = cl !== undefined && ch[cl + 1] === "(" ? parseParenTarget(ch, cl + 1) : null;
        if (parsed) {
          if (isImg) out += extTarget(parsed.target) ? (stripAll ? ch.slice(i + 2, cl) : ch.slice(i, parsed.end)) : att(baseName(parsed.target));
          else {
            let lbl = rewriteChunk(ch.slice(i + 1, cl), report, stripAll);
            const card = parsed.title === "card" || parsed.title === "nocard";
            if (card) { report.cardTitles++; lbl = lbl.replace(/(?<!\\)\|\d{2,4}$/, ""); }
            if (extTarget(parsed.target) || parsed.target.startsWith("#")) out += stripAll ? lbl : card ? `[${lbl}](${parsed.rawDest})` : `[${lbl}${ch.slice(cl, parsed.end)}`;
            else { report.links++; out += lbl; }
          }
          i = parsed.end;
          continue;
        }
      }
    }
    out += ch[i++];
  }
  return out;
}

const attrOf = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};

const emptyReport = () => ({ keys: [], comments: 0, cardTitles: 0, links: 0, attachments: [] });

function transformLinks(text, report) {
  let src = text.includes("]:")
    ? text.split("\n").filter((line, i, lines) => {
      const l = line.replace(/^(?: {0,3}>[ \t]?)+/, "");
      const continued = /^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*$/.test(l) && lines[i + 1];
      const m = REF_DEF.exec(continued ? l + " " + lines[i + 1].replace(/^(?: {0,3}>[ \t]?)+/, "").trim() : l);
      if (!m) return true;
      const tgt = unesc((m[1] ?? m[2] ?? "").trim());
      if (extTarget(tgt) || tgt.startsWith("#")) return true;
      if (continued) lines[i + 1] = "";
      report.links++;
      return false;
    }).join("\n")
    : text;
  if (src.includes("<")) {
    src = src
      .replace(HTML_LINK, (w, a, inner) => (vaultTarget(attrOf(a, "href")) ? (report.links++, inner) : w))
      .replace(HTML_SRC, (w, tag, a) => {
        const sources = (attrOf(a, "srcset") || "").split(",").map(v => v.trim().split(/\s+/)[0]);
        const s = [...sources, attrOf(a, "poster"), attrOf(a, tag.toLowerCase() === "object" ? "data" : "src")].find(vaultTarget);
        if (!vaultTarget(s)) return w;
        const n = baseName(s.trim());
        report.attachments.push(n);
        return `(attachment: ${n})`;
      });
  }
  const chunks = src.split(/(\n[ \t]*\n)/);
  for (let c = 0; c < chunks.length; c += 2) chunks[c] = rewriteChunk(chunks[c], report);
  return chunks.join("").replace(BARE_VAULT, () => (report.links++, ""));
}

function transformProse(text, report) {
  const masked = maskCodeSpans(text);
  return restoreCodeSpans(transformLinks(masked.text, report).replace(/\n{3,}/g, "\n\n"), masked.spans, masked.marker);
}

function prepare(raw) {
  const source = String(raw || "").replace(/\r\n/g, "\n");
  const report = emptyReport();
  const split = splitFrontmatter(source, null);
  let front = "";
  let body = source;
  if (split.hasFrontmatter) {
    const entries = [];
    const yaml = split.frontmatter.split(/\r?\n/);
    const indent = yaml.find(l => l.trim() && !l.trimStart().startsWith("#"))?.match(/^ */)?.[0] || "";
    for (const sourceLine of yaml) {
      const line = sourceLine.startsWith(indent) ? sourceLine.slice(indent.length) : sourceLine;
      const k = parseYamlKeyLine(line)?.key;
      if (/^(?:\{|\[|\?|<<:)/.test(line) || (!k && /^[^\s#-]/.test(line))) {
        throw new Error(t("The page has unsupported YAML. Check its properties before publishing."));
      }
      if (k !== undefined || !entries.length) entries.push({ k: k ?? null, lines: [line] });
      else entries.at(-1).lines.push(line);
    }
    const kept = [];
    for (const e of entries) {
      if (e.k !== null && (SUITE_KEYS.has(e.k) || /^orbit_/i.test(e.k))) report.keys.push(e.k);
      else {
        const field = e.lines.join("\n");
        if (transformLinks(field, emptyReport()) === field) kept.push(field);
        else if (e.k) report.keys.push(e.k);
      }
    }
    const y = kept.join("\n");
    front = y.trim() ? `---\n${y}\n---\n` : "";
    body = split.body;
  }
  let clean = "", offset = 0;
  for (const { at, line } of require("../../orbit-core/collab/review-callout").bodyCallouts(body)) {
    clean += body.slice(offset, at);
    offset = at + line.length;
  }
  if (offset) body = clean + body.slice(offset);
  const text = splitPage(body, report).map(p => (p.code ? p.text : transformProse(p.text, report))).join("\n");
  const joined = front ? `${front}${text.startsWith("\n") ? "" : "\n"}${text}` : text.replace(/^\n+/, "");
  return { text: `${joined.replace(/\s+$/, "")}\n`, removed: report };
}

const textHash = s => createHash("sha256").update(String(s), "utf8").digest("hex").slice(0, 12);

const targetPath = v => {
  const p = String(v || "").trim().replace(/^\/+/, "");
  return p && p.length <= 255 && !/[\\\u0000-\u001f\u007f]/.test(p) && /\.md$/i.test(p)
    && p.split("/").every(x => x && x === x.trim() && x !== "." && x !== "..") ? p : null;
};

function defaultTarget(docs, fileName, raw = "") {
  const dummy = emptyReport();
  const body = splitPage(splitFrontmatter(String(raw || "").replace(/\r\n/g, "\n"), null).body, dummy).filter(p => !p.code).map(p => p.text).join("\n");
  const cleaned = rewriteChunk(maskCodeSpans(body).text, dummy, true).replace(/\uE000[^\uE001]*\uE001/g, " ").replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ");
  const lang = (cleaned.match(/\p{Script=Han}/gu) || []).length > (cleaned.match(/\p{Script=Latin}+/gu) || []).length ? "zh-CN" : "en-US";
  return targetPath(`${docs ? String(docs).replace(/\/+$/, "") : `docs/human/${lang}`}/${String(fileName).replace(/\.md$/i, "")}.md`);
}

const parsePublished = v => {
  const m = /^([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}):(.+)@([0-9a-f]{12})#(\d+)$/.exec(String(v || ""));
  return m ? { repo: m[1], path: m[2], hash: m[3], pr: Number(m[4]) } : null;
};

module.exports = { defaultTarget, parsePublished, prepare, targetPath, textHash };
