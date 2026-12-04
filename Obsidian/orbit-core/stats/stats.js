"use strict";
const { diffKeys } = require("../ui/diff");
const { exactDate, dayKey: formatDay, mondayIndex } = require("../ui/dates");

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const LETTER = `(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])`;
const CJK_RE = new RegExp(`[${CJK}]`, "u");
const LETTER_RE = new RegExp(`^${LETTER}$`, "u");
const U_LETTER = /^\p{L}$/u, U_NUM = /^\p{N}$/u;
const URLS = /\b(?:https?|ftp|file|obsidian):\/\/[^\s<>()[\]"'`]+|\bwww\.[^\s<>()[\]"'`]+/giu;
const LIST = /^[ \t]*(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\](?:[ \t]+|$))?/gmu;

const ASCII_FLAGS = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  let f = 128;
  if (c >= 48 && c <= 57) f |= 18;
  else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) f |= 10;
  else if (c === 39 || c === 95 || c === 45) f |= 4;
  ASCII_FLAGS[c] = f;
}
const UNICODE_FLAGS = new Map([[0x2019, 132]]);

function cpFlags(cp) {
  if (cp < 0x80) return ASCII_FLAGS[cp];
  if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xac00 && cp <= 0xd7a3)) return 137;
  let f = UNICODE_FLAGS.get(cp);
  if (f !== undefined) return f;
  const ch = String.fromCodePoint(cp);
  f = 128;
  if (CJK_RE.test(ch)) f |= 1 | (U_LETTER.test(ch) ? 8 : U_NUM.test(ch) ? 16 : 0);
  else if (LETTER_RE.test(ch)) f |= 2 | (U_LETTER.test(ch) ? 8 : U_NUM.test(ch) ? 16 : 0);
  if (UNICODE_FLAGS.size >= 4096) UNICODE_FLAGS.clear();
  UNICODE_FLAGS.set(cp, f);
  return f;
}

const WWW_HINT = /www\./i;
const hasUrlHint = v => v.includes("://") || WWW_HINT.test(v);

function hasListHint(v) {
  for (let i = 0, len = v.length; i < len;) {
    let p = i;
    while (p < len && (v.charCodeAt(p) === 32 || v.charCodeAt(p) === 9 || v.charCodeAt(p) === 62)) p++;
    if (p < len) { const c = v.charCodeAt(p); if (c === 45 || c === 42 || c === 43 || (c >= 48 && c <= 57)) return true; }
    const nl = v.indexOf("\n", i);
    if (nl < 0) break;
    i = nl + 1;
  }
  return false;
}

function countWords(text) {
  if (!text) return 0;
  let count = 0, value = String(text);
  if (hasUrlHint(value)) value = value.replace(URLS, () => { count++; return " "; });
  if (hasListHint(value)) value = value.replace(LIST, " ");
  const len = value.length;
  let inWord = false;
  for (let i = 0; i < len;) {
    const cu = value.charCodeAt(i);
    let step = 1, f;
    if (cu < 0x80) f = ASCII_FLAGS[cu];
    else if (cu < 0xd800 || cu > 0xdfff) f = cpFlags(cu);
    else { const cp = value.codePointAt(i); step = cp > 0xffff ? 2 : 1; f = cpFlags(cp); }
    if (f & 1) { count++; inWord = false; }
    else if (f & 2) { if (!inWord) { count++; inWord = true; } }
    else if (inWord && (f & 4) && i + step < len) {
      const ncu = value.charCodeAt(i + step);
      const nf = ncu < 0x80 ? ASCII_FLAGS[ncu] : (ncu < 0xd800 || ncu > 0xdfff) ? cpFlags(ncu) : cpFlags(value.codePointAt(i + step));
      if (!(nf & 2)) inWord = false;
    } else inWord = false;
    i += step;
  }
  return count;
}

const HIDDEN = /<!--[\s\S]*?(?:-->|$)|%%[\s\S]*?(?:%%|$)/g;
const EMBEDS = /!\[\[[^\]\n]*\]\]/g;
const WIKILINKS = /\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g;
const LINKS = /!?\[([^\]\n]*)\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"\n]*")?\)/g;
const TAGS = /<\/?[A-Za-z][^<>\n]*>/g;
const ANCHOR = /(^|\s)\^[A-Za-z0-9-]+\s*$/;
const PLAIN_LINKS = /\[\[[^\]|\n]*\]\]/g;
const leaf = target => String(target || "").split("#")[0].split("/").at(-1).replace(/\.md$/i, "") || String(target || "").replace(/^#+/, "");

function visibleText(line) {
  const v = String(line ?? "");
  return /[<%![\]^]/.test(v)
    ? v.replace(HIDDEN, " ").replace(EMBEDS, " ").replace(WIKILINKS, (_, tgt, alias) => (alias !== undefined ? alias : leaf(tgt))).replace(LINKS, "$1").replace(TAGS, " ").replace(ANCHOR, "$1")
    : v;
}

function hiddenLines(lines) {
  const out = [];
  let open = "";
  for (const raw of lines || []) {
    let rest = String(raw ?? ""), kept = "";
    while (rest) {
      if (open) {
        const closer = open === "%%" ? "%%" : "-->", at = rest.indexOf(closer);
        if (at < 0) break;
        rest = rest.slice(at + closer.length); open = ""; continue;
      }
      const pct = rest.indexOf("%%"), ang = rest.indexOf("<!--");
      if (pct < 0 && ang < 0) { kept += rest; break; }
      const isPct = pct >= 0 && (ang < 0 || pct < ang), at = isPct ? pct : ang;
      kept += `${rest.slice(0, at)} `;
      rest = rest.slice(at + (isPct ? 2 : 4)); open = isPct ? "%%" : "<!--";
    }
    out.push(kept);
  }
  return out;
}

const visibleKey = line => visibleText(String(line ?? "").replace(PLAIN_LINKS, "\x01")).replace(/\s+/g, "");
const UNIT = new RegExp(`${URLS.source}|[${CJK}]|${LETTER}+(?:['’_\\-]${LETTER}+)*`, "giu");
const wordsOf = line => visibleText(line).replace(LIST, "");

function unitsOf(line) {
  const out = [];
  UNIT.lastIndex = 0;
  for (let m = UNIT.exec(line); m; m = UNIT.exec(line)) out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

function lineDelta(removed = [], added = [], { handles = false } = {}) {
  const sBefore = hiddenLines(removed), sAfter = hiddenLines(added);
  const before = sBefore.map(wordsOf), after = sAfter.map(wordsOf);
  const pairs = Math.min(before.length, after.length), text = [];
  let plus = 0, minus = 0;
  for (let i = 0; i < pairs; i++) {
    if (visibleKey(sBefore[i]) === visibleKey(sAfter[i])) continue;
    const old = unitsOf(before[i]), now = unitsOf(after[i]);
    const hunks = diffKeys(old.map(u => u.text), now.map(u => u.text), 1000);
    const groups = [];
    for (const h of hunks) {
      minus += h.a1 - h.a0; plus += h.b1 - h.b0;
      if (h.b1 <= h.b0) continue;
      let from = now[h.b0].start, to = now[h.b1 - 1].end;
      if (handles) {
        const head = after[i].slice(0, from), brace = head.lastIndexOf("@{");
        if (brace >= 0 && !head.slice(brace).includes("}")) {
          from = brace;
          const close = after[i].indexOf("}", to);
          if (close >= 0) to = close + 1;
        } else if (from > 0 && after[i][from - 1] === "@") from--;
      }
      groups.push(after[i].slice(from, to));
    }
    if (groups.length) text.push(groups.join(" "));
  }
  for (let i = pairs; i < before.length; i++) minus += countWords(before[i]);
  for (let i = pairs; i < after.length; i++) { plus += countWords(after[i]); if (after[i].trim()) text.push(after[i]); }
  return { added: plus, removed: minus, text: text.join("\n") };
}

const STOP_WORDS = new Set((
  "the and for are but not you your yours all any can could had has have having her hers his its our ours out she him they them their theirs there here this that these those then than " +
  "with without within from into onto over under about above after again against also because been before being below between both did does doing done down during each few further how just more " +
  "most much must nor now off once only other others same should some such too very was were what when where which while who whom whose why will would yes yet via etc may might shall " +
  "use used using get gets got let make makes made need needs see set way well back even still many every per upon say says said like one two new true false null none don't can't " +
  "won't isn't aren't doesn't didn't it's i'm that's there's let's you're we're they're i've we've http https www com html png jpg jpeg gif svg pdf " +
  "我们 你们 他们 她们 它们 咱们 大家 自己 这个 那个 这些 那些 这样 那样 这种 那种 这里 那里 这是 那是 什么 怎么 怎样 为什么 如何 哪些 哪个 因为 所以 但是 可是 而且 并且 或者 还是 如果 " +
  "虽然 然后 然而 不过 只是 就是 不是 没有 已经 可以 可能 应该 需要 能够 不会 不能 是否 以及 以后 之后 以前 之前 现在 目前 当前 同时 其中 其他 其它 以下 以上 一个 一些 一下 一起 一直 " +
  "一样 一般 一定 每个 所有 时候 的话 来说 对于 关于 通过 进行 比如 例如 包括 还有 而是 并不 非常 比较 主要 这么 那么 多少 有些 有的 还要 就要 即可 以便 为了 由于 此外 另外 这次 本次 " +
  "内容 问题 使用 具体 不同 结果 时间 方式 方法 情况 部分 方面 东西 事情 地方 原因 作为 成为 认为 觉得 知道 看到 出现 发现 提供 直接 相关 对应 根据 按照 只有 只要 只能 不要 不用 不再 " +
  "仍然 依然 更多 很多 许多 各种 各个 任何 某个 某些 多个 几个 两个 三个 第一 第二 第三 首先 其次 最后 最终 之间 之中 之一 之外 以内 以外 左右 上面 下面 里面 前面 后面 一次 一种 一条 " +
  "一天 每天 每次 今天 昨天 明天 当天 是的 好的 一点 有点 之类 等等 即使 除了 除非 否则 不仅 甚至 尤其 特别 确实 其实 大概 基本 完全 全部 整个 本身 各自 这时 那时 此时 当时 随后 接着 " +
  "同样 于是 因此 从而 总之 至于 无论 不管 尽管 既然 无法 不到 不了 得到 带来 形成 产生 保持 变成 属于 存在 包含 具有 采用 利用 用于 用来 有关 来自 达到 超过 更好 更高 重要 必须 必要 " +
  "容易 简单 明确 清楚 而不是 的时候 有没有 是不是 也是 都是 才能 就会 会在 可以在 不同的 感觉 希望 想要 一句 一套 写的 说的 做的 来看 而言 看看 一边 这边 那边 起来 下来 出来 " +
  "something anything everything nothing someone anyone thing things really already always never often however therefore although though since until unless whether either neither another first second last " +
  "next itself themselves yourself myself ourselves cannot able want wants"
).split(" "));

const FRONT_MATTER = /^\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const FENCES = /(^|\n)[ \t]*(`{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n[ \t]*\2`*[ \t]*(?=\n|$)|$)|(^|\n)[ \t]*(~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n[ \t]*\4~*[ \t]*(?=\n|$)|$)/g;
const CODE = /(`+)[^`\n]*?\1|\$\$[\s\S]*?\$\$|(?<!\\)\$(?!\s)(?:[^$\n]*[^\s$\\]|[^\s$\\])\$(?!\d)/g;
const HANDLES = /(^|[^\p{L}\p{N}_@/\\.+-])@(?:\{[^{}\r\n]*\}|[\p{L}\p{N}_-]+)/gu;
const CALLOUTS = /\[![^\]\n]*\][+-]?/g;
const ANCHORS = /(^|\s)\^[A-Za-z0-9-]+(?=\s|$)/g;
const FALLBACK = new RegExp(`[${CJK}]+|[\\p{L}\\p{N}\\p{M}_'’\\-]+`, "gu");
const segmenters = new Map(), EMPTY_TERMS = Object.freeze([]);

function segmenter(locale) {
  if (!segmenters.has(locale)) {
    let val = null;
    try { val = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(locale, { granularity: "word" }) : null; } catch {}
    segmenters.set(locale, val);
  }
  return segmenters.get(locale);
}

function twoGenCache(limit) {
  let cur = new Map(), prev = new Map();
  const set = (k, v) => { if (cur.size >= limit) { prev = cur; cur = new Map(); } cur.set(k, v); };
  const get = k => { const v = cur.get(k); if (v !== undefined) return v; const p = prev.get(k); if (p !== undefined) set(k, p); return p; };
  return { get, set };
}
const KEEP_CACHE = twoGenCache(8192), RUN_CACHE = new WeakMap();

const ASCII_BREAKER = new Uint8Array(128).fill(1);
for (let c = 48; c <= 57; c++) ASCII_BREAKER[c] = 0;
for (let c = 65; c <= 90; c++) ASCII_BREAKER[c] = 0;
for (let c = 97; c <= 122; c++) ASCII_BREAKER[c] = 0;
for (const c of [39, 44, 46, 58, 59, 95]) ASCII_BREAKER[c] = 0;

function isBreaker(cu) {
  if (cu < 0x80) return ASCII_BREAKER[cu] === 1;
  if (cu >= 0x3000 && cu <= 0x301f) return cu <= 0x3002 || cu >= 0x3008;
  return cu === 0xff0c || cu === 0xff01 || cu === 0xff1f || cu === 0xff1b || cu === 0xff08 || cu === 0xff09 || cu === 0x2014 || cu === 0x201c || cu === 0x201d || cu === 0x2026;
}

function isVersionLike(term) {
  const len = term.length;
  if (!len) return false;
  const idx = term.charCodeAt(0) === 118 ? 1 : 0;
  if (idx >= len) return false;
  const first = term.charCodeAt(idx);
  if (first < 48 || first > 57) return false;
  for (let i = idx + 1; i < len; i++) { const c = term.charCodeAt(i); if (!((c >= 48 && c <= 57) || c === 46 || c === 95)) return false; }
  return true;
}

function keep(term) {
  const rawLen = term.length;
  if (!rawLen || rawLen > 64 || STOP_WORDS.has(term)) return false;
  const cached = KEEP_CACHE.get(term);
  if (cached !== undefined) return cached;
  let len = 0, asciiDig = 0, allDig = true, allHex = true, hasUnd = false, hasCjk = false, hasLet = false;
  for (let i = 0; i < rawLen;) {
    const cu = term.charCodeAt(i);
    let step = 1, f;
    if (cu < 0x80) {
      f = ASCII_FLAGS[cu];
      if (cu >= 48 && cu <= 57) asciiDig++; else if (!(cu >= 97 && cu <= 102)) allHex = false;
      if (cu === 95) hasUnd = true;
    } else {
      allHex = false;
      if (cu < 0xd800 || cu > 0xdfff) f = cpFlags(cu);
      else { const cp = term.codePointAt(i); step = cp > 0xffff ? 2 : 1; f = cpFlags(cp); }
    }
    if (++len > 32) { KEEP_CACHE.set(term, false); return false; }
    if (!(f & 16)) allDig = false;
    if (f & 1) hasCjk = true;
    if (f & 8) hasLet = true;
    i += step;
  }
  const ok = !(allDig || (len >= 7 && asciiDig > 0 && allHex) || isVersionLike(term) || (asciiDig && (hasUnd || asciiDig * 2 >= len)))
    && (hasCjk ? len > 1 : len >= 3 && hasLet);
  KEEP_CACHE.set(term, ok);
  return ok;
}

function addSegmented(words, chunk, into) {
  if (chunk.length <= 96) {
    let cache = RUN_CACHE.get(words);
    if (!cache) RUN_CACHE.set(words, cache = twoGenCache(4096));
    let terms = cache.get(chunk);
    if (terms === undefined) {
      const list = [];
      for (const p of words.segment(chunk)) if (p.isWordLike) { const t = p.segment.toLowerCase(); if (keep(t)) list.push(t); }
      terms = list.length ? list : EMPTY_TERMS;
      cache.set(chunk, terms);
    }
    for (const t of terms) into.set(t, (into.get(t) || 0) + 1);
    return;
  }
  for (const p of words.segment(chunk)) if (p.isWordLike) { const t = p.segment.toLowerCase(); if (keep(t)) into.set(t, (into.get(t) || 0) + 1); }
}

function keywordText(text, handles = false) {
  let v = String(text || "");
  if (!v) return "";
  if (v.startsWith("---") || v.startsWith("\uFEFF---")) v = v.replace(FRONT_MATTER, "\n");
  if (v.includes("```") || v.includes("~~~")) v = v.replace(FENCES, "$1$3");
  if (v.includes("`") || v.includes("$")) v = v.replace(CODE, " ");
  if (v.includes("<!--") || v.includes("%%")) v = v.replace(HIDDEN, " ");
  if (hasUrlHint(v)) v = v.replace(URLS, " ");
  if (v.includes("[[")) {
    if (v.includes("![[")) v = v.replace(EMBEDS, " ");
    v = v.replace(WIKILINKS, (_, tgt, alias) => ` ${alias !== undefined ? alias : leaf(tgt)} `);
  }
  if (v.includes("[")) v = v.replace(LINKS, " $1 ");
  if (handles && v.includes("@")) v = v.replace(HANDLES, "$1 ");
  if (v.includes("<")) v = v.replace(TAGS, " ");
  if (v.includes("[!")) v = v.replace(CALLOUTS, " ");
  if (v.includes("^")) v = v.replace(ANCHORS, "$1");
  return v;
}

function termCounts(text, { locale = "zh", into = new Map(), handles = false } = {}) {
  const clean = keywordText(text, handles), len = clean.length;
  if (!len) return into;
  const words = segmenter(locale);
  if (!words) {
    if (!clean.trim()) return into;
    for (const m of clean.matchAll(FALLBACK)) { const t = m[0].replace(/^['’_-]+|['’_-]+$/g, "").toLowerCase(); if (keep(t)) into.set(t, (into.get(t) || 0) + 1); }
    return into;
  }
  let i = 0;
  while (i < len) {
    if (isBreaker(clean.charCodeAt(i))) { i++; continue; }
    const start = i;
    let simple = true;
    while (i < len) {
      const cu = clean.charCodeAt(i);
      if (isBreaker(cu)) break;
      if (cu >= 0x80 && !((cu >= 0x4e00 && cu <= 0x9fff) || (cu >= 0x3400 && cu <= 0x4dbf))) simple = false;
      i++;
    }
    if (!simple) { addSegmented(words, clean.slice(start, i), into); continue; }
    for (let p = start; p < i;) {
      if (clean.charCodeAt(p) >= 0x80) {
        const hs = p; while (p < i && clean.charCodeAt(p) >= 0x80) p++;
        if (p - hs >= 2) addSegmented(words, clean.slice(hs, p), into);
      } else {
        const as = p;
        let joiner = false, lets = 0, digs = 0, und = 0, upper = false, hex = true;
        while (p < i && clean.charCodeAt(p) < 0x80) {
          const c = clean.charCodeAt(p);
          if (c >= 97 && c <= 122) { lets++; if (c > 102) hex = false; }
          else if (c >= 65 && c <= 90) { lets++; upper = true; if (c > 70) hex = false; }
          else if (c >= 48 && c <= 57) digs++;
          else if (c === 95) { und++; hex = false; }
          else joiner = true;
          p++;
        }
        const al = p - as;
        if (joiner) { if (al >= 3) addSegmented(words, clean.slice(as, p), into); }
        else if (al >= 3 && al <= 32 && lets > 0 && !(digs > 0 && (und > 0 || digs * 2 >= al || (al >= 7 && hex)))) {
          const raw = clean.slice(as, p), term = upper ? raw.toLowerCase() : raw;
          if (!STOP_WORDS.has(term) && !(digs > 0 && isVersionLike(term))) into.set(term, (into.get(term) || 0) + 1);
        }
      }
    }
  }
  return into;
}

const byCount = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

function topTerms(pairs, max = 40) {
  const limit = Math.max(0, Math.trunc(Number(max)) || 0);
  if (!limit) return [];
  if (pairs.length <= limit * 2) return pairs.filter(p => p[1] > 0).sort(byCount).slice(0, limit);
  const heap = [];
  const sink = idx => {
    for (;;) {
      const l = idx * 2 + 1, r = l + 1;
      let w = idx;
      if (l < heap.length && byCount(heap[l], heap[w]) > 0) w = l;
      if (r < heap.length && byCount(heap[r], heap[w]) > 0) w = r;
      if (w === idx) return;
      [heap[idx], heap[w]] = [heap[w], heap[idx]]; idx = w;
    }
  };
  for (const p of pairs) {
    if (!(p[1] > 0)) continue;
    if (heap.length < limit) {
      let i = heap.push(p) - 1;
      while (i > 0) { const par = (i - 1) >> 1; if (byCount(heap[i], heap[par]) <= 0) break; [heap[i], heap[par]] = [heap[par], heap[i]]; i = par; }
    } else if (byCount(p, heap[0]) < 0) { heap[0] = p; sink(0); }
  }
  return heap.sort(byCount);
}

const MIN_PAGES = 3;
function pathKey(path) {
  let h1 = 0x811c9dc5, h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}
const UNNAMED = /^(?:untitled|未命名|无标题|無標題)(?:[ _-]?\d+)?$/iu;
const UNNAMED_START = /^(?:untitled|未命名|无标题|無標題)(?=[\s_-]|$)/iu;
const nameTermsOf = (name, { locale = "zh" } = {}) => {
  const v = String(name ?? "").trim();
  return v && !UNNAMED.test(v) ? termCounts(v.replace(UNNAMED_START, " "), { locale }) : new Map();
};

const byPages = (a, b) => b[1].pages - a[1].pages || b[1].named - a[1].named || b[1].times - a[1].times || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

function recordPageTerm(terms, term, key, times, isNamed) {
  const e = terms.get(term);
  if (!e) { terms.set(term, { pages: 1, times, named: isNamed ? 1 : 0, first: key, keysStr: key || "", set: null }); return; }
  if (key) {
    if (!e.first) { e.first = key; e.keysStr = key; e.pages++; }
    else if (e.set) { if (!e.set.has(key)) { e.set.add(key); e.keysStr += ` ${key}`; e.pages++; } }
    else if (e.first !== key) { e.set = new Set([e.first, key]); e.keysStr += ` ${key}`; e.pages++; }
  } else e.pages++;
  e.times += times;
  if (isNamed) e.named = 1;
}

function dayTerms(pages, { locale = "zh", max = 40, nameOf = null, keyOf = null } = {}) {
  const terms = new Map(), hasName = typeof nameOf === "function", hasKey = typeof keyOf === "function";
  for (const [path, counts] of pages instanceof Map ? pages : new Map(pages || [])) {
    const named = hasName ? nameTermsOf(nameOf(path), { locale }) : null;
    const key = hasKey ? String(keyOf(path)) : pathKey(String(path));
    const isMap = counts instanceof Map;
    if (isMap) for (const [term, count] of counts) recordPageTerm(terms, term, key, count || 0, Boolean(named?.has(term)));
    if (named?.size) for (const term of named.keys()) if (!isMap || !counts.has(term)) recordPageTerm(terms, term, key, 0, true);
  }
  return [...terms].sort(byPages).slice(0, max == null ? Infinity : Math.max(0, max)).map(([t, e]) => [t, e.pages, e.named, e.keysStr]);
}

const TERM_INDEX_MIN_LISTS = 8, TERM_INDEX_TAIL_LISTS = 32;
const sealedLists = new WeakSet();
let parsedSealed = new WeakMap();
const windowCache = new Map();

const validEntry = e => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "number" && e[1] > 0;
function sealTerms(list) {
  if (!Array.isArray(list)) return list;
  for (const e of list) if (e && typeof e === "object") Object.freeze(e);
  Object.freeze(list); sealedLists.add(list);
  return list;
}
function isSealed(list) {
  if (sealedLists.has(list)) return true;
  if (!Array.isArray(list) || !Object.isFrozen(list)) return false;
  for (const e of list) if (e && typeof e === "object" && !Object.isFrozen(e)) return false;
  sealedLists.add(list); return true;
}
function parseList(list) {
  const sealed = isSealed(list);
  if (sealed && parsedSealed.has(list)) return parsedSealed.get(list);
  const out = [];
  for (const e of list || []) {
    if (!validEntry(e)) continue;
    const raw = typeof e[3] === "string" ? e[3].trim() : "";
    out.push([e[0], e[1], Boolean(e[2]), raw ? raw.split(/\s+/) : null]);
  }
  if (sealed) parsedSealed.set(list, out);
  return out;
}
function releaseTermIndexes() { parsedSealed = new WeakMap(); windowCache.clear(); }

function configOf(exclude, keyMap) {
  const ex = exclude ? [...exclude].filter(s => typeof s === "string").sort() : [];
  const mv = keyMap instanceof Map
    ? [...keyMap].filter(([k, v]) => typeof k === "string" && typeof v === "string" && v)
    : keyMap && typeof keyMap === "object" ? Object.entries(keyMap).filter(([, v]) => typeof v === "string" && v) : [];
  mv.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { key: JSON.stringify([ex, mv]), excluded: ex.length ? new Set(ex) : null, moves: mv.length ? new Map(mv) : null };
}

function addEntry(terms, e, cfg) {
  if (cfg.excluded?.has(e[0])) return;
  let item = terms.get(e[0]);
  if (!item) terms.set(e[0], item = { k1: "", k2: "", set: null, unkeyed: 0, named: false });
  if (e[2]) item.named = true;
  const keys = e[3];
  if (keys) {
    for (const k of keys) {
      const rk = cfg.moves ? cfg.moves.get(k) || k : k;
      if (item.set) item.set.add(rk);
      else if (!item.k1) item.k1 = rk;
      else if (item.k1 !== rk) { if (!item.k2) item.k2 = rk; else if (item.k2 !== rk) item.set = new Set([item.k1, item.k2, rk]); }
    }
  } else item.unkeyed += e[1];
}

function cloneBucket(src) {
  const out = new Map();
  for (const [t, it] of src) out.set(t, { k1: it.k1, k2: it.k2, set: it.set ? new Set(it.set) : null, unkeyed: it.unkeyed, named: it.named });
  return out;
}

function rankTerms(lists, { max = 60, exclude = null, keyMap = null, allowNamed = false } = {}) {
  const source = Array.isArray(lists) ? lists : [...(lists || [])];
  const cfg = configOf(exclude, keyMap);
  let sealed = 0;
  while (sealed < source.length && isSealed(source[sealed])) sealed++;
  let terms = null, start = 0;
  if (sealed >= TERM_INDEX_MIN_LISTS) {
    const cut = Math.max(TERM_INDEX_MIN_LISTS, sealed - TERM_INDEX_TAIL_LISTS);
    let hit = null;
    for (const [k, b] of windowCache) {
      if (b.cfgKey === cfg.key && b.prefix.length <= sealed && source.length - b.prefix.length <= TERM_INDEX_TAIL_LISTS * 2
        && b.prefix.every((l, i) => l === source[i]) && (!hit || b.prefix.length > hit.prefix.length)) hit = { k, ...b };
    }
    if (hit) {
      windowCache.delete(hit.k); windowCache.set(hit.k, hit);
      terms = cloneBucket(hit.terms); start = hit.prefix.length;
    } else if (cut >= TERM_INDEX_MIN_LISTS) {
      const bucket = new Map();
      for (let i = 0; i < cut; i++) for (const e of parseList(source[i])) addEntry(bucket, e, cfg);
      const id = `${cfg.key}:${windowCache.size}:${cut}`;
      windowCache.set(id, { cfgKey: cfg.key, prefix: source.slice(0, cut), terms: bucket });
      if (windowCache.size > 16) windowCache.delete(windowCache.keys().next().value);
      terms = cloneBucket(bucket); start = cut;
    }
  }
  terms ||= new Map();
  for (let i = start; i < source.length; i++) for (const e of parseList(source[i])) addEntry(terms, e, cfg);
  const ranked = [];
  for (const [term, it] of terms) {
    const pages = (it.set ? it.set.size : it.k2 ? 2 : it.k1 ? 1 : 0) + it.unkeyed;
    if (pages >= MIN_PAGES || (allowNamed && it.named)) ranked.push([term, pages]);
  }
  return topTerms(ranked, max);
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function dateOf(key) {
  const m = DAY_RE.exec(String(key || ""));
  const d = m && exactDate(+m[1], +m[2], +m[3]);
  if (!d) throw new TypeError("Invalid day key.");
  return d;
}
const dayKey = ms => formatDay(new Date(ms));
const dayStart = key => dateOf(key).getTime();
const addDays = (key, n) => { const d = dateOf(key); return formatDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + Math.trunc(Number(n) || 0), 12)); };
function dayRange(fromKey, toKey) {
  dateOf(fromKey); dateOf(toKey);
  const out = [];
  for (let k = fromKey; k <= toKey && out.length < 20000; k = addDays(k, 1)) out.push(k);
  return out;
}
const weekdayOf = key => mondayIndex(dateOf(key));

const tplByList = new WeakMap(), tplByKey = new Map();
function metricTemplate(ids) {
  const list = Array.isArray(ids) ? ids : [...(ids || [])];
  const frozen = Array.isArray(ids) && Object.isFrozen(ids);
  if (frozen && tplByList.has(ids)) return tplByList.get(ids);
  const key = list.map(String).join("\0");
  let tpl = tplByKey.get(key);
  if (!tpl) {
    const fields = {};
    for (const id of list) fields[id] = 0;
    tpl = Object.freeze(fields);
    if (tplByKey.size >= 64) tplByKey.clear();
    tplByKey.set(key, tpl);
  }
  if (frozen) tplByList.set(ids, tpl);
  return tpl;
}
const emptyMetrics = ids => ({ ...metricTemplate(ids) });
function addMetrics(target, src) {
  if (!src) return target;
  for (const k in src) {
    if (!Object.hasOwn(src, k)) continue;
    const v = src[k];
    if (typeof v === "number" && Number.isFinite(v)) target[k] = (Number.isFinite(target[k]) ? target[k] : 0) + v;
  }
  return target;
}

const curveOf = tbl => (tbl?.curve === "linear" ? r => r : r => Math.sqrt(r));
const amountOf = (dim, m) => (dim.terms || []).reduce((s, [k, w]) => s + (Number(w) || 0) * (Number.isFinite(m?.[k]) ? m[k] : 0), 0);
const capOf = dim => (Number.isFinite(dim?.dailyCap) && dim.dailyCap >= 0 ? dim.dailyCap : null);
const shareOf = (curve, q, ref) => (ref > 0 ? Math.min(1, curve(Math.max(0, q) / ref)) : q > 0 ? 1 : 0);

function scoreOf(days, table) {
  const list = Array.isArray(days) ? days : [], curve = curveOf(table), week = Number(table?.week) > 0 ? Number(table.week) : 7, span = Math.max(1, list.length);
  const dimensions = (table?.dimensions || []).map(dim => {
    const cap = capOf(dim);
    let raw = 0, quantity = 0;
    for (const day of list) { const a = amountOf(dim, day); raw += a; quantity += cap === null ? a : Math.min(cap, a); }
    const rate = (quantity * week) / span, share = shareOf(curve, rate, Number(dim.reference));
    return { id: dim.id, weight: dim.weight, reference: dim.reference, dailyCap: cap, raw, quantity, rate, share, points: (Number(dim.weight) || 0) * share };
  });
  return { score: Math.round(dimensions.reduce((s, d) => s + d.points, 0)), dimensions };
}

function dayScoreOf(metrics, table) {
  const curve = curveOf(table);
  const dims = (table?.dimensions || []).filter(d => !((d.terms || []).length > 0 && d.terms.every(([k]) => k === "activeDays")));
  const weights = dims.reduce((s, d) => s + (Number(d.weight) || 0), 0);
  if (!weights) return 0;
  return Math.round(dims.reduce((s, d) => {
    const cap = capOf(d), a = amountOf(d, metrics);
    return s + ((Number(d.weight) || 0) * 100 / weights) * shareOf(curve, cap === null ? a : Math.min(cap, a), Number(d.reference) / 5);
  }, 0));
}

function linkWeight(kinds, weights = {}) {
  let total = 0;
  for (const [k, c] of Object.entries(kinds || {})) if (Number.isFinite(c)) total += c * (weights && Object.hasOwn(weights, k) && Number.isFinite(weights[k]) ? weights[k] : 1);
  return total;
}

module.exports = {
  countWords, visibleText, visibleKey, hiddenLines, lineDelta, termCounts, nameTermsOf, dayTerms,
  rankTerms, sealTerms, releaseTermIndexes, pathKey, MIN_PAGES, dayKey, dayStart, addDays, dayRange, weekdayOf,
  emptyMetrics, addMetrics, scoreOf, dayScoreOf, curveOf, capOf, shareOf, linkWeight,
  TERM_INDEX_MIN_LISTS, TERM_INDEX_TAIL_LISTS,
};
