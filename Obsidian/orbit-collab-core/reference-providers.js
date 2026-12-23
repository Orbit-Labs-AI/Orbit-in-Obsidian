"use strict";

const { isReviewDecision } = require("../orbit-core/collab/core-constants");
const { linkedPages, whenTaskLinked, whenWritten } = require("../orbit-core/collab/page-links");
const { canEdit } = require("../orbit-core/collab/permissions");
const { waitsFor } = require("../orbit-core/collab/review-waits");
const { todayIso } = require("../orbit-core/runtime/dates");
const { KIND, T, O, A } = require("./lifecycle-records");
const { linkedPath } = require("./review-pages");

const F = Object.freeze;
const S = s => s.split(" ");
const CATEGORIES = F(S("tasks chain decisions reviews comments mentions notifications reminders attachments background"));
const DSTATES = S("live archived deleted missing");
const RSTATES = S("active archived hidden");
const CHOICES = S("keep archive delete");
const FOLLOWS = S("rename archive restore delete");
const WR = ["person", "derived"];
const ISO0 = /^\d{4}-\d{2}-\d{2}T/;

const nfc = p => (typeof p === "string" ? p.normalize("NFC") : "");
const low = v => String(v).toLowerCase();
const norm = p => nfc(String(p)).toLowerCase();
const base = p => T(p).split("/").at(-1) || "";
const dir = p => { const i = T(p).lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
const stem = p => base(p).replace(/\.md$/i, "");
const sub = (p, f) => p === f || p.startsWith(f + "/");
const err = e => String(e?.message || e || "Error");
const isMd = p => /\.md$/i.test(p);
const isDir = f => Array.isArray(f?.children);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const iso = (a, b) => {
  const x = String(a || ""), y = String(b || "");
  if (ISO0.test(x) && ISO0.test(y)) { const d = Date.parse(x) - Date.parse(y); if (Number.isFinite(d)) return d; }
  return cmp(x, y);
};
const byIso = (a, b) => iso(a.at, b.at) || cmp(a.id, b.id);
const safe = (fn, d) => { try { return fn() ?? d; } catch { return d; } };
const push = (m, k, v) => { const l = m.get(k); l ? l.push(v) : m.set(k, [v]); };
const add = (m, k, v) => { const s = m.get(k); s ? s.add(v) : m.set(k, new Set([v])); };
const cut = (v, m = 80) => {
  const s = T(v).replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, a, b) => b || a).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_~>#]+/g, "").replace(/\s+/g, " ").trim();
  return s.length > m ? s.slice(0, m - 1) + "…" : s;
};
const keyOf = (k, id) => k + ":" + id;
const pathKey = nfc;
const ref = v => (typeof v === "string" ? v : v?.kind && v.id ? keyOf(v.kind, v.id) : "");
const uniq = (l, fn) => [...new Set(A(l).map(fn).filter(Boolean))];
const pointersOf = n => (n.home?.subject ? [n.home.key, ...n.refs] : n.refs);
const attUsers = (g, k, live) => [...(g.usersOf.get(k) || [])].filter(live).length;
const mayMissUses = known => Boolean(known.unchecked?.length || known.linksUnread);
function unshown(attachments, { impact, g }) {
  const shown = new Set(impact.attachments.collected.map(({ key }) => key));
  return g && mayMissUses(g) ? attachments.collected.filter(({ key }) => !shown.has(key)) : [];
}
const allow = (n, c) => (c === "keep" ? n.may.keep || n.may.rescue : c === "delete" ? n.may.delete : n.may.archive);
const isLocked = (n, reason) => !n.may.archive && reason !== "home" && reason !== "owner";

function buildGraph({ documents = [], records = [], links = [], uses = [] } = {}) {
  const docs = new Map(), nodes = new Map();
  for (const d of documents) {
    const k = pathKey(d?.path);
    if (k) docs.set(k, { key: k, path: d.path, state: DSTATES.includes(d.state) ? d.state : "missing", attachment: d.attachment === true, managed: d.managed === true });
  }
  for (const r of records) {
    if (nodes.size >= 5e5 || !r || !T(r.kind) || !T(r.id)) continue;
    const key = keyOf(r.kind, r.id);
    if (nodes.has(key)) continue;
    const hp = pathKey(r.home?.path), home = hp ? { key: hp, path: r.home.path, subject: r.home.subject !== false } : null, of = ref(r.of);
    nodes.set(key, {
      key, kind: r.kind, id: r.id, category: CATEGORIES.includes(r.category) ? r.category : "background", title: T(r.title), owner: T(r.owner),
      people: uniq(r.people, T), state: RSTATES.includes(r.state) ? r.state : "active", status: T(r.status), written: WR.includes(r.written) ? r.written : "person",
      home, refs: uniq(r.refs, pathKey).filter(x => !home?.subject || x !== home.key), chain: uniq(r.chain, ref).filter(x => x !== key),
      of: of && of !== key ? of : "", pinned: r.pinned === true,
      may: { keep: r.may?.keep !== false, archive: r.may?.archive !== false, delete: r.may?.delete === true, rescue: r.may?.rescue === true },
      incharge: T(r.incharge), detail: O(r.detail) ? { ...r.detail } : null,
    });
  }
  const downstream = new Map(), upstream = new Map(), dependents = new Map();
  const linksIn = new Map(), usersOf = new Map(), usesOf = new Map();
  for (const n of nodes.values()) {
    for (const x of n.chain) { add(downstream, n.key, x); add(upstream, x, n.key); }
    if (n.of) add(dependents, n.of, n.key);
  }
  for (const e of links) {
    const a = pathKey(e?.from), b = pathKey(e?.to);
    if (a && b && a !== b) add(linksIn, b, a);
  }
  for (const e of uses) {
    const a = pathKey(e?.from), b = pathKey(e?.to);
    if (a && b && a !== b) { add(usersOf, b, a); add(usesOf, a, b); }
  }
  return { docs, nodes, downstream, upstream, dependents, linksIn, usersOf, usesOf };
}

function evaluate(g, { removed = new Set(), pins = new Set(), archived = new Set() } = {}) {
  const docLive = k => !removed.has(k) && g.docs.get(k)?.state === "live";
  const live = new Map(), dead = new Map(), free = new Set();
  const nbrs = k => [...(g.downstream.get(k) || []), ...(g.upstream.get(k) || [])].filter(x => g.nodes.has(x) && !g.nodes.get(x).of);
  for (const n of g.nodes.values()) {
    const ps = pointersOf(n);
    if (n.state !== "active" || archived.has(n.key)) dead.set(n.key, "inactive");
    else if (n.home && !docLive(n.home.key)) dead.set(n.key, "home");
    else if (n.of) continue;
    else if (n.pinned || pins.has(n.key)) live.set(n.key, "pinned");
    else if (ps.length) { const ok = ps.some(docLive); (ok ? live : dead).set(n.key, ok ? "document" : "documents"); }
    else if (!nbrs(n.key).length) live.set(n.key, "independent");
    else free.add(n.key);
  }
  const done = new Set();
  for (const s of free) if (!done.has(s)) {
    const fam = [], anc = new Set(), q = [s];
    done.add(s);
    while (q.length) {
      const k = q.pop();
      fam.push(k);
      for (const x of nbrs(k)) {
        if (free.has(x)) { if (!done.has(x)) { done.add(x); q.push(x); } }
        else anc.add(x);
      }
    }
    const r = !anc.size ? "independent" : [...anc].some(k => live.has(k)) ? "downstream" : "";
    for (const k of fam) (r ? live : dead).set(k, r || "chain");
  }
  const q = [...g.nodes.values()].filter(n => !n.of).map(n => n.key), seen = new Set();
  for (let i = 0; i < q.length; i++) for (const c of g.dependents.get(q[i]) || []) {
    if (seen.has(c)) continue;
    seen.add(c);
    q.push(c);
    if (!dead.has(c)) (live.has(q[i]) ? live : dead).set(c, "owner");
  }
  for (const n of g.nodes.values()) if (!live.has(n.key) && !dead.has(n.key)) dead.set(n.key, "owner");
  return { live, dead, docLive, livePointers: n => pointersOf(n).filter(docLive).length };
}

function plan(g, { action = "archive", paths = [], choices = new Map(), facts = {}, refused = () => null } = {}) {
  const rem = new Set();
  for (const t of uniq(paths, pathKey)) {
    if (g.docs.has(t)) rem.add(t);
    else for (const k of g.docs.keys()) if (sub(k, t)) rem.add(k);
  }
  const exp = choices instanceof Map ? choices : new Map(Object.entries(choices || {}));
  const p0 = new Set(facts.kept || []), a0 = new Set(facts.archived || []);
  const bef = evaluate(g, { pins: p0, archived: a0 }), base = evaluate(g, { removed: rem, pins: p0, archived: a0 });
  const lost = new Set([...bef.live.keys()].filter(k => !base.live.has(k))), pins = new Set(p0), arch = new Set(a0);
  for (const k of lost) {
    const n = g.nodes.get(k), r = base.dead.get(k) || "owner", v = exp.get(k);
    if (r === "owner" || (r === "home" && !n.may.rescue)) continue;
    if ((v === "archive" || v === "delete") && allow(n, v)) arch.add(k);
    else if (!n.may.archive || (v === "keep" && n.may.keep)) pins.add(k);
  }
  const aft = evaluate(g, { removed: rem, pins, archived: arch }), dp = r => g.docs.get(r)?.path || r;
  const items = [], shared = [], links = [], attachments = { collected: [], shared: [] };
  for (const k of lost) {
    const n = g.nodes.get(k), r = base.dead.get(k) || "owner", locked = isLocked(n, r);
    const v = exp.get(k), kept = aft.live.has(k);
    const choice = r === "owner" ? (kept ? "keep" : "archive")
      : r === "home" && !n.may.rescue ? "archive" : CHOICES.includes(v) && allow(n, v) ? v : kept || !n.may.archive ? "keep" : "archive";
    const pick = r === "owner" ? false : r === "home" ? n.may.rescue : n.may.keep || n.may.delete;
    const via = r === "chain" || r === "documents" ? [...new Set([...(g.downstream.get(k) || []), ...(g.upstream.get(k) || [])].filter(x => lost.has(x)))] : [];
    items.push({
      key: k, kind: n.kind, id: n.id, category: r === "chain" ? "chain" : n.category, reason: r, of: n.of,
      before: bef.livePointers(n), after: base.livePointers(n), via, documents: pointersOf(n).filter(x => rem.has(x)).map(dp),
      choice, kept, fixed: locked || !pick, locked, incharge: locked ? n.incharge || n.owner : "",
    });
  }
  for (const k of bef.live.keys()) if (!lost.has(k)) {
    const n = g.nodes.get(k), h = pointersOf(n).filter(x => rem.has(x) && bef.docLive(x));
    if (h.length && base.livePointers(n)) shared.push({ key: k, kind: n.kind, id: n.id, category: n.category, before: bef.livePointers(n), after: base.livePointers(n), documents: h.map(dp) });
  }
  const tAtt = new Set();
  for (const d of rem) {
    for (const x of g.usesOf.get(d) || []) tAtt.add(x);
    for (const f of g.linksIn.get(d) || []) if (!rem.has(f) && bef.docLive(f)) links.push({ from: dp(f), to: dp(d) });
  }
  for (const k of tAtt) {
    const n = g.docs.get(k);
    if (!n || n.state !== "live" || rem.has(k)) continue;
    const ub = attUsers(g, k, bef.docLive), ua = attUsers(g, k, base.docLive);
    if (!ub) continue;
    const users = [...(g.usersOf.get(k) || [])].filter(u => rem.has(u)).map(dp);
    if (ua) attachments.shared.push({ key: k, path: n.path, before: ub, after: ua, users });
    else if (mayMissUses(g)) Object.assign(attachments, { unchecked: g.unchecked, linksUnread: g.linksUnread });
    else {
      const v = exp.get("attachment:" + k), no = refused(n.path);
      const choice = no || v === "keep" ? "keep" : v === "archive" || (v === "delete" && action === "delete") ? v : "archive";
      attachments.collected.push({ key: k, path: n.path, before: ub, after: 0, users, choice, ...(no ? { locked: true, incharge: A(no.owners)[0] || "" } : {}) });
    }
  }
  const counts = Object.fromEntries(CATEGORIES.map(c => [c, { items: 0, keep: 0, archive: 0, delete: 0 }]));
  for (const i of items) if (!i.of) { counts[i.category].items++; counts[i.category][i.choice]++; }
  for (const a of attachments.collected) { counts.attachments.items++; counts.attachments[a.choice]++; }
  return {
    action, documents: [...rem].map(k => g.docs.get(k)).filter(Boolean).map(({ path, state }) => ({ path, state })),
    items, shared, attachments, links, counts, affected: items.length > 0 || mayMissUses(attachments) || attachments.collected.some(a => !a.locked),
  };
}

function scc(g, keys) {
  const idx = new Map(), lo = new Map(), st = [], on = new Set(), out = [];
  let c = 0;
  const pushN = (wk, v) => {
    idx.set(v, c);
    lo.set(v, c++);
    st.push(v);
    on.add(v);
    wk.push([v, [...(g.downstream.get(v) || [])].filter(x => keys.has(x)), 0]);
  };
  for (const r of keys) if (!idx.has(r)) {
    const wk = [];
    pushN(wk, r);
    while (wk.length) {
      const fr = wk.at(-1), nd = fr[0];
      if (fr[2] < fr[1].length) {
        const ch = fr[1][fr[2]++];
        if (!idx.has(ch)) pushN(wk, ch);
        else if (on.has(ch)) lo.set(nd, Math.min(lo.get(nd), idx.get(ch)));
        continue;
      }
      wk.pop();
      if (wk.length) lo.set(wk.at(-1)[0], Math.min(lo.get(wk.at(-1)[0]), lo.get(nd)));
      if (lo.get(nd) === idx.get(nd)) {
        const comp = [];
        for (let it; (it = st.pop()) !== undefined;) { on.delete(it); comp.push(it); if (it === nd) break; }
        if (comp.length > 1 || g.downstream.get(nd)?.has(nd)) out.push(comp.sort());
      }
    }
  }
  return out;
}

function scan(g, { facts = {} } = {}) {
  const st = evaluate(g, { pins: new Set(facts.kept || []), archived: new Set(facts.archived || []) }), out = [], cyc = new Set();
  for (const n of g.nodes.values()) if (n.state === "active") {
    const ps = pointersOf(n);
    for (const r of n.home && !n.home.subject ? [...ps, n.home.key] : ps) {
      const d = g.docs.get(r);
      if (!d || d.state === "missing") out.push({ type: "dangling", key: n.key, kind: n.kind, id: n.id, path: d?.path || r, written: n.written });
    }
    if (n.of && (!g.nodes.has(n.of) || (g.nodes.get(n.of).state !== "active" && n.written === "derived"))) {
      out.push({ type: "orphan", key: n.key, kind: n.kind, id: n.id, owner: n.of, written: n.written });
    }
    for (const x of n.chain) if (!g.nodes.has(x)) out.push({ type: "dangling-record", key: n.key, kind: n.kind, id: n.id, target: x, written: n.written });
    if (!n.of && !ps.length && n.chain.length && (!st.live.has(n.key) || st.live.get(n.key) === "independent")) cyc.add(n.key);
  }
  for (const keys of scc(g, cyc)) out.push({ type: "cycle", keys });
  for (const [k, r] of st.dead) {
    const n = g.nodes.get(k);
    if (!n || n.state !== "active" || r === "inactive" || r === "owner" || r === "home") continue;
    const ps = pointersOf(n);
    if (!ps.length || !ps.every(x => !g.docs.has(x) || g.docs.get(x).state === "missing")) {
      out.push({ type: "leak", key: k, kind: n.kind, id: n.id, reason: r, written: n.written, owner: n.owner || n.incharge });
    }
  }
  if (!mayMissUses(g)) for (const d of g.docs.values()) if (d.attachment && d.state === "live" && !d.managed && !attUsers(g, d.key, st.docLive)) {
    out.push({ type: "orphan-attachment", path: d.path, users: [...(g.usersOf.get(d.key) || [])].map(u => g.docs.get(u)?.path || u) });
  }
  return out;
}

const done = s => s === "done" || s === "canceled";
const fol = (c, p, written = null) => (typeof p === "string" && p ? safe(() => c.resolve?.(p, written) ?? p, p) : "");
const placesIn = (c, p, written) => safe(() => c.places?.(p, written), null) ?? [fol(c, p, written)];
function pagesOfTask(c, task) {
  const { links, note } = task.values || {}, moved = task.movedLinks || {}, written = whenTaskLinked(task);
  const pagesOf = (shown, stored) => stored.flatMap(path => (path === shown ? placesIn(c, path, written) : [shown]));
  const linked = A(links).flatMap(shown => pagesOf(shown, Object.hasOwn(moved, shown) ? moved[shown] : [shown]));
  return [...linked, ...(note && note !== T(task.source?.path) ? pagesOf(note, [task.movedNote || note]) : [])];
}
const nat = c => A(c.native).filter(r => r && typeof r.id === "string");
const nk = r => (r.nativeKind === "mention" || r.nativeKind === "request" ? "mention" : "task");
const J = (c, k) => A(c.journal?.[k]);
const canOwn = (c, own) => c.admin === true || (Boolean(T(c.actor)) && own === T(c.actor));
const actNat = c => nat(c).filter(r => r.values?.archived !== true && !done(r.values?.status));
const openDec = c => J(c, "decision").filter(r => !r.archived && r.values?.status === "open");
const NK = { keep: false }, FL = ["follows", "follows", "follows", "follows"];
const def = (kind, category, written, fn, f = FL) => ({
  kind, category, written,
  follows: { rename: f[0], archive: f[1], restore: f[2], delete: f[3] },
  list: c => (fn(c) || []).map(r => ({ kind, category, written, ...r })),
});

function validProvider(p) {
  if (!O(p)) throw new TypeError("provider");
  for (const k of S("kind category written follows list")) if (!(k in p)) throw new TypeError(k);
  if (typeof p.kind !== "string" || !KIND.test(p.kind) || typeof p.list !== "function") throw new TypeError("provider");
  for (const k of FOLLOWS) if (typeof p.follows?.[k] !== "string" || !p.follows[k]) throw new TypeError(`${p.kind} follows a ${k}`);
  return F({ ...p, follows: F({ ...p.follows }) });
}

function createRegistry(init = []) {
  const m = new Map();
  const reg = {
    register(p) {
      const v = validProvider(p);
      if (m.has(v.kind)) throw new Error(v.kind + " exists already");
      m.set(v.kind, v);
      return () => { if (m.get(v.kind) === v) m.delete(v.kind); };
    },
    get: k => m.get(k) || null,
    kinds: () => [...m.keys()],
    declarations: () => [...m.values()].map(({ kind, category, written, follows }) => ({ kind, category, written, follows })),
    records(c) {
      const o = [];
      for (const p of m.values()) try { o.push(...(p.list(c) || [])); } catch (e) { c?.onProviderError?.(p.kind, e); }
      return o;
    },
  };
  init.forEach(p => reg.register(p));
  return reg;
}

function builtInProviders() {
  const K = keyOf, ks = (k, xs) => A(xs).map(x => K(k, x));
  return [
    def("task", "tasks", "person", c => {
      const all = nat(c), recs = all.filter(r => nk(r) === "task");
      const seen = new Set(recs.map(r => r.id));
      const jt = J(c, "task").filter(r => r && !seen.has(r.id)), kids = new Map();
      for (const r of [...all, ...jt]) { const p = T(r.parentId || r.values?.parentId); if (p) push(kids, p, r.id); }
      return [...recs, ...jt].map(r => {
        const v = r.values || {}, src = T(r.source?.path), isN = Boolean(src), nt = isN && c.taskNotePath?.(src) === true;
        return {
          id: r.id, title: v.title, owner: v.owner, people: A(r.assignees).length ? r.assignees : v.assignee ? [v.assignee] : [],
          state: v.archived === true ? "archived" : "active", status: v.status,
          home: isN ? { path: src, subject: c.personalTaskPath?.(src) !== true && !nt } : null,
          refs: pagesOfTask(c, r),
          chain: [
            ...ks("task", kids.get(r.id)), ...ks("task", v.related), ...ks("task", v.blockedBy),
            ...(v.decisionId ? [K("decision", v.decisionId)] : []), ...ks("mention", v.mentions),
          ],
          may: { archive: canEdit(r, c.actor) && (!isN || safe(() => (c.canEdit ? c.canEdit(src) !== false : true), false)) },
          incharge: (v.permission !== "owner" && T(v.assignee)) || T(v.owner),
          detail: { step: isN && !nt ? "fact" : "field" },
        };
      });
    }, ["moves", "fact/field", "revives", "archive"]),
    def("mention", "mentions", "person", c => nat(c).filter(r => nk(r) === "mention").map(r => ({
      id: r.id, title: [...A(r.assignees).map(l => "@" + l), cut(r.values?.title)].join(" ").trim(),
      owner: r.values?.owner, people: r.assignees, state: r.values?.archived === true ? "archived" : "active", status: r.values?.status,
      home: { path: T(r.source?.path) }, may: { keep: false, rescue: !done(r.values?.status) && A(r.assignees).length > 0 },
      detail: { line: Number.isInteger(r.source?.line) ? r.source.line : -1 },
    })), ["moves", "promote", "restores", "archive"]),
    def("decision", "decisions", "person", c => {
      const hooks = new Map();
      for (const x of A(c.reviews)) if (T(x?.decisionId) && T(x?.path)) push(hooks, x.decisionId, x.path);
      return J(c, "decision").map(r => {
        const v = r.values || {}, own = T(v.owner || r.owner), ok = canOwn(c, own);
        const pg = isReviewDecision(v) ? linkedPath(v.rationale) : "";
        return {
          id: r.id, category: pg ? "reviews" : "decisions", title: v.title, owner: own, people: v.eligible,
          state: r.archived ? "archived" : "active", status: v.status,
          refs: [fol(c, pg, whenWritten(r, "rationale")), ...linkedPages(r, c.moves, (p, written) => fol(c, p, written)).values(), ...[...(hooks.get(r.id) || []), ...A(c.decisionHomes?.(r.id))].map(x => fol(c, x))],
          chain: [...(v.taskId ? [K("task", v.taskId)] : []), ...A(v.links).filter(l => l?.kind === "task" || l?.kind === "decision").map(l => K(l.kind, l.target))],
          may: { keep: !pg, archive: ok, delete: ok }, incharge: own,
        };
      });
    }, ["moves", "flag", "unflag", "purge"]),
    def("review", "reviews", "derived", c => A(c.reviews).filter(r => r && T(r.path)).map(r => ({
      id: r.path, title: r.title, owner: r.requester, people: r.reviewers, status: r.state,
      home: { path: r.path }, chain: r.decisionId ? [K("decision", r.decisionId)] : [], may: NK,
    }))),
    def("comment", "comments", "person", c => J(c, "comment").map(r => {
      const v = r.values || {}, own = T(v.owner || r.owner), rt = !v.parentId, dr = rt && v.documentId === r.id;
      const p = dr ? fol(c, T(v.anchor?.path), whenWritten(r, "anchor")) : "", q = dr ? cut(v.anchor?.quote || v.anchor?.exact || v.anchor?.text, 24) : "";
      return {
        id: r.id, title: [cut(v.text, 60), q ? `· 「${q}」` : ""].join(" ").trim(), owner: own, people: own ? [own] : [],
        state: v.deleted === true || r.hidden ? "hidden" : "active", status: v.resolved ? "resolved" : "open",
        home: dr && p ? { path: p } : null,
        of: !rt ? K("comment", v.parentId) : v.taskId ? K("task", v.taskId) : v.decisionId ? K("decision", v.decisionId) : "",
        may: { keep: dr && !v.resolved, delete: dr && canOwn(c, own), rescue: dr && !v.resolved },
        incharge: own,
      };
    }), ["moves", "follows", "restores", "purge"]),
    ...[
      ["ballot", "decisions", "person", c => J(c, "ballot").map(r => ({ id: r.id, owner: r.values?.owner, of: K("decision", T(r.values?.decisionId)), may: NK }))],
      ["reaction", "comments", "person", c => J(c, "reaction").map(r => ({ id: r.id, owner: r.values?.owner, of: K("comment", T(r.values?.commentId)), may: NK }))],
      ["position", "background", "derived", c => A(c.boards).filter(n => n && T(n.id)).map(n => ({ id: n.id, of: K("task", n.id), may: NK }))],
      ["anchor", "background", "derived", c => A(c.anchors).filter(e => e && T(e.topic)).map(e => ({ id: T(e.file) || e.topic, of: K("comment", e.topic), may: NK }))],
    ].map(a => def(...a)),
    def("todo", "notifications", "derived", c => {
      const o = [];
      const put = (k, id, ps) => {
        for (const l of A(ps).slice(0, 50)) if (typeof l === "string" && l) o.push({ id: `${K(k, id)}>${l}`, owner: l, people: [l], of: K(k, id), may: NK });
      };
      for (const r of actNat(c)) put(nk(r), r.id, r.assignees);
      for (const r of A(c.reviews)) if (r && T(r.path)) {
        const info = { ...r, reviewers: A(r.reviewers), authors: A(r.authors) };
        const people = new Set([...info.reviewers, ...info.authors, r.requester]);
        put("review", r.path, [...people].filter(actor => waitsFor(info, actor, r.requester)));
      }
      for (const r of openDec(c)) put("decision", r.id, r.values?.eligible);
      return o;
    }),
    def("reminder", "reminders", "derived", c => [
      ...actNat(c).filter(r => r.values?.due).map(r => ({ id: `${K(nk(r), r.id)}>due`, of: K(nk(r), r.id), people: r.assignees, may: NK })),
      ...openDec(c).filter(r => r.values?.closesAt).map(r => ({ id: `${K("decision", r.id)}>due`, of: K("decision", r.id), people: r.values?.eligible, may: NK })),
    ]),
    def("packed", "background", "person", c => {
      const o = [], seen = new Set(J(c, "comment").map(r => r.id));
      for (const t of A(c.cold)) if (t?.kind === "thread" && T(t.path) && T(t.id) && !seen.has(t.id)) {
        seen.add(t.id);
        o.push({ id: t.id, home: { path: fol(c, T(t.path)) }, may: NK, detail: { packed: true } });
      }
      return o;
    }),
  ];
}

function graphOf(c, reg) {
  const purged = k => { const i = k.indexOf(":"); return i > 0 && safe(() => c.purged?.(k.slice(0, i), k.slice(i + 1)) === true, false); };
  const records = reg.records(c).map(r => (r?.of && purged(ref(r.of)) ? { ...r, state: "hidden" } : r)), docs = new Map(), links = [], uses = [];
  const docSt = p => safe(() => {
    const s = c.status?.(p)?.state;
    if (s === "live") return c.archived?.(p) ? "archived" : "live";
    if (s === "archived" || s === "deleted") return s;
    const t = c.tombstone?.(p);
    return t ? (t.action === "delete" ? "deleted" : "archived") : "missing";
  }, "missing");
  const note = (p, ex) => {
    const k = pathKey(p);
    if (k && !docs.has(k)) docs.set(k, { path: p, state: c.exists?.(p) === true ? (c.archived?.(p) ? "archived" : "live") : docSt(p), ...ex });
  };
  for (const f of A(c.files)) {
    const p = T(f?.path);
    if (p) docs.set(pathKey(p), { path: p, state: c.archived?.(p) ? "archived" : "live", attachment: f.attachment === true, managed: f.managed === true });
  }
  for (const r of records) {
    if (r.home?.path) note(r.home.path);
    for (const x of A(r.refs)) note(x);
  }
  for (const e of A(c.links)) if (e?.from && e.to) {
    note(e.to, { attachment: e.attachment === true });
    (e.attachment ? uses : links).push({ from: e.from, to: e.to });
  }
  return { ...buildGraph({ documents: [...docs.values()], records, links, uses }), unchecked: A(c.unchecked), linksUnread: c.linksUnread === true, canvasChange: c.canvasChange };
}

const _ = { T, O, A, nfc, low, norm, base, dir, stem, sub, err, isMd, isDir, cmp, iso, byIso, safe, push, add, cut, day: todayIso, KIND };

module.exports = {
  CATEGORIES, keyOf, pathKey, buildGraph, evaluate, isLocked, plan, scan, pointersOf, mayMissUses, unshown,
  createRegistry, builtInProviders, validProvider, graphOf, _,
};
