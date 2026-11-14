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
// One hunk of a `-U0` patch (or two versions of a note's lines): removed[i] pairs with added[i] in order; for a pair the
// common prefix and suffix are found by code point, then each cut moves to a word boundary: the prefix cut back to the
// start of the run (as countWords reads runs) it falls inside, the suffix cut forward to the end of its run. Only the
// middles count, so an edited line counts the words that changed, not the whole line, and an autosave inside a word
// ("the space betw", then "the space between words") removes the part and adds the whole word, so the word counts once
// in all. CJK characters are runs of their own, so a cut between two of them stays. Unpaired lines count whole. Lines
// are compared as visible text without their list marker (hidden blocks across lines blanked first: hiddenLines), so
// renumbering a list or ticking a task box changes no words, and a pair whose lines differ only in the targets of wiki
// links without an alias (a renamed page's links) counts nothing. `text` is the added middles (whole words), joined by
// "\n": the input of keywords and of `@` handle detection. With `handles: true` a middle reaches back to a "@" right
// before it, or to an `@{` that the prefix leaves open, so a handle typed across two saves is whole in `text`; without
// it (the default), "@" is ordinary text.
const isHigh = code => code >= 0xd800 && code <= 0xdbff;
const wordsOf = line => visibleText(line).replace(LIST, "");
// The run of `line` that `index` falls inside (start < index < end), or null.
function runAround(line, index) {
  if (index <= 0 || index >= line.length) return null;
  WORD.lastIndex = 0;
  for (let match = WORD.exec(line); match; match = WORD.exec(line)) {
    const start = match.index, end = start + match[0].length;
    if (start >= index) return null;
    if (end > index) return [start, end];
  }
  return null;
}
function middles(before, after) {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  while (start > 0 && isHigh(before.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < limit - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
  while (end > 0 && (isHigh(before.charCodeAt(before.length - 1 - end)) || isHigh(after.charCodeAt(after.length - 1 - end)))) end--;
  // Snap both cuts to word boundaries (the prefix and the suffix are the same text in both lines, so a run's start
  // before the prefix cut, and its end after the suffix cut, lie at the same place in both).
  for (const line of [before, after]) { const run = runAround(line, start); if (run) start = Math.min(start, run[0]); }
  for (const line of [before, after]) { const run = runAround(line, line.length - end); if (run) end = Math.min(end, line.length - run[1]); }
  return { start, old: before.slice(start, before.length - end), now: after.slice(start, after.length - end) };
}
function lineDelta(removed = [], added = [], { handles = false } = {}) {
  const shown = { before: hiddenLines(removed), after: hiddenLines(added) };
  const before = shown.before.map(wordsOf), after = shown.after.map(wordsOf), pairs = Math.min(before.length, after.length), text = [];
  let plus = 0, minus = 0;
  for (let i = 0; i < pairs; i++) {
    if (visibleKey(shown.before[i]) === visibleKey(shown.after[i])) continue;
    const { start, old, now } = middles(before[i], after[i]);
    minus += countWords(old);
    plus += countWords(now);
    if (!now.trim()) continue;
    // With handles: a `@{Some Name}` or `@name` typed across two saves starts the text at its "@".
    const head = handles ? after[i].slice(0, start) : "", brace = handles ? head.lastIndexOf("@{") : -1;
    const from = brace >= 0 && !head.slice(brace).includes("}") ? brace : handles && start > 0 && after[i][start - 1] === "@" ? start - 1 : start;
    text.push(after[i].slice(from, start + now.length));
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
]);
const FRONT_MATTER = /^\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const FENCES = /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g;
const CODE = /(`+)[^`\n]*?\1|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g;
const HANDLES = /(^|[^\p{L}\p{N}_@/\\.+-])@(?:\{[^{}\r\n]*\}|[\p{L}\p{N}_-]+)/gu;
const CALLOUTS = /\[![^\]\n]*\][+-]?/g;
const ANCHORS = /(^|\s)\^[A-Za-z0-9-]+(?=\s|$)/g;
const NUMBER = /^\p{N}+$/u, HEX = /^(?=.*\d)[0-9a-f]{7,}$/;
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
  if (length > 32 || NUMBER.test(term) || HEX.test(term) || STOP_WORDS.has(term)) return false;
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
function keywords(text, { locale = "zh", max = 40, handles = false } = {}) { return topTerms(termCounts(text, { locale, handles }), max); }
function mergeTerms(lists, max = 60) {
  const counts = new Map();
  for (const list of lists || []) for (const entry of list || []) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || !Number.isFinite(entry[1])) continue;
    counts.set(entry[0], (counts.get(entry[0]) || 0) + entry[1]);
  }
  return topTerms(counts, max);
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

module.exports = { countWords, visibleText, visibleKey, hiddenLines, lineDelta, keywords, termCounts, topTerms, mergeTerms, STOP_WORDS, dayKey, dayStart, addDays, dayRange, weekdayOf,
  emptyMetrics, addMetrics, scoreOf, dayScoreOf, levelsOf, levelOf, linkWeight };
