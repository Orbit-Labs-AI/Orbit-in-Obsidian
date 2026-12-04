'use strict';

const { AGENT, HUMAN, HISTORY_DIR, NEVER_SHOWN, TRASH_DIR } = require('./constants');
const { safeVaultPath, isHiddenPath } = require('./settings-core');
const { parseRules, ruleMatch, ruleSection, isLiteralLineFor } = require('./rules');

const parentOf = (p) => { const s = String(p).lastIndexOf('/'); return s < 0 ? '' : p.slice(0, s); };
const parseShowList = (ls) => parseRules(ls.map((l) => String(l).trim().replace(/\/+$/, '')));

function protectedPath(p, cfg) {
  const parts = String(p).split('/');
  const low = String(p).toLowerCase();
  const c = cfg?.toLowerCase().replace(/\/+$/, '');
  if (parts.some((n) => NEVER_SHOWN.has(n.toLowerCase()))) return true;
  if (c && (low === c || low.startsWith(`${c}/`))) return true;
  const r = parts[0].toLowerCase();
  return r === HISTORY_DIR || r === TRASH_DIR;
}

function hiddenVisibility(p, rules, cfg, all = false) {
  if (!safeVaultPath(p)) return { shown: false, by: 'unsafe' };
  if (protectedPath(p, cfg)) return { shown: false, by: 'protected' };
  const parts = p.split('/');
  const first = parts.findIndex((n) => n.startsWith('.'));
  if (first < 0) return { shown: true, by: 'shown' };
  for (let i = first; i < parts.length; i++) {
    const r = ruleMatch(rules, { path: parts.slice(0, i + 1).join('/'), name: parts[i], folder: true });
    if (r?.section === HUMAN) return { shown: false, by: 'line', rule: r };
    if (!r && !all && parts[i].startsWith('.')) return { shown: false, by: 'off' };
  }
  return { shown: true, by: 'shown' };
}

function linesForShow(ls, p, show) {
  const kept = ls.filter((l) => !isLiteralLineFor(l, p));
  if (show === null) return kept;
  const want = show ? AGENT : HUMAN;
  return ruleSection(parseShowList(kept), { path: p, name: p.split('/').pop(), folder: true }) === want
    ? kept
    : [...kept, `${show ? '' : '!'}/${p}`];
}

function revealHidden(original, shows) {
  const ok = (p) => {
    try { return Boolean(shows(p)); }
    catch (e) { console.error('Orbit Split View: could not decide whether to show', p, e); return false; }
  };
  return async function (real, p, ...rest) {
    if (typeof p === 'string' && isHiddenPath(p) && ok(p)) {
      try {
        const res = await this.reconcileFileInternal(real, p);
        if (ok(p)) return res;
      } catch (e) {
        if (e?.code !== 'ENOENT') console.error('Orbit Split View: could not read', p, e);
      }
    }
    return original.call(this, real, p, ...rest);
  };
}

module.exports = { parentOf, parseShowList, protectedPath, hiddenVisibility, linesForShow, revealHidden };
