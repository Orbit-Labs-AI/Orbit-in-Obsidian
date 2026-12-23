'use strict';

const { HISTORY_DIR, HISTORY_KEEP_MONTHS, HISTORY_VERSION, UNDOABLE, VAULT_RULES_FILE, PULL_SUPPRESS_MS } = require('./constants');
const { safeVaultPath, safePropertyKey, sameValue, sameLines } = require('./settings-core');
const { splitText, joinText, renameInRules, renameInRuleText } = require('./rules');
const { traceOps, kindAfter, checkOp } = require('./disk-move');
const { parentOf } = require('./hidden');
const { getT } = require('./strings-core');

const FIELDS = new Set('v id time sequence clock refs device type section items changes record as target archive undoes before snapshot name auto state from to partial links'.split(' '));
const SORTED = new WeakMap();
const arr = (v) => (Array.isArray(v) ? v : []);
const strLines = (v) => Array.isArray(v) && v.every((l) => typeof l === 'string');
const ruleTxt = (v) => v === null || typeof v === 'string';
const propRec = (v) => v === null || (Boolean(v) && !Array.isArray(v) && safePropertyKey(v.key) && Object.hasOwn(v, 'value'));
const historyFile = (e, store = null, place = 'log/explorer') => (store ? `${store}/${place}/${e.time.slice(0, 7)}/${e.device}.jsonl` : `${HISTORY_DIR}/${e.time.slice(0, 7)}-${e.device}.jsonl`);
const historyFileInfo = (p) => {
  const m = /(?:^|\/)(?:(\d{4}-\d{2})-([0-9a-f]{6,16})|(\d{4}-\d{2})\/([0-9a-f]{6,16}))\.jsonl$/.exec(String(p));
  return m ? { month: m[1] ?? m[3], device: m[2] ?? m[4] } : null;
};
const keptSince = (d = new Date(), m = HISTORY_KEEP_MONTHS) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - m, 1)).toISOString().slice(0, 7);
const namesPath = (ns, p) => {
  const lo = String(p).toLowerCase();
  return ns.has(lo) || ns.has(`${lo}/`);
};
const storedEntry = (e) => (e?.v !== HISTORY_VERSION ? { ...e } : Object.fromEntries(Object.entries(e).filter(([k]) => FIELDS.has(k))));
const isEntry = (e) => Boolean(e) && typeof e === 'object' && Number.isInteger(e.v) && e.v >= 1
  && typeof e.id === 'string' && Boolean(e.id)
  && typeof e.time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.time) && Number.isFinite(Date.parse(e.time))
  && typeof e.type === 'string' && typeof e.device === 'string' && /^[0-9a-f]{6,16}$/.test(e.device);
const parentIdsOf = (e) => [...arr(e?.refs), e?.undoes, e?.before, e?.snapshot].filter((id) => typeof id === 'string' && id && id !== e?.id);
const markSorted = (l) => (SORTED.set(l, l.length), l);
const sortedOnce = (es) => (SORTED.get(es) === es.length ? es : sortEntries(es));
const compatibleProperty = (c, k) => !k || [c.before, c.after].every((v) => v === null || v.key.toLowerCase() === k.toLowerCase());
const formatList = (ps, lim = 3) => getT().list(ps.slice(0, lim), Math.max(0, ps.length - lim));

const CHANGE_OK = {
  vault: (c) => ruleTxt(c.before) && ruleTxt(c.after),
  device: (c) => strLines(c.before) && strLines(c.after),
  path: (c) => safeVaultPath(c.from) && safeVaultPath(c.to) && typeof c.folder === 'boolean',
  mkdir: (c) => safeVaultPath(c.path),
  rmdir: (c) => safeVaultPath(c.path),
  property: (c) => safeVaultPath(c.path) && propRec(c.before) && propRec(c.after),
};

function namedPaths(entries, names = new Set()) {
  const add = (p) => {
    if (typeof p !== 'string' || !p) return;
    const lo = p.toLowerCase();
    names.add(lo);
    for (let s = lo.indexOf('/'); s >= 0; s = lo.indexOf('/', s + 1)) names.add(lo.slice(0, s + 1));
  };
  for (const e of entries) {
    add(e?.from);
    add(e?.to);
    for (const i of arr(e?.items)) {
      add(i?.path);
      add(i?.to);
    }
    for (const c of arr(e?.changes)) {
      add(c?.path);
      add(c?.from);
      add(c?.to);
      add(c?.into);
    }
    if (e?.state?.properties && typeof e.state.properties === 'object') {
      for (const [p, v] of Object.entries(e.state.properties)) if (v !== null) add(p);
    }
  }
  return names;
}

function actionableEntry(e) {
  if (!isEntry(e) || e.v !== HISTORY_VERSION) return false;
  if (e.type === 'rename') return safeVaultPath(e.from) && safeVaultPath(e.to);
  if (e.type === 'snapshot') {
    const s = e.state;
    return Boolean(s && ruleTxt(s.vault) && strLines(s.device) && s.properties && typeof s.properties === 'object' && !Array.isArray(s.properties)
      && (s.property === undefined || safePropertyKey(s.property))
      && Object.entries(s.properties).every(([p, v]) => safeVaultPath(p) && propRec(v)));
  }
  if ((!UNDOABLE.has(e.type) && e.type !== 'undo') || (e.type === 'undo' && (typeof e.undoes !== 'string' || e.undoes === e.id))) return false;
  return Array.isArray(e.changes) && e.changes.length > 0 && e.changes.every((c) => Boolean(c && typeof c === 'object' && CHANGE_OK[c.kind]?.(c)));
}

function parseHistory(text) {
  const out = [];
  for (const l of String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!l.trim()) continue;
    try {
      const e = JSON.parse(l);
      if (isEntry(e)) out.push(e);
    } catch {}
  }
  return out;
}

function compareEntries(a, b) {
  if (a.device === b.device && Number.isInteger(a.clock) && Number.isInteger(b.clock) && a.clock !== b.clock) return a.clock < b.clock ? -1 : 1;
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  if (a.device === b.device) {
    const seq = (e) => e.sequence ?? Number.parseInt(e.id.split('-').pop(), 36);
    const d = seq(a) - seq(b);
    if (Number.isFinite(d) && d) return d;
  }
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

function sortEntries(entries) {
  const byId = new Map();
  for (const e of entries) if (e?.id) byId.set(e.id, e);
  if (byId.size <= 1) return markSorted([...byId.values()]);
  let edges = false;
  const pars = new Map();
  const deg = new Map([...byId.keys()].map((id) => [id, 0]));
  for (const e of byId.values()) {
    const p = [...new Set(parentIdsOf(e).filter((r) => byId.has(r)))];
    for (const r of p) {
      deg.set(r, deg.get(r) + 1);
      edges = true;
    }
    pars.set(e.id, p);
  }
  if (!edges) return markSorted([...byId.values()].sort((a, b) => compareEntries(b, a)));
  const h = [];
  const sw = (i, j) => { [h[i], h[j]] = [h[j], h[i]]; };
  const push = (e) => {
    h.push(e);
    for (let i = h.length - 1, p; i > 0 && compareEntries(h[i], h[p = (i - 1) >> 1]) > 0; i = p) sw(i, p);
  };
  const pop = () => {
    const top = h[0];
    const last = h.pop();
    if (!h.length) return top;
    h[0] = last;
    for (let i = 0, m = 0;; i = m) {
      const l = 2 * i + 1;
      const r = l + 1;
      if (l < h.length && compareEntries(h[l], h[m]) > 0) m = l;
      if (r < h.length && compareEntries(h[r], h[m]) > 0) m = r;
      if (m === i) return top;
      sw(i, m);
    }
  };
  for (const [id, c] of deg) if (!c) push(byId.get(id));
  const out = [];
  const done = new Set();
  while (h.length) {
    const top = pop();
    if (done.has(top.id)) continue;
    done.add(top.id);
    out.push(top);
    for (const pid of pars.get(top.id) ?? []) {
      const n = deg.get(pid) - 1;
      deg.set(pid, n);
      if (!n && !done.has(pid)) push(byId.get(pid));
    }
  }
  if (out.length < byId.size) out.push(...[...byId.values()].filter((e) => !done.has(e.id)).sort((a, b) => compareEntries(b, a)));
  return markSorted(out);
}

function insertSortedEntry(entries, e) {
  if (!Array.isArray(entries) || !e?.id) return sortEntries(e ? [e] : []);
  const rest = entries.filter((x) => x.id !== e.id);
  const first = !rest.length || parentIdsOf(e).includes(rest[0].id) || (!parentIdsOf(rest[0]).includes(e.id) && compareEntries(e, rest[0]) > 0);
  return first ? markSorted([e, ...rest]) : sortEntries([e, ...rest]);
}

function isDesc(c, tid, byId, memo = new Map(), vis = new Set()) {
  if (!c || c.id === tid || vis.has(c.id)) return false;
  if (memo.has(c.id)) return memo.get(c.id);
  vis.add(c.id);
  const hit = parentIdsOf(c).some((p) => p === tid || isDesc(byId?.get(p), tid, byId, memo, vis));
  vis.delete(c.id);
  memo.set(c.id, hit);
  return hit;
}

function entriesNewerThan(entries, than) {
  if (!than) return [];
  const s = sortedOnce(entries);
  const i = s.findIndex((e) => e.id === than.id);
  if (i >= 0) return s.slice(0, i);
  const byId = new Map(s.map((e) => [e.id, e]));
  const memo = new Map();
  return s.filter((e) => isDesc(e, than.id, byId, memo) || (!isDesc(than, e.id, byId) && compareEntries(e, than) > 0));
}

function shouldSuppressPulledRename(entries, from, to, now = Date.now(), win = Math.max(PULL_SUPPRESS_MS * 10, 60e3)) {
  if (!Array.isArray(entries) || !from || !to) return false;
  const f = String(from).toLowerCase();
  const t = String(to).toLowerCase();
  const same = (x) => String(x?.from).toLowerCase() === f && String(x?.to).toLowerCase() === t;
  for (const e of entries) {
    if (!e) continue;
    const ms = Date.parse(e.time);
    if (Number.isFinite(ms) && now - ms > win) break;
    if ((e.type === 'rename' && same(e)) || arr(e.changes).some((c) => c?.kind === 'path' && same(c))) return true;
  }
  return false;
}

function undoneIds(entries) {
  const s = new Set();
  for (const e of entries) if (e.type === 'undo' && !e.partial && e.undoes && !s.has(e.id)) s.add(e.undoes);
  return s;
}

function renamedPath(p, from, to) {
  if (!from) return p;
  if (p === from) return to;
  if (p.length > from.length && p.charCodeAt(from.length) === 47 && p.startsWith(from)) return to + p.slice(from.length);
  const lp = p.toLowerCase();
  const lf = from.toLowerCase();
  return lp === lf ? to : lp.startsWith(`${lf}/`) ? to + p.slice(from.length) : p;
}

const laterNames = (rs, staysHere = () => false) => {
  const followed = rs.filter(({ to }) => !staysHere(to));
  return {
    path: (p) => rs.reduce((c, { from, to }) => renamedPath(c, from, to), p),
    text: (t) => followed.reduce((c, { from, to }) => renameInRuleText(c, from, to) ?? c, t ?? ''),
    lines: (l) => followed.reduce((c, { from, to }) => renameInRules(c, from, to) ?? c, l ?? []),
  };
};

function revertLines(cur, bef, aft) {
  if (sameLines(cur, aft)) return [...bef];
  if (sameLines(cur, bef)) return [...cur];
  let s = 0;
  let e = 0;
  while (s < bef.length && s < aft.length && bef[s] === aft[s]) s++;
  while (e < bef.length - s && e < aft.length - s && bef[bef.length - 1 - e] === aft[aft.length - 1 - e]) e++;
  const rem = aft.slice(s, aft.length - e);
  const ins = bef.slice(s, bef.length - e);
  if (!rem.length && !ins.length) return [...cur];
  const l = s ? aft[s - 1] : null;
  const r = e ? aft[aft.length - e] : null;
  if (!rem.length && l === null && r === null) return null;
  const hit = [];
  for (let i = 0; i <= cur.length - rem.length; i++) {
    if ((l === null || cur[i - 1] === l) && (r === null || cur[i + rem.length] === r) && rem.every((x, o) => cur[i + o] === x)) hit.push(i);
  }
  if (hit.length !== 1) return null;
  const out = [...cur];
  out.splice(hit[0], rem.length, ...ins);
  return out;
}

function revertText(cur, bef, aft) {
  const now = cur ?? '';
  if (now === (aft ?? '')) return bef ?? '';
  const ls = revertLines(splitText(now), splitText(bef), splitText(aft));
  return ls === null ? null : joinText(ls, now);
}

function diffState(cur, nxt) {
  const ch = [];
  if ((nxt.vault ?? '') !== (cur.vault ?? '')) ch.push({ kind: 'vault', before: cur.vault ?? null, after: nxt.vault ?? '' });
  if (!sameLines(nxt.device, cur.device)) ch.push({ kind: 'device', before: [...cur.device], after: [...nxt.device] });
  for (const [path, value] of nxt.properties) {
    const now = cur.property(path);
    if (now !== undefined && !sameValue(now, value)) ch.push({ kind: 'property', path, before: now, after: value });
  }
  return ch;
}

function reversePath(change, later) {
  const name = (path) => path.slice(path.lastIndexOf('/') + 1);
  const from = later.path(change.to);
  const parent = later.path(parentOf(change.from));
  const base = name(from) === name(change.to) ? name(change.from) : name(from);
  return { kind: 'path', from, to: parent ? `${parent}/${base}` : base, folder: change.folder };
}

function planRevert(entries, targets, cur, { device = null, force = false } = {}) {
  if (entries.some((e) => !actionableEntry(e))) return { changes: [], skipped: [], blocked: true };
  const rs = [];
  const props = new Map();
  const skip = new Map();
  const ops = [];
  const refused = [];
  let links = null;
  const kind = typeof cur.kind === 'function' ? cur.kind : () => null;
  let vault = cur.vault ?? '';
  let lines = [...cur.device];
  for (const e of entries) {
    if (e.type === 'rename') {
      if (typeof e.from === 'string' && typeof e.to === 'string') rs.unshift(e);
      continue;
    }
    const cs = arr(e.changes);
    if (!targets.has(e.id) || (e.partial && (e.undoes ?? e.before) === entries.at(-1)?.id)) {
      rs.unshift(...cs.filter((c) => c?.kind === 'path'));
      continue;
    }
    const later = laterNames(rs, cur.staysHere);
    if (Array.isArray(e.links)) {
      links ??= new Map();
      for (const item of e.links) {
        if (!safeVaultPath(item?.path)) continue;
        const path = traceOps(ops, later.path(item.path)).path;
        if (!path) continue;
        const targets = links.get(path) ?? new Map();
        for (const pair of arr(item.targets)) {
          if (!Array.isArray(pair)) continue;
          const [at, before, after] = pair;
          if (!Number.isSafeInteger(at) || typeof before !== 'string' || typeof after !== 'string') continue;
          const next = targets.get(at);
          if (!next || next.before === after) targets.set(at, { before, after: next?.after ?? after });
        }
        if (targets.size) links.set(path, targets);
      }
    }
    const renames = laterNames(rs.filter((r) => parentOf(r.from) === parentOf(r.to)));
    const back = new Map(cs.filter((c) => c.kind === 'path').map((c) => [c, reversePath(c, later)]));
    const aliases = [];
    for (const [c, op] of back) {
      const from = later.path(c.from);
      if (from !== op.to) aliases.push({ from, to: op.to });
    }
    const earlier = aliases.length ? laterNames([...rs, ...aliases], cur.staysHere) : later;
    const notes = [];
    for (const c of [...cs].reverse()) {
      if (c.kind === 'vault') {
        const n = force ? earlier.text(c.before) : revertText(vault, earlier.text(c.before), later.text(c.after));
        if (n === null) notes.unshift({ p: VAULT_RULES_FILE, s: 'changed' });
        else vault = n;
      } else if (c.kind === 'device' && e.device === device) {
        const n = force ? earlier.lines(c.before) : revertLines(lines, earlier.lines(c.before), later.lines(c.after));
        if (n === null) notes.unshift({ p: 'device rules', s: 'changed' });
        else lines = n;
      } else if (c.kind === 'property' && typeof c.path === 'string') {
        const pl = later.path(c.path);
        const p = traceOps(ops, pl).path ?? null;
        const now = p === null ? undefined : props.has(p) ? props.get(p) : cur.property(p);
        if (now === undefined) notes.unshift({ p: p ?? pl, s: 'missing' });
        else if (!compatibleProperty(c, cur.key) || (!force && !sameValue(now, c.after))) notes.unshift({ p, s: 'changed' });
        else notes.unshift({ p, v: c.before ?? null });
      } else if (c.kind === 'path') {
        const op = back.get(c);
        if (op.from === op.to) continue;
        if (e.archive === true || c.archive === true) op.archive = true;
        const moved = parentOf(op.from) !== renames.path(parentOf(c.to));
        const r = !force && moved ? 'changed' : checkOp(ops, op, kind);
        if (r) refused.push({ path: op.from, reason: r });
        else ops.push(op);
      } else if (c.kind === 'mkdir') {
        const p = later.path(c.path);
        if (kindAfter(ops, p, kind) === 'folder') ops.push({ kind: 'rmdir', path: p });
      } else if (c.kind === 'rmdir') {
        const op = { kind: 'mkdir', path: later.path(c.path) };
        const r = checkOp(ops, op, kind);
        if (r && r !== 'present') refused.push({ path: op.path, reason: r });
        else if (!r) ops.push(op);
      }
    }
    rs.push(...aliases);
    for (const n of notes) {
      if (n.s) skip.set(n.p, n.s);
      else if (n.p) {
        props.set(n.p, n.v);
        skip.delete(n.p);
      }
    }
  }
  const skipped = [...skip].map(([path, reason]) => ({ path, reason }));
  return refused.length ? { changes: [], skipped, refused } : { changes: diffState(cur, { vault, device: lines, properties: props }), skipped, ...(ops.length ? { ops } : {}), ...(links ? { links } : {}) };
}

function planSnapshot(snap, renames, cur, { device = null } = {}) {
  const ok = (e) => (e?.kind === 'path' ? safeVaultPath(e.from) && safeVaultPath(e.to) : actionableEntry(e));
  if (!actionableEntry(snap) || renames.some((e) => !ok(e))) return { changes: [], skipped: [], blocked: true };
  const s = snap.state;
  if (cur.key && s.property && cur.key.toLowerCase() !== s.property.toLowerCase()) return { changes: [], skipped: [], blocked: true };
  const later = laterNames(renames, cur.staysHere);
  const props = new Map();
  const skipped = [];
  for (const [raw, v] of Object.entries(s.properties)) {
    const p = later.path(raw);
    if (cur.property(p) === undefined) skipped.push({ path: p, reason: 'missing' });
    else if (!compatibleProperty({ before: v, after: null }, cur.key)) skipped.push({ path: p, reason: 'changed' });
    else props.set(p, v);
  }
  return {
    changes: diffState(cur, {
      vault: later.text(s.vault),
      device: snap.device === device && Array.isArray(s.device) ? later.lines(s.device) : [...cur.device],
      properties: props,
    }),
    skipped,
  };
}

function lineCounts(ch) {
  if (!ch) return [0, 0];
  const of = (v) => (Array.isArray(v) ? v : splitText(v)).filter((l) => typeof l === 'string' && l.trim());
  const ex = (a, b) => {
    const m = new Map();
    for (const l of b) m.set(l, (m.get(l) ?? 0) + 1);
    return a.filter((l) => {
      const n = m.get(l) ?? 0;
      return n > 0 ? (m.set(l, n - 1), false) : true;
    }).length;
  };
  const b = of(ch.before);
  const a = of(ch.after);
  return [ex(a, b), ex(b, a)];
}

function formatTime(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return Number.isNaN(d.getTime()) ? String(iso) : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function describeEntry(e, byId = new Map(), device = null, seen = new Set()) {
  const T = getT();
  const tx = T.entry;
  if (seen.has(e.id) || e.v > HISTORY_VERSION) return tx.unknown;
  seen.add(e.id);
  const its = () => formatList(arr(e.items).filter((i) => typeof i?.path === 'string').map((i) => i.path));
  const map = {
    move: () => tx.move(T.section[e.section] ?? e.section, its()),
    create: () => tx.create(T.section[e.section] ?? e.section, its()),
    fold: () => (e.as === 'audit' ? (e.record === false ? tx.unaudit : tx.audit) : (e.record === false ? tx.unfold : tx.fold))(its()),
    drop: () => (e.archive ? tx.archive(its()) : tx.drop(e.target || T.vaultRoot, its())),
    rules: () => {
      const ch = arr(e.changes).find((i) => i && (i.kind === 'vault' || i.kind === 'device'));
      const [a, r] = lineCounts(ch);
      return ch?.kind === 'device' ? tx.deviceRules(e.device === device, a, r) : tx.vaultRules(a, r);
    },
    share: () => tx.share,
    resolve: () => tx.resolve,
    undo: () => {
      const t = byId.get(e.undoes);
      const o = t?.type === 'undo' ? byId.get(t.undoes) : t;
      return (t?.type === 'undo' ? tx.redo : tx.undo)(o ? describeEntry(o, byId, device, seen) : null);
    },
    restore: () => (e.snapshot ? tx.restoreSnapshot(byId.get(e.snapshot)?.name ?? null) : tx.restoreBefore(byId.get(e.before) ? formatTime(byId.get(e.before).time) : null)),
    snapshot: () => (e.auto === 'first' ? tx.first : tx.snapshot(e.name ?? null)),
    rename: () => tx.rename(e.from, e.to),
  };
  return map[e.type]?.() ?? tx.unknown;
}

module.exports = {
  historyFile, historyFileInfo, keptSince, namedPaths, namesPath, storedEntry, isEntry, actionableEntry,
  parseHistory, parentIdsOf, compareEntries, sortEntries, insertSortedEntry, entriesNewerThan,
  shouldSuppressPulledRename, undoneIds, laterNames, revertLines, revertText, planRevert, planSnapshot,
  lineCounts, formatTime, describeEntry, renamedPath, compatibleProperty, formatList,
};
