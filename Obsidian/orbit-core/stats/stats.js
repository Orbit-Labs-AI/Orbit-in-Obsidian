"use strict";

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const LETTER = `(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])`;
const CJK_CHAR = new RegExp(`[${CJK}]`, "u");
const LETTER_WORD_CHAR = new RegExp(`^${LETTER}$`, "u");
const UNICODE_LETTER_CHAR = /^\p{L}$/u;
const UNICODE_NUMBER_CHAR = /^\p{N}$/u;
const URLS = /\b(?:https?|ftp|file|obsidian):\/\/[^\s<>()[\]"'`]+|\bwww\.[^\s<>()[\]"'`]+/giu;
const LIST = /^[ \t]*(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\](?:[ \t]+|$))?/gmu;

const BMP_FLAGS = new Uint8Array(0x10000);
const ASTRAL_FLAGS = new Map();
for (let c = 0; c < 0x80; c++) {
  let flags = 128;
  if (c >= 48 && c <= 57) flags |= 2 | 16;
  else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) flags |= 2 | 8;
  else if (c === 39 || c === 95 || c === 45) flags |= 4;
  BMP_FLAGS[c] = flags;
}
BMP_FLAGS[0x2019] = 128 | 4;

function computeCharFlags(ch) {
  let flags = 128;
  if (CJK_CHAR.test(ch)) {
    flags |= 1;
    if (UNICODE_LETTER_CHAR.test(ch)) flags |= 8;
    else if (UNICODE_NUMBER_CHAR.test(ch)) flags |= 16;
  } else if (LETTER_WORD_CHAR.test(ch)) {
    flags |= 2;
    if (UNICODE_LETTER_CHAR.test(ch)) flags |= 8;
    else if (UNICODE_NUMBER_CHAR.test(ch)) flags |= 16;
  }
  return flags;
}

function codePointFlags(cp) {
  if (cp < 0x10000) {
    let flags = BMP_FLAGS[cp];
    if (flags) return flags;
    if (cp >= 0x4e00 && cp <= 0x9fff) flags = 128 | 1 | 8;
    else if (cp >= 0x3400 && cp <= 0x4dbf) flags = 128 | 1 | 8;
    else if (cp >= 0xac00 && cp <= 0xd7a3) flags = 128 | 1 | 8;
    else flags = computeCharFlags(String.fromCharCode(cp));
    BMP_FLAGS[cp] = flags;
    return flags;
  }
  let flags = ASTRAL_FLAGS.get(cp);
  if (flags === undefined) {
    flags = computeCharFlags(String.fromCodePoint(cp));
    if (ASTRAL_FLAGS.size > 4096) ASTRAL_FLAGS.clear();
    ASTRAL_FLAGS.set(cp, flags);
  }
  return flags;
}

const WWW_HINT = /www\./i;
const hasUrlHint = value => value.indexOf("://") >= 0 || WWW_HINT.test(value);

function hasListHint(value) {
  for (let i = 0, len = value.length; i < len;) {
    let p = i;
    while (p < len && (value.charCodeAt(p) === 32 || value.charCodeAt(p) === 9 || value.charCodeAt(p) === 62)) p++;
    if (p < len) {
      const c = value.charCodeAt(p);
      if (c === 45 || c === 42 || c === 43 || (c >= 48 && c <= 57)) return true;
    }
    const nl = value.indexOf("\n", i);
    if (nl < 0) break;
    i = nl + 1;
  }
  return false;
}

function countWords(text) {
  if (!text) return 0;
  let count = 0;
  let value = String(text);
  if (hasUrlHint(value)) value = value.replace(URLS, () => { count++; return " "; });
  if (hasListHint(value)) value = value.replace(LIST, " ");
  const len = value.length;
  let inLetter = false;
  for (let i = 0; i < len;) {
    const cu = value.charCodeAt(i);
    let flags;
    let step = 1;
    if (cu < 0x80) {
      flags = BMP_FLAGS[cu];
    } else if (cu < 0xd800 || cu > 0xdfff) {
      flags = BMP_FLAGS[cu] || codePointFlags(cu);
    } else {
      const cp = value.codePointAt(i);
      step = cp > 0xffff ? 2 : 1;
      flags = codePointFlags(cp);
    }
    if (flags & 1) {
      count++;
      inLetter = false;
    } else if (flags & 2) {
      if (!inLetter) {
        count++;
        inLetter = true;
      }
    } else if (inLetter && (flags & 4) && i + step < len) {
      const nextCu = value.charCodeAt(i + step);
      const nextFlags = nextCu < 0x80
        ? BMP_FLAGS[nextCu]
        : (nextCu < 0xd800 || nextCu > 0xdfff)
          ? (BMP_FLAGS[nextCu] || codePointFlags(nextCu))
          : codePointFlags(value.codePointAt(i + step));
      if (!(nextFlags & 2)) inLetter = false;
    } else {
      inLetter = false;
    }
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
const leaf = target => {
  const name = String(target || "").split("#")[0].split("/").at(-1).replace(/\.md$/i, "");
  return name || String(target || "").replace(/^#+/, "");
};

function visibleText(line) {
  const value = String(line ?? "");
  if (!/[<%![\]^]/.test(value)) return value;
  return value
    .replace(HIDDEN, " ")
    .replace(EMBEDS, " ")
    .replace(WIKILINKS, (_, target, alias) => (alias !== undefined ? alias : leaf(target)))
    .replace(LINKS, "$1")
    .replace(TAGS, " ")
    .replace(ANCHOR, "$1");
}

function hiddenLines(lines) {
  const out = [];
  let open = "";
  for (const raw of lines || []) {
    let rest = String(raw ?? "");
    let kept = "";
    while (rest) {
      if (open) {
        const closer = open === "%%" ? "%%" : "-->";
        const close = rest.indexOf(closer);
        if (close < 0) break;
        rest = rest.slice(close + closer.length);
        open = "";
        continue;
      }
      const percent = rest.indexOf("%%");
      const angle = rest.indexOf("<!--");
      if (percent < 0 && angle < 0) { kept += rest; break; }
      const first = percent >= 0 && (angle < 0 || percent < angle);
      const at = first ? percent : angle;
      kept += `${rest.slice(0, at)} `;
      rest = rest.slice(at + (first ? 2 : 4));
      open = first ? "%%" : "<!--";
    }
    out.push(kept);
  }
  return out;
}

const PLAIN_LINKS = /\[\[[^\]|\n]*\]\]/g;
const visibleKey = line => visibleText(String(line ?? "").replace(PLAIN_LINKS, "\u0001")).replace(/\s+/g, "");

const LCS_WORK = 250000;
const UNIT = new RegExp(`${URLS.source}|[${CJK}]|${LETTER}+(?:['’_\\-]${LETTER}+)*`, "giu");
const wordsOf = line => visibleText(line).replace(LIST, "");

function unitsOf(line) {
  const out = [];
  UNIT.lastIndex = 0;
  for (let match = UNIT.exec(line); match; match = UNIT.exec(line)) {
    out.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return out;
}

function commonUnits(a, b, limit = LCS_WORK) {
  const n = a.length;
  const m = b.length;
  const keep = { a: new Uint8Array(n), b: new Uint8Array(m) };
  if (!n || !m) return keep;
  const max = n + m;
  const offset = max + 1;
  const furthest = new Int32Array(2 * max + 3);
  const trace = [];
  let work = 0;
  for (let d = 0; d <= max; d++) {
    trace.push(furthest.slice(offset - d - 1, offset + d + 2));
    work += 2 * d + 3;
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && furthest[offset + k - 1] < furthest[offset + k + 1])
        ? furthest[offset + k + 1]
        : furthest[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; work++; }
      furthest[offset + k] = x;
      work++;
      if (x < n || y < m) continue;
      for (let step = d; step >= 0; step--) {
        const win = trace[step];
        const at = diagonal => win[diagonal + step + 1];
        const here = x - y;
        const previous = here === -step || (here !== step && at(here - 1) < at(here + 1)) ? here + 1 : here - 1;
        const fromX = at(previous);
        const fromY = fromX - previous;
        while (x > fromX && y > fromY) { x--; y--; keep.a[x] = 1; keep.b[y] = 1; }
        x = fromX;
        y = fromY;
      }
      return keep;
    }
    if (work > limit) return null;
  }
  return keep;
}

function addedText(line, units, kept, handles) {
  const groups = [];
  for (let index = 0; index < units.length; index++) {
    if (kept?.[index]) continue;
    let last = index;
    while (last + 1 < units.length && !kept?.[last + 1]) last++;
    let from = units[index].start;
    let to = units[last].end;
    if (handles) {
      const head = line.slice(0, from);
      const brace = head.lastIndexOf("@{");
      if (brace >= 0 && !head.slice(brace).includes("}")) {
        from = brace;
        const close = line.indexOf("}", to);
        if (close >= 0) to = close + 1;
      } else if (from > 0 && line[from - 1] === "@") {
        from--;
      }
    }
    groups.push(line.slice(from, to));
    index = last;
  }
  return groups.join(" ");
}

function lineDelta(removed = [], added = [], { handles = false } = {}) {
  const shown = { before: hiddenLines(removed), after: hiddenLines(added) };
  const before = shown.before.map(wordsOf);
  const after = shown.after.map(wordsOf);
  const pairs = Math.min(before.length, after.length);
  const text = [];
  let plus = 0;
  let minus = 0;
  for (let i = 0; i < pairs; i++) {
    if (visibleKey(shown.before[i]) === visibleKey(shown.after[i])) continue;
    const old = unitsOf(before[i]);
    const now = unitsOf(after[i]);
    let head = 0;
    let tail = 0;
    while (head < old.length && head < now.length && old[head].text === now[head].text) head++;
    while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail].text === now[now.length - 1 - tail].text) tail++;
    const gone = old.slice(head, old.length - tail);
    const come = now.slice(head, now.length - tail);
    const keep = commonUnits(gone.map(unit => unit.text), come.map(unit => unit.text));
    minus += keep ? gone.length - keep.a.reduce((sum, flag) => sum + flag, 0) : gone.length;
    plus += keep ? come.length - keep.b.reduce((sum, flag) => sum + flag, 0) : come.length;
    const fresh = addedText(after[i], come, keep?.b, handles);
    if (fresh) text.push(fresh);
  }
  for (let i = pairs; i < before.length; i++) minus += countWords(before[i]);
  for (let i = pairs; i < after.length; i++) {
    plus += countWords(after[i]);
    if (after[i].trim()) text.push(after[i]);
  }
  return { added: plus, removed: minus, text: text.join("\n") };
}

const STOP_WORDS = new Set([
  "the", "and", "for", "are", "but", "not", "you", "your", "yours", "all", "any", "can", "could", "had", "has", "have", "having", "her", "hers", "his",
  "its", "our", "ours", "out", "she", "him", "they", "them", "their", "theirs", "there", "here", "this", "that", "these", "those", "then", "than",
  "with", "without", "within", "from", "into", "onto", "over", "under", "about", "above", "after", "again", "against", "also", "because", "been",
  "before", "being", "below", "between", "both", "did", "does", "doing", "done", "down", "during", "each", "few", "further", "how", "just", "more",
  "most", "much", "must", "nor", "now", "off", "once", "only", "other", "others", "same", "should", "some", "such", "too", "very", "was", "were",
  "what", "when", "where", "which", "while", "who", "whom", "whose", "why", "will", "would", "yes", "yet", "via", "etc", "may", "might", "shall",
  "use", "used", "using", "get", "gets", "got", "let", "make", "makes", "made", "need", "needs", "see", "set", "way", "well", "back", "even",
  "still", "many", "every", "per", "upon", "say", "says", "said", "like", "one", "two", "new", "true", "false", "null", "none", "don't", "can't",
  "won't", "isn't", "aren't", "doesn't", "didn't", "it's", "i'm", "that's", "there's", "let's", "you're", "we're", "they're", "i've", "we've",
  "http", "https", "www", "com", "html", "png", "jpg", "jpeg", "gif", "svg", "pdf",
  "我们", "你们", "他们", "她们", "它们", "咱们", "大家", "自己", "这个", "那个", "这些", "那些", "这样", "那样", "这种", "那种", "这里", "那里",
  "这是", "那是", "什么", "怎么", "怎样", "为什么", "如何", "哪些", "哪个", "因为", "所以", "但是", "可是", "而且", "并且", "或者", "还是", "如果",
  "虽然", "然后", "然而", "不过", "只是", "就是", "不是", "没有", "已经", "可以", "可能", "应该", "需要", "能够", "不会", "不能", "是否", "以及",
  "以后", "之后", "以前", "之前", "现在", "目前", "当前", "同时", "其中", "其他", "其它", "以下", "以上", "一个", "一些", "一下", "一起", "一直",
  "一样", "一般", "一定", "每个", "所有", "时候", "的话", "来说", "对于", "关于", "通过", "进行", "比如", "例如", "包括", "还有", "而是", "并不",
  "非常", "比较", "主要", "这么", "那么", "多少", "有些", "有的", "还要", "就要", "即可", "以便", "为了", "由于", "此外", "另外", "这次", "本次",
  "内容", "问题", "使用", "具体", "不同", "结果", "时间", "方式", "方法", "情况", "部分", "方面", "东西", "事情", "地方", "原因", "作为", "成为",
  "认为", "觉得", "知道", "看到", "出现", "发现", "提供", "直接", "相关", "对应", "根据", "按照", "只有", "只要", "只能", "不要", "不用", "不再",
  "仍然", "依然", "更多", "很多", "许多", "各种", "各个", "任何", "某个", "某些", "多个", "几个", "两个", "三个", "第一", "第二", "第三", "首先",
  "其次", "最后", "最终", "之间", "之中", "之一", "之外", "以内", "以外", "左右", "上面", "下面", "里面", "前面", "后面", "一次", "一种", "一条",
  "一天", "每天", "每次", "今天", "昨天", "明天", "当天", "是的", "好的", "一点", "有点", "之类", "等等", "即使", "除了", "除非", "否则", "不仅",
  "甚至", "尤其", "特别", "确实", "其实", "大概", "基本", "完全", "全部", "整个", "本身", "各自", "这时", "那时", "此时", "当时", "随后", "接着",
  "同样", "于是", "因此", "从而", "总之", "至于", "无论", "不管", "尽管", "既然", "无法", "不到", "不了", "得到", "带来", "形成", "产生", "保持",
  "变成", "属于", "存在", "包含", "具有", "采用", "利用", "用于", "用来", "有关", "来自", "达到", "超过", "更好", "更高", "重要", "必须", "必要",
  "容易", "简单", "明确", "清楚", "而不是", "的时候", "有没有", "是不是", "也是", "都是", "才能", "就会", "会在", "可以在", "不同的",
  "感觉", "希望", "想要", "一句", "一套", "写的", "说的", "做的", "来看", "而言", "看看", "一边", "这边", "那边", "起来", "下来", "出来",
  "something", "anything", "everything", "nothing", "someone", "anyone", "thing", "things", "really", "already", "always", "never", "often",
  "however", "therefore", "although", "though", "since", "until", "unless", "whether", "either", "neither", "another", "first", "second", "last",
  "next", "itself", "themselves", "yourself", "myself", "ourselves", "cannot", "able", "want", "wants",
]);

const FRONT_MATTER = /^\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const FENCES = /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g;
const CODE = /(`+)[^`\n]*?\1|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g;
const HANDLES = /(^|[^\p{L}\p{N}_@/\\.+-])@(?:\{[^{}\r\n]*\}|[\p{L}\p{N}_-]+)/gu;
const CALLOUTS = /\[![^\]\n]*\][+-]?/g;
const ANCHORS = /(^|\s)\^[A-Za-z0-9-]+(?=\s|$)/g;
const NUMBER = /^\p{N}+$/u;
const HEX = /^(?=.*\d)[0-9a-f]{7,}$/;
const VERSION = /^v?\d[\d._]*$/;
const FALLBACK = new RegExp(`[${CJK}]+|[\\p{L}\\p{N}\\p{M}_'’\\-]+`, "gu");
const segmenters = new Map();

function segmenter(locale) {
  if (!segmenters.has(locale)) {
    let value = null;
    try {
      value = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(locale, { granularity: "word" })
        : null;
    } catch {
      value = null;
    }
    segmenters.set(locale, value);
  }
  return segmenters.get(locale);
}

const KEEP_CACHE_MAX = 8192;
const SEGMENT_RUN_CACHE = new WeakMap();
const SEGMENT_RUN_CACHE_MAX = 4096;
const EMPTY_TERMS = Object.freeze([]);

function twoGenerationCache(limit) {
  let current = new Map(), previous = new Map();
  const set = (key, value) => {
    if (current.size >= limit) { previous = current; current = new Map(); }
    current.set(key, value);
  };
  const get = key => {
    const found = current.get(key);
    if (found !== undefined) return found;
    const kept = previous.get(key);
    if (kept !== undefined) set(key, kept);
    return kept;
  };
  return { get, set };
}
const KEEP_CACHE = twoGenerationCache(KEEP_CACHE_MAX);

const ASCII_BREAKER = (() => {
  const table = new Uint8Array(128);
  table.fill(1);
  for (let c = 48; c <= 57; c++) table[c] = 0;
  for (let c = 65; c <= 90; c++) table[c] = 0;
  for (let c = 97; c <= 122; c++) table[c] = 0;
  table[39] = 0;
  table[44] = 0;
  table[46] = 0;
  table[58] = 0;
  table[59] = 0;
  table[95] = 0;
  return table;
})();

function isHardBreaker(cu) {
  if (cu < 0x80) return ASCII_BREAKER[cu] === 1;
  if (cu >= 0x3000 && cu <= 0x301f) return cu <= 0x3002 || cu >= 0x3008;
  return (
    cu === 0xff0c ||
    cu === 0xff01 ||
    cu === 0xff1f ||
    cu === 0xff1b ||
    cu === 0xff08 ||
    cu === 0xff09 ||
    cu === 0x2014 ||
    cu === 0x201c ||
    cu === 0x201d ||
    cu === 0x2026
  );
}

function addSegmentedRun(words, chunk, into) {
  if (chunk.length <= 96) {
    let cache = SEGMENT_RUN_CACHE.get(words);
    if (!cache) {
      cache = twoGenerationCache(SEGMENT_RUN_CACHE_MAX);
      SEGMENT_RUN_CACHE.set(words, cache);
    }
    let terms = cache.get(chunk);
    if (terms === undefined) {
      const list = [];
      for (const part of words.segment(chunk)) {
        if (!part.isWordLike) continue;
        const term = part.segment.toLowerCase();
        if (keep(term)) list.push(term);
      }
      terms = list.length ? list : EMPTY_TERMS;
      cache.set(chunk, terms);
    }
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      into.set(term, (into.get(term) || 0) + 1);
    }
    return;
  }
  for (const part of words.segment(chunk)) {
    if (!part.isWordLike) continue;
    const term = part.segment.toLowerCase();
    if (keep(term)) into.set(term, (into.get(term) || 0) + 1);
  }
}

function keywordText(text, handles = false) {
  let value = String(text || "");
  if (!value) return "";
  if (value.startsWith("---") || value.startsWith("\uFEFF---")) value = value.replace(FRONT_MATTER, "\n");
  if (value.indexOf("```") >= 0 || value.indexOf("~~~") >= 0) value = value.replace(FENCES, "$1");
  if (value.indexOf("`") >= 0 || value.indexOf("$") >= 0) value = value.replace(CODE, " ");
  if (value.indexOf("<!--") >= 0 || value.indexOf("%%") >= 0) value = value.replace(HIDDEN, " ");
  if (hasUrlHint(value)) value = value.replace(URLS, " ");
  if (value.indexOf("[[") >= 0) {
    if (value.indexOf("![[") >= 0) value = value.replace(EMBEDS, " ");
    value = value.replace(WIKILINKS, (_, target, alias) => ` ${alias !== undefined ? alias : leaf(target)} `);
  }
  if (value.indexOf("[") >= 0) value = value.replace(LINKS, " $1 ");
  if (handles && value.indexOf("@") >= 0) value = value.replace(HANDLES, "$1 ");
  if (value.indexOf("<") >= 0) value = value.replace(TAGS, " ");
  if (value.indexOf("[!") >= 0) value = value.replace(CALLOUTS, " ");
  if (value.indexOf("^") >= 0) value = value.replace(ANCHORS, "$1");
  return value;
}

function isVersionLike(term) {
  const len = term.length;
  if (!len) return false;
  let idx = 0;
  const c0 = term.charCodeAt(0);
  if (c0 === 118) idx = 1;
  if (idx >= len) return false;
  const first = term.charCodeAt(idx);
  if (first < 48 || first > 57) return false;
  for (let i = idx + 1; i < len; i++) {
    const c = term.charCodeAt(i);
    if (!((c >= 48 && c <= 57) || c === 46 || c === 95)) return false;
  }
  return true;
}

function keep(term) {
  const rawLen = term.length;
  if (!rawLen || rawLen > 64 || STOP_WORDS.has(term)) return false;
  const cached = KEEP_CACHE.get(term);
  if (cached !== undefined) return cached;
  let length = 0;
  let asciiDigits = 0;
  let allUnicodeDigits = true;
  let allHex = true;
  let hasUnderscore = false;
  let hasCjk = false;
  let hasLetter = false;
  for (let i = 0; i < rawLen;) {
    const cu = term.charCodeAt(i);
    let step = 1;
    let flags;
    if (cu < 0x80) {
      flags = BMP_FLAGS[cu];
      if (cu >= 48 && cu <= 57) asciiDigits++;
      else if (!(cu >= 97 && cu <= 102)) allHex = false;
      if (cu === 95) hasUnderscore = true;
    } else {
      allHex = false;
      if (cu < 0xd800 || cu > 0xdfff) {
        flags = BMP_FLAGS[cu] || codePointFlags(cu);
      } else {
        const cp = term.codePointAt(i);
        step = cp > 0xffff ? 2 : 1;
        flags = codePointFlags(cp);
      }
    }
    length++;
    if (length > 32) {
      KEEP_CACHE.set(term, false);
      return false;
    }
    if (!(flags & 16)) allUnicodeDigits = false;
    if (flags & 1) hasCjk = true;
    if (flags & 8) hasLetter = true;
    i += step;
  }
  let ok = true;
  if (allUnicodeDigits || (length >= 7 && asciiDigits > 0 && allHex) || isVersionLike(term)) ok = false;
  else if (asciiDigits && (hasUnderscore || asciiDigits * 2 >= length)) ok = false;
  else if (hasCjk) ok = length > 1;
  else ok = length >= 3 && hasLetter;
  KEEP_CACHE.set(term, ok);
  return ok;
}

function termCounts(text, { locale = "zh", into = new Map(), handles = false } = {}) {
  const clean = keywordText(text, handles);
  const len = clean.length;
  if (!len) return into;
  const words = segmenter(locale);
  if (!words) {
    if (!clean.trim()) return into;
    for (const match of clean.matchAll(FALLBACK)) {
      const term = match[0].replace(/^['’_\-]+|['’_\-]+$/g, "").toLowerCase();
      if (keep(term)) into.set(term, (into.get(term) || 0) + 1);
    }
    return into;
  }
  let i = 0;
  while (i < len) {
    if (isHardBreaker(clean.charCodeAt(i))) {
      i++;
      continue;
    }
    const start = i;
    let simpleSpan = true;
    while (i < len) {
      const cu = clean.charCodeAt(i);
      if (isHardBreaker(cu)) break;
      if (cu >= 0x80 && !((cu >= 0x4e00 && cu <= 0x9fff) || (cu >= 0x3400 && cu <= 0x4dbf))) {
        simpleSpan = false;
      }
      i++;
    }
    if (!simpleSpan) {
      addSegmentedRun(words, clean.slice(start, i), into);
      continue;
    }
    let p = start;
    while (p < i) {
      const first = clean.charCodeAt(p);
      if (first >= 0x80) {
        const hStart = p;
        p++;
        while (p < i && clean.charCodeAt(p) >= 0x80) p++;
        if (p - hStart >= 2) addSegmentedRun(words, clean.slice(hStart, p), into);
      } else {
        const aStart = p;
        let hasJoiner = false;
        let letters = 0;
        let digits = 0;
        let underscores = 0;
        let hasUpper = false;
        let allHex = true;
        while (p < i) {
          const c = clean.charCodeAt(p);
          if (c >= 0x80) break;
          if (c >= 97 && c <= 122) {
            letters++;
            if (c > 102) allHex = false;
          } else if (c >= 65 && c <= 90) {
            letters++;
            hasUpper = true;
            if (c > 70) allHex = false;
          } else if (c >= 48 && c <= 57) {
            digits++;
          } else if (c === 95) {
            underscores++;
            allHex = false;
          } else {
            hasJoiner = true;
          }
          p++;
        }
        const aLen = p - aStart;
        if (hasJoiner) {
          if (aLen >= 3) addSegmentedRun(words, clean.slice(aStart, p), into);
        } else if (
          aLen >= 3 &&
          aLen <= 32 &&
          letters > 0 &&
          !(digits > 0 && (underscores > 0 || digits * 2 >= aLen || (aLen >= 7 && allHex)))
        ) {
          const raw = clean.slice(aStart, p);
          const term = hasUpper ? raw.toLowerCase() : raw;
          if (!STOP_WORDS.has(term) && !(digits > 0 && isVersionLike(term))) {
            into.set(term, (into.get(term) || 0) + 1);
          }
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
  if (pairs.length <= limit * 2) return pairs.filter(pair => pair[1] > 0).sort(byCount).slice(0, limit);
  const heap = [];
  const sink = index => {
    for (;;) {
      const left = index * 2 + 1, right = left + 1;
      let worst = index;
      if (left < heap.length && byCount(heap[left], heap[worst]) > 0) worst = left;
      if (right < heap.length && byCount(heap[right], heap[worst]) > 0) worst = right;
      if (worst === index) return;
      [heap[index], heap[worst]] = [heap[worst], heap[index]];
      index = worst;
    }
  };
  const rise = index => {
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (byCount(heap[index], heap[parent]) <= 0) return;
      [heap[index], heap[parent]] = [heap[parent], heap[index]];
      index = parent;
    }
  };
  for (const pair of pairs) {
    if (!(pair[1] > 0)) continue;
    if (heap.length < limit) { heap.push(pair); rise(heap.length - 1); continue; }
    if (byCount(pair, heap[0]) >= 0) continue;
    heap[0] = pair;
    sink(0);
  }
  return heap.sort(byCount);
}

const MIN_PAGES = 3;
const pathKey = path => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    hash ^= path.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
};
const UNNAMED = /^(?:untitled|未命名|无标题|無標題)(?:[ _-]?\d+)?$/iu;
const UNNAMED_START = /^(?:untitled|未命名|无标题|無標題)(?=[\s_-]|$)/iu;

function nameTermsOf(name, { locale = "zh" } = {}) {
  const value = String(name ?? "").trim();
  return value && !UNNAMED.test(value) ? termCounts(value.replace(UNNAMED_START, " "), { locale }) : new Map();
}

const byPages = (a, b) => b[1].pages - a[1].pages || b[1].named - a[1].named || b[1].times - a[1].times || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

function recordPageTerm(terms, term, key, times, isNamed) {
  let entry = terms.get(term);
  if (!entry) {
    terms.set(term, {
      pages: 1,
      times,
      named: isNamed ? 1 : 0,
      firstKey: key,
      keysStr: key || "",
      keySet: null,
    });
    return;
  }
  if (key) {
    if (!entry.firstKey) {
      entry.firstKey = key;
      entry.keysStr = key;
      entry.pages++;
    } else if (entry.keySet) {
      if (!entry.keySet.has(key)) {
        entry.keySet.add(key);
        entry.keysStr += ` ${key}`;
        entry.pages++;
      }
    } else if (entry.firstKey !== key) {
      entry.keySet = new Set([entry.firstKey, key]);
      entry.keysStr += ` ${key}`;
      entry.pages++;
    }
  } else {
    entry.pages++;
  }
  entry.times += times;
  if (isNamed) entry.named = 1;
}

function dayTerms(pages, { locale = "zh", max = 40, nameOf = null, keyOf = null } = {}) {
  const terms = new Map();
  const hasNameOf = typeof nameOf === "function";
  const hasKeyOf = typeof keyOf === "function";
  for (const [path, counts] of pages instanceof Map ? pages : new Map(pages || [])) {
    const named = hasNameOf ? nameTermsOf(nameOf(path), { locale }) : null;
    const key = hasKeyOf ? String(keyOf(path)) : pathKey(String(path));
    const isMap = counts instanceof Map;
    if (isMap) {
      for (const [term, count] of counts) {
        recordPageTerm(terms, term, key, count || 0, Boolean(named && named.has(term)));
      }
    }
    if (named && named.size) {
      for (const term of named.keys()) {
        if (isMap && counts.has(term)) continue;
        recordPageTerm(terms, term, key, 0, true);
      }
    }
  }
  const limit = max == null ? Infinity : Math.max(0, max);
  return [...terms]
    .sort(byPages)
    .slice(0, limit)
    .map(([term, entry]) => [term, entry.pages, entry.named, entry.keysStr]);
}

function addResolvedPageKey(item, rk) {
  if (!rk) return;
  if (item.set) {
    item.set.add(rk);
  } else if (!item.k1) {
    item.k1 = rk;
  } else if (item.k1 !== rk) {
    if (!item.k2) item.k2 = rk;
    else if (item.k2 !== rk) item.set = new Set([item.k1, item.k2, rk]);
  }
}

function rankListsDirectly(lists, { max, exclude, keyMap, allowNamed }) {
  const terms = new Map();
  const resolveKey = keyMap instanceof Map
    ? (keyMap.size ? key => keyMap.get(key) || key : null)
    : keyMap && typeof keyMap === "object"
      ? key => keyMap[key] || key
      : null;
  for (const list of lists) {
    for (const entry of list || []) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "number" || !(entry[1] > 0) || exclude?.has(entry[0])) continue;
      let item = terms.get(entry[0]);
      if (!item) terms.set(entry[0], item = { k1: "", k2: "", set: null, unkeyed: 0, named: false });
      if (entry[2]) item.named = true;
      const raw = typeof entry[3] === "string" ? entry[3] : "";
      const len = raw.length;
      if (len) {
        const firstSpace = raw.indexOf(" ");
        if (firstSpace < 0) {
          addResolvedPageKey(item, resolveKey ? resolveKey(raw) : raw);
        } else {
          let addedAny = false;
          let pos = 0;
          while (pos < len) {
            while (pos < len && raw.charCodeAt(pos) === 32) pos++;
            if (pos >= len) break;
            let end = raw.indexOf(" ", pos);
            if (end < 0) end = len;
            const tok = raw.slice(pos, end);
            addResolvedPageKey(item, resolveKey ? resolveKey(tok) : tok);
            addedAny = true;
            pos = end + 1;
          }
          if (!addedAny) item.unkeyed += entry[1];
        }
      } else {
        item.unkeyed += entry[1];
      }
    }
  }
  const ranked = [];
  for (const [term, item] of terms) {
    const keyed = item.set ? item.set.size : item.k2 ? 2 : item.k1 ? 1 : 0;
    const pages = keyed + item.unkeyed;
    if (pages >= MIN_PAGES || (allowNamed && item.named)) ranked.push([term, pages]);
  }
  return topTerms(ranked, max);
}

const TERM_INDEX_LIMIT = 32;
const TERM_INDEX_MIN_LISTS = 8;
const TERM_INDEX_TAIL_LISTS = 32;
const TERM_INDEX_SHORT_KEYS = 8;

const sealedTermLists = new WeakSet();
const termIndexes = [];
let termIndexClock = 0;

const validTermEntry = entry => Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "number" && entry[1] > 0;

function sealTerms(list) {
  if (!Array.isArray(list)) return list;
  for (const entry of list) if (entry && typeof entry === "object") Object.freeze(entry);
  Object.freeze(list);
  sealedTermLists.add(list);
  return list;
}

function isSealedTermList(list) {
  if (sealedTermLists.has(list)) return true;
  if (!Array.isArray(list) || !Object.isFrozen(list)) return false;
  for (const entry of list) if (entry && typeof entry === "object" && !Object.isFrozen(entry)) return false;
  sealedTermLists.add(list);
  return true;
}

function forEachPageKey(raw, visit) {
  let pos = 0, keyed = false;
  while (pos < raw.length) {
    while (pos < raw.length && raw.charCodeAt(pos) === 32) pos++;
    if (pos >= raw.length) break;
    let end = raw.indexOf(" ", pos);
    if (end < 0) end = raw.length;
    visit(raw.slice(pos, end));
    keyed = true;
    pos = end + 1;
  }
  return keyed;
}

function termIndexConfig(exclude, keyMap) {
  const excluded = exclude ? [...exclude].filter(term => typeof term === "string").sort() : [];
  const moves = keyMap instanceof Map
    ? [...keyMap].filter(([from, to]) => typeof from === "string" && typeof to === "string" && to)
    : keyMap && typeof keyMap === "object"
      ? Object.entries(keyMap).filter(([, to]) => typeof to === "string" && to)
      : [];
  moves.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { key: JSON.stringify([excluded, moves]), excluded: new Set(excluded), moves: new Map(moves) };
}

function hasSortedId(ids, id) {
  let low = 0, high = ids.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1, value = ids[middle];
    if (value === id) return true;
    if (value < id) low = middle + 1; else high = middle - 1;
  }
  return false;
}

function exactCounts(lists) {
  for (const list of lists) {
    for (const entry of list || []) {
      if (validTermEntry(entry) && !Number.isSafeInteger(entry[1]) && !(typeof entry[3] === "string" && entry[3].trim())) return false;
    }
  }
  return true;
}

function buildTermIndex(config, lists, cut) {
  const keyIds = new Map(), building = new Map();
  const keyId = text => {
    const resolved = config.moves.get(text) || text;
    let id = keyIds.get(resolved);
    if (id === undefined) { id = keyIds.size; keyIds.set(resolved, id); }
    return id;
  };
  for (let at = 0; at < cut; at++) {
    for (const entry of lists[at]) {
      if (!validTermEntry(entry) || config.excluded.has(entry[0])) continue;
      let item = building.get(entry[0]);
      if (!item) building.set(entry[0], item = { keys: [], unkeyed: 0, named: false });
      if (entry[2]) item.named = true;
      const raw = typeof entry[3] === "string" ? entry[3] : "";
      if (!forEachPageKey(raw, text => item.keys.push(keyId(text)))) item.unkeyed += entry[1];
    }
  }
  const terms = new Map(), unkeyed = new Map(), named = new Set();
  for (const [term, item] of building) {
    const sorted = item.keys.sort((a, b) => a - b);
    let size = 0;
    for (let at = 0; at < sorted.length; at++) if (!size || sorted[at] !== sorted[size - 1]) sorted[size++] = sorted[at];
    terms.set(term, size > TERM_INDEX_SHORT_KEYS ? Int32Array.from(sorted.slice(0, size)) : sorted.slice(0, size));
    if (item.unkeyed) unkeyed.set(term, item.unkeyed);
    if (item.named) named.add(term);
  }
  return { config, built: true, prefix: lists.slice(0, cut), terms, unkeyed, named, keyIds, used: ++termIndexClock };
}

function rankWithTermIndex(index, lists, { max, allowNamed }) {
  const { config, terms, unkeyed, named, keyIds, prefix } = index;
  const fresh = new Map(), localKeys = new Map();
  const keyId = text => {
    const resolved = config.moves.get(text) || text;
    let id = keyIds.get(resolved);
    if (id === undefined) id = localKeys.get(resolved);
    if (id === undefined) { id = keyIds.size + localKeys.size; localKeys.set(resolved, id); }
    return id;
  };
  for (let at = prefix.length; at < lists.length; at++) {
    for (const entry of lists[at] || []) {
      if (!validTermEntry(entry) || config.excluded.has(entry[0])) continue;
      let item = fresh.get(entry[0]);
      if (!item) fresh.set(entry[0], item = { added: null, unkeyed: 0, named: false });
      if (entry[2]) item.named = true;
      const base = terms.get(entry[0]);
      const raw = typeof entry[3] === "string" ? entry[3] : "";
      const keyed = forEachPageKey(raw, text => {
        const id = keyId(text);
        if (base && hasSortedId(base, id)) return;
        (item.added ||= new Set()).add(id);
      });
      if (!keyed) item.unkeyed += entry[1];
    }
  }
  const ranked = [];
  for (const [term, base] of terms) {
    const extra = fresh.get(term);
    const pages = base.length + (unkeyed.get(term) || 0) + (extra ? (extra.added?.size || 0) + extra.unkeyed : 0);
    if (pages >= MIN_PAGES || (allowNamed && (named.has(term) || extra?.named))) ranked.push([term, pages]);
  }
  for (const [term, extra] of fresh) {
    if (terms.has(term)) continue;
    const pages = (extra.added?.size || 0) + extra.unkeyed;
    if (pages >= MIN_PAGES || (allowNamed && extra.named)) ranked.push([term, pages]);
  }
  index.used = ++termIndexClock;
  return topTerms(ranked, max);
}

function sharedPrefix(kept, lists) {
  if (kept.length > lists.length) return false;
  for (let at = 0; at < kept.length; at++) if (kept[at] !== lists[at]) return false;
  return true;
}

function remember(index) {
  if (termIndexes.length >= TERM_INDEX_LIMIT) {
    let oldest = 0;
    for (let at = 1; at < termIndexes.length; at++) if (termIndexes[at].used < termIndexes[oldest].used) oldest = at;
    termIndexes.splice(oldest, 1);
  }
  termIndexes.push(index);
}

function releaseTermIndexes() {
  termIndexes.length = 0;
}

function rankTerms(lists, { max = 60, exclude = null, keyMap = null, allowNamed = false } = {}) {
  const source = Array.isArray(lists) ? lists : [...(lists || [])];
  const options = { max, exclude, keyMap, allowNamed };
  let sealed = 0;
  while (sealed < source.length && isSealedTermList(source[sealed])) sealed++;
  if (sealed < TERM_INDEX_MIN_LISTS) return rankListsDirectly(source, options);
  const config = termIndexConfig(exclude, keyMap);
  let found = null;
  for (const index of termIndexes) {
    if (index.config.key !== config.key || index.prefix[0] !== source[0]) continue;
    if (!sharedPrefix(index.prefix, source) || index.prefix.length > sealed) continue;
    if (index.built && source.length - index.prefix.length > TERM_INDEX_TAIL_LISTS * 2) continue;
    if (!found || index.prefix.length > found.prefix.length) found = index;
  }
  if (!found || !exactCounts(source.slice(found.built ? found.prefix.length : 0))) {
    if (!found) remember({ config, built: false, prefix: source.slice(0, Math.min(sealed, TERM_INDEX_MIN_LISTS)), used: ++termIndexClock });
    return rankListsDirectly(source, options);
  }
  if (!found.built) {
    termIndexes.splice(termIndexes.indexOf(found), 1);
    const cut = Math.max(TERM_INDEX_MIN_LISTS, sealed - TERM_INDEX_TAIL_LISTS);
    found = buildTermIndex(config, source, Math.min(cut, sealed));
    remember(found);
  }
  return rankWithTermIndex(found, source, options);
}

const pad = value => String(value).padStart(2, "0");
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

function partsOf(key) {
  const match = DAY_KEY.exec(String(key || ""));
  if (!match) throw new TypeError("Invalid day key.");
  return [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
}

function dayKey(ms) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dayStart(key) {
  const [year, month, day] = partsOf(key);
  return new Date(year, month, day).getTime();
}

function addDays(key, n) {
  const [year, month, day] = partsOf(key);
  return dayKey(new Date(year, month, day + Math.trunc(Number(n) || 0), 12).getTime());
}

function dayRange(fromKey, toKey) {
  partsOf(fromKey);
  partsOf(toKey);
  const out = [];
  for (let key = fromKey; key <= toKey && out.length < 20000; key = addDays(key, 1)) out.push(key);
  return out;
}

function weekdayOf(key) {
  const [year, month, day] = partsOf(key);
  return (new Date(year, month, day, 12).getDay() + 6) % 7;
}

const METRIC_TEMPLATE_LIMIT = 64;
const metricTemplatesByList = new WeakMap();
const metricTemplatesByKey = new Map();

function metricTemplate(ids) {
  const list = Array.isArray(ids) ? ids : [...(ids || [])];
  const known = Array.isArray(ids) && Object.isFrozen(ids) ? metricTemplatesByList.get(ids) : undefined;
  if (known) return known;
  const key = list.map(String).join("\u0000");
  let template = metricTemplatesByKey.get(key);
  if (!template) {
    const fields = {};
    for (const id of list) fields[id] = 0;
    template = Object.freeze(fields);
    if (metricTemplatesByKey.size >= METRIC_TEMPLATE_LIMIT) metricTemplatesByKey.clear();
    metricTemplatesByKey.set(key, template);
  }
  if (Array.isArray(ids) && Object.isFrozen(ids)) metricTemplatesByList.set(ids, template);
  return template;
}

function emptyMetrics(ids) {
  return { ...metricTemplate(ids) };
}

function addMetrics(target, source) {
  if (!source) return target;
  for (const key in source) {
    if (!Object.hasOwn(source, key)) continue;
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      target[key] = (Number.isFinite(target[key]) ? target[key] : 0) + value;
    }
  }
  return target;
}

const WORKDAYS = 5;
const curveOf = table => (table?.curve === "linear" ? ratio => ratio : ratio => Math.sqrt(ratio));
const amountOf = (dimension, metrics) => (dimension.terms || [])
  .reduce((sum, [metric, weight]) => sum + (Number(weight) || 0) * (Number.isFinite(metrics?.[metric]) ? metrics[metric] : 0), 0);
const capOf = dimension => (Number.isFinite(dimension?.dailyCap) && dimension.dailyCap >= 0 ? dimension.dailyCap : null);
const shareOf = (curve, quantity, reference) => (reference > 0 ? Math.min(1, curve(Math.max(0, quantity) / reference)) : quantity > 0 ? 1 : 0);

function scoreOf(days, table) {
  const list = Array.isArray(days) ? days : [];
  const curve = curveOf(table);
  const week = Number(table?.week) > 0 ? Number(table.week) : 7;
  const span = Math.max(1, list.length);
  const dimensions = (table?.dimensions || []).map(dimension => {
    const cap = capOf(dimension);
    let raw = 0;
    let quantity = 0;
    for (const day of list) {
      const amount = amountOf(dimension, day);
      raw += amount;
      quantity += cap === null ? amount : Math.min(cap, amount);
    }
    const rate = (quantity * week) / span;
    const share = shareOf(curve, rate, Number(dimension.reference));
    return {
      id: dimension.id,
      weight: dimension.weight,
      reference: dimension.reference,
      dailyCap: cap,
      raw,
      quantity,
      rate,
      share,
      points: (Number(dimension.weight) || 0) * share,
    };
  });
  return { score: Math.round(dimensions.reduce((sum, item) => sum + item.points, 0)), dimensions };
}

const onlyActiveDays = dimension => (dimension.terms || []).length > 0 && dimension.terms.every(([metric]) => metric === "activeDays");

function dayScoreOf(metrics, table) {
  const curve = curveOf(table);
  const dimensions = (table?.dimensions || []).filter(dimension => !onlyActiveDays(dimension));
  const weights = dimensions.reduce((sum, dimension) => sum + (Number(dimension.weight) || 0), 0);
  if (!weights) return 0;
  return Math.round(dimensions.reduce((sum, dimension) => {
    const cap = capOf(dimension);
    const amount = amountOf(dimension, metrics);
    return sum + ((Number(dimension.weight) || 0) * 100 / weights) * shareOf(curve, cap === null ? amount : Math.min(cap, amount), Number(dimension.reference) / WORKDAYS);
  }, 0));
}

function linkWeight(kinds, weights = {}) {
  let weight = 0;
  for (const [kind, count] of Object.entries(kinds || {})) {
    if (Number.isFinite(count)) {
      weight += count * (weights && Object.hasOwn(weights, kind) && Number.isFinite(weights[kind]) ? weights[kind] : 1);
    }
  }
  return weight;
}

module.exports = {
  countWords, visibleText, visibleKey, hiddenLines, lineDelta, termCounts, nameTermsOf, dayTerms,
  rankTerms, sealTerms, releaseTermIndexes, pathKey, MIN_PAGES, dayKey, dayStart, addDays, dayRange, weekdayOf,
  emptyMetrics, addMetrics, scoreOf, dayScoreOf, curveOf, capOf, shareOf, linkWeight,
  TERM_INDEX_LIMIT, TERM_INDEX_MIN_LISTS, TERM_INDEX_TAIL_LISTS,
};
