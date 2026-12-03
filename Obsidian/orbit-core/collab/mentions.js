"use strict";

const { LOGIN_RE: LOGIN } = require("../runtime/login");
const BROADCAST_TOKENS = Object.freeze(["all", "所有人", "everyone"]);

const CONTAINER_LEAD = /^(?:[ \t]{0,3}> ?)*(?:[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?/;
const FENCE_MARK = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const VOTE_FENCE = /^(?:[ \t]{0,3}> ?)*[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*orbit-decision(?![\w-])/;
const voteFenceLine = line => VOTE_FENCE.test(String(line ?? ""));
const ownVoteLine = text => String(text ?? "").split("\n").some((line, index) => index > 0 && voteFenceLine(line));
const DISPLAY_MATH_OPEN = /^[ \t]*\$\$/;
const PARAGRAPH_CHAR = "(?:(?!\\n[ \\t]*\\n|\\n[ \\t>]*(?:(?:[-*+]|\\d+[.)])[ \\t]+(?:\\[[^\\]]\\][ \\t]+)?)?(?:`{3}|~{3}))[\\s\\S])";
const INLINE_LITERAL = new RegExp([
  `(?<!\`)(\`+)(?!\`)${PARAGRAPH_CHAR}*?(?<!\`)\\1(?!\`)`,
  "<!--[\\s\\S]*?(?:-->|$)",
  "%%[\\s\\S]*?(?:%%|$)",
  "https?:\\/\\/\\S+",
  "\\[\\[[^\\[\\]\\n]*\\]\\]",
  "!?\\[[^\\]]*\\]\\([^)\\n]*\\)",
  "\\\\\\([^\\n]*?\\\\\\)",
  `\\\\\\[${PARAGRAPH_CHAR}*?\\\\\\]`,
  `(?<![\\\\$])\\$\\$(?!\\$)${PARAGRAPH_CHAR}*?\\$\\$`,
  "(?<![\\\\$])\\$(?![\\s$])(?:\\\\.|[^$\\\\\\n])*?(?<![\\s\\\\])\\$(?!\\d)",
  "\\\\@",
].join("|"), "g");
const ROSTER_MENTION = /(^|[^\p{L}\p{N}_@/\\.+-])@(?:\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}]))/gu;
const LOGIN_MENTION = /(^|[^\w@/])@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)(?![\w-]|\.[\p{L}\p{N}])/gu;
const BROADCAST_MENTION = /(^|[^\w@/])@(?=\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}]))/gu;
const INLINE_SPACE = /[ \t]/;

function nameKey(name) {
  return name.trim().normalize("NFKC").toLowerCase();
}

function isBroadcastToken(token) {
  if (typeof token !== "string") return false;
  return BROADCAST_TOKENS.includes(
    token.normalize("NFKC").trim().replace(/^@/, "").replace(/^\{([^{}]*)\}$/, "$1").trim().toLowerCase()
  );
}

function memberLogin(member) {
  return String(member?.id || member?.login || "").toLowerCase();
}

function memberIds(members) {
  return [...new Set(members.map(memberLogin).filter(login => LOGIN.test(login)))];
}

function loginList(value) {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return [...new Set(values.filter(v => typeof v === "string").map(v => v.replace(/^@/, "").toLowerCase()).filter(v => LOGIN.test(v) && !isBroadcastToken(v)))];
}

function ownerLogin(value) {
  const owners = Array.isArray(value) ? value : [value];
  if (owners.length !== 1 || typeof owners[0] !== "string") return null;
  const login = owners[0].replace(/^@/, "").toLowerCase();
  return LOGIN.test(login) ? login : null;
}

function withoutCarriageReturn(line) {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

function fenceOpener(rest) {
  const mark = FENCE_MARK.exec(rest);
  if (!mark || (mark[1][0] === "`" && mark[2].includes("`"))) return null;
  return mark[1];
}

function fenceCloses(rest, fence) {
  const mark = FENCE_MARK.exec(rest);
  return Boolean(mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim());
}

function displayMathClose(text, from, end) {
  for (let at = text.indexOf("$$", from); at >= 0 && at < end; at = text.indexOf("$$", at + 1)) {
    if (text[at - 1] !== "\\") return at;
  }
  return -1;
}

function leftOpen(literal) {
  if (literal.startsWith("<!--")) return !(literal.length >= 7 && literal.endsWith("-->"));
  if (literal.startsWith("%%")) return !(literal.length >= 4 && literal.endsWith("%%"));
  return false;
}

function literalLayout(text) {
  const masks = [];
  const state = { fence: null, math: false, comment: false };
  let inline = null;
  const inlineAt = from => {
    if (!inline || inline.from > from || inline.index < from) {
      INLINE_LITERAL.lastIndex = from;
      const match = INLINE_LITERAL.exec(text);
      inline = match ? { from, index: match.index, end: match.index + match[0].length, literal: match[0] } : { from, index: Infinity, end: Infinity, literal: "" };
    }
    return inline;
  };
  for (let start = 0; start <= text.length; ) {
    let newline = text.indexOf("\n", start);
    let end = newline < 0 ? text.length : newline;
    let at = start;
    if (state.fence) {
      const line = withoutCarriageReturn(text.slice(start, end));
      masks.push([start, end]);
      if (fenceCloses(line.slice(CONTAINER_LEAD.exec(line)[0].length), state.fence)) state.fence = null;
      at = end;
    } else if (state.math) {
      const close = displayMathClose(text, start, end);
      masks.push([start, close < 0 ? end : close + 2]);
      if (close >= 0) state.math = false;
      at = close < 0 ? end : close + 2;
    } else {
      const line = withoutCarriageReturn(text.slice(start, end));
      const lead = CONTAINER_LEAD.exec(line)[0].length;
      const rest = line.slice(lead);
      const fence = fenceOpener(rest);
      if (fence) {
        state.fence = fence;
        masks.push([start, end]);
        at = end;
      } else if (DISPLAY_MATH_OPEN.test(rest)) {
        const close = displayMathClose(text, text.indexOf("$$", start + lead) + 2, end);
        masks.push([start, close < 0 ? end : close + 2]);
        if (close < 0) state.math = true;
        at = close < 0 ? end : close + 2;
      }
    }
    while (at < end) {
      const found = inlineAt(at);
      if (found.index >= end) break;
      masks.push([found.index, found.end]);
      if (found.end >= text.length && leftOpen(found.literal)) state.comment = true;
      at = found.end;
      if (at > end) {
        newline = text.indexOf("\n", at);
        end = newline < 0 ? text.length : newline;
      }
    }
    if (newline < 0) break;
    start = newline + 1;
  }
  return { masks, state };
}

function blankOut(text) {
  return text.replace(/[^\r\n]/g, " ");
}

function maskLiterals(text) {
  const source = String(text ?? "");
  const { masks } = literalLayout(source);
  if (!masks.length) return source;
  const parts = [];
  let last = 0;
  for (const [from, to] of masks) {
    parts.push(source.slice(last, from), blankOut(source.slice(from, to)));
    last = to;
  }
  parts.push(source.slice(last));
  return parts.join("");
}

function literalContextAtEnd(text) {
  const { state } = literalLayout(String(text ?? ""));
  return { fence: state.fence || (state.math ? "$$" : null), comment: state.comment };
}

function buildRoster(members) {
  const names = new Map();
  const add = (name, login) => {
    if (typeof name !== "string" || !name.trim()) return;
    const key = nameKey(name);
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(login);
  };
  for (const member of members) {
    const login = memberLogin(member);
    if (!LOGIN.test(login)) continue;
    for (const name of [login, member.label, member.alias, ...(Array.isArray(member.aliases) ? member.aliases : [])]) add(name, login);
  }
  return Object.freeze({ size: members.length, names, everyone: Object.freeze(memberIds(members)) });
}

const rostersByList = new WeakMap();

function rosterFields(members) {
  const fields = [];
  for (const member of members) {
    fields.push(member);
    if (member === null || typeof member !== "object") continue;
    const aliases = Array.isArray(member.aliases) ? member.aliases : null;
    fields.push(member.id, member.login, member.label, member.alias, aliases);
    if (aliases) fields.push(aliases.length, ...aliases);
  }
  return fields;
}

function rosterFieldsMatch(members, fields) {
  let at = 0;
  for (const member of members) {
    if (fields[at++] !== member) return false;
    if (member === null || typeof member !== "object") continue;
    if (fields[at++] !== member.id || fields[at++] !== member.login || fields[at++] !== member.label || fields[at++] !== member.alias) return false;
    const aliases = Array.isArray(member.aliases) ? member.aliases : null;
    if (fields[at++] !== aliases) return false;
    if (!aliases) continue;
    if (fields[at++] !== aliases.length) return false;
    for (const alias of aliases) if (fields[at++] !== alias) return false;
  }
  return at === fields.length;
}

function rosterIndex(members = []) {
  const list = Array.isArray(members) ? members : [];
  const cached = rostersByList.get(list);
  if (cached && rosterFieldsMatch(list, cached.fields)) return cached.roster;
  const roster = buildRoster(list);
  rostersByList.set(list, { fields: rosterFields(list), roster });
  return roster;
}

function mentionLogin(key, choices) {
  if (!choices) return LOGIN.test(key) ? key : null;
  if (choices.size !== 1) return null;
  for (const login of choices) return login;
  return null;
}

function spansOfMasked(masked, roster) {
  const result = [];
  const withRoster = roster.size > 0;
  for (const match of masked.matchAll(withRoster ? ROSTER_MENTION : LOGIN_MENTION)) {
    const token = withRoster ? match[2] || match[3] : match[2];
    const from = match.index + match[1].length;
    const to = match.index + match[0].length;
    if (isBroadcastToken(token)) {
      if (withRoster) result.push({ login: "", all: true, from, to });
      continue;
    }
    const key = nameKey(token);
    const login = mentionLogin(key, withRoster ? roster.names.get(key) : null);
    if (login) result.push({ login, from, to });
  }
  if (withRoster) return result;
  for (const match of masked.matchAll(BROADCAST_MENTION)) {
    if (!isBroadcastToken(match[2] ?? match[3])) continue;
    const from = match.index + match[1].length;
    result.push({ login: "", all: true, from, to: from + 1 + (match[2] === undefined ? match[3].length : match[2].length + 2) });
  }
  return result.sort((a, b) => a.from - b.from);
}

function mentionTokens(text) {
  const tokens = [];
  if (typeof text !== "string" || !text.includes("@")) return tokens;
  for (const match of maskLiterals(text).matchAll(ROSTER_MENTION)) {
    const token = match[2] ?? match[3];
    if (token) tokens.push({ token, key: nameKey(token), all: isBroadcastToken(token) });
  }
  return tokens;
}

function mentionSpans(text, members = []) {
  return spansOfMasked(maskLiterals(text), rosterIndex(members));
}

function loginsOfSpans(spans, roster) {
  return [...new Set(spans.flatMap(item => (item.all ? roster.everyone : [item.login])))];
}

function ownPeopleOfSpans(spans) {
  const logins = [];
  let all = false;
  for (const span of spans) {
    if (span.all) all = true;
    else if (!logins.includes(span.login)) logins.push(span.login);
  }
  return { logins, all };
}

function mentions(text, members = []) {
  return loginsOfSpans(mentionSpans(text, members), rosterIndex(members));
}

function ownPeople(text, members = []) {
  return ownPeopleOfSpans(mentionSpans(text, members));
}

function assignmentLogin(token) {
  const login = token.normalize("NFKC").toLowerCase();
  return LOGIN.test(login) ? login : null;
}

function resolveAssignments(value, members = []) {
  if (!members.length) return loginList(value);
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/,\s*/) : [];
  const roster = rosterIndex(members);
  return [...new Set(entries.flatMap(item => {
    if (typeof item !== "string") return [];
    if (item.startsWith("@")) return mentions(item, members);
    if (isBroadcastToken(item)) return roster.everyone;
    const choices = roster.names.get(nameKey(item));
    if (choices) return choices.size === 1 ? [...choices] : [];
    return item.split(/\s+/).flatMap(token => {
      if (isBroadcastToken(token)) return roster.everyone;
      const login = assignmentLogin(token);
      return login ? [login] : [];
    });
  }))];
}

function ownAssignments(value, members = []) {
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/,\s*/) : [];
  const roster = rosterIndex(members);
  const logins = [];
  let all = false;
  for (const item of entries) {
    if (typeof item !== "string") continue;
    if (item.startsWith("@")) {
      const own = ownPeople(item, members);
      all ||= own.all;
      logins.push(...own.logins);
      continue;
    }
    if (isBroadcastToken(item)) { all = true; continue; }
    const tokens = item.trim().split(/\s+/);
    const alias = roster.names.has(nameKey(item));
    if (!alias && tokens.some(isBroadcastToken)) {
      all = true;
      logins.push(...resolveAssignments(tokens.filter(token => !isBroadcastToken(token)), members));
    } else {
      logins.push(...resolveAssignments([item], members));
    }
  }
  return { logins: [...new Set(logins)], all };
}

function removedSpan(text, from, to) {
  let runStart = from;
  while (runStart > 0 && INLINE_SPACE.test(text[runStart - 1])) runStart--;
  const runAtLineStart = runStart === 0 || text[runStart - 1] === "\n";
  if (!runAtLineStart) return [runStart < from ? runStart : from, to];
  let runEnd = to;
  while (runEnd < text.length && INLINE_SPACE.test(text[runEnd])) runEnd++;
  return [from, runEnd];
}

function replaceMentions(text, members, roster = []) {
  let result = text;
  for (const span of mentionSpans(text, roster).reverse()) {
    const [from, to] = removedSpan(result, span.from, span.to);
    result = result.slice(0, from) + result.slice(to);
  }
  const anchor = /\s+\^[A-Za-z0-9-]+\s*$/.exec(result);
  const suffix = anchor?.[0] || "";
  if (suffix) result = result.slice(0, -suffix.length);
  return `${result.trimEnd()}${members.length ? ` ${members.map(id => `@${id}`).join(" ")}` : ""}${suffix}`;
}

module.exports = {
  voteFenceLine,
  ownVoteLine,
  BROADCAST_TOKENS,
  isBroadcastToken,
  loginList,
  ownerLogin,
  maskLiterals,
  literalContextAtEnd,
  rosterIndex,
  spansOfMasked,
  loginsOfSpans,
  ownPeopleOfSpans,
  mentions,
  mentionSpans,
  mentionTokens,
  mentionNameKey: nameKey,
  ownPeople,
  ownAssignments,
  resolveAssignments,
  replaceMentions,
};
