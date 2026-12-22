"use strict";

const unesc = s => String(s).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~ ])/g, "$1");

function parseParenTarget(ch, at) {
  if (ch[at] !== "(") return null;
  let p = at + 1;
  let rawDest = "";
  let target = "";
  let title = null;
  const ws = () => { while (p < ch.length && (ch[p] === " " || ch[p] === "\t")) p++; if (ch[p] === "\n") { p++; while (p < ch.length && (ch[p] === " " || ch[p] === "\t")) p++; } };
  ws();
  if (ch[p] === "<") {
    const s = p++;
    while (p < ch.length && ch[p] !== ">") {
      if (ch[p] === "\\" && p + 1 < ch.length) p += 2;
      else if (ch[p] === "<" || ch[p] === "\n") return null;
      else p++;
    }
    if (ch[p] !== ">") return null;
    rawDest = ch.slice(s, ++p);
    target = unesc(rawDest.slice(1, -1).trim());
  } else {
    const s = p;
    let d = 0;
    while (p < ch.length) {
      const c = ch[p];
      if (c === "\\" && p + 1 < ch.length) { p += 2; continue; }
      if (c === "(") d++;
      else if (c === ")") { if (!d) break; d--; }
      else if (c <= " " || c === "\x7f") { if (" \t\r\n".includes(c)) break; return null; }
      p++;
    }
    if (d) return null;
    rawDest = ch.slice(s, p);
    target = unesc(rawDest);
  }
  const bWs = p;
  ws();
  if (p < ch.length && ch[p] !== ")") {
    const op = ch[p];
    const cl = op === "(" ? ")" : op;
    if (p === bWs || !`"'(`.includes(op)) return null;
    const ts = ++p;
    while (p < ch.length && ch[p] !== cl) {
      if (ch[p] === "\\" && p + 1 < ch.length) p += 2;
      else if (op === "(" && ch[p] === "(") return null;
      else p++;
    }
    if (ch[p] !== cl) return null;
    title = unesc(ch.slice(ts, p++));
    ws();
  }
  return ch[p] === ")" ? { rawDest, target, title, end: p + 1 } : null;
}

module.exports = { parseParenTarget, unesc };
