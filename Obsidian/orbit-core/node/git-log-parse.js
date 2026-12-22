"use strict";

const { loginFromEmail } = require("../runtime/login");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const RAW_RE = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/;

const MARK = "ORBIT//COMMIT";
const FMT_BASE = `--format=%x00${MARK}%x00%H%x00%aE%x00%at`;

const statusOf = ch => (ch === "C" ? "A" : "ADMRT".includes(ch) ? ch : "");
const zero = sha => (/^0+$/.test(sha) ? "" : sha);

const unexpected = cmd => new Error(`Unexpected git ${cmd} output.`);
const makeCommit = (sha, email = "", time = "") => {
  if (!SHA.test(sha || "")) throw unexpected("log");
  return { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0 };
};

function parseRawEntry(m, first, second, full = false) {
  const two = "RC".includes(m[5]);
  if (!first || second === undefined || (two && !second)) throw unexpected(full ? "diff" : "log");
  if (full) {
    const status = statusOf(m[5]), copy = m[5] === "C";
    return status ? { status, path: two ? second : first, oldPath: status === "A" ? "" : first, oldMode: copy ? "000000" : m[1], newMode: m[2], oldBlob: copy ? "" : zero(m[3]), newBlob: zero(m[4]) } : null;
  }
  const letter = m[5] === "C" ? "A" : m[5];
  return "ADR".includes(letter) ? { status: letter, path: two ? second : first, oldPath: letter === "A" ? "" : first, oldBlob: letter === "A" ? "" : zero(m[3]), newBlob: letter === "D" ? "" : zero(m[4]) } : null;
}

function parseMarkLog(text, extraCount, onHead, onToken) {
  const tokens = text.split("\0"), out = [];
  let cur = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^\n+/, "");
    if (!tok) continue;
    if (tok === MARK) {
      const fields = tokens.slice(i + 1, i + 4 + extraCount);
      i += 3 + extraCount;
      cur = onHead(fields);
      out.push(cur);
      continue;
    }
    i = onToken(tok, tokens, i, cur);
  }
  return out;
}

function parseLog(text, details = false) {
  return parseMarkLog(text, details ? 2 : 0, ([sha, email, time, parents = "", message = ""]) => ({
    ...makeCommit(sha, email, time), paths: [],
    ...(details ? { parents: parents.split(" ").filter(p => SHA.test(p)), message: String(message).slice(0, 65536) } : {}),
  }), (tok, tokens, i, cur) => {
    const m = /^([ACDMRTUXB])\d*$/.exec(tok), two = m && "RC".includes(m[1]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!m || !cur || !first || second === undefined || (two && !second)) throw unexpected("log");
    const status = statusOf(m[1]);
    if (status) cur.paths.push({ status, path: two ? second : first, oldPath: status === "A" ? "" : first });
    return i;
  });
}

function parseFileLog(text) {
  return parseMarkLog(text, 2, ([sha, email, time, subject = "", body = ""]) => ({
    ...makeCommit(sha, email, time), subject: subject.trim(), assisted: /^Assisted-by:/mi.test(body), path: "", oldPath: "",
  }), (tok, tokens, i, cur) => {
    const m = /^([ACDMRT])\d*$/.exec(tok);
    if (!m || !cur) return i;
    const two = "RC".includes(m[1]), first = tokens[++i] || "", second = two ? tokens[++i] || "" : "";
    if (!cur.path) { cur.path = two ? second : first; cur.oldPath = two ? first : ""; }
    return i;
  });
}

function parseNumstat(text) {
  const tokens = text.split("\0"), counts = new Map();
  let sha = "";
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^\n+/, "");
    if (tok === MARK) { sha = tokens[++i] || ""; continue; }
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(tok);
    if (!m || !SHA.test(sha)) continue;
    if (!m[3]) i += 2;
    if (!counts.has(sha)) counts.set(sha, { added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
  }
  return counts;
}

function parseRaw(text) {
  const tokens = text.split("\0"), out = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^\n+/, "");
    if (!tok) continue;
    const m = RAW_RE.exec(tok);
    if (!m) throw unexpected("diff");
    const two = "RC".includes(m[5]), first = tokens[++i], second = two ? tokens[++i] : "";
    const entry = parseRawEntry(m, first, second, true);
    if (entry) out.push(entry);
  }
  return out;
}

function parseRawLog(text) {
  return parseMarkLog(text, 0, ([sha, email, time]) => ({ ...makeCommit(sha, email, time), changes: [] }), (tok, tokens, i, cur) => {
    const m = RAW_RE.exec(tok);
    if (!m || !cur) throw unexpected("log");
    const two = "RC".includes(m[5]), first = tokens[++i], second = two ? tokens[++i] : "";
    const entry = parseRawEntry(m, first, second, false);
    if (entry) cur.changes.push(entry);
    return i;
  });
}

function windowArgs(since, until) {
  const args = [];
  if (Number.isSafeInteger(since) && since > 0) args.push(`--since=${Math.floor(since / 1000)}`);
  if (Number.isSafeInteger(until) && until > 0) args.push(`--until=${Math.ceil(until / 1000)}`);
  return args;
}

function unquote(text) {
  if (!text.startsWith("\"")) return text;
  const bytes = [], simple = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
  for (let i = 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\"") break;
    if (ch !== "\\") {
      const cp = text.codePointAt(i);
      for (const b of Buffer.from(String.fromCodePoint(cp), "utf8")) bytes.push(b);
      if (cp > 0xffff) i++;
      continue;
    }
    const next = text[++i];
    if (/[0-7]/.test(next || "")) { const d = /^[0-7]{1,3}/.exec(text.slice(i))[0]; bytes.push(parseInt(d, 8) & 255); i += d.length - 1; }
    else if (next !== undefined) bytes.push(Object.hasOwn(simple, next) ? simple[next] : next.charCodeAt(0) & 255);
  }
  return Buffer.from(bytes).toString("utf8");
}

function headerPath(rest, prefix) {
  const v = unquote(rest.replace(/\t$/, ""));
  return v === "/dev/null" ? null : v.startsWith(prefix) ? v.slice(prefix.length) : v;
}

function diffGitPath(rest) {
  if (rest.startsWith("\"")) { const m = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*"|\S.*)$/.exec(rest); return m ? headerPath(m[2], "b/") || "" : ""; }
  const size = (rest.length - 5) / 2;
  if (!Number.isInteger(size) || size < 1 || !rest.startsWith("a/")) return "";
  const first = rest.slice(2, 2 + size);
  return rest.slice(2 + size, 5 + size) === " b/" && first === rest.slice(5 + size) ? first : "";
}

function createCatFileParser({ onHeader, onBody, maxHeader = 65536 }) {
  let pending = null, body = null;
  return {
    hasBody: () => Boolean(body),
    push(chunk) {
      const data = pending ? Buffer.concat([pending, chunk]) : chunk;
      pending = null;
      let at = 0;
      while (at < data.length) {
        if (body) {
          const n = Math.min(body.remaining, data.length - at);
          const wanted = body.cap !== null && body.size > body.cap ? Math.max(0, Math.min(n, body.cap - body.kept)) : n;
          if (body.keep && wanted) { body.parts.push(data.subarray(at, at + wanted)); body.kept += wanted; }
          body.remaining -= n; at += n;
          if (!body.remaining) { const done = body; body = null; onBody(done); }
          continue;
        }
        const nl = data.indexOf(10, at);
        if (nl < 0) {
          pending = data.subarray(at);
          if (pending.length > maxHeader) throw unexpected("cat-file");
          return;
        }
        const header = data.toString("utf8", at, nl);
        at = nl + 1;
        body = onHeader(header) || null;
      }
    },
  };
}

module.exports = {
  FMT_BASE, MARK, RAW_RE, SHA, makeCommit, unexpected, zero,
  parseFileLog, parseLog, parseMarkLog, parseNumstat, parseRaw, parseRawEntry, parseRawLog,
  windowArgs, unquote, headerPath, diffGitPath, createCatFileParser,
};
