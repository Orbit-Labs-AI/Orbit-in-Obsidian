"use strict";

const { LOGIN_RE: LOGIN } = require("../runtime/login");
const BROADCAST_TOKENS = Object.freeze(["all", "所有人", "everyone"]);
const CONTAINER_LEAD = /^(?:[ \t]{0,3}> ?)*(?:[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?/;
const FENCE_MARK = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const VOTE_FENCE = /^(?:[ \t]{0,3}> ?)*[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*orbit-decision(?![\w-])/;
const DISPLAY_MATH_OPEN = /^[ \t]*\$\$/;
const PARA_BREAK = /\n[ \t]*\n|\n[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?(?:`{3}|~{3})/g;
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ASCII_BEFORE_CJK = /^([A-Za-z0-9_-]+)(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/u;
const ROSTER_MENTION = /(?<=^|[^\p{L}\p{N}_@/\\.+-]|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])@(?:\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}]))/gu;
const LOGIN_MENTION = /(?<=^|[^\w@/])@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)(?![\w-]|\.[\p{L}\p{N}])/gu;
const BROADCAST_MENTION = /(?<=^|[^\w@/])@(?=\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}]))/gu;
const INLINE_SPACE = /[ \t]/;
const HAS_LITERAL = /[`<[\]\\$~]|%%|https?:\/\//;
const LINE_BLOCK_HINT = /[`~$]/;
const INLINE_HIT = /[`\\$]|<!--|%%|https?:\/\/|!?\[/g;
const MASK_CACHE = new Map(), MASK_CACHE_MAX = 32;

const voteFenceLine = line => VOTE_FENCE.test(String(line ?? ""));
const ownVoteLine = text => String(text ?? "").split("\n").some((line, i) => i > 0 && voteFenceLine(line));
const nameKey = name => name.trim().normalize("NFKC").toLowerCase();
const isBroadcastToken = token => typeof token === "string" && BROADCAST_TOKENS.includes(token.normalize("NFKC").trim().replace(/^@/, "").replace(/^\{([^{}]*)\}$/, "$1").trim().toLowerCase());
const memberLogin = member => String(member?.id || member?.login || "").toLowerCase();
const memberIds = members => [...new Set(members.map(memberLogin).filter(l => LOGIN.test(l)))];
const loginList = value => [...new Set((Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [])
  .filter(v => typeof v === "string").map(v => v.replace(/^@/, "").toLowerCase()).filter(v => LOGIN.test(v) && !isBroadcastToken(v)))];
function ownerLogin(value) {
  const owners = Array.isArray(value) ? value : [value];
  if (owners.length !== 1 || typeof owners[0] !== "string") return null;
  const id = owners[0].replace(/^@/, "").toLowerCase();
  return LOGIN.test(id) ? id : null;
}

const stripCr = line => (line.endsWith("\r") ? line.slice(0, -1) : line);
const fenceOpener = rest => { const m = FENCE_MARK.exec(rest); return m && !(m[1][0] === "`" && m[2].includes("`")) ? m[1] : null; };
const fenceCloses = (rest, fence) => { const m = FENCE_MARK.exec(rest); return Boolean(m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()); };
function oddBackslashes(text, pos) {
  let n = 0;
  while (pos - 1 - n >= 0 && text[pos - 1 - n] === "\\") n++;
  return n % 2 === 1;
}
function displayMathClose(text, from, end) {
  for (let at = text.indexOf("$$", from); at >= 0 && at < end; at = text.indexOf("$$", at + 1)) if (!oddBackslashes(text, at)) return at;
  return -1;
}

function createInlineScanner(text) {
  let pEnd = -1, failTicks = new Set(), noDMath = false, noBMath = false;
  const paraLimit = from => {
    if (from < pEnd) return pEnd;
    PARA_BREAK.lastIndex = from;
    const hit = PARA_BREAK.exec(text);
    pEnd = hit ? hit.index : text.length;
    failTicks = new Set();
    noDMath = noBMath = false;
    return pEnd;
  };
  return function nextInline(from, lineEnd) {
    const len = text.length;
    INLINE_HIT.lastIndex = from;
    for (let hit; (hit = INLINE_HIT.exec(text));) {
      const i = hit.index;
      if (i >= lineEnd) return null;
      const ch = text[i];
      if (ch === "`") {
        let k = 1;
        while (i + k < len && text[i + k] === "`") k++;
        const limit = paraLimit(i + k);
        if (!failTicks.has(k)) {
          for (let j = i + k; j < limit;) {
            const at = text.indexOf("`", j);
            if (at < 0 || at >= limit) break;
            let run = 1;
            while (at + run < limit && text[at + run] === "`") run++;
            if (run === k) return { index: i, end: at + run, openComment: false };
            j = at + run;
          }
          failTicks.add(k);
        }
        INLINE_HIT.lastIndex = i + k;
      } else if (ch === "<") {
        const close = text.indexOf("-->", i + 4);
        return { index: i, end: close < 0 ? len : close + 3, openComment: close < 0 };
      } else if (ch === "%") {
        const close = text.indexOf("%%", i + 2);
        return { index: i, end: close < 0 ? len : close + 2, openComment: close < 0 };
      } else if (ch === "h") {
        let j = i + 7;
        while (j < lineEnd && !/\s/.test(text[j])) j++;
        return { index: i, end: j, openComment: false };
      } else if (ch === "[" && text[i + 1] === "[") {
        let j = i + 2;
        while (j < lineEnd && text[j] !== "[" && text[j] !== "]") j++;
        if (j + 1 < lineEnd && text[j] === "]" && text[j + 1] === "]") return { index: i, end: j + 2, openComment: false };
        const rb = text.indexOf("]", i + 1);
        if (rb >= 0 && rb < lineEnd && text[rb + 1] === "(") {
          const rp = text.indexOf(")", rb + 2);
          if (rp >= 0 && rp < lineEnd) return { index: i, end: rp + 1, openComment: false };
        }
        INLINE_HIT.lastIndex = i + 1;
      } else if (ch === "[" || ch === "!") {
        const rb = text.indexOf("]", (ch === "!" ? i + 1 : i) + 1);
        if (rb >= 0 && rb < lineEnd && text[rb + 1] === "(") {
          const rp = text.indexOf(")", rb + 2);
          if (rp >= 0 && rp < lineEnd) return { index: i, end: rp + 1, openComment: false };
        }
        INLINE_HIT.lastIndex = i + 1;
      } else if (ch === "\\") {
        const next = text[i + 1];
        if (next === "@") return { index: i, end: i + 2, openComment: false };
        if (next === "(") {
          const close = text.indexOf("\\)", i + 2);
          if (close >= 0 && close < lineEnd) return { index: i, end: close + 2, openComment: false };
        } else if (next === "[") {
          const limit = paraLimit(i + 2);
          if (!noBMath) {
            const close = text.indexOf("\\]", i + 2);
            if (close >= 0 && close + 2 <= limit) return { index: i, end: close + 2, openComment: false };
            noBMath = true;
          }
        }
        INLINE_HIT.lastIndex = i + 1;
      } else if (ch === "$" && !oddBackslashes(text, i) && text[i - 1] !== "$") {
        if (text[i + 1] === "$") {
          if (text[i + 2] !== "$") {
            const limit = paraLimit(i + 2);
            if (!noDMath) {
              const close = displayMathClose(text, i + 2, limit);
              if (close >= 0) return { index: i, end: close + 2, openComment: false };
              noDMath = true;
            }
          }
          let k = i + 1;
          while (k < lineEnd && text[k] === "$") k++;
          INLINE_HIT.lastIndex = k;
        } else if (i + 1 < lineEnd && !/\s/.test(text[i + 1])) {
          for (let j = i + 1; j < lineEnd; j++) {
            if (text[j] === "\\") { j++; continue; }
            if (text[j] === "$") {
              if (!/\s/.test(text[j - 1]) && !oddBackslashes(text, j) && !(j + 1 < len && text[j + 1] >= "0" && text[j + 1] <= "9")) {
                return { index: i, end: j + 1, openComment: false };
              }
              break;
            }
          }
          INLINE_HIT.lastIndex = i + 1;
        } else INLINE_HIT.lastIndex = i + 1;
      } else INLINE_HIT.lastIndex = i + 1;
    }
    return null;
  };
}

function literalLayout(text) {
  const masks = [], state = { fence: null, math: false, comment: false }, nextInline = createInlineScanner(text);
  for (let start = 0; start <= text.length;) {
    let nl = text.indexOf("\n", start), end = nl < 0 ? text.length : nl, at = start;
    if (state.fence) {
      const line = stripCr(text.slice(start, end));
      masks.push([start, end]);
      if (fenceCloses(line.slice(CONTAINER_LEAD.exec(line)[0].length), state.fence)) state.fence = null;
      at = end;
    } else if (state.math) {
      const close = displayMathClose(text, start, end);
      masks.push([start, close < 0 ? end : close + 2]);
      if (close >= 0) state.math = false;
      at = close < 0 ? end : close + 2;
    } else {
      const line = stripCr(text.slice(start, end));
      if (LINE_BLOCK_HINT.test(line)) {
        const lead = CONTAINER_LEAD.exec(line)[0].length, rest = line.slice(lead);
        const fence = fenceOpener(rest);
        if (fence) { state.fence = fence; masks.push([start, end]); at = end; }
        else if (DISPLAY_MATH_OPEN.test(rest)) {
          const close = displayMathClose(text, text.indexOf("$$", start + lead) + 2, end);
          masks.push([start, close < 0 ? end : close + 2]);
          if (close < 0) state.math = true;
          at = close < 0 ? end : close + 2;
        }
      }
    }
    while (at < end) {
      const found = nextInline(at, end);
      if (!found) break;
      masks.push([found.index, found.end]);
      if (found.openComment) state.comment = true;
      at = found.end;
      if (at > end) { nl = text.indexOf("\n", at); end = nl < 0 ? text.length : nl; }
    }
    if (nl < 0) break;
    start = nl + 1;
  }
  return { masks, state };
}

function maskLiterals(text) {
  const source = String(text ?? "");
  if (!source || !HAS_LITERAL.test(source)) return source;
  const cacheable = source.length <= 65536;
  if (cacheable) {
    const hit = MASK_CACHE.get(source);
    if (hit !== undefined) { MASK_CACHE.delete(source); MASK_CACHE.set(source, hit); return hit; }
  }
  const { masks } = literalLayout(source);
  let out = source;
  if (masks.length) {
    const parts = [];
    let last = 0;
    for (const [from, to] of masks) { parts.push(source.slice(last, from), source.slice(from, to).replace(/[^\r\n]/g, " ")); last = to; }
    parts.push(source.slice(last));
    out = parts.join("");
  }
  if (cacheable) {
    if (MASK_CACHE.size >= MASK_CACHE_MAX) MASK_CACHE.delete(MASK_CACHE.keys().next().value);
    MASK_CACHE.set(source, out);
  }
  return out;
}

function literalContextAtEnd(text) {
  const { state } = literalLayout(String(text ?? ""));
  return { fence: state.fence || (state.math ? "$$" : null), comment: state.comment };
}

const rostersByList = new WeakMap();
function buildRoster(members) {
  const names = new Map(), cjkLengths = new Set();
  const add = (name, id) => {
    if (typeof name !== "string" || !name.trim()) return;
    const key = nameKey(name);
    let set = names.get(key);
    if (!set) names.set(key, (set = new Set()));
    set.add(id);
    if (CJK_CHAR.test(key)) cjkLengths.add(key.length);
  };
  for (const m of members) {
    const id = memberLogin(m);
    if (!LOGIN.test(id)) continue;
    for (const name of [id, m.label, m.alias, ...(Array.isArray(m.aliases) ? m.aliases : [])]) add(name, id);
  }
  return Object.freeze({ size: members.length, names, cjkLengths: [...cjkLengths].sort((a, b) => b - a), everyone: Object.freeze(memberIds(members)) });
}

function rosterFields(members) {
  const f = [];
  for (const m of members) {
    f.push(m);
    if (!m || typeof m !== "object") continue;
    const a = Array.isArray(m.aliases) ? m.aliases : null;
    f.push(m.id, m.login, m.label, m.alias, a);
    if (a) f.push(a.length, ...a);
  }
  return f;
}
function rosterMatches(list, fields) {
  let idx = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (fields[idx++] !== m) return false;
    if (!m || typeof m !== "object") continue;
    const a = Array.isArray(m.aliases) ? m.aliases : null;
    if (fields[idx++] !== m.id || fields[idx++] !== m.login || fields[idx++] !== m.label || fields[idx++] !== m.alias || fields[idx++] !== a) return false;
    if (a) {
      if (fields[idx++] !== a.length) return false;
      for (let j = 0; j < a.length; j++) if (fields[idx++] !== a[j]) return false;
    }
  }
  return idx === fields.length;
}
function rosterIndex(members = []) {
  if (members && !Array.isArray(members) && members.names instanceof Map && Array.isArray(members.everyone)) return members;
  const list = Array.isArray(members) ? members : [], cached = rostersByList.get(list);
  if (cached && (cached.frozen || rosterMatches(list, cached.fields))) return cached.roster;
  const fields = rosterFields(list), roster = buildRoster(list);
  const frozen = Object.isFrozen(list) && list.every(m => !m || typeof m !== "object" || (Object.isFrozen(m) && (!Array.isArray(m.aliases) || Object.isFrozen(m.aliases))));
  rostersByList.set(list, { fields, roster, frozen });
  return roster;
}

const mentionLogin = (key, choices) => (!choices ? (LOGIN.test(key) ? key : null) : choices.size === 1 ? choices.values().next().value : null);

function resolveUnbracedPrefix(token, roster) {
  const ascii = ASCII_BEFORE_CJK.exec(token);
  if (ascii) {
    const p = ascii[1];
    if (isBroadcastToken(p)) return { login: "", all: true, len: p.length };
    const k = nameKey(p), id = mentionLogin(k, roster.names.get(k));
    if (id) return { login: id, all: false, len: p.length };
  }
  if (CJK_CHAR.test(token)) {
    if (token.startsWith("所有人")) return { login: "", all: true, len: 3 };
    for (const len of roster.cjkLengths || []) {
      if (len >= token.length) continue;
      const k = nameKey(token.slice(0, len)), id = mentionLogin(k, roster.names.get(k));
      if (id) return { login: id, all: false, len };
    }
  }
  return null;
}

function spansOfMasked(masked, roster) {
  if (!masked || !masked.includes("@")) return [];
  const result = [];
  if (roster.size > 0) {
    ROSTER_MENTION.lastIndex = 0;
    for (let m; (m = ROSTER_MENTION.exec(masked));) {
      const braced = m[1] !== undefined, token = braced ? m[1] : m[2], from = m.index, to = from + m[0].length;
      if (isBroadcastToken(token)) { result.push({ login: "", all: true, from, to }); continue; }
      const key = nameKey(token), id = mentionLogin(key, roster.names.get(key));
      if (id) { result.push({ login: id, from, to }); continue; }
      if (!braced) {
        const sub = resolveUnbracedPrefix(token, roster);
        if (sub) {
          const cut = from + 1 + sub.len;
          result.push(sub.all ? { login: "", all: true, from, to: cut } : { login: sub.login, from, to: cut });
          ROSTER_MENTION.lastIndex = cut;
        }
      }
    }
    return result;
  }
  for (const m of masked.matchAll(LOGIN_MENTION)) {
    const token = m[1], from = m.index, to = from + m[0].length;
    if (isBroadcastToken(token)) continue;
    const id = mentionLogin(nameKey(token), null);
    if (id) result.push({ login: id, from, to });
  }
  for (const m of masked.matchAll(BROADCAST_MENTION)) {
    const token = m[1] ?? m[2];
    if (!isBroadcastToken(token)) continue;
    const from = m.index;
    result.push({ login: "", all: true, from, to: from + 1 + (m[1] === undefined ? m[2].length : m[1].length + 2) });
  }
  return result.sort((a, b) => a.from - b.from);
}

function mentionTokens(text) {
  const tokens = [];
  if (typeof text !== "string" || !text.includes("@")) return tokens;
  const masked = maskLiterals(text);
  ROSTER_MENTION.lastIndex = 0;
  for (let m; (m = ROSTER_MENTION.exec(masked));) {
    let token = m[1] ?? m[2];
    if (!token) continue;
    if (m[1] === undefined) {
      const ascii = ASCII_BEFORE_CJK.exec(token);
      if (ascii && (isBroadcastToken(ascii[1]) || LOGIN.test(ascii[1].toLowerCase()))) {
        token = ascii[1];
        ROSTER_MENTION.lastIndex = m.index + 1 + token.length;
      }
    }
    tokens.push({ token, key: nameKey(token), all: isBroadcastToken(token) });
  }
  return tokens;
}

const mentionSpans = (text, members = []) => (typeof text === "string" && text.includes("@") ? spansOfMasked(maskLiterals(text), rosterIndex(members)) : []);
const loginsOfSpans = (spans, roster) => [...new Set(spans.flatMap(s => (s.all ? roster.everyone : [s.login])))];
function ownPeopleOfSpans(spans) {
  const logins = [];
  let all = false;
  for (const s of spans) { if (s.all) all = true; else if (!logins.includes(s.login)) logins.push(s.login); }
  return { logins, all };
}
const mentions = (text, members = []) => (typeof text === "string" && text.includes("@") ? loginsOfSpans(mentionSpans(text, members), rosterIndex(members)) : []);
const ownPeople = (text, members = []) => ownPeopleOfSpans(mentionSpans(text, members));
const assignmentLogin = token => { const id = token.normalize("NFKC").toLowerCase(); return LOGIN.test(id) ? id : null; };
const entriesOf = v => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/,\s*/) : []);

function resolveAssignments(value, members = []) {
  if (!members.length) return loginList(value);
  const roster = rosterIndex(members);
  return [...new Set(entriesOf(value).flatMap(item => {
    if (typeof item !== "string") return [];
    if (item.startsWith("@")) return mentions(item, members);
    if (isBroadcastToken(item)) return roster.everyone;
    const choices = roster.names.get(nameKey(item));
    if (choices) return choices.size === 1 ? [...choices] : [];
    return item.split(/\s+/).flatMap(tok => (isBroadcastToken(tok) ? roster.everyone : (assignmentLogin(tok) ? [assignmentLogin(tok)] : [])));
  }))];
}

function ownAssignments(value, members = []) {
  const roster = rosterIndex(members), logins = [];
  let all = false;
  for (const item of entriesOf(value)) {
    if (typeof item !== "string") continue;
    if (item.startsWith("@")) { const own = ownPeople(item, members); all ||= own.all; logins.push(...own.logins); continue; }
    if (isBroadcastToken(item)) { all = true; continue; }
    const tokens = item.trim().split(/\s+/);
    if (!roster.names.has(nameKey(item)) && tokens.some(isBroadcastToken)) {
      all = true;
      logins.push(...resolveAssignments(tokens.filter(t => !isBroadcastToken(t)), members));
    } else logins.push(...resolveAssignments([item], members));
  }
  return { logins: [...new Set(logins)], all };
}

function removedSpan(text, from, to) {
  let runStart = from;
  while (runStart > 0 && INLINE_SPACE.test(text[runStart - 1])) runStart--;
  if (runStart > 0 && text[runStart - 1] !== "\n") return [runStart < from ? runStart : from, to];
  let runEnd = to;
  while (runEnd < text.length && INLINE_SPACE.test(text[runEnd])) runEnd++;
  return [from, runEnd];
}

function replaceMentions(text, members, roster = []) {
  let result = text;
  if (typeof text === "string" && text.includes("@")) {
    for (const span of mentionSpans(text, roster).reverse()) {
      const [from, to] = removedSpan(result, span.from, span.to);
      result = result.slice(0, from) + result.slice(to);
    }
  }
  const suffix = /\s+\^[A-Za-z0-9-]+\s*$/.exec(result)?.[0] || "";
  if (suffix) result = result.slice(0, -suffix.length);
  return `${result.trimEnd()}${members.length ? ` ${members.map(id => `@${id}`).join(" ")}` : ""}${suffix}`;
}

module.exports = {
  voteFenceLine, ownVoteLine, BROADCAST_TOKENS, isBroadcastToken, loginList, ownerLogin, maskLiterals, literalContextAtEnd,
  rosterIndex, spansOfMasked, loginsOfSpans, ownPeopleOfSpans, mentions, mentionSpans, mentionTokens,
  mentionNameKey: nameKey, ownAssignments, resolveAssignments, replaceMentions,
};
