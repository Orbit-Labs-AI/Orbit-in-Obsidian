'use strict';

const { UNDOABLE } = require('./constants');
const { isEntry } = require('./history');
const { rulePath } = require('./rules');
const { sameLines } = require('./settings-core');

const KEY = 'split-explorer-own-history';
const KEPT_LENGTH = 400_000;
const list = (v) => (Array.isArray(v) ? v : []);
const named = (paths) => paths.filter((p) => typeof p === 'string' && p);
const linePaths = (lines) => list(lines).map(rulePath);
const changePaths = (c) => [c.path, c.from, c.to, c.into];
const itemPaths = (i) => [i.path, i.to];
const readable = (text) => { try { return decodeURI(text); } catch { return text; } };
const linkPaths = (link) => [link.path, ...list(link.targets).flatMap(([, before, after]) => [before, after])
  .map((to) => readable(String(to ?? '')).replace(/^(?:\.{0,2}\/)+/, '').replace(/#.*$/s, ''))];

function pathsIn({ from, to, target, items, changes, links, state }) {
  return named([
    from, to, target, ...list(items).flatMap(itemPaths), ...list(links).flatMap(linkPaths),
    ...list(changes).flatMap((c) => [...changePaths(c), ...(c.kind === 'device' ? [...linePaths(c.before), ...linePaths(c.after)] : [])]),
    ...linePaths(state?.device), ...Object.keys(state?.properties ?? {}),
  ]);
}

function teamPart(entry, staysHere) {
  if (!pathsIn(entry).some(staysHere)) return entry;
  if (entry.type === 'rename') return null;
  const isShared = (paths) => !named(paths).some(staysHere);
  const lines = (ls) => ls.filter((l) => isShared([rulePath(l)]));
  const { target, items, links, state, ...rest } = entry;
  if (state) {
    const properties = Object.fromEntries(Object.entries(state.properties).filter(([p]) => isShared([p])));
    return { ...rest, state: { ...state, device: lines(state.device), properties } };
  }
  const changes = entry.changes
    .map((c) => (c.kind === 'device' ? { ...c, before: lines(c.before), after: lines(c.after) } : c))
    .filter((c) => (c.kind === 'device' ? !sameLines(c.before, c.after) : isShared(changePaths(c))));
  if (!changes.length) return null;
  const shown = items?.filter((i) => isShared(itemPaths(i)));
  const known = links?.filter((link) => isShared(linkPaths(link)));
  const isEmptied = !isShared([target]) || (items?.length && !shown.length);
  return isEmptied && UNDOABLE.has(entry.type) ? { ...rest, type: 'rules', changes } : {
    ...rest, ...(target === undefined ? {} : { target }), ...(shown ? { items: shown } : {}), changes, ...(known ? { links: known } : {}),
  };
}

class OwnHistory {
  constructor(app) { this.app = app; }
  list() {
    try { return list(this.app.loadLocalStorage?.(KEY)).filter(isEntry); } catch { return []; }
  }
  keep(entry) {
    let length = 0;
    this.save([entry, ...this.list().filter((e) => e.id !== entry.id)]
      .filter((e, i) => (length += JSON.stringify(e).length) <= KEPT_LENGTH || !i));
  }
  prune(since) {
    const all = this.list();
    const kept = all.filter((e) => e.time.slice(0, 7) >= since || (e.type === 'snapshot' && e.name));
    if (kept.length < all.length) this.save(kept);
  }
  save(entries) { this.app.saveLocalStorage?.(KEY, entries.length ? entries : null); }
}

module.exports = { OwnHistory, pathsIn, teamPart };
