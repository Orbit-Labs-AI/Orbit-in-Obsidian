"use strict";

const CATEGORIES = Object.freeze(["tasks", "chain", "decisions", "reviews", "comments", "mentions", "notifications", "reminders", "attachments", "background"]);
const DOCUMENT_STATES = Object.freeze(["live", "archived", "deleted", "missing"]);
const RECORD_STATES = Object.freeze(["active", "archived", "hidden"]);
const CHOICES = Object.freeze(["keep", "archive", "delete"]), WR = ["person", "derived"];

const keyOf = (k, id) => k + ":" + id, pathKey = p => (typeof p === "string" ? p.normalize("NFC") : "");
const add = (m, k, v) => { const s = m.get(k); if (s) s.add(v); else m.set(k, new Set([v])); };
const str = v => (typeof v === "string" ? v : ""), ref = v => (typeof v === "string" ? v : v?.kind && v.id ? keyOf(v.kind, v.id) : "");
const uniq = (l, fn) => [...new Set((Array.isArray(l) ? l : []).map(fn).filter(Boolean))];
const pointersOf = n => (n.home?.subject ? [n.home.key, ...n.refs] : n.refs);
const attUsers = (g, k, live) => [...(g.usersOf.get(k) || [])].filter(live).length;
const allow = (n, c) => (c === "keep" ? n.may.keep || n.may.rescue : c === "delete" ? n.may.delete : n.may.archive);

function buildGraph({ documents = [], records = [], links = [], uses = [] } = {}) {
  const docs = new Map(), nodes = new Map();
  for (const d of documents) {
    const k = pathKey(d?.path);
    if (k) docs.set(k, { key: k, path: d.path, state: DOCUMENT_STATES.includes(d.state) ? d.state : "missing", attachment: d.attachment === true, title: str(d.title), owner: str(d.owner), managed: d.managed === true });
  }
  for (const r of records) {
    if (nodes.size >= 5e5 || !r || !str(r.kind) || !str(r.id)) continue;
    const key = keyOf(r.kind, r.id);
    if (nodes.has(key)) continue;
    const hp = pathKey(r.home?.path), home = hp ? { key: hp, path: r.home.path, subject: r.home.subject !== false } : null, of = ref(r.of);
    nodes.set(key, {
      key, kind: r.kind, id: r.id, category: CATEGORIES.includes(r.category) ? r.category : "background", title: str(r.title), owner: str(r.owner),
      people: uniq(r.people, str), state: RECORD_STATES.includes(r.state) ? r.state : "active", status: str(r.status), written: WR.includes(r.written) ? r.written : "person",
      home, refs: uniq(r.refs, pathKey).filter(x => !home?.subject || x !== home.key), chain: uniq(r.chain, ref).filter(x => x !== key),
      of: of && of !== key ? of : "", pinned: r.pinned === true,
      may: { keep: r.may?.keep !== false, archive: r.may?.archive !== false, delete: r.may?.delete === true, rescue: r.may?.rescue === true },
      incharge: str(r.incharge), detail: r.detail && typeof r.detail === "object" ? { ...r.detail } : null,
    });
  }
  const pointersTo = new Map(), homesOf = new Map(), downstream = new Map(), upstream = new Map(), dependents = new Map();
  const linksIn = new Map(), linksOut = new Map(), usersOf = new Map(), usesOf = new Map();
  for (const n of nodes.values()) {
    if (n.home) add(homesOf, n.home.key, n.key);
    for (const x of pointersOf(n)) add(pointersTo, x, n.key);
    for (const x of n.chain) { add(downstream, n.key, x); add(upstream, x, n.key); }
    if (n.of) add(dependents, n.of, n.key);
  }
  for (const [l, rev, fwd] of [[links, linksIn, linksOut], [uses, usersOf, usesOf]]) for (const e of l) {
    const a = pathKey(e?.from), b = pathKey(e?.to);
    if (a && b && a !== b) { add(rev, b, a); add(fwd, a, b); }
  }
  return { docs, nodes, pointersTo, homesOf, downstream, upstream, dependents, linksIn, linksOut, usersOf, usesOf };
}

function expandPaths(g, ps) {
  const out = new Set();
  for (const t of uniq(ps, pathKey)) {
    if (g.docs.has(t)) out.add(t);
    else for (const k of g.docs.keys()) if (k === t || k.startsWith(t + "/")) out.add(k);
  }
  return out;
}

function evaluate(g, { removed = new Set(), pins = new Set(), archived = new Set() } = {}) {
  const docLive = k => !removed.has(k) && g.docs.get(k)?.state === "live";
  const live = new Map(), dead = new Map(), free = new Set(), adj = new Map();
  const nbrs = k => {
    let l = adj.get(k);
    if (!l) {
      l = [];
      for (const s of [g.downstream.get(k), g.upstream.get(k)]) if (s) for (const x of s) if (g.nodes.has(x) && !g.nodes.get(x).of) l.push(x);
      adj.set(k, l);
    }
    return l;
  };
  for (const n of g.nodes.values()) {
    if (n.state !== "active" || archived.has(n.key)) { dead.set(n.key, "inactive"); continue; }
    if (n.home && !docLive(n.home.key)) { dead.set(n.key, "home"); continue; }
    if (n.of) continue;
    if (n.pinned || pins.has(n.key)) { live.set(n.key, "pinned"); continue; }
    const ps = pointersOf(n);
    if (ps.length) { const ok = ps.some(docLive); (ok ? live : dead).set(n.key, ok ? "document" : "documents"); continue; }
    if (!nbrs(n.key).length) live.set(n.key, "independent"); else free.add(n.key);
  }
  const done = new Set();
  for (const s of free) {
    if (done.has(s)) continue;
    const fam = [], anc = new Set(), q = [s];
    done.add(s);
    while (q.length) {
      const k = q.pop();
      fam.push(k);
      for (const x of nbrs(k)) if (free.has(x)) { if (!done.has(x)) { done.add(x); q.push(x); } } else anc.add(x);
    }
    const r = !anc.size ? "independent" : [...anc].some(k => live.has(k)) ? "downstream" : "";
    for (const k of fam) (r ? live : dead).set(k, r || "chain");
  }
  const q = [...g.nodes.values()].filter(n => !n.of).map(n => n.key), seen = new Set();
  for (let i = 0; i < q.length; i++) for (const c of g.dependents.get(q[i]) || []) {
    if (seen.has(c)) continue;
    seen.add(c); q.push(c);
    if (!dead.has(c)) (live.has(q[i]) ? live : dead).set(c, "owner");
  }
  for (const n of g.nodes.values()) if (!live.has(n.key) && !dead.has(n.key)) dead.set(n.key, "owner");
  return { live, dead, docLive, livePointers: n => pointersOf(n).filter(docLive).length };
}

function plan(g, { action = "archive", paths = [], choices = new Map(), facts = {} } = {}) {
  const rem = expandPaths(g, paths), exp = choices instanceof Map ? choices : new Map(Object.entries(choices || {}));
  const p0 = new Set(facts.kept || []), a0 = new Set(facts.archived || []);
  const bef = evaluate(g, { pins: p0, archived: a0 }), base = evaluate(g, { removed: rem, pins: p0, archived: a0 });
  const lost = new Set([...bef.live.keys()].filter(k => !base.live.has(k))), pins = new Set(p0), arch = new Set(a0);
  for (const k of lost) {
    const n = g.nodes.get(k), r = base.dead.get(k) || "owner", v = exp.get(k);
    if (r === "owner" || (r === "home" && !n.may.rescue)) continue;
    if (v === "keep" && n.may.keep) pins.add(k);
    else if ((v === "archive" || v === "delete") && allow(n, v)) arch.add(k);
    else if (!n.may.archive) pins.add(k);
  }
  const aft = evaluate(g, { removed: rem, pins, archived: arch }), dp = r => g.docs.get(r)?.path || r;
  const items = [], shared = [], links = [], attachments = { collected: [], shared: [] };
  for (const k of lost) {
    const n = g.nodes.get(k), r = base.dead.get(k) || "owner", locked = !n.may.archive && r !== "home" && r !== "owner", v = exp.get(k), kept = aft.live.has(k);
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
    else {
      const v = exp.get("attachment:" + k);
      attachments.collected.push({ key: k, path: n.path, before: ub, after: 0, users, choice: v === "keep" || v === "archive" || (v === "delete" && action === "delete") ? v : "archive" });
    }
  }
  const counts = Object.fromEntries(CATEGORIES.map(c => [c, { items: 0, keep: 0, archive: 0, delete: 0 }]));
  for (const i of items) if (!i.of) { counts[i.category].items++; counts[i.category][i.choice]++; }
  for (const a of attachments.collected) { counts.attachments.items++; counts.attachments[a.choice]++; }
  return {
    action, documents: [...rem].map(k => g.docs.get(k)).filter(Boolean).map(n => ({ path: n.path, state: n.state })),
    items, shared, attachments, links, counts, affected: items.length > 0 || attachments.collected.length > 0,
  };
}

function stronglyConnected(g, keys) {
  const adj = new Map([...keys].map(k => [k, [...(g.downstream.get(k) || [])].filter(x => keys.has(x))]));
  const idx = new Map(), low = new Map(), st = [], on = new Set(), out = [];
  let c = 0;
  for (const r of keys) if (!idx.has(r)) {
    const wk = [[r, 0]];
    idx.set(r, c); low.set(r, c++); st.push(r); on.add(r);
    while (wk.length) {
      const fr = wk.at(-1), nd = fr[0], nx = adj.get(nd) || [];
      if (fr[1] < nx.length) {
        const ch = nx[fr[1]++];
        if (!idx.has(ch)) { idx.set(ch, c); low.set(ch, c++); st.push(ch); on.add(ch); wk.push([ch, 0]); }
        else if (on.has(ch)) low.set(nd, Math.min(low.get(nd), idx.get(ch)));
        continue;
      }
      wk.pop();
      if (wk.length) low.set(wk.at(-1)[0], Math.min(low.get(wk.at(-1)[0]), low.get(nd)));
      if (low.get(nd) === idx.get(nd)) {
        const comp = [];
        let it;
        do { it = st.pop(); on.delete(it); comp.push(it); } while (it !== nd);
        if (comp.length > 1 || g.downstream.get(nd)?.has(nd)) out.push(comp.sort());
      }
    }
  }
  return out;
}

function scan(g, { facts = {} } = {}) {
  const st = evaluate(g, { pins: new Set(facts.kept || []), archived: new Set(facts.archived || []) }), out = [], cyc = new Set();
  for (const n of g.nodes.values()) if (n.state === "active") {
    for (const r of pointersOf(n).concat(n.home && !n.home.subject ? [n.home.key] : [])) {
      const d = g.docs.get(r);
      if (!d || d.state === "missing") out.push({ type: "dangling", key: n.key, kind: n.kind, id: n.id, path: d?.path || r, written: n.written });
    }
    if (n.of && (!g.nodes.has(n.of) || (g.nodes.get(n.of).state !== "active" && n.written === "derived"))) {
      out.push({ type: "orphan", key: n.key, kind: n.kind, id: n.id, owner: n.of, written: n.written });
    }
    for (const x of n.chain) if (!g.nodes.has(x)) out.push({ type: "dangling-record", key: n.key, kind: n.kind, id: n.id, target: x, written: n.written });
    if (!n.of && !pointersOf(n).length && n.chain.length && (!st.live.has(n.key) || st.live.get(n.key) === "independent")) cyc.add(n.key);
  }
  for (const comp of stronglyConnected(g, cyc)) out.push({ type: "cycle", keys: comp });
  for (const [k, r] of st.dead) {
    const n = g.nodes.get(k);
    if (!n || n.state !== "active" || r === "inactive" || r === "owner" || r === "home") continue;
    const ps = pointersOf(n);
    if (!ps.length || !ps.every(x => !g.docs.has(x) || g.docs.get(x).state === "missing")) {
      out.push({ type: "leak", key: k, kind: n.kind, id: n.id, reason: r, written: n.written, owner: n.owner || n.incharge });
    }
  }
  for (const d of g.docs.values()) if (d.attachment && d.state === "live" && !d.managed && !attUsers(g, d.key, st.docLive)) {
    out.push({ type: "orphan-attachment", path: d.path, users: [...(g.usersOf.get(d.key) || [])].map(u => g.docs.get(u)?.path || u) });
  }
  return out;
}

const linkState = (g, p) => g.docs.get(pathKey(p))?.state || "missing";

module.exports = { CATEGORIES, DOCUMENT_STATES, RECORD_STATES, CHOICES, keyOf, pathKey, buildGraph, evaluate, plan, scan, stronglyConnected, expandPaths, pointersOf, linkState };
