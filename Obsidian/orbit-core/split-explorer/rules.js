'use strict';

const { AGENT, HUMAN, KIND_LINE, VAULT_RULES_HEADER, CONFLICT_MARKER, DATED_NAME } = require('./constants');
const { cleanLines, sameLines } = require('./settings-core');

const SIMPLE = /^[\x00-\x7f\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]*$/;
const DATE_CACHE = new Map();
const low = (v) => String(v ?? '').toLowerCase();
const GLOB_TOKENS = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
const globToRegExp = (g) => new RegExp(
  `^${g.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (m) => GLOB_TOKENS[m] ?? `\\${m}`)}$`,
  'iu',
);
const splitText = (t) => {
  const ls = String(t ?? '').split(/\r?\n/);
  if (ls[ls.length - 1] === '') ls.pop();
  return ls;
};
const joinText = (ls, like) => {
  const e = String(like ?? '').includes('\r\n') ? '\r\n' : '\n';
  return ls.length ? `${ls.join(e)}${e}` : '';
};
const hasConflict = (t) => splitText(t).some((l) => CONFLICT_MARKER.test(l.trim()));
const withoutConflict = (t) => joinText(conflictSides(splitText(t)), t);

function parsePattern(pat) {
  let s = pat.trim();
  const negated = s[0] === '!';
  if (negated) s = s.slice(1).trim();
  const foldersOnly = s.endsWith('/');
  s = s.replace(/\/+$/, '');
  const anchored = s.includes('/');
  s = s.replace(/^\/+/, '');
  if (!s) return null;
  const wild = /[*?]/.test(s);
  const simple = SIMPLE.test(s);
  const l = low(s);
  const literal = anchored && !wild ? l : null;
  return {
    negated, anchored, foldersOnly, literal, simpleLiteral: simple && literal !== null,
    exactName: !anchored && simple && !wild ? l : null,
    suffixName: !anchored && simple && wild && s[0] === '*' && !/[*?]/.test(s.slice(1)) ? l.slice(1) : null,
    prefixName: !anchored && simple && wild && s.endsWith('*') && !/[*?]/.test(s.slice(0, -1)) ? l.slice(0, -1) : null,
    regex: globToRegExp(s),
  };
}

function conflictSides(lines) {
  let anc = false;
  return lines.filter((l) => {
    const t = String(typeof l === 'string' ? l : l?.text ?? '').trim();
    if (!CONFLICT_MARKER.test(t)) return !anc;
    anc = t.startsWith('|||||||');
    return false;
  });
}

function compileRules(rules) {
  const pathMap = new Map();
  const nameMap = new Map();
  const other = [];
  const put = (m, k, r) => {
    let e = m.get(k);
    if (!e) m.set(k, (e = { f: null, d: null }));
    e.d = r;
    if (!r.foldersOnly) e.f = r;
  };
  rules.forEach((r, i) => {
    Object.defineProperty(r, '_i', { value: i, configurable: true });
    if (r.simpleLiteral) put(pathMap, r.literal, r);
    else if (r.exactName != null) put(nameMap, r.exactName, r);
    else other.push(r);
  });
  other.reverse();
  const c = { pathMap, nameMap, other };
  Object.defineProperty(rules, '_c', { value: c, configurable: true });
  return c;
}

function parseRuleList(lines, isKind) {
  const out = [];
  for (const e of conflictSides(lines)) {
    const text = String(typeof e === 'string' ? e : e?.text ?? '').trim();
    if (!text || text[0] === '#' || CONFLICT_MARKER.test(text)) continue;
    const m = KIND_LINE.exec(text);
    if (isKind ? !m : Boolean(m)) continue;
    const p = parsePattern(isKind ? m[2] : text);
    if (!p) continue;
    const meta = typeof e === 'string' ? { source: null, line: null } : { source: e?.source ?? null, line: e?.line ?? null };
    out.push({
      ...(isKind ? { kind: p.negated ? null : m[1].toLowerCase(), prefix: m[1].toLowerCase() } : { section: p.negated ? HUMAN : AGENT }),
      ...p, text, ...meta,
    });
  }
  compileRules(out);
  return out;
}

const parseRules = (ls) => parseRuleList(ls, false);
const parseKindRules = (ls) => parseRuleList(ls, true);

function matchRule(r, it, lo) {
  if (r.foldersOnly && !it.folder) return false;
  if (r.simpleLiteral) return (lo.p ??= low(it.path)) === r.literal;
  if (r.exactName != null) return (lo.n ??= low(it.name)) === r.exactName;
  if (r.suffixName != null) return (lo.n ??= low(it.name)).endsWith(r.suffixName);
  if (r.prefixName != null) return (lo.n ??= low(it.name)).startsWith(r.prefixName);
  return r.regex.test(r.anchored ? it.path : it.name);
}

function ruleMatch(rules, it, skipPath = null) {
  if (!rules.length) return null;
  const lo = { p: it.lowerPath, n: it.lowerName };
  if (skipPath == null) {
    const { pathMap, nameMap, other } = rules._c ?? compileRules(rules);
    let best = null;
    let bi = -1;
    const pick = (e) => {
      const h = e ? (it.folder ? e.d : e.f) : null;
      if (h && h._i > bi) { best = h; bi = h._i; }
    };
    if (pathMap.size) pick(pathMap.get(lo.p ??= low(it.path)));
    if (nameMap.size) pick(nameMap.get(lo.n ??= low(it.name)));
    for (const r of other) {
      if (r._i <= bi) break;
      if (matchRule(r, it, lo)) return r;
    }
    return best;
  }
  const skip = skipPath.toLowerCase();
  for (let i = rules.length - 1; i >= 0; i--) {
    if (rules[i].literal !== skip && matchRule(rules[i], it, lo)) return rules[i];
  }
  return null;
}

function ruleSection(rules, item, skip = null) {
  const match = ruleMatch(rules, item, skip);
  return match?.literal ? match.section : item.legacySection ?? match?.section ?? null;
}
const ruleKind = (r, it) => ruleMatch(r, it)?.kind;
const isLiteralLineFor = (l, p) => parseRules([l])[0]?.literal === p.toLowerCase();
const isLiteralKindLineFor = (l, p) => parseKindRules([l])[0]?.literal === p.toLowerCase();
const lineFor = (p, s) => `${s === HUMAN ? '!' : ''}/${p}`;
const rulePath = (line) => {
  const p = line.trim()[0] === '#' ? '' : line.trim().replace(/^(?:(?:record|audit):\s*)?!?\s*/i, '').replace(/\/+$/, '');
  return p.includes('/') ? p.replace(/^\/+/, '') : null;
};
const kindLineFor = (p, k, set) => `${k}: ${set ? '' : '!'}/${p}`;

function linesForMove(ls, it, tgt, par, base = []) {
  const kept = ls.filter((l) => !isLiteralLineFor(l, it.path));
  return (ruleSection(parseRules([...base, ...kept]), it) ?? par) === tgt ? kept : [...kept, lineFor(it.path, tgt)];
}

function editRules(text, dev, it, { match, state, want, line, target = 'vault' }) {
  const ls = splitText(text);
  const kept = ls.filter((l) => !match(l, it.path));
  const device = dev.filter((l) => !match(l, it.path));
  const cur = () => state([...kept, ...device]);
  if (cur() !== want) {
    if (target === 'vault') {
      if (!cleanLines(kept).length && kept.length === ls.length) kept.unshift(VAULT_RULES_HEADER);
      kept.push(line);
    } else {
      device.push(line);
    }
  }
  if (cur() !== want) device.push(line);
  return { text: sameLines(kept, ls) ? text : joinText(kept, text), device };
}

const vaultRulesForMove = (t, d, it, tgt, par) => editRules(t, d, it, {
  match: isLiteralLineFor, state: (a) => ruleSection(parseRules(a), it) ?? par, want: tgt, line: lineFor(it.path, tgt),
});

const kindRulesFor = (t, d, it, k, set, par, target = 'vault') => editRules(t, d, it, {
  match: isLiteralKindLineFor,
  state: (a) => { const o = ruleKind(parseKindRules(a), it); return o === undefined ? par : o; },
  want: set ? k : null,
  line: kindLineFor(it.path, k, set),
  target,
});

function dateKey(name) {
  const s = typeof name === 'string' ? name : String(name ?? '');
  if (s.length < 7 || s.charCodeAt(0) < 48 || s.charCodeAt(0) > 57) return null;
  let c = DATE_CACHE.get(s);
  if (c !== undefined) return c;
  const m = DATED_NAME.exec(s);
  c = m ? `${m[1]}${m[2] ?? m[4] ?? m[6]}${m[3] ?? m[5] ?? '00'}` : null;
  if (DATE_CACHE.size >= 8192) DATE_CACHE.clear();
  DATE_CACHE.set(s, c);
  return c;
}

function newestFirst(items, isFolder, nameOf) {
  if (items.length < 2) return items.slice();
  const gs = [{ s: [], k: [], ok: true }, { s: [], k: [], ok: true }];
  items.forEach((it, i) => {
    const k = dateKey(nameOf(it));
    if (k === null) return;
    const g = gs[isFolder(it) ? 0 : 1];
    if (g.ok && g.k.length && g.k[g.k.length - 1] < k) g.ok = false;
    g.s.push(i);
    g.k.push(k);
  });
  const res = items.slice();
  for (const { s, k, ok } of gs) {
    if (ok || s.length < 2) continue;
    const ord = s.map((_, i) => i).sort((a, b) => (k[a] === k[b] ? a - b : k[a] < k[b] ? 1 : -1)).map((i) => res[s[i]]);
    s.forEach((sl, i) => { res[sl] = ord[i]; });
  }
  return res;
}

function parseSwitcher(text) {
  const groups = [];
  let g = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) { if (g.length) { groups.push(g); g = []; } continue; }
    if (l[0] === '#') continue;
    const at = l.lastIndexOf('=');
    const folder = (at < 0 ? l : l.slice(0, at)).trim().replace(/^\/+|\/+$/g, '');
    const icon = at < 0 ? '' : l.slice(at + 1).trim().replace(/^lucide-/i, '').toLowerCase();
    if (folder) g.push({ folder, icon: /^[a-z0-9-]+$/.test(icon) ? icon : 'folder' });
  }
  if (g.length) groups.push(g);
  return groups;
}

function renameInRules(lines, oldPath, newPath) {
  const from = oldPath.toLowerCase();
  let ch = false;
  const next = lines.map((l) => {
    if (l.trimStart()[0] === '#') return l;
    const m = /^(\s*(?:(?:record|audit):\s*)?!?\s*)(\/?)([^*?]*?)(\/*)(\s*)$/i.exec(l);
    if (!m || (!m[2] && !m[3].includes('/'))) return l;
    const lo = m[3].toLowerCase();
    const rest = lo === from ? '' : lo.startsWith(`${from}/`) ? m[3].slice(from.length) : null;
    if (rest === null) return l;
    ch = true;
    return `${m[1]}${m[2]}${newPath}${rest}${m[4]}${m[5]}`;
  });
  return ch ? next : null;
}

const renameInRuleText = (t, o, n) => {
  const nx = renameInRules(t.split(/\r?\n/), o, n);
  return nx ? nx.join(t.includes('\r\n') ? '\r\n' : '\n') : null;
};
const ruleLinesOf = (t) => cleanLines(conflictSides(splitText(t)));
const sourcedLines = (vt, dl) => [
  ...splitText(vt).map((text, i) => ({ text, source: 'vault', line: i + 1 })),
  ...dl.map((text, i) => ({ text, source: 'device', line: i + 1 })),
];

function shareLines(text, dev, items = []) {
  const ls = splitText(text);
  const has = new Set(ls.map((l) => l.trim()));
  const all = joinText([...ls, ...dev], text);
  const fewer = joinText([...ls, ...dev.filter((l) => !has.has(l.trim()))], text);
  const b = parseRules([...ls, ...dev]);
  const a = parseRules(splitText(fewer));
  return items.every((i) => ruleSection(b, i) === ruleSection(a, i)) ? fewer : all;
}

function mergeRuleText(base, ours, theirs) {
  const b = base ?? '';
  const o = ours ?? '';
  const t = theirs ?? '';
  if (o === t || o === b) return { text: o === b ? t : o, conflict: false };
  if (t === b) return { text: o, conflict: false };
  if (hasConflict(o) || hasConflict(t)) return { text: null, conflict: true };
  const { diffKeys } = require('../ui/diff');
  const bl = splitText(b);
  const ol = splitText(o);
  const tl = splitText(t);
  const hunks = (arr, side) => diffKeys(bl, arr).map((h) => ({ s: h.a0, e: h.a1, ls: arr.slice(h.b0, h.b1), side }));
  const all = [...hunks(ol, 0), ...hunks(tl, 1)].sort((x, y) => x.s - y.s || x.e - y.e);
  const out = [];
  let cur = 0;
  for (let i = 0; i < all.length; i++) {
    const a = all[i];
    const nx = all[i + 1];
    if (a.s < cur) return { text: null, conflict: true };
    while (cur < a.s) out.push(bl[cur++]);
    if (nx && a.side !== nx.side) {
      if (a.s === a.e && nx.s === nx.e && a.s === nx.s) {
        const [f, s] = a.side ? [a, nx] : [nx, a];
        const seen = new Set();
        for (const l of [...f.ls, ...s.ls]) {
          if (!seen.has(l) && !(l === VAULT_RULES_HEADER && out.includes(VAULT_RULES_HEADER))) { seen.add(l); out.push(l); }
        }
        i++;
        continue;
      }
      if (a.s === nx.s && a.e === nx.e && sameLines(a.ls, nx.ls)) {
        out.push(...a.ls);
        cur = a.e;
        i++;
        continue;
      }
      if (nx.s < a.e || (nx.s === a.s && (a.e > a.s || nx.e > nx.s))) return { text: null, conflict: true };
    }
    out.push(...a.ls);
    cur = a.e;
  }
  while (cur < bl.length) out.push(bl[cur++]);
  return { text: joinText(out, o || t), conflict: false };
}

module.exports = {
  globToRegExp, parsePattern, splitText, joinText, hasConflict, conflictSides, withoutConflict,
  parseRules, parseKindRules, ruleMatch, ruleSection, rulePath, isLiteralLineFor, lineFor, linesForMove,
  vaultRulesForMove, isLiteralKindLineFor, kindLineFor, ruleKind, kindRulesFor, dateKey, newestFirst,
  parseSwitcher, renameInRules, renameInRuleText, ruleLinesOf, sourcedLines, shareLines, mergeRuleText,
};
