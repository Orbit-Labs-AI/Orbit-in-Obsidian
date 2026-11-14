'use strict';

let FuzzySuggestModal, TFolder;
try { ({ FuzzySuggestModal, TFolder } = require('obsidian')); } catch {}

const { parseFenceOpen, isFenceClose } = require('../../../../orbit-core/markdown/fences');
const { safeVaultPath } = require('./settings');
const { parentOf } = require('./rules');

function isFolderItem(item) {
  return (TFolder ? item instanceof TFolder : false) || Boolean(item && Array.isArray(item.children));
}

// Moves are planned as a list of steps that run in order: { kind: 'path', from, to, folder } moves a file or
// folder, { kind: 'mkdir', path } creates a folder and { kind: 'rmdir', path } removes a folder if it is empty
// by then. Plans are checked step by step against what the vault would hold after the steps before, and
// nothing ever moves onto an existing item. Paths compare without regard to case, as on macOS and Windows.

// Whether `path` is `folder` or inside it; every path is inside the vault root ('').
function inside(path, folder) {
  if (folder === '') return true;
  const lower = String(path).toLowerCase(), base = String(folder).toLowerCase();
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
      if (inside(current, op.path)) return { gone: true };   // a new folder holds only what later steps move there
    } else if (op.kind === 'rmdir' && inside(current, op.path)) return { gone: true };
  }
  return { path: current };
}

// What is at `path` after the steps: 'file', 'folder' or null. `kind` tells what is there now.
function kindAfter(ops, path, kind) {
  if (path === '') return 'folder';
  const traced = traceOps(ops, path);
  if (traced.gone) return null;
  if (traced.created) return 'folder';
  return kind(traced.path) ?? null;
}

// Why a step cannot follow `ops`, or null when it can. 'present' marks a folder to create that is already
// there, which is no reason to stop.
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

// The first step of a plan that cannot run against the vault as it is now, or null. A folder to create
// that is already there, or one to remove that is gone, is no reason to stop.
function invalidOp(ops, kind) {
  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];
    const reason = checkOp(ops.slice(0, index), op, kind);
    if (reason && reason !== 'present' && !(op.kind === 'rmdir' && reason === 'missing')) return { op, reason };
  }
  return null;
}

// The selected items without those inside another selected folder, each once.
function outermost(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return !items.some((other) => other.folder && other.path.toLowerCase() !== key && inside(item.path, other.path));
  });
}

// Vault items (files and folders) without those inside another of them, each once.
function outermostItems(items) {
  const unique = [...new Set(items)];
  return unique.filter((item) => !unique.some((other) => other !== item && isFolderItem(other) && inside(item.path, other.path)));
}

// An error's name and message for the diagnostics, never its text beyond that.
function errorInfo(error) {
  return { name: String(error?.name ?? 'Error').slice(0, 60), message: String(error?.message ?? error ?? '').slice(0, 300) };
}

// The folder picker of "Move to…", built on Obsidian's fuzzy picker once it is needed (it does not exist outside
// Obsidian). Options: { folders, text(folder), placeholder, choose(folder) }.
let FolderPicker = null;
function folderPicker() {
  if (FolderPicker || typeof FuzzySuggestModal !== 'function') return FolderPicker;
  FolderPicker = class extends FuzzySuggestModal {
    constructor(app, options) {
      super(app);
      this.options = options;
      this.limit = 400;
      this.setPlaceholder?.(options.placeholder);
    }

    getItems() { return this.options.folders; }

    getItemText(folder) { return this.options.text(folder); }

    onChooseItem(folder) { this.options.choose(folder); }
  };
  return FolderPicker;
}

// Plans a drop of `items` ({ path, name, folder }) into the folder `target` ('' for the vault root).
// With `archive` set (the archive folder's path), items from outside it go to `<archive>/<their path>`
// instead: missing folders are created, a folder that is already archived takes the item's contents one
// by one and the emptied folder is removed, and a taken name gets ` (<label> <date>)` before the extension,
// then a number. Other items move into `target`, as Obsidian moves them: a taken file name gets a number
// (`Note 1.md`), while a folder whose name is taken stays where it is, so no second folder of that name
// appears. Returns the steps, the items that stay where they are and why, and where each moved or kept item
// ends up (`placed`), including the contents of merged folders.
function planDrop(items, target, { archive = null, kind, children = () => [], date = '', label = 'archived', realPath = () => null } = {}) {
  const ops = [], skipped = [], placed = [];
  const at = (path) => kindAfter(ops, path, kind);
  // A path spelled as the folders on its way already are, since the vault's index is case-sensitive while
  // macOS and Windows are not: folders the steps create keep their planned spelling, missing ones the item's.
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
      ops.push({ kind: 'rmdir', path: item.path, into: to });   // its rule lines follow to the archived folder
      return;
    }
    move(item, there ? available(to, item.folder, (n) => ` (${label} ${date})${n > 1 ? ` ${n}` : ''}`) : to);
  };
  const toFolder = (item) => {
    // A folder dropped on itself (it is listed in both lists) stays: only its section can change.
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

// The moves among `entries` (newest first) that carry older paths forward, oldest first: recorded renames
// and the items that drops and undos moved.
function movesOf(entries) {
  const moves = [];
  for (const entry of entries) {
    if (entry.type === 'rename') moves.unshift(entry);
    else if (Array.isArray(entry.changes)) moves.unshift(...entry.changes.filter((change) => change?.kind === 'path'));
  }
  return moves;
}

// The vault path a relative link `href` names from the folder `dir`, or null when it climbs above the vault root.
function resolveLink(dir, href) {
  const parts = dir ? dir.split('/') : [];
  for (const name of href.split('/')) {
    if (name === '..') { if (!parts.length) return null; parts.pop(); }
    else if (name && name !== '.') parts.push(name);
  }
  return parts.length ? parts.join('/') : null;
}

// The relative link from the folder `dir` to the vault path `path`, as Obsidian writes relative links.
function relativeLink(dir, path) {
  const from = dir ? dir.split('/') : [], to = path.split('/');
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  return [...Array(from.length - same).fill('..'), ...to.slice(same)].join('/');
}

function findBacktickClose(str, start, openLen) {
  let i = start;
  while (i < str.length) {
    if (str[i] !== '`') { i++; continue; }
    const runStart = i;
    while (i < str.length && str[i] === '`') i++;
    if (i - runStart === openLen) return i;
  }
  return -1;
}

function scanBracketLabel(str, openIdx) {
  let depth = 1;
  let i = openIdx + 1;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < str.length) { i += 2; continue; }
    if (ch === '`') {
      let runEnd = i;
      while (runEnd < str.length && str[runEnd] === '`') runEnd++;
      const closeEnd = findBacktickClose(str, runEnd, runEnd - i);
      i = closeEnd >= 0 ? closeEnd : runEnd;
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

// Parses `(dest...)` right after `]` per CommonMark inline link syntax: supports `<angle>` targets,
// balanced nested `(parens)` inside file paths, and optional quoted/parenthesized titles up to `)`.
function scanInlineDestination(str, openParenIdx) {
  if (str[openParenIdx] !== '(') return null;
  let pos = openParenIdx + 1;
  while (pos < str.length && (str[pos] === ' ' || str[pos] === '\t')) pos++;
  const wsPrefix = str.slice(openParenIdx + 1, pos);
  if (pos >= str.length) return null;

  let rawDest = '';
  let afterDest = pos;
  if (str[pos] === '<') {
    let k = pos + 1;
    while (k < str.length) {
      const ch = str[k];
      if (ch === '\\' && k + 1 < str.length) { k += 2; continue; }
      if (ch === '<' || ch === '\n' || ch === '\r') return null;
      if (ch === '>') {
        rawDest = str.slice(pos, k + 1);
        afterDest = k + 1;
        break;
      }
      k++;
    }
    if (!rawDest) return null;
  } else {
    let k = pos;
    let depth = 0;
    while (k < str.length) {
      const ch = str[k];
      if (ch === '\\' && k + 1 < str.length) { k += 2; continue; }
      if (ch === '(') {
        depth++;
        k++;
        continue;
      }
      if (ch === ')') {
        if (depth === 0) break;
        depth--;
        k++;
        continue;
      }
      if (ch === ' ' || ch === '\t' || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) break;
      k++;
    }
    if (depth !== 0 || k === pos) return null;
    rawDest = str.slice(pos, k);
    afterDest = k;
  }

  // Verify the destination closes cleanly with `)` (with optional whitespace and optional title).
  let tail = afterDest;
  while (tail < str.length && (str[tail] === ' ' || str[tail] === '\t')) tail++;
  if (tail < str.length && str[tail] === ')') {
    return {
      wsPrefix,
      rawDest,
      suffix: str.slice(afterDest, tail + 1),
      end: tail + 1,
    };
  }
  if (tail === afterDest || tail >= str.length) return null;
  const quote = str[tail];
  if (quote !== '"' && quote !== "'" && quote !== '(') return null;
  const endQuote = quote === '(' ? ')' : quote;
  let q = tail + 1;
  while (q < str.length) {
    const ch = str[q];
    if (ch === '\\' && q + 1 < str.length) { q += 2; continue; }
    if (quote === '(' && ch === '(') return null;
    if (ch === endQuote) { q++; break; }
    q++;
  }
  if (q === tail + 1 || str[q - 1] !== endQuote) return null;
  while (q < str.length && (str[q] === ' ' || str[q] === '\t')) q++;
  if (str[q] !== ')') return null;
  return {
    wsPrefix,
    rawDest,
    suffix: str.slice(afterDest, q + 1),
    end: q + 1,
  };
}

function rewriteLineLinks(part, fix) {
  if (!part.includes('](')) return part;
  let out = '';
  let i = 0;
  while (i < part.length) {
    const ch = part[i];
    if (ch === '\\' && i + 1 < part.length) {
      out += part.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '`') {
      let runEnd = i;
      while (runEnd < part.length && part[runEnd] === '`') runEnd++;
      const closeEnd = findBacktickClose(part, runEnd, runEnd - i);
      if (closeEnd >= 0) {
        out += part.slice(i, closeEnd);
        i = closeEnd;
      } else {
        out += part.slice(i, runEnd);
        i = runEnd;
      }
      continue;
    }
    const isImage = ch === '!' && part[i + 1] === '[';
    const bracketStart = isImage ? i + 1 : ch === '[' ? i : -1;
    if (bracketStart >= 0) {
      const closeBracket = scanBracketLabel(part, bracketStart);
      if (closeBracket >= 0 && part[closeBracket + 1] === '(') {
        const dest = scanInlineDestination(part, closeBracket + 1);
        if (dest) {
          const innerLabel = rewriteLineLinks(part.slice(bracketStart + 1, closeBracket), fix);
          out += `${isImage ? '!' : ''}[${innerLabel}](${dest.wsPrefix}${fix(dest.rawDest)}${dest.suffix}`;
          i = dest.end;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

// A note's text after it moved from `from` to `to`: each Markdown link or embed whose target resolved strictly relative
// to the old folder, and no longer does from the new one, points at where that target is now. Obsidian rewrites links
// to moved files, but not always a moved note's own links that it can still resolve by file name alone (other Markdown
// viewers and strict checkers cannot). `exists(path)` says whether something is at a vault path now; `moved(path)` carries an old
// path through the moves of the same change. Links that are fine, broken before, external, anchors, wikilinks and
// links in code or front matter stay as written; the link keeps its <…> or %20 style.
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
  const rawLines = text.split('\n');
  const stripCr = (line) => (line.endsWith('\r') ? line.slice(0, -1) : line);
  const fmEnd = stripCr(rawLines[0]) === '---'
    ? rawLines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(stripCr(line)))
    : -1;
  // Orbit's task list (`orbit_kind: tasks`, its quarter pages too) is Board's to write: it is left as it is.
  if (fmEnd > 0 && rawLines.slice(1, fmEnd).some((line) => /^orbit_kind:\s*["']?tasks["']?\s*$/.test(stripCr(line)))) {
    return text;
  }
  const links = (part) => rewriteLineLinks(part, fix);
  // Only prose is rewritten: never front matter, fenced or indented code, $$ math or HTML comments (which hold
  // Orbit's task JSON).
  let fence = null, math = false, comment = false, indented = false, blank = true;
  for (let index = 0; index < rawLines.length; index++) {
    if (index <= fmEnd) continue;
    const rawLine = rawLines[index];
    const line = stripCr(rawLine);
    const cr = rawLine.length > line.length ? '\r' : '';
    const wasBlank = blank;
    blank = !line.trim();
    if (!comment) {
      if (fence) {
        if (isFenceClose(line, fence)) fence = null;
        continue;
      }
      const opened = parseFenceOpen(line);
      if (opened) {
        fence = opened;
        continue;
      }
      if (math) { if (line.includes('$$')) math = false; continue; }
      if (/^ {0,3}\$\$/.test(line)) { if ((line.match(/\$\$/g) ?? []).length % 2 === 1) math = true; continue; }
      indented = /^( {4}|\t)/.test(line) && (indented || wasBlank) ? true : blank ? indented : false;
      if (indented && !blank) continue;
    }
    let out = '', rest = line;
    while (rest) {
      if (comment) {
        const close = rest.indexOf('-->');
        if (close < 0) { out += rest; rest = ''; break; }
        out += rest.slice(0, close + 3); rest = rest.slice(close + 3); comment = false;
      } else {
        const open = rest.indexOf('<!--');
        if (open < 0) { out += links(rest); rest = ''; break; }
        out += links(rest.slice(0, open)) + '<!--'; rest = rest.slice(open + 4); comment = true;
      }
    }
    rawLines[index] = out + cr;
  }
  return rawLines.join('\n');
}

// Today's date in the local time zone, as 2026-10-23.
function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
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
  errorInfo,
  folderPicker,
  planDrop,
  movesOf,
  resolveLink,
  relativeLink,
  relinkMoved,
  localDate,
};
