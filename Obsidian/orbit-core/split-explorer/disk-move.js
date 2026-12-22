'use strict';

const { TFolder } = require('obsidian');
const { safeVaultPath, errorInfo } = require('./settings-core');
const { parentOf } = require('./hidden');

const MANAGED_PAGE = /^(?:<!-- orbit-tasks:begin -->|> \[!info\] 由 Orbit 自动维护，请在看板中编辑任务。)\r?$/m;
const UNESCAPED_DOLLARS = /(?:^|[^\\])(?:\\\\)*\$\$/;
const joinPath = (f, n) => (f ? `${f}/${n}` : n);

function inside(path, folder) {
  if (folder === '') return true;
  const p = String(path);
  const f = String(folder);
  if (p === f || (p.length > f.length && p.charCodeAt(f.length) === 47 && p.startsWith(f))) return true;
  const lp = p.toLowerCase();
  const lf = f.toLowerCase();
  return lp === lf || lp.startsWith(`${lf}/`);
}

function traceOps(ops, path) {
  let cur = path;
  for (let i = ops.length - 1; i >= 0; i--) {
    const o = ops[i];
    if (o.kind === 'path') {
      if (inside(cur, o.to)) cur = o.from + cur.slice(o.to.length);
      else if (inside(cur, o.from)) return { gone: true };
    } else if (o.kind === 'mkdir') {
      if (cur.toLowerCase() === o.path.toLowerCase()) return { created: true };
      if (inside(cur, o.path)) return { gone: true };
    } else if (o.kind === 'rmdir' && inside(cur, o.path)) {
      return { gone: true };
    }
  }
  return { path: cur };
}

function kindAfter(ops, p, kind) {
  if (p === '') return 'folder';
  const t = traceOps(ops, p);
  return t.gone ? null : t.created ? 'folder' : kind(t.path) ?? null;
}

function checkOp(ops, o, kind) {
  const at = (p) => kindAfter(ops, p, kind);
  if (o.kind === 'path') {
    if (!safeVaultPath(o.from) || !safeVaultPath(o.to)) return 'unsafe';
    if (at(o.from) !== (o.folder ? 'folder' : 'file')) return 'missing';
    if (o.folder && inside(o.to, o.from)) return 'inside';
    return at(o.to) !== null ? 'exists' : at(parentOf(o.to)) === 'folder' ? null : 'missing';
  }
  if (o.kind === 'mkdir') {
    if (!safeVaultPath(o.path)) return 'unsafe';
    const cur = at(o.path);
    return cur === 'folder' ? 'present' : cur ? 'exists' : at(parentOf(o.path)) === 'folder' ? null : 'missing';
  }
  if (o.kind === 'rmdir') return !safeVaultPath(o.path) ? 'unsafe' : at(o.path) === 'folder' ? null : 'missing';
  return 'unsafe';
}

function hasFolderAbove(lo, dirs) {
  if (dirs.has('')) return true;
  for (let s = lo.indexOf('/'); s >= 0; s = lo.indexOf('/', s + 1)) if (dirs.has(lo.slice(0, s))) return true;
  return false;
}

function filterOutermost(list, isDir, dedupePath) {
  const es = list.map((i) => ({ i, lo: String(i.path).toLowerCase(), dir: isDir(i) }));
  const cnt = new Map();
  for (const { lo, dir } of es) if (dir) cnt.set(lo, (cnt.get(lo) ?? 0) + 1);
  const dirs = new Set(cnt.keys());
  const seen = new Set();
  return es.filter(({ lo, dir }) => {
    if (dedupePath && (seen.has(lo) || !seen.add(lo))) return false;
    if (!dedupePath && (cnt.get(lo) ?? 0) - (dir ? 1 : 0) !== 0) return false;
    return lo === '' || !hasFolderAbove(lo, dirs);
  }).map(({ i }) => i);
}

const outermost = (items) => filterOutermost(items, (i) => i.folder, true);
const outermostItems = (items) => filterOutermost([...new Set(items)], (i) => i instanceof TFolder, false);

function planDrop(items, target, { archive = null, kind, children = () => [], date = '', label = 'archived', realPath = () => null } = {}) {
  const ops = [];
  const skipped = [];
  const placed = [];
  const at = (p) => kindAfter(ops, p, kind);
  const spell = (p) => p.split('/').reduce((out, n) => {
    const c = joinPath(out, n);
    const lo = c.toLowerCase();
    const made = ops.find((o) => o.kind === 'mkdir' && o.path.toLowerCase() === lo)?.path;
    const real = at(c) ? realPath(c) : null;
    return made ?? (real && real.toLowerCase() === lo ? joinPath(out, real.slice(real.length - n.length)) : c);
  }, '');
  const push = (o) => {
    const r = checkOp(ops, o, kind);
    if (!r) ops.push(o);
    return r === 'present' ? null : r;
  };
  const ensure = (p) => at(p) === 'folder' || (!at(p) && ensure(parentOf(p)) && push({ kind: 'mkdir', path: p }) === null);
  const free = (p, dir, sfx) => {
    const par = parentOf(p);
    const name = par ? p.slice(par.length + 1) : p;
    const dot = dir ? -1 : name.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 1; n < 1000; n++) {
      const c = joinPath(par, `${base}${sfx(n)}${ext}`);
      if (at(c) === null) return c;
    }
    return null;
  };
  const move = (it, to) => {
    const r = to === null ? 'exists' : !ensure(parentOf(to)) ? 'missing' : push({ kind: 'path', from: it.path, to, folder: it.folder });
    (r ? skipped : placed).push(r ? { path: it.path, reason: r } : { path: it.path, to, folder: it.folder });
  };
  const toArch = (it) => {
    if (inside(archive, it.path)) { skipped.push({ path: it.path, reason: 'inside' }); return; }
    const to = spell(`${archive}/${it.path}`);
    const cur = at(to);
    if (it.folder && cur === 'folder') {
      children(it.path).forEach(toArch);
      push({ kind: 'rmdir', path: it.path, into: to });
      return;
    }
    move(it, cur ? free(to, it.folder, (n) => ` (${label} ${date})${n > 1 ? ` ${n}` : ''}`) : to);
  };
  const toDir = (it) => {
    if (it.folder && target.toLowerCase() === it.path.toLowerCase()) { placed.push({ path: it.path, to: it.path, folder: true }); return; }
    if (it.folder && inside(target, it.path)) { skipped.push({ path: it.path, reason: 'inside' }); return; }
    if (parentOf(it.path).toLowerCase() === target.toLowerCase()) { placed.push({ path: it.path, to: it.path, folder: it.folder }); return; }
    const to = joinPath(target, it.name);
    if (at(to) === null) move(it, to);
    else if (it.folder) skipped.push({ path: it.path, reason: 'exists' });
    else move(it, free(to, false, (n) => ` ${n}`));
  };
  for (const it of outermost(items)) (archive && !inside(it.path, archive) ? toArch : toDir)(it);
  return { ops, skipped, placed };
}

function movesOf(entries) {
  const m = [];
  for (const e of entries) {
    if (e.type === 'rename') m.unshift(e);
    else if (Array.isArray(e.changes)) m.unshift(...e.changes.filter((c) => c?.kind === 'path'));
  }
  return m;
}

function resolveLink(dir, href) {
  const ps = dir ? dir.split('/') : [];
  for (const n of href.split('/')) {
    if (n === '..') { if (!ps.length) return null; ps.pop(); }
    else if (n && n !== '.') ps.push(n);
  }
  return ps.length ? ps.join('/') : null;
}

function relativeLink(dir, p) {
  const a = dir ? dir.split('/') : [];
  const b = p.split('/');
  let n = 0;
  while (n < a.length && n < b.length - 1 && a[n] === b[n]) n++;
  return [...Array(a.length - n).fill('..'), ...b.slice(n)].join('/');
}

function skipTicks(s, i) {
  let o = i;
  while (s[o] === '`') o++;
  for (let j = o; j < s.length;) {
    if (s[j] !== '`') { j++; continue; }
    let e = j;
    while (s[e] === '`') e++;
    if (e - j === o - i) return e;
    j = e;
  }
  return o;
}

function parseDest(s, open) {
  let i = open + 1;
  let ds;
  let de;
  const ws = () => { while (s[i] === ' ' || s[i] === '\t') i++; };
  ws();
  if (i >= s.length || s[i] === ')') return null;
  if (s[i] === '<') {
    ds = i++;
    while (i < s.length && s[i] !== '>') { if (s[i] === '<') return null; i += s[i] === '\\' ? 2 : 1; }
    if (i >= s.length) return null;
    de = ++i;
  } else {
    ds = i;
    let d = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === '\\') { i += 2; continue; }
      if (c === ' ' || c === '\t') break;
      if (c === '(') d++;
      else if (c === ')') { if (!d) break; d--; }
      i++;
    }
    if (d || i === ds) return null;
    de = i;
  }
  ws();
  if (s[i] === '"' || s[i] === "'" || s[i] === '(') {
    const end = s[i++] === '(' ? ')' : s[i - 1];
    while (i < s.length && s[i] !== end) i += s[i] === '\\' ? 2 : 1;
    if (i >= s.length) return null;
    i++;
    ws();
  }
  return s[i] === ')' ? [ds, de] : null;
}

function rewriteLine(line, fix, st) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (st.rm) {
      const c = line.indexOf('-->', i);
      if (c < 0) return out + line.slice(i);
      out += line.slice(i, c + 3);
      i = c + 3;
      st.rm = false;
      continue;
    }
    const ch = line[i];
    if (ch === '\\') { out += line.slice(i, i + 2); i += 2; continue; }
    if (ch === '`') { const e = skipTicks(line, i); out += line.slice(i, e); i = e; continue; }
    if (ch === '<' && line.startsWith('<!--', i)) { out += '<!--'; i += 4; st.rm = true; continue; }
    const img = ch === '!' && line[i + 1] === '[';
    if (img || ch === '[') {
      const open = img ? i + 1 : i;
      let d = 0;
      let close = -1;
      for (let j = open; j < line.length;) {
        const c = line[j];
        if (c === '\\') { j += 2; continue; }
        if (c === '`') { j = skipTicks(line, j); continue; }
        if (c === '[') d++;
        else if (c === ']' && !--d) { close = j; break; }
        j++;
      }
      if (line[open + 1] === '[' && close >= 0 && line[close - 1] === ']') {
        const start = open + 2;
        const wiki = line.slice(start, close - 1);
        const path = wiki.split(/#|\\?\|/, 1)[0];
        out += line.slice(i, start) + (relativeWikiPath(path) ? fix(path, true) : path) + line.slice(start + path.length, close + 1);
        i = close + 1;
        continue;
      }
      const dest = close >= 0 && line[close + 1] === '(' ? parseDest(line, close + 1) : null;
      if (dest) {
        const inner = line.slice(open + 1, close);
        out += `${img ? '!' : ''}[${inner.includes('![') ? rewriteLine(inner, fix, { rm: false }) : inner}${line.slice(close, dest[0])}${fix(line.slice(dest[0], dest[1]))}`;
        i = dest[1];
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function relativeDestination(raw) {
  if (typeof raw !== 'string' || /[\x00-\x1f]/.test(raw)) return null;
  const bounds = parseDest(`(${raw})`, 0);
  if (!bounds || bounds[0] !== 1 || bounds[1] !== raw.length + 1) return null;
  const ang = raw[0] === '<' && raw.endsWith('>');
  const href = ang ? raw.slice(1, -1) : raw;
  const at = href.search(/[?#]/);
  const part = at < 0 ? href : href.slice(0, at);
  let path = part;
  try { path = decodeURIComponent(part); } catch {}
  if (!path || /^[a-z][a-z0-9+.-]*:|^[#?/]|[\\\x00-\x1f]/i.test(path)) return null;
  return { ang, path, part, sub: at < 0 ? '' : href.slice(at) };
}

function relativeWikiPath(path) {
  return /^\.\.?\/[^#|\\\[\]\x00-\x1f]+$/.test(path);
}

function wikiMatches(path, target) {
  return path && (path.toLowerCase() === target.toLowerCase() || (path + '.md').toLowerCase() === target.toLowerCase());
}

function linkSources(text, resolve) {
  const result = new Map();
  rewriteLinks(text, (raw, at) => {
    const path = at < 0 ? raw : relativeDestination(raw)?.path;
    if (path) result.set(at, { raw, target: resolve(path) });
    return raw;
  });
  return result;
}

function recoveredTargets(text, saved, resolve, moved) {
  const live = linkSources(text, resolve);
  const targets = [];
  for (const pair of saved) {
    if (!Array.isArray(pair)) continue;
    const [at, before, target] = pair;
    const now = live.get(at);
    if (!now?.target || !safeVaultPath(target) || moved(target) !== now.target.path || before === now.raw) continue;
    if (typeof before !== 'string' || (at < 0 ? !relativeWikiPath(before) : relativeDestination(before)?.sub !== relativeDestination(now.raw)?.sub)) continue;
    targets.push([at, before, now.raw]);
  }
  return targets;
}

function relinkMoved(text, from, to, { exists, moved = (p) => p, undo = null, changes, sources, resolve }) {
  const oldDir = parentOf(from);
  const newDir = parentOf(to);
  if (oldDir === newDir || typeof text !== 'string') return text;
  return rewriteLinks(text, (raw, at) => {
    const prior = sources?.get(at);
    if (sources && !prior) return raw;
    const original = prior?.raw ?? raw;
    if (at < 0) {
      if (raw !== original || prior?.target === null) return raw;
      const before = resolveLink(oldDir, original);
      if (!before) return raw;
      const path = moved(before);
      const target = prior?.target?.path ?? (exists(path) ? path : moved(before + '.md'));
      if (!exists(target)) return raw;
      let next;
      if (undo) {
        const pair = undo.get(at);
        if (pair?.after !== original || !relativeWikiPath(pair.before) || !wikiMatches(resolveLink(newDir, pair.before), target)) return raw;
        next = pair.before;
      } else {
        if (wikiMatches(resolveLink(newDir, raw), target)) return raw;
        const dest = relativeLink(newDir, target);
        next = /^\.\.?\//.test(dest) ? dest : './' + dest;
        if (!/\.md$/i.test(raw)) next = next.replace(/\.md$/i, '');
        if (!relativeWikiPath(next)) return raw;
      }
      if (next !== original) changes?.push([at, original, next]);
      return next;
    }
    const link = relativeDestination(original);
    if (!link) return raw;
    if (raw !== original) {
      const current = relativeDestination(raw);
      if (!current || link.sub !== current.sub || !prior.target || resolve(current.path) !== prior.target) return raw;
    }
    const { ang, path, part, sub } = link;
    const bef = resolveLink(oldDir, path);
    const tgt = bef && moved(bef);
    const now = resolveLink(newDir, path);
    if (undo) {
      const pair = undo.get(at);
      if (!prior || pair?.after !== original) return raw;
      const restored = relativeDestination(pair.before);
      if (!restored || restored.sub !== sub) return raw;
      if (pair.before !== original && (!tgt || resolveLink(newDir, restored.path) !== tgt)) return raw;
      changes?.push([at, original, pair.before]);
      return pair.before;
    }
    if (!tgt || !exists(tgt)) {
      if (now && exists(now)) changes?.push([at, original, original]);
      return raw;
    }
    if (now && now.toLowerCase() === tgt.toLowerCase()) return raw;
    const dest = relativeLink(newDir, tgt);
    const enc = (/%(?!20)[0-9a-f]{2}/i.test(part) ? encodeURI(dest) : dest.replace(/ /g, '%20')).replace(/#/g, '%23').replace(/\?/g, '%3F');
    const next = ang || /[()<>\s]/.test(enc) ? `<${dest}${sub}>` : `${enc}${sub}`;
    if (next !== original) changes?.push([at, original, next]);
    return next;
  });
}

function rewriteLinks(text, fix) {
  const { properties, prefix, body } = require('../markdown/frontmatter').splitFrontmatter(text);
  const { parseFenceOpen, isFenceClose, isMathFenceLine } = require('../markdown/fences');
  if (/^(?:tasks|personal-(?:tasks|board))$/.test(String(properties.orbit_kind ?? '')) || MANAGED_PAGE.test(body)) return text;
  const lines = body.split('\n');
  const st = { rm: false };
  let markdown = 0;
  let wiki = 0;
  const destination = (raw, isWiki) => fix(raw, isWiki ? --wiki : markdown++);
  let fence = null;
  let fq = 0;
  let math = false;
  let ind = false;
  let blank = true;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const cr = raw.endsWith('\r') ? '\r' : '';
    const line = cr ? raw.slice(0, -1) : raw;
    const qm = /^(?: {0,3}> ?)+/.exec(line);
    const qd = qm ? (qm[0].match(/>/g) ?? []).length : 0;
    const rest = qm ? line.slice(qm[0].length) : line;
    const wasBlank = blank;
    blank = !rest.trim();
    if (!st.rm) {
      if (fence && qd < fq) fence = null;
      if (fence) {
        if (isFenceClose(rest, fence)) fence = null;
        continue;
      }
      const op = parseFenceOpen(rest);
      if (op) { fence = op; fq = qd; continue; }
      if (math) { if (UNESCAPED_DOLLARS.test(rest)) math = false; continue; }
      if (isMathFenceLine(rest)) { if (!UNESCAPED_DOLLARS.test(rest.replace(/^ {0,3}\$\$/, ''))) math = true; continue; }
      ind = /^( {4}|\t)/.test(rest) && (ind || wasBlank) ? true : blank ? ind : false;
      if (ind && !blank) continue;
    }
    lines[i] = rewriteLine(line, destination, st) + cr;
  }
  return prefix + lines.join('\n');
}

module.exports = {
  inside, joinPath, traceOps, kindAfter, checkOp, outermost, outermostItems,
  planDrop, movesOf, resolveLink, relativeLink, relinkMoved, linkSources, recoveredTargets, errorInfo,
};
