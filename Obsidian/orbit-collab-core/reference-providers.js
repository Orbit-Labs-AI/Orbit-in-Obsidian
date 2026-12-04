"use strict";

const { keyOf: K, pathKey, buildGraph } = require("./reference-graph");
const { isReviewDecision } = require("../orbit-core/collab/core-constants");
const { _ } = require("./lifecycle-ops");

const FOLLOWS = Object.freeze(["rename", "archive", "restore", "delete"]);
const { A, T } = _, done = s => s === "done" || s === "canceled";
const fol = (c, p) => (typeof p === "string" && p ? _.safe(() => c.resolve?.(p) || p, p) : "");
const nat = c => A(c.native).filter(r => r && typeof r.id === "string");
const nk = r => (r.nativeKind === "mention" || r.nativeKind === "request" ? "mention" : "task");
const J = (c, k) => A(c.journal?.[k]);
const NK = { keep: false, archive: true }, NN = { step: "none" }, FL = ["follows", "follows", "follows", "follows"];
const def = (kind, category, written, f, fn) => ({
  kind, category, written,
  follows: { rename: f[0], archive: f[1], restore: f[2], delete: f[3] },
  list: c => (fn(c) || []).map(r => ({ kind, category, written, detail: NN, ...r })),
});

function validProvider(p) {
  if (!_.O(p)) throw new TypeError("provider");
  for (const k of ["kind", "category", "written", "follows", "list"]) if (!(k in p)) throw new TypeError(k);
  if (typeof p.kind !== "string" || !/^[a-z][a-z-]{0,31}$/.test(p.kind) || typeof p.list !== "function") throw new TypeError("provider");
  for (const k of FOLLOWS) if (typeof p.follows?.[k] !== "string" || !p.follows[k]) throw new TypeError(`${p.kind} follows a ${k}`);
  return Object.freeze({ ...p, follows: Object.freeze({ ...p.follows }) });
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
      for (const p of m.values()) {
        try { o.push(...(p.list(c) || [])); } catch (e) { c?.onProviderError?.(p.kind, e); }
      }
      return o;
    },
  };
  init.forEach(p => reg.register(p));
  return reg;
}

const reviewPage = r => {
  const v = r.values || {}, m = isReviewDecision(v) ? /\[\[([^\]|#]+)/.exec(T(v.rationale))?.[1]?.trim() : "";
  return m ? (_.isMd(m) ? m : m + ".md") : "";
};

function builtInProviders() {
  return [
    def("task", "tasks", "person", ["moves", "fact/field", "revives", "archive"], c => {
      const all = nat(c), recs = all.filter(r => r.nativeKind === "task" || (!r.nativeKind && r.kind === "task"));
      const seen = new Set(recs.map(r => r.id));
      const dbs = A(c.tasksDb).filter(r => r && typeof r.id === "string" && !seen.has(r.id));
      dbs.forEach(r => seen.add(r.id));
      const jt = J(c, "task").filter(r => r && !seen.has(r.id)), kids = new Map();
      for (const r of [...all, ...dbs, ...jt]) { const p = T(r.parentId || r.values?.parentId); if (p) _.push(kids, p, r.id); }
      return [...recs, ...dbs, ...jt].map(r => {
        const v = r.values || {}, src = T(r.source?.path), isN = Boolean(src), nt = isN && c.taskNotePath?.(src) === true;
        return {
          id: r.id, title: T(v.title), owner: T(v.owner), people: A(r.assignees).length ? r.assignees : v.assignee ? [v.assignee] : [],
          state: v.archived === true ? "archived" : "active", status: T(v.status),
          home: isN ? { path: src, subject: c.personalTaskPath?.(src) !== true && !nt } : null,
          refs: [...A(v.links), ...(v.note && v.note !== src ? [v.note] : [])].map(l => fol(c, l)),
          chain: [
            ...(kids.get(r.id) || []).map(x => K("task", x)), ...A(v.related).map(x => K("task", x)),
            ...A(v.blockedBy).map(x => K("task", x)), ...(v.decisionId ? [K("decision", v.decisionId)] : []), ...A(v.mentions).map(x => K("mention", x)),
          ],
          may: { keep: true, archive: !isN || _.safe(() => (c.canEdit ? c.canEdit(src) !== false : true), false), delete: false },
          incharge: T(v.assignee) || T(v.owner),
          detail: { step: isN ? (nt ? "field" : "fact") : "field", due: T(v.due), native: isN },
        };
      });
    }),
    def("mention", "mentions", "person", ["moves", "promote", "restores", "archive"], c => nat(c).filter(r => nk(r) === "mention").map(r => ({
      id: r.id, title: [...A(r.assignees).map(l => "@" + l), _.cut(r.values?.title)].join(" ").trim(),
      owner: T(r.values?.owner), people: A(r.assignees), state: r.values?.archived === true ? "archived" : "active", status: T(r.values?.status),
      home: { path: T(r.source?.path), subject: true }, may: { keep: false, archive: true, delete: false, rescue: !done(r.values?.status) && A(r.assignees).length > 0 },
      detail: { step: "none", request: r.nativeKind === "request", line: Number.isInteger(r.source?.line) ? r.source.line : -1 },
    }))),
    def("decision", "decisions", "person", ["moves", "flag", "unflag", "purge"], c => {
      const a = T(c.actor), adm = c.admin === true;
      return J(c, "decision").map(r => {
        const v = r.values || {}, own = T(v.owner || r.owner), pg = reviewPage(r), ok = adm || (Boolean(a) && own === a);
        return {
          id: r.id, category: pg ? "reviews" : "decisions", title: T(v.title), owner: own, people: A(v.eligible),
          state: r.archived ? "archived" : "active", status: T(v.status),
          refs: [...(pg ? [pg] : []), ...A(v.links).filter(l => l?.kind === "page").map(l => l.target), ...A(c.decisionHomes?.(r.id))].map(x => fol(c, x)),
          chain: [...(v.taskId ? [K("task", v.taskId)] : []), ...A(v.links).filter(l => l?.kind === "task" || l?.kind === "decision").map(l => K(l.kind, l.target))],
          may: { keep: true, archive: ok, delete: ok }, incharge: own,
          detail: { step: "flag", heads: A(r.heads), review: Boolean(pg), closesAt: T(v.closesAt) },
        };
      });
    }),
    def("review", "reviews", "derived", FL, c => A(c.reviews).filter(r => r && T(r.path)).map(r => ({
      id: r.path, title: T(r.title), owner: T(r.requester), people: A(r.reviewers), status: T(r.state),
      home: { path: r.path, subject: true }, chain: r.decisionId ? [K("decision", r.decisionId)] : [], may: NK,
    }))),
    def("comment", "comments", "person", ["moves", "follows", "restores", "purge"], c => {
      const a = T(c.actor), adm = c.admin === true;
      return J(c, "comment").map(r => {
        const v = r.values || {}, own = T(v.owner || r.owner), rt = !v.parentId, dr = rt && v.documentId === r.id;
        const p = dr ? fol(c, T(v.anchor?.path)) : "", q = dr ? _.cut(v.anchor?.quote || v.anchor?.exact || v.anchor?.text, 24) : "";
        return {
          id: r.id, title: [_.cut(v.text, 60), q ? `· 「${q}」` : ""].join(" ").trim(), owner: own, people: own ? [own] : [],
          state: v.deleted === true || r.hidden ? "hidden" : "active", status: v.resolved ? "resolved" : "open",
          home: dr && p ? { path: p, subject: true } : null,
          of: !rt ? K("comment", v.parentId) : v.taskId ? K("task", v.taskId) : v.decisionId ? K("decision", v.decisionId) : "",
          may: { keep: dr && !v.resolved, archive: true, delete: dr && (adm || (Boolean(a) && own === a)), rescue: dr && !v.resolved },
          incharge: own, detail: { step: "none", heads: A(r.heads), thread: dr },
        };
      });
    }),
    ...[
      ["ballot", "decisions", "person", c => J(c, "ballot").map(r => ({ id: r.id, owner: T(r.values?.owner), of: K("decision", T(r.values?.decisionId)), may: NK }))],
      ["reaction", "comments", "person", c => J(c, "reaction").map(r => ({ id: r.id, owner: T(r.values?.owner), of: K("comment", T(r.values?.commentId)), may: NK }))],
      ["position", "background", "derived", c => A(c.boards).filter(n => n && T(n.id)).map(n => ({ id: n.id, of: K("task", n.id), may: NK }))],
      ["anchor", "background", "derived", c => A(c.anchors).filter(e => e && T(e.topic)).map(e => ({
        id: T(e.file) || e.topic, of: K("comment", e.topic), may: NK, detail: { step: "none", path: T(e.path) },
      }))],
    ].map(([k, cat, wr, fn]) => def(k, cat, wr, FL, fn)),
    def("todo", "notifications", "derived", FL, c => {
      const o = [];
      const put = (k, id, ps) => {
        for (const l of A(ps).slice(0, 50)) {
          if (typeof l === "string" && l) o.push({ id: `${K(k, id)}>${l}`, owner: l, people: [l], of: K(k, id), may: NK, detail: { step: "none", login: l, item: K(k, id) } });
        }
      };
      for (const r of nat(c)) if (r.values?.archived !== true && !done(r.values?.status)) put(nk(r), r.id, r.assignees);
      for (const r of A(c.reviews)) if (r && T(r.path) && (r.state === "requested" || r.state === "changes-requested")) put("review", r.path, r.reviewers);
      for (const r of J(c, "decision")) if (!r.archived && r.values?.status === "open") put("decision", r.id, r.values?.eligible);
      return o;
    }),
    def("reminder", "reminders", "derived", FL, c => {
      const o = [];
      const put = (k, id, ps, due) => o.push({ id: `${K(k, id)}>due`, of: K(k, id), people: A(ps), may: NK, detail: { step: "none", due } });
      for (const r of nat(c)) if (r.values?.due && !done(r.values?.status) && r.values?.archived !== true) put(nk(r), r.id, r.assignees, r.values.due);
      for (const r of J(c, "decision")) if (!r.archived && r.values?.status === "open" && r.values?.closesAt) put("decision", r.id, r.values?.eligible, r.values.closesAt);
      return o;
    }),
    def("packed", "background", "person", FL, c => {
      const o = [], seen = new Set(J(c, "comment").map(r => r.id));
      for (const t of A(c.cold)) if (t?.kind === "thread" && T(t.path) && T(t.id) && !seen.has(t.id)) {
        seen.add(t.id);
        o.push({ id: t.id, home: { path: fol(c, T(t.path)), subject: true }, may: NK, detail: { step: "none", packed: true } });
      }
      return o;
    }),
  ];
}

const documentState = (c, p) => _.safe(() => {
  const s = c.status?.(p)?.state;
  if (s === "live") return c.archived?.(p) ? "archived" : "live";
  if (s === "archived" || s === "deleted") return s;
  const t = c.tombstone?.(p);
  return t ? (t.action === "delete" ? "deleted" : "archived") : "missing";
}, "missing");

function graphOf(c, reg) {
  const records = reg.records(c), docs = new Map(), links = [], uses = [];
  const note = (p, ex) => {
    const k = pathKey(p);
    if (k && !docs.has(k)) docs.set(k, { path: p, state: c.exists?.(p) === true ? (c.archived?.(p) ? "archived" : "live") : documentState(c, p), ...ex });
  };
  for (const f of A(c.files)) {
    const p = T(f?.path);
    if (p) docs.set(pathKey(p), { path: p, state: c.archived?.(p) ? "archived" : "live", attachment: f.attachment === true, managed: f.managed === true, owner: T(f.owner) });
  }
  for (const r of records) { if (r.home?.path) note(r.home.path); for (const x of A(r.refs)) note(x); }
  for (const e of A(c.links)) if (e?.from && e.to) { note(e.to, { attachment: e.attachment === true }); (e.attachment ? uses : links).push({ from: e.from, to: e.to }); }
  return buildGraph({ documents: [...docs.values()], records, links, uses });
}

module.exports = { createRegistry, builtInProviders, validProvider, graphOf, documentState, reviewPage, FOLLOWS };
