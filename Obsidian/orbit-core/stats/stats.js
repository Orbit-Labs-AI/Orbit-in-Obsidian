"use strict";
// Statistics maths of the activity dashboard: words, line deltas of `-U0` patches and of two versions of a
// note, keywords, local day keys, metric sums, the activity score, heat levels and the weight of graph links.
// Pure and suite-agnostic: touches no DOM, vault or clock.

const { levelsOf, levelOf } = require("./levels");

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const LETTER = `(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])`;
const WORD = new RegExp(`[${CJK}]|${LETTER}+(?:['’_\\-]${LETTER}+)*`, "gu");
const CJK_CHAR = new RegExp(`[${CJK}]`, "u");
const URLS = /\b(?:https?|ftp|file|obsidian):\/\/[^\s<>()[\]"'`]+|\bwww\.[^\s<>()[\]"'`]+/giu;
const LIST = /^[ \t]*(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\](?:[ \t]+|$))?/gmu;

function countWords(text) {
  if (!text) return 0;
  let count = 0;
  const value = String(text).replace(URLS, () => { count++; return " "; }).replace(LIST, " ");
  WORD.lastIndex = 0;
  while (WORD.exec(value)) count++;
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

function keywordText(text, handles = false) {
  const value = String(text || "")
    .replace(FRONT_MATTER, "\n")
    .replace(FENCES, "$1")
    .replace(CODE, " ")
    .replace(HIDDEN, " ")
    .replace(URLS, " ")
    .replace(EMBEDS, " ")
    .replace(WIKILINKS, (_, target, alias) => ` ${alias !== undefined ? alias : leaf(target)} `)
    .replace(LINKS, " $1 ");
  return (handles ? value.replace(HANDLES, "$1 ") : value)
    .replace(TAGS, " ")
    .replace(CALLOUTS, " ")
    .replace(ANCHORS, "$1");
}

function keep(term) {
  const length = [...term].length;
  if (length > 32 || NUMBER.test(term) || HEX.test(term) || VERSION.test(term) || STOP_WORDS.has(term)) return false;
  const digits = term.match(/\d/g)?.length || 0;
  if (digits && (term.includes("_") || digits * 2 >= length)) return false;
  if (CJK_CHAR.test(term)) return length > 1;
  return length >= 3 && /\p{L}/u.test(term);
}

function termCounts(text, { locale = "zh", into = new Map(), handles = false } = {}) {
  const clean = keywordText(text, handles);
  if (!clean.trim()) return into;
  const add = raw => {
    const term = raw.toLowerCase();
    if (keep(term)) into.set(term, (into.get(term) || 0) + 1);
  };
  const words = segmenter(locale);
  if (words) {
    for (const part of words.segment(clean)) if (part.isWordLike) add(part.segment);
  } else {
    for (const match of clean.matchAll(FALLBACK)) add(match[0].replace(/^['’_\-]+|['’_\-]+$/g, ""));
  }
  return into;
}

const byCount = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

function topTerms(counts, max = 40) {
  return [...(counts instanceof Map ? counts : new Map(counts || []))]
    .filter(([, n]) => n > 0)
    .sort(byCount)
    .slice(0, Math.max(0, max));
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

function dayTerms(pages, { locale = "zh", max = 40, nameOf = null, keyOf = null } = {}) {
  const terms = new Map();
  for (const [path, counts] of pages instanceof Map ? pages : new Map(pages || [])) {
    const named = typeof nameOf === "function" ? nameTermsOf(nameOf(path), { locale }) : new Map();
    const key = typeof keyOf === "function" ? String(keyOf(path)) : pathKey(String(path));
    for (const term of new Set([...(counts instanceof Map ? counts.keys() : []), ...named.keys()])) {
      let entry = terms.get(term);
      if (!entry) terms.set(term, entry = { pages: 0, times: 0, named: 0, keys: new Set() });
      if (key && !entry.keys.has(key)) {
        entry.keys.add(key);
        entry.pages = entry.keys.size;
      } else if (!key) {
        entry.pages++;
      }
      entry.times += (counts instanceof Map && counts.get(term)) || 0;
      if (named.has(term)) entry.named = 1;
    }
  }
  const limit = max == null ? Infinity : Math.max(0, max);
  return [...terms]
    .sort(byPages)
    .slice(0, limit)
    .map(([term, entry]) => [term, entry.pages, entry.named, [...entry.keys].join(" ")]);
}

function rankTerms(lists, { max = 60, exclude = null, keyMap = null, allowNamed = false } = {}) {
  const terms = new Map();
  const resolveKey = keyMap instanceof Map
    ? key => keyMap.get(key) || key
    : keyMap && typeof keyMap === "object"
      ? key => keyMap[key] || key
      : key => key;
  for (const list of lists || []) {
    for (const entry of list || []) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "number" || !(entry[1] > 0) || exclude?.has(entry[0])) continue;
      let item = terms.get(entry[0]);
      if (!item) terms.set(entry[0], item = { pages: new Set(), unkeyed: 0, named: false });
      if (entry[2]) item.named = true;
      const rawKeys = typeof entry[3] === "string" ? entry[3].trim() : "";
      if (rawKeys) {
        for (const key of rawKeys.split(" ")) {
          if (key) item.pages.add(resolveKey(key));
        }
      } else {
        // Fallback only for unkeyed callers or legacy inputs without page hashes.
        item.unkeyed += entry[1];
      }
    }
  }
  const ranked = [];
  for (const [term, item] of terms) {
    const pages = item.pages.size + item.unkeyed;
    if (pages >= MIN_PAGES || (allowNamed && item.named)) ranked.push([term, pages]);
  }
  return topTerms(ranked, max);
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

function emptyMetrics(ids) {
  const out = {};
  for (const id of ids || []) out[id] = 0;
  return out;
}

function addMetrics(target, source) {
  for (const [key, value] of Object.entries(source || {})) {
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
  countWords, visibleText, visibleKey, hiddenLines, lineDelta, termCounts, topTerms, nameTermsOf, dayTerms,
  rankTerms, pathKey, MIN_PAGES, STOP_WORDS, dayKey, dayStart, addDays, dayRange, weekdayOf,
  emptyMetrics, addMetrics, scoreOf, dayScoreOf, levelsOf, levelOf, linkWeight,
};
