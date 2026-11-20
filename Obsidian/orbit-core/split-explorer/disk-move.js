'use strict';

const { TFolder } = require('obsidian');
const { parseFenceOpen, isFenceClose, isMathFenceLine } = require('../markdown/fences');
const { safeVaultPath } = require('./settings-core');
const { parentOf } = require('./hidden');

// Whether `path` is `folder` or inside it; every path is inside the vault root ('').
function inside(path, folder) {
  if (folder === '') return true;
  const p = String(path), f = String(folder);
  if (p === f) return true;
  if (p.length > f.length && p.charCodeAt(f.length) === 47 && p.startsWith(f)) return true;
  const lower = p.toLowerCase(), base = f.toLowerCase();
  return lower === base || lower.startsWith(`${base}/`);
}

function joinPath(folder, name) {
  return folder ? `${folder}/${name}` : name;
}

// Where an item at `path` after the steps comes from before them: { path }, { created } for a folder the
// steps made, or { gone } when the steps moved or removed what was there and nothing took its place.
function traceOps(ops, path) {
  let current = path;
  for (let index = ops.length - 1; index >= 0; index--) {
    const op = ops[index];
    if (op.kind === 'path') {
      if (inside(current, op.to)) current = op.from + current.slice(op.to.length);
      else if (inside(current, op.from)) return { gone: true };
    } else if (op.kind === 'mkdir') {
      if (current.toLowerCase() === op.path.toLowerCase()) return { created: true };
      if (inside(current, op.path)) return { gone: true };
    } else if (op.kind === 'rmdir' && inside(current, op.path)) return { gone: true };
  }
  return { path: current };
}

function kindAfter(ops, path, kind) {
  if (path === '') return 'folder';
  const traced = traceOps(ops, path);
  if (traced.gone) return null;
  if (traced.created) return 'folder';
  return kind(traced.path) ?? null;
}

function checkOp(ops, op, kind) {
  const at = (path) => kindAfter(ops, path, kind);
  if (op.kind === 'path') {
    if (!safeVaultPath(op.from) || !safeVaultPath(op.to)) return 'unsafe';
    if (at(op.from) !== (op.folder ? 'folder' : 'file')) return 'missing';
    if (op.folder && inside(op.to, op.from)) return 'inside';
    if (at(op.to) !== null) return 'exists';
    return at(parentOf(op.to)) === 'folder' ? null : 'missing';
  }
  if (op.kind === 'mkdir') {
    if (!safeVaultPath(op.path)) return 'unsafe';
    const there = at(op.path);
    if (there === 'folder') return 'present';
    if (there) return 'exists';
    return at(parentOf(op.path)) === 'folder' ? null : 'missing';
  }
  if (op.kind === 'rmdir') return safeVaultPath(op.path) && at(op.path) === 'folder' ? null : 'missing';
  return 'unsafe';
}

function invalidOp(ops, kind) {
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    const reason = checkOp(ops.slice(0, index), op, kind);
    if (reason && reason !== 'present' && !(op.kind === 'rmdir' && reason === 'missing')) return { op, reason };
  }
  return null;
}

function outermost(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return !items.some((other) => other.folder && other.path.toLowerCase() !== key && inside(item.path, other.path));
  });
}

function outermostItems(items) {
  const unique = [...new Set(items)];
  return unique.filter((item) => !unique.some((other) => other !== item && other instanceof TFolder && inside(item.path, other.path)));
}

function planDrop(items, target, { archive = null, kind, children = () => [], date = '', label = 'archived', realPath = () => null } = {}) {
  const ops = [], skipped = [], placed = [];
  const at = (path) => kindAfter(ops, path, kind);
  const spell = (path) => {
    let out = '';
    for (const name of path.split('/')) {
      const candidate = joinPath(out, name), lower = candidate.toLowerCase();
      const made = ops.find((op) => op.kind === 'mkdir' && op.path.toLowerCase() === lower)?.path;
      const real = at(candidate) ? realPath(candidate) : null;
      out = made ?? (real && real.toLowerCase() === lower ? joinPath(out, real.slice(real.length - name.length)) : candidate);
    }
    return out;
  };
  const push = (op) => {
    const reason = checkOp(ops, op, kind);
    if (!reason) ops.push(op);
    return reason === 'present' ? null : reason;
  };
  const ensureFolder = (path) => {
    if (at(path) === 'folder') return true;
    if (at(path) || !ensureFolder(parentOf(path))) return false;
    return push({ kind: 'mkdir', path }) === null;
  };
  const available = (path, folder, suffix) => {
    const parent = parentOf(path), name = parent ? path.slice(parent.length + 1) : path;
    const dot = folder ? -1 : name.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 1; n < 1000; n++) {
      const candidate = joinPath(parent, `${base}${suffix(n)}${ext}`);
      if (at(candidate) === null) return candidate;
    }
    return null;
  };
  const move = (item, to) => {
    const reason = to === null ? 'exists' : !ensureFolder(parentOf(to)) ? 'missing'
      : push({ kind: 'path', from: item.path, to, folder: item.folder });
    if (reason) skipped.push({ path: item.path, reason });
    else placed.push({ path: item.path, to, folder: item.folder });
  };
  const toArchive = (item) => {
    if (inside(archive, item.path)) { skipped.push({ path: item.path, reason: 'inside' }); return; }
    const to = spell(`${archive}/${item.path}`);
    const there = at(to);
    if (item.folder && there === 'folder') {
      for (const child of children(item.path)) toArchive(child);
      ops.push({ kind: 'rmdir', path: item.path, into: to });
      return;
    }
    move(item, there ? available(to, item.folder, (n) => ` (${label} ${date})${n > 1 ? ` ${n}` : ''}`) : to);
  };
  const toFolder = (item) => {
    if (item.folder && target.toLowerCase() === item.path.toLowerCase()) {
      placed.push({ path: item.path, to: item.path, folder: true });
      return;
    }
    if (item.folder && inside(target, item.path)) { skipped.push({ path: item.path, reason: 'inside' }); return; }
    if (parentOf(item.path).toLowerCase() === target.toLowerCase()) {
      placed.push({ path: item.path, to: item.path, folder: item.folder });
      return;
    }
    const to = joinPath(target, item.name);
    if (at(to) === null) move(item, to);
    else if (item.folder) skipped.push({ path: item.path, reason: 'exists' });
    else move(item, available(to, false, (n) => ` ${n}`));
  };
  for (const item of outermost(items)) {
    if (archive && !inside(item.path, archive)) toArchive(item);
    else toFolder(item);
  }
  return { ops, skipped, placed };
}

function movesOf(entries) {
  const moves = [];
  for (const entry of entries) {
    if (entry.type === 'rename') moves.unshift(entry);
    else if (Array.isArray(entry.changes)) moves.unshift(...entry.changes.filter((change) => change?.kind === 'path'));
  }
  return moves;
}

function resolveLink(dir, href) {
  const parts = dir ? dir.split('/') : [];
  for (const name of href.split('/')) {
    if (name === '..') { if (!parts.length) return null; parts.pop(); }
    else if (name && name !== '.') parts.push(name);
  }
  return parts.length ? parts.join('/') : null;
}

function relativeLink(dir, path) {
  const from = dir ? dir.split('/') : [], to = path.split('/');
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...Array(from.length - same).fill('..'), ...to.slice(same)].join('/');
}

// CommonMark inline code span closer: finds exact run of `tickCount` backticks starting at or after `from`.
function findClosingBackticks(str, from, tickCount) {
  let i = from;
  while (i < str.length) {
    if (str[i] === '`') {
      let run = 0;
      while (i + run < str.length && str[i + run] === '`') run++;
      if (run === tickCount) return i;
      i += run;
      continue;
    }
    i++;
  }
  return -1;
}

// Parses balanced `[...]` starting at `openBracket`, skipping escaped chars and inline code spans.
function findClosingBracket(str, openBracket) {
  let depth = 0;
  let i = openBracket;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '`') {
      let ticks = 0;
      while (i + ticks < str.length && str[i + ticks] === '`') ticks++;
      const close = findClosingBackticks(str, i + ticks, ticks);
      if (close >= 0) { i = close + ticks; continue; }
      i += ticks;
      continue;
    }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

// Parses an inline destination inside `(` ... `)` at `openParen`, returning `{ destStart, destEnd }` (just the URL
// slice, excluding optional title / trailing whitespace) or null when not a valid inline link destination.
function parseInlineDestination(str, openParen) {
  let i = openParen + 1;
  while (i < str.length && (str[i] === ' ' || str[i] === '\t')) i++;
  if (i >= str.length || str[i] === ')') return null;
  if (str[i] === '<') {
    const destStart = i;
    i++;
    while (i < str.length) {
      if (str[i] === '\\') { i += 2; continue; }
      if (str[i] === '<') return null;
      if (str[i] === '>') {
        const destEnd = i + 1;
        let k = destEnd;
        while (k < str.length && (str[k] === ' ' || str[k] === '\t')) k++;
        if (k < str.length && (str[k] === ')' || str[k] === '"' || str[k] === "'" || str[k] === '(')) {
          return { destStart, destEnd };
        }
        return null;
      }
      i++;
    }
    return null;
  }
  const destStart = i;
  let parenDepth = 0;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === ' ' || ch === '\t') break;
    if (ch === '(') parenDepth++;
    else if (ch === ')') {
      if (parenDepth === 0) break;
      parenDepth--;
    }
    i++;
  }
  if (parenDepth !== 0 || i === destStart) return null;
  return { destStart, destEnd: i };
}

// Rewrites relative Markdown links in one non-code segment, honoring CommonMark multi-backtick code spans and
// balanced `[bracket]` link titles (SLICE7-04).
function rewriteProseLinks(part, fix) {
  let out = '';
  let i = 0;
  while (i < part.length) {
    const ch = part[i];
    if (ch === '\\') {
      out += part.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '`') {
      let ticks = 0;
      while (i + ticks < part.length && part[i + ticks] === '`') ticks++;
      const close = findClosingBackticks(part, i + ticks, ticks);
      if (close >= 0) {
        out += part.slice(i, close + ticks);
        i = close + ticks;
      } else {
        out += part.slice(i, i + ticks);
        i += ticks;
      }
      continue;
    }
    const isImage = ch === '!' && part[i + 1] === '[';
    if (isImage || ch === '[') {
      const open = isImage ? i + 1 : i;
      const close = findClosingBracket(part, open);
      if (close >= 0 && part[close + 1] === '(') {
        const dest = parseInlineDestination(part, close + 1);
        if (dest) {
          const inner = part.slice(open + 1, close);
          // Re-scan inside label only when it contains nested image syntax `![...](...)`.
          const fixedInner = inner.includes('![') ? rewriteProseLinks(inner, fix) : inner;
          const fixedRaw = fix(part.slice(dest.destStart, dest.destEnd));
          out += `${isImage ? '!' : ''}[${fixedInner}${part.slice(close, dest.destStart)}${fixedRaw}`;
          i = dest.destEnd;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function stripBlockquotePrefix(line) {
  const m = /^(?: {0,3}> ?)+/.exec(line);
  if (!m) return { depth: 0, text: line };
  const depth = (m[0].match(/>/g) ?? []).length;
  return { depth, text: line.slice(m[0].length) };
}

// Rewrites moved note's strictly-relative links when prose changes folder (`SLICE7-04`). Uses orbit-core's
// CommonMark `parseFenceOpen`, `isFenceClose`, `isMathFenceLine` plus multi-backtick inline code & balanced labels.
function relinkMoved(text, from, to, { exists, moved = (path) => path }) {
  const oldDir = parentOf(from), newDir = parentOf(to);
  if (oldDir === newDir || typeof text !== 'string') return text;
  const fix = (raw) => {
    const angle = raw.startsWith('<') && raw.endsWith('>');
    const href = angle ? raw.slice(1, -1) : raw;
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('/')) return raw;
    const hash = href.indexOf('#');
    const part = hash < 0 ? href : href.slice(0, hash), subpath = hash < 0 ? '' : href.slice(hash);
    let path = part;
    try { path = decodeURIComponent(part); } catch { /* keep it as written */ }
    if (!path) return raw;
    const now = resolveLink(newDir, path);
    if (now && exists(now)) return raw;
    const before = resolveLink(oldDir, path);
    const target = before && moved(before);
    if (!target || !exists(target)) return raw;
    const link = relativeLink(newDir, target);
    if (angle) return `<${link}${subpath}>`;
    const encoded = /%(?!20)[0-9a-f]{2}/i.test(part) ? encodeURI(link) : link.replace(/ /g, '%20');
    return /[()<>\s]/.test(encoded) ? `<${link}${subpath}>` : `${encoded}${subpath}`;
  };
  const lines = text.split('\n');
  const trimCr = (s) => (s.endsWith('\r') ? s.slice(0, -1) : s);
  if (trimCr(lines[0]) === '---') {
    const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(trimCr(line)));
    if (end > 0 && lines.slice(1, end).some((line) => /^orbit_kind:\s*["']?(?:tasks|personal-(?:tasks|board))["']?\s*$/.test(trimCr(line)))) return text;
  }
  let fence = null, fenceQuoteDepth = 0, front = trimCr(lines[0]) === '---', math = false, inRemark = false, indented = false, blank = true;
  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index];
    const cr = rawLine.endsWith('\r') ? '\r' : '';
    const line = cr ? rawLine.slice(0, -1) : rawLine;
    if (front) { if (index > 0 && /^(---|\.\.\.)\s*$/.test(line)) front = false; continue; }
    const wasBlank = blank;
    const { depth: quoteDepth, text: body } = stripBlockquotePrefix(line);
    blank = !body.trim();
    if (!inRemark) {
      if (fence) {
        if (quoteDepth < fenceQuoteDepth || isFenceClose(body, fence)) {
          fence = null;
          fenceQuoteDepth = 0;
        }
        continue;
      }
      const opened = parseFenceOpen(body);
      if (opened) {
        fence = opened;
        fenceQuoteDepth = quoteDepth;
        continue;
      }
      if (math) {
        if (body.includes('$$')) math = false;
        continue;
      }
      if (isMathFenceLine(body)) {
        if ((body.match(/\$\$/g) ?? []).length % 2 === 1) math = true;
        continue;
      }
      indented = /^( {4}|\t)/.test(body) && (indented || wasBlank) ? true : blank ? indented : false;
      if (indented && !blank) continue;
    }
    let out = '', rest = line;
    while (rest) {
      if (inRemark) {
        const close = rest.indexOf('-->');
        if (close < 0) { out += rest; rest = ''; break; }
        out += rest.slice(0, close + 3); rest = rest.slice(close + 3); inRemark = false;
      } else {
        const open = rest.indexOf('<!--');
        if (open < 0) { out += rewriteProseLinks(rest, fix); rest = ''; break; }
        out += rewriteProseLinks(rest.slice(0, open), fix) + '<!--'; rest = rest.slice(open + 4); inRemark = true;
      }
    }
    lines[index] = out + cr;
  }
  return lines.join('\n');
}

module.exports = {
  inside,
  joinPath,
  traceOps,
  kindAfter,
  checkOp,
  invalidOp,
  outermost,
  outermostItems,
  planDrop,
  movesOf,
  resolveLink,
  relativeLink,
  relinkMoved,
};
