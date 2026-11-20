"use strict";

/**
 * Collab mention parsing, alias resolution, and assignment rewriting.
 */

const LOGIN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const BROADCAST_TOKENS = Object.freeze(["all", "所有人", "everyone"]);

function isBroadcastToken(token) {
  if (typeof token !== "string") return false;
  return BROADCAST_TOKENS.includes(
    token.normalize("NFKC").trim().replace(/^@/, "").replace(/^\{([^{}]*)\}$/, "$1").trim().toLowerCase()
  );
}

function memberIds(members) {
  return [...new Set(members.map(member => String(member.id || member.login || "").toLowerCase()).filter(login => LOGIN.test(login)))];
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

function maskLiterals(text) {
  let fence = null;
  let math = false;
  const masked = text.split(/(?<=\n)/).map(line => {
    const plain = line.replace(/^(?:\s{0,3}> ?)+/, "").replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[^\]]\]\s+)?/, "");
    const marker = /^\s*(`{3,}|~{3,})(.*)/.exec(plain);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      return line.replace(/[^\r\n]/g, " ");
    }
    if (marker) {
      fence = marker[1];
      return line.replace(/[^\r\n]/g, " ");
    }
    if (/^\s*\$\$/.test(plain)) {
      if (!/^\s*\$\$.+\$\$\s*$/.test(plain)) math = !math;
      return line.replace(/[^\r\n]/g, " ");
    }
    return math ? line.replace(/[^\r\n]/g, " ") : line;
  }).join("");
  return masked.replace(
    /(`+)[\s\S]*?\1|<!--[\s\S]*?(?:-->|$)|https?:\/\/\S+|\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|(?<!\\)\$(?!\$)(?:\\.|[^$\n])+\$|\\@/g,
    match => " ".repeat(match.length)
  );
}

function memberAliases(members) {
  const names = new Map();
  const add = (name, login) => {
    if (typeof name !== "string" || !name.trim()) return;
    const key = name.trim().normalize("NFKC").toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(login);
  };
  for (const member of members) {
    const login = String(member.id || member.login || "").toLowerCase();
    if (!LOGIN.test(login)) continue;
    for (const name of [login, member.label, member.alias, ...(Array.isArray(member.aliases) ? member.aliases : [])]) {
      add(name, login);
    }
  }
  return names;
}

function mentionSpans(text, members = []) {
  const masked = maskLiterals(text);
  const names = memberAliases(members);
  const result = [];
  const re = members.length
    ? /(^|[^\p{L}\p{N}_@/\\.+-])@(?:\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_/-]|\.[\p{L}\p{N}]))/gu
    : /(^|[^\w@/])@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)(?![\w-]|\.[\p{L}\p{N}])/gu;
  for (const match of masked.matchAll(re)) {
    const token = members.length ? match[2] || match[3] : match[2];
    const key = token.normalize("NFKC").toLowerCase();
    const choices = names.get(key);
    const from = match.index + match[1].length;
    const to = match.index + match[0].length;
    if (isBroadcastToken(token)) {
      if (members.length) result.push({ login: "", all: true, from, to });
      continue;
    }
    const login = members.length
      ? choices ? (choices.size === 1 ? [...choices][0] : null) : LOGIN.test(key) ? key : null
      : LOGIN.test(key) ? key : null;
    if (login) result.push({ login, from, to });
  }
  if (members.length) return result;
  for (const match of masked.matchAll(/(^|[^\w@/])@(?=\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}]))/gu)) {
    if (!isBroadcastToken(match[2] ?? match[3])) continue;
    const from = match.index + match[1].length;
    result.push({ login: "", all: true, from, to: from + 1 + (match[2] === undefined ? match[3].length : match[2].length + 2) });
  }
  return result.sort((a, b) => a.from - b.from);
}

function mentions(text, members = []) {
  return [...new Set(mentionSpans(text, members).flatMap(item => (item.all ? memberIds(members) : [item.login])))];
}

function ownPeople(text, members = []) {
  const logins = [];
  let all = false;
  for (const span of mentionSpans(text, members)) {
    if (span.all) all = true;
    else if (!logins.includes(span.login)) logins.push(span.login);
  }
  return { logins, all };
}

function ownAssignments(value, members = []) {
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/,\s*/) : [];
  const names = memberAliases(members);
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
    const alias = names.has(item.trim().normalize("NFKC").toLowerCase());
    if (!alias && tokens.some(isBroadcastToken)) {
      all = true;
      logins.push(...resolveAssignments(tokens.filter(token => !isBroadcastToken(token)), members));
    } else {
      logins.push(...resolveAssignments([item], members));
    }
  }
  return { logins: [...new Set(logins)], all };
}

function resolveAssignments(value, members = []) {
  if (!members.length) return loginList(value);
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/,\s*/) : [];
  const names = memberAliases(members);
  const everyone = memberIds(members);
  return [...new Set(entries.flatMap(item => {
    if (typeof item !== "string") return [];
    if (item.startsWith("@")) return mentions(item, members);
    if (isBroadcastToken(item)) return everyone;
    const key = item.trim().normalize("NFKC").toLowerCase();
    if (names.has(key)) return names.get(key).size === 1 ? [...names.get(key)] : [];
    return item.split(/\s+/).flatMap(login => (isBroadcastToken(login) ? everyone : LOGIN.test(login) ? [login] : []));
  }))];
}

function replaceMentions(text, members, roster = []) {
  let result = text;
  for (const span of mentionSpans(text, roster).reverse()) {
    result = result.slice(0, span.from) + result.slice(span.to);
  }
  const anchor = /\s+\^[A-Za-z0-9-]+\s*$/.exec(result);
  const suffix = anchor?.[0] || "";
  if (suffix) result = result.slice(0, -suffix.length);
  return `${result.trimEnd()}${members.length ? ` ${members.map(id => `@${id}`).join(" ")}` : ""}${suffix}`;
}

module.exports = {
  LOGIN,
  BROADCAST_TOKENS,
  isBroadcastToken,
  loginList,
  ownerLogin,
  maskLiterals,
  mentions,
  mentionSpans,
  ownPeople,
  ownAssignments,
  resolveAssignments,
  replaceMentions,
};
