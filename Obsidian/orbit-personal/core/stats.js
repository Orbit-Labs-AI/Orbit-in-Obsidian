"use strict";
// Statistics maths of the activity dashboard (0.1.0-dev.7): words, line deltas of `-U0` patches and of two versions of a
// note, keywords, local day keys, metric sums, the open activity score, heat levels and the weight of a graph's links
// (each suite passes its own table of link kinds). One file serves Orbit Collab and its single-vault sibling suite,
// which copies it unchanged, so it is pure and suite-agnostic: it requires nothing, touches no DOM, vault or clock
// (local days use the device's time zone through Date), and it never says who did something. A row of data is a
// "series", an entry of a graph a "node"; the callers give them meaning.

// ---- Words --------------------------------------------------------------------------------------------------------
// Every CJK character (Han, Hiragana, Katakana, Hangul) counts as one word; every run of other letters, digits and
// combining marks counts as one, with apostrophes, hyphens and underscores inside a run joining it ("don't",
// "well-known", "snake_case", "2026-11-14"). A URL counts as one word. Punctuation and Markdown markers count nothing.
const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const LETTER = `(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])`;
const WORD = new RegExp(`[${CJK}]|${LETTER}+(?:['’_\\-]${LETTER}+)*`, "gu");
const CJK_CHAR = new RegExp(`[${CJK}]`, "u");
const URLS = /\b(?:https?|ftp|file|obsidian):\/\/[^\s<>()[\]"'`]+|\bwww\.[^\s<>()[\]"'`]+/giu;
// List markers and task boxes at a line's start ("1. ", "- [x] ", "> * ") are no words.
const LIST = /^[ \t]*(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\](?:[ \t]+|$))?/gmu;
function countWords(text) {
  if (!text) return 0;
  let count = 0;
  const value = String(text).replace(URLS, () => { count++; return " "; }).replace(LIST, " ");
  WORD.lastIndex = 0;
  while (WORD.exec(value)) count++;
  return count;
}

// ---- Visible text of a line -----------------------------------------------------------------------------------------
// What a reader sees of one Markdown line: `<!-- … -->` and `%% … %%` blocks (Orbit's markers among them), block anchors,
// HTML tags and embeds are left out, a wiki link keeps its alias (else its page name) and a Markdown link its text.
// Line deltas compare visible text, so a rewritten link target (a moved page) or a changed marker changes no words.
const HIDDEN = /<!--[\s\S]*?(?:-->|$)|%%[\s\S]*?(?:%%|$)/g;
const EMBEDS = /!\[\[[^\]\n]*\]\]/g;
const WIKILINKS = /\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g;
const LINKS = /!?\[([^\]\n]*)\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"\n]*")?\)/g;
const TAGS = /<\/?[A-Za-z][^<>\n]*>/g;
const ANCHOR = /(^|\s)\^[A-Za-z0-9-]+\s*$/;
const leaf = target => { const name = String(target || "").split("#")[0].split("/").at(-1).replace(/\.md$/i, ""); return name || String(target || "").replace(/^#+/, ""); };
function visibleText(line) {
  const value = String(line ?? "");
  if (!/[<%![\]^]/.test(value)) return value;
  return value.replace(HIDDEN, " ").replace(EMBEDS, " ").replace(WIKILINKS, (_, target, alias) => (alias !== undefined ? alias : leaf(target)))
    .replace(LINKS, "$1").replace(TAGS, " ").replace(ANCHOR, "$1");
}
// Hidden blocks across lines: the lines between an opener (`%%` or `<!--`) that its own line does not close and its
// closer are hidden text, and so are the hidden parts of the opener's and the closer's lines. The pre-pass blanks them
// in one list of consecutive lines (a hunk's removed or added lines). A patch shows changed lines only, so a line typed
// later inside a block that was already there still counts: its opener is not in the patch.
function hiddenLines(lines) {
  const out = [];
  let open = "";
  for (const raw of lines || []) {
    let rest = String(raw ?? ""), kept = "";
    while (rest) {
      if (open) {
        const closer = open === "%%" ? "%%" : "-->", close = rest.indexOf(closer);
        if (close < 0) break;
        rest = rest.slice(close + closer.length); open = "";
        continue;
      }
      const percent = rest.indexOf("%%"), angle = rest.indexOf("<!--");
      if (percent < 0 && angle < 0) { kept += rest; break; }
      const first = percent >= 0 && (angle < 0 || percent < angle), at = first ? percent : angle;
      kept += `${rest.slice(0, at)} `; rest = rest.slice(at + (first ? 2 : 4)); open = first ? "%%" : "<!--";
    }
    out.push(kept);
  }
  return out;
}
// A line's visible text as a key for "did it change": wiki links without an alias stand as one placeholder (Obsidian
// rewrites their targets when a page is renamed), white space is left out.
const PLAIN_LINKS = /\[\[[^\]|\n]*\]\]/g;
const visibleKey = line => visibleText(String(line ?? "").replace(PLAIN_LINKS, "\u0001")).replace(/\s+/g, "");

// ---- Line deltas ----------------------------------------------------------------------------------------------------
// One hunk of a `-U0` patch (or two versions of a note's lines): removed[i] pairs with added[i] in order. A pair is
// compared as two sequences of the units countWords counts (a CJK character, a run of letters and digits with its inner
// apostrophes, hyphens and underscores, a URL), read from the visible text without the list marker (hidden blocks
// across lines blanked first: hiddenLines). The common leading and trailing units are cut, and the rest is matched by a
// longest common subsequence (Myers' difference algorithm, quick when few units differ); `added` counts the new line's
// units outside it and `removed` the old line's. So two edits in one line count only their own words; bold, italics, a
// new link around a word, punctuation and white space count nothing (the units are equal); a word moved within a line
// counts once removed and once added (a common subsequence keeps the order); and a save inside a word ("the space
// betw", then "the space between words") removes the part and adds the whole word, so the word counts once in all. The
// matching stops after about LCS_WORK steps (two long remainders with many differences): then both remainders count
// whole. A pair whose lines differ only in the targets of wiki links without an alias (a renamed page's links) counts
// nothing; unpaired lines count whole. `text` is the added units in order, units that stood next to each other joined as
// in the line ("between words", CJK characters together), separate groups joined by a space and lines by "\n": the
// input of keywords and of `@` handle detection. With `handles: true` a group right after a "@" starts at it, and a
// group inside an `@{` that is open before it starts at that "@" and ends at the closing "}", so a handle typed across
// two saves is whole in `text`; without it (the default), "@" is ordinary text.
const LCS_WORK = 250000;
const UNIT = new RegExp(`${URLS.source}|[${CJK}]|${LETTER}+(?:['’_\\-]${LETTER}+)*`, "giu");
const wordsOf = line => visibleText(line).replace(LIST, "");
function unitsOf(line) {
  const out = [];
  UNIT.lastIndex = 0;
  for (let match = UNIT.exec(line); match; match = UNIT.exec(line)) out.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  return out;
}
// Which units of `a` and `b` (lists of strings) form a longest common subsequence: { a: Uint8Array, b: Uint8Array } with
// 1 for a kept unit, or null when that takes more than `limit` steps. Myers' greedy algorithm keeps, for each step d,
// the furthest point on every diagonal; the steps' diagonals are kept to walk back along the matches.
function commonUnits(a, b, limit = LCS_WORK) {
  const n = a.length, m = b.length, keep = { a: new Uint8Array(n), b: new Uint8Array(m) };
  if (!n || !m) return keep;
  const max = n + m, offset = max + 1, furthest = new Int32Array(2 * max + 3), trace = [];
  let work = 0;
  for (let d = 0; d <= max; d++) {
    trace.push(furthest.slice(offset - d - 1, offset + d + 2));
    work += 2 * d + 3;
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && furthest[offset + k - 1] < furthest[offset + k + 1]) ? furthest[offset + k + 1] : furthest[offset + k - 1] + 1, y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; work++; }
      furthest[offset + k] = x; work++;
      if (x < n || y < m) continue;
      // Walk back: each step's edit, then the matches before it.
      for (let step = d; step >= 0; step--) {
        const window = trace[step], at = diagonal => window[diagonal + step + 1], here = x - y;
        const previous = here === -step || (here !== step && at(here - 1) < at(here + 1)) ? here + 1 : here - 1;
        const fromX = at(previous), fromY = fromX - previous;
        while (x > fromX && y > fromY) { x--; y--; keep.a[x] = 1; keep.b[y] = 1; }
        x = fromX; y = fromY;
      }
      return keep;
    }
    if (work > limit) return null;
  }
  return keep;
}
// The added units as text: runs of neighbouring units as they stand in the line, joined by a space.
function addedText(line, units, kept, handles) {
  const groups = [];
  for (let index = 0; index < units.length; index++) {
    if (kept?.[index]) continue;
    let last = index;
    while (last + 1 < units.length && !kept?.[last + 1]) last++;
    let from = units[index].start, to = units[last].end;
    if (handles) {
      const head = line.slice(0, from), brace = head.lastIndexOf("@{");
      if (brace >= 0 && !head.slice(brace).includes("}")) { from = brace; const close = line.indexOf("}", to); if (close >= 0) to = close + 1; }
      else if (from > 0 && line[from - 1] === "@") from--;
    }
    groups.push(line.slice(from, to));
    index = last;
  }
  return groups.join(" ");
}
function lineDelta(removed = [], added = [], { handles = false } = {}) {
  const shown = { before: hiddenLines(removed), after: hiddenLines(added) };
  const before = shown.before.map(wordsOf), after = shown.after.map(wordsOf), pairs = Math.min(before.length, after.length), text = [];
  let plus = 0, minus = 0;
  for (let i = 0; i < pairs; i++) {
    if (visibleKey(shown.before[i]) === visibleKey(shown.after[i])) continue;
    const old = unitsOf(before[i]), now = unitsOf(after[i]);
    let head = 0, tail = 0;
    while (head < old.length && head < now.length && old[head].text === now[head].text) head++;
    while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail].text === now[now.length - 1 - tail].text) tail++;
    const gone = old.slice(head, old.length - tail), come = now.slice(head, now.length - tail);
    const keep = commonUnits(gone.map(unit => unit.text), come.map(unit => unit.text));
    minus += keep ? gone.length - keep.a.reduce((sum, flag) => sum + flag, 0) : gone.length;
    plus += keep ? come.length - keep.b.reduce((sum, flag) => sum + flag, 0) : come.length;
    const fresh = addedText(after[i], come, keep?.b, handles);
    if (fresh) text.push(fresh);
  }
  for (let i = pairs; i < before.length; i++) minus += countWords(before[i]);
  for (let i = pairs; i < after.length; i++) { plus += countWords(after[i]); if (after[i].trim()) text.push(after[i]); }
  return { added: plus, removed: minus, text: text.join("\n") };
}

// ---- Keywords -------------------------------------------------------------------------------------------------------
// Compact stop lists (English words of three or more letters, Chinese words of two or more characters); single CJK
// characters, Latin words under three letters and pure numbers are dropped by rule.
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
  // Words of any subject: they say how something is said, not what it is about.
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
const NUMBER = /^\p{N}+$/u, HEX = /^(?=.*\d)[0-9a-f]{7,}$/, VERSION = /^v?\d[\d._]*$/;
const FALLBACK = new RegExp(`[${CJK}]+|[\\p{L}\\p{N}\\p{M}_'’\\-]+`, "gu");
const segmenters = new Map();
function segmenter(locale) {
  if (!segmenters.has(locale)) {
    let value = null;
    try { value = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(locale, { granularity: "word" }) : null; } catch { value = null; }
    segmenters.set(locale, value);
  }
  return segmenters.get(locale);
}
// The text that keywords read: front matter, fenced and inline code, math, hidden blocks, URLs, link targets (the link
// text stays), HTML tags, callout markers and block anchors left out; with `handles`, `@` handles too (else "@name" is
// ordinary text).
function keywordText(text, handles = false) {
  const value = String(text || "").replace(FRONT_MATTER, "\n").replace(FENCES, "$1").replace(CODE, " ").replace(HIDDEN, " ").replace(URLS, " ")
    .replace(EMBEDS, " ").replace(WIKILINKS, (_, target, alias) => ` ${alias !== undefined ? alias : leaf(target)} `).replace(LINKS, " $1 ");
  return (handles ? value.replace(HANDLES, "$1 ") : value).replace(TAGS, " ").replace(CALLOUTS, " ").replace(ANCHORS, "$1");
}
function keep(term) {
  const length = [...term].length;
  if (length > 32 || NUMBER.test(term) || HEX.test(term) || VERSION.test(term) || STOP_WORDS.has(term)) return false;
  // File-name codes ("_v2_261110", "h264"): a digit together with an underscore, or digits for half of the term or more.
  const digits = term.match(/\d/g)?.length || 0;
  if (digits && (term.includes("_") || digits * 2 >= length)) return false;
  if (CJK_CHAR.test(term)) return length > 1;
  return length >= 3 && /\p{L}/u.test(term);
}
// Adds the terms of `text` to the counts in `into` (a Map) and returns it, for callers that sum many texts. `handles:
// true` leaves `@` handles out of the terms.
function termCounts(text, { locale = "zh", into = new Map(), handles = false } = {}) {
  const clean = keywordText(text, handles);
  if (!clean.trim()) return into;
  const add = raw => { const term = raw.toLowerCase(); if (keep(term)) into.set(term, (into.get(term) || 0) + 1); };
  const words = segmenter(locale);
  if (words) { for (const part of words.segment(clean)) if (part.isWordLike) add(part.segment); }
  else for (const match of clean.matchAll(FALLBACK)) add(match[0].replace(/^['’_\-]+|['’_\-]+$/g, ""));
  return into;
}
const byCount = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
// The `max` most frequent terms of a Map or of [[term, count]] entries, ties by term.
function topTerms(counts, max = 40) { return [...(counts instanceof Map ? counts : new Map(counts || []))].filter(([, n]) => n > 0).sort(byCount).slice(0, Math.max(0, max)); }

// ---- Keywords by page ---------------------------------------------------------------------------------------------------
// A keyword cloud says what the work was about, not what one long text holds. So a term counts by the pages it was
// written on: once for a page and day, however often the text repeats it. And a term that the text of fewer than
// MIN_PAGES different pages holds is those pages' own subject matter (an article and its draft), not a subject of the
// work: it is left out, unless a page's name holds it.
const MIN_PAGES = 3;
const pathKey = path => { let hash = 0x811c9dc5; for (let i = 0; i < path.length; i++) { hash ^= path.charCodeAt(i); hash = Math.imul(hash, 0x01000193); } return (hash >>> 0).toString(36); };
// The terms of a page's name. Obsidian's name for a note that has none yet ("Untitled 2", "未命名") says nothing about
// it, and neither does that word at the start of a plugin's default name ("Untitled Kanban" gives "kanban").
const UNNAMED = /^(?:untitled|未命名|无标题|無標題)(?:[ _-]?\d+)?$/iu, UNNAMED_START = /^(?:untitled|未命名|无标题|無標題)(?=[\s_-]|$)/iu;
function nameTermsOf(name, { locale = "zh" } = {}) {
  const value = String(name ?? "").trim();
  return value && !UNNAMED.test(value) ? termCounts(value.replace(UNNAMED_START, " "), { locale }) : new Map();
}
const byPages = (a, b) => b[1].pages - a[1].pages || b[1].named - a[1].named || b[1].times - a[1].times || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
// One series' terms of one day. `pages`: Map of page path → Map of term → times (termCounts of that page's new text);
// `nameOf(path)`: the page's name, whose terms count for the page too. Returns the `max` first of
// [[term, pages, named, keys]]: on how many pages, 1 when a page's name holds the term, and, for a term on fewer than
// MIN_PAGES pages, short keys of those pages joined by spaces ("" otherwise), so that a period can tell one page seen
// on several days from several pages.
function dayTerms(pages, { locale = "zh", max = 40, nameOf = null } = {}) {
  const terms = new Map();
  for (const [path, counts] of pages instanceof Map ? pages : new Map(pages || [])) {
    const named = typeof nameOf === "function" ? nameTermsOf(nameOf(path), { locale }) : new Map(), key = pathKey(String(path));
    for (const term of new Set([...(counts instanceof Map ? counts.keys() : []), ...named.keys()])) {
      let entry = terms.get(term);
      if (!entry) terms.set(term, entry = { pages: 0, times: 0, named: 0, keys: [] });
      entry.pages++; entry.times += (counts instanceof Map && counts.get(term)) || 0;
      if (entry.pages < MIN_PAGES) entry.keys.push(key); else entry.keys.length = 0;
      if (named.has(term)) entry.named = 1;
    }
  }
  return [...terms].sort(byPages).slice(0, Math.max(0, max)).map(([term, entry]) => [term, entry.pages, entry.named, entry.keys.join(" ")]);
}
// The keywords of a period or of a day: `lists` holds one dayTerms list per series and day. A term's value is the sum
// of its pages over the lists (a page counts once for each day and series that wrote the term on it). Kept: terms that
// a page's name holds, and terms on MIN_PAGES different pages or more. `exclude`: a Set of terms to leave out (names
// of people, which are not subjects). Returns [[term, value]].
function rankTerms(lists, { max = 60, exclude = null } = {}) {
  const terms = new Map();
  for (const list of lists || []) for (const entry of list || []) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "number" || !(entry[1] > 0) || exclude?.has(entry[0])) continue;
    let item = terms.get(entry[0]);
    if (!item) terms.set(entry[0], item = { value: 0, named: false, many: false, pages: new Set() });
    item.value += entry[1];
    if (entry[2]) item.named = true;
    if (entry[1] >= MIN_PAGES) item.many = true;
    else if (typeof entry[3] === "string") for (const key of entry[3].split(" ")) if (key) item.pages.add(key);
  }
  return topTerms([...terms].filter(([, item]) => item.named || item.many || item.pages.size >= MIN_PAGES).map(([term, item]) => [term, item.value]), max);
}

// ---- Local days -----------------------------------------------------------------------------------------------------
// A day is a calendar day of the device's time zone, "YYYY-MM-DD". Days are built from their parts at noon, so a
// daylight saving change never skips or repeats one.
const pad = value => String(value).padStart(2, "0");
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
function partsOf(key) {
  const match = DAY_KEY.exec(String(key || ""));
  if (!match) throw new TypeError("Invalid day key.");
  return [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
}
function dayKey(ms) { const date = new Date(ms); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
function dayStart(key) { const [year, month, day] = partsOf(key); return new Date(year, month, day).getTime(); }
function addDays(key, n) { const [year, month, day] = partsOf(key); return dayKey(new Date(year, month, day + Math.trunc(Number(n) || 0), 12).getTime()); }
function dayRange(fromKey, toKey) {
  partsOf(fromKey); partsOf(toKey);
  const out = [];
  for (let key = fromKey; key <= toKey && out.length < 20000; key = addDays(key, 1)) out.push(key);
  return out;
}
function weekdayOf(key) { const [year, month, day] = partsOf(key); return (new Date(year, month, day, 12).getDay() + 6) % 7; }

// ---- Metrics ----------------------------------------------------------------------------------------------------------
function emptyMetrics(ids) { const out = {}; for (const id of ids || []) out[id] = 0; return out; }
function addMetrics(target, source) {
  for (const [key, value] of Object.entries(source || {})) if (typeof value === "number" && Number.isFinite(value)) target[key] = (Number.isFinite(target[key]) ? target[key] : 0) + value;
  return target;
}

// ---- The activity score -----------------------------------------------------------------------------------------------
// One table drives the score, its explanation and its documentation: dimensions with a weight (their points add up to
// 100), a weekly reference level, an optional daily cap and the metrics that feed them. A period is given as its days
// (one metrics object per day, zeros included); for each dimension:
//   a day's amount = Σ term weight × the day's metric, counted up to the daily cap (dailyCap; none when absent)
//   quantity = Σ of the counted daily amounts (raw: the same without the cap); rate = quantity × week / number of days
//   share = min(1, √(rate / reference)): half marks at a quarter of the reference, full marks at it, nothing beyond
//   points = weight × share; score = round(Σ points), 0–100.
// One day (`dayScoreOf`) compares the day's capped amount with a working day's part of the reference (reference / 5),
// without the dimensions that only count active days, with the other weights scaled to add up to 100.
const WORKDAYS = 5;
const curveOf = table => (table?.curve === "linear" ? ratio => ratio : ratio => Math.sqrt(ratio));
const amountOf = (dimension, metrics) => (dimension.terms || []).reduce((sum, [metric, weight]) => sum + (Number(weight) || 0) * (Number.isFinite(metrics?.[metric]) ? metrics[metric] : 0), 0);
const capOf = dimension => (Number.isFinite(dimension?.dailyCap) && dimension.dailyCap >= 0 ? dimension.dailyCap : null);
const shareOf = (curve, quantity, reference) => (reference > 0 ? Math.min(1, curve(Math.max(0, quantity) / reference)) : quantity > 0 ? 1 : 0);
function scoreOf(days, table) {
  const list = Array.isArray(days) ? days : [], curve = curveOf(table), week = Number(table?.week) > 0 ? Number(table.week) : 7, span = Math.max(1, list.length);
  const dimensions = (table?.dimensions || []).map(dimension => {
    const cap = capOf(dimension);
    let raw = 0, quantity = 0;
    for (const day of list) { const amount = amountOf(dimension, day); raw += amount; quantity += cap === null ? amount : Math.min(cap, amount); }
    const rate = (quantity * week) / span, share = shareOf(curve, rate, Number(dimension.reference));
    return { id: dimension.id, weight: dimension.weight, reference: dimension.reference, dailyCap: cap, raw, quantity, rate, share, points: (Number(dimension.weight) || 0) * share };
  });
  return { score: Math.round(dimensions.reduce((sum, item) => sum + item.points, 0)), dimensions };
}
const onlyActiveDays = dimension => (dimension.terms || []).length > 0 && dimension.terms.every(([metric]) => metric === "activeDays");
function dayScoreOf(metrics, table) {
  const curve = curveOf(table), dimensions = (table?.dimensions || []).filter(dimension => !onlyActiveDays(dimension));
  const weights = dimensions.reduce((sum, dimension) => sum + (Number(dimension.weight) || 0), 0);
  if (!weights) return 0;
  return Math.round(dimensions.reduce((sum, dimension) => {
    const cap = capOf(dimension), amount = amountOf(dimension, metrics);
    return sum + ((Number(dimension.weight) || 0) * 100 / weights) * shareOf(curve, cap === null ? amount : Math.min(cap, amount), Number(dimension.reference) / WORKDAYS);
  }, 0));
}

// ---- Heat levels ------------------------------------------------------------------------------------------------------
// Thresholds at the quantiles of the values above zero (quartiles for four steps); level 0 is nothing, 1 … steps rise:
// a value at or above a threshold reaches the next level, so equal values share the top one.
function levelsOf(values, steps = 4) {
  const sorted = Array.from(values || [], Number).filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b), count = Math.max(1, Math.trunc(steps));
  if (!sorted.length) return [];
  const at = ratio => { const position = ratio * (sorted.length - 1), low = Math.floor(position), high = Math.ceil(position); return sorted[low] + (sorted[high] - sorted[low]) * (position - low); };
  return Array.from({ length: count - 1 }, (_, index) => at((index + 1) / count));
}
function levelOf(value, thresholds) {
  if (!(Number(value) > 0)) return 0;
  let level = 1;
  for (const threshold of thresholds || []) if (value >= threshold) level++;
  return Math.min(level, (thresholds || []).length + 1);
}

// ---- Links of a graph ---------------------------------------------------------------------------------------------------
// The weight of a link between two nodes: Σ count × the weight of its kind, from the caller's table `weights`
// ({ kind: weight }; a kind the table does not name weighs 1).
function linkWeight(kinds, weights = {}) {
  let weight = 0;
  for (const [kind, count] of Object.entries(kinds || {})) if (Number.isFinite(count)) weight += count * (weights && Object.hasOwn(weights, kind) && Number.isFinite(weights[kind]) ? weights[kind] : 1);
  return weight;
}

module.exports = { countWords, visibleText, visibleKey, hiddenLines, lineDelta, termCounts, topTerms, nameTermsOf, dayTerms, rankTerms, pathKey, MIN_PAGES, STOP_WORDS, dayKey, dayStart, addDays, dayRange, weekdayOf,
  emptyMetrics, addMetrics, scoreOf, dayScoreOf, levelsOf, levelOf, linkWeight };
