"use strict";

const { Menu, setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");
const { renderSafeMarkdown } = require("../../../../orbit-core/markdown/safe-markdown");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { dayKey, today, addDays } = require("../../../../orbit-core/ui/dates");
const { readableError } = require("../../../../orbit-core/runtime/error-text");
const { leafVisible } = require("../../../../orbit-core/runtime/visibility");
const { PRIORITIES } = require("../../../core/constants");
const graph = require("../../../core/task-graph");

const VIEW_TYPE = "orbit-board", DRAG_TYPE = "application/x-orbit-board-task", CLOSED = new Set(["done", "canceled"]);
const STARTING = "Orbit in Obsidian Personal is still starting. Try again in a moment.";
const NO_API = "Enable Orbit in Obsidian Personal first.", NO_TASK = "This task is no longer available.";
const DEF_TASK = {
  title: "", description: "", status: "todo", priority: "none", labels: [], project: "", cycle: "", due: "", parentId: "", blockedBy: [], rank: 1024, archived: false };
const NAT = { priority: "desc", due: "asc", updated: "desc", title: "asc", created: "desc" };
const isTodo = r => r?.nativeKind === "todo" || r?.source?.kind === "checkbox";
const holdsRel = r => Boolean(r?.source?.personal || r?.source?.kind === "db" || r?.source?.kind === "personal");
const hasSourceNote = r => Boolean(r?.source?.path?.endsWith?.(".md") || r?.values?.note?.endsWith?.(".md"));
const rank = r => (Number.isFinite(r?.values?.rank) ? r.values.rank : 0);
const tCase = v => (v === "in-progress" ? "In progress" : v === "in-review" ? "In review" : v ? v[0].toUpperCase() + v.slice(1) : "None");
const FIELD_NAMES = {
  due: "Due date", parentId: "Parent task", blockedBy: "Blocked by", related: "Related tasks", links: "Related documents", note: "Note",
  revisitAt: "Revisit date", chosenId: "Chosen", tasks: "Linked tasks", notes: "Linked notes",
};
const fieldName = f => t(FIELD_NAMES[f] || tCase(f));
const fr = v => String(v ?? "").replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b[0-9a-f]{40,64}\b/gi, t("Reference"));
const plainTitle = r => (fr(r?.values?.title) || t("Untitled task")).replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_m, a, b) => b
  || a).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|==|`/g, "").trim();
const noteName = p => fr(String(p).split("/").at(-1).replace(/\.md$/i, ""));
const docLinks = r => (holdsRel(r) ? [...(r.values.links || [])] : []);
const srcMd = r => String(r?.source?.text || r?.values?.description || r?.values?.title || "").replace(/<!--\s*orbit-[\s\S]*?-->/g,
  "").replace(/\s+\^orbit-[\w-]+(?=\s|$)/g, "").trim();
const same = (a, b) => a === b || (Boolean(a && b && typeof a === "object" && typeof b === "object") && JSON.stringify(a) === JSON.stringify(b));
const qText = v => String(v || "").trim().toLocaleLowerCase();

function getRouter(app) {
  if (!app || typeof app !== "object") return null;
  const s = (app[Symbol.for("orbit.shared.v1")] ||= {});
  if (typeof s.router?.register === "function") return s.router;
  const m = new Map();
  return (s.router = {
    register(r, h, o) {
      if (typeof r !== "string" || typeof h !== "function") return () => {};
      const e = {
        handler: h, owner: o };
        m.set(r, e);
        return () => {
          if (m.get(r) === e) m.delete(r);
          };
          },
    has: r => m.has(r),
    async open(r, p, o) { const e = m.get(r); return e ? (await e.handler(p, o), true) : false; },
    releaseOwner(owner) { for (const [k, v] of [...m]) if (v.owner === owner) m.delete(k); },
  });
}

const el = (p, tag, cls, txt) => {
  const n = p.ownerDocument.createElement(tag);
  if (cls) n.className = cls;
  if (txt !== undefined) n.textContent = t(String(txt));
  p.appendChild(n);
  return n;
  };
const inp = (p, type = "text", val = "") => Object.assign(el(p, "input"), { type, ...(type === "checkbox" ? { checked: Boolean(val) } : { value: String(val ?? "") }) });
const sel = (p, ls, val) => {
  const n = el(p, "select");
  for (const e of ls) {
    const [id, tx] = Array.isArray(e) ? e : [e, e];
    el(n, "option", "", tx).value = id;
  } n.value = val;
  return n;
  };
const btn = (p, l, fn, v = "quiet") => kit.button(p, { label: t(l), variant: v, size: "small", onClick: fn });
const chip = (p, txt, tone = "gray", raw = false) => {
  const n = el(p, "span", "orbit-ui-chip");
  n.textContent = raw ? String(txt ?? "") : t(String(txt ?? ""));
  n.dataset.tone = tone;
  return n;
  };
const renderMarkdown = (app, p, txt, sp, own) => {
  const n = el(p, "div", "ob-rich markdown-rendered");
  void Promise.resolve(renderSafeMarkdown(app, txt || "", n, sp || "", own)).catch(() => { n.textContent = t("Preview unavailable. Open the source to read this content."); });
  return n;
};

const rc = new WeakMap();
function relIdx(ts = []) {
  if (Array.isArray(ts) && rc.has(ts)) return rc.get(ts);
  const byId = new Map(), childrenByParent = new Map(), blockersById = new Map(), relatedById = new Map(), progressById = new Map();
  const push = (m, k, v) => (m.get(k) || m.set(k, []).get(k)).push(v), addS = (m, k, v) => (m.get(k) || m.set(k, new Set()).get(k)).add(v);
  for (const r of ts || []) if (r?.id && !byId.has(r.id)) byId.set(r.id, r);
  for (const r of byId.values()) {
    const v = r.values || {}, pid = v.parentId;
    if (pid && pid !== r.id && byId.has(pid)) {
      push(childrenByParent, pid, r);
      if (v.status !== "canceled" && !v.archived) {
        const p = progressById.get(pid) || progressById.set(pid, { done: 0, total: 0 }).get(pid);
        p.total++;
        if (v.status === "done") p.done++;
        }
    }
    for (const b of v.blockedBy || []) {
      const bk = byId.get(b);
      if (bk && b !== r.id && !CLOSED.has(bk.values?.status)) push(blockersById, r.id, bk);
      }
    for (const x of graph.relatedOf(r)) if (x !== r.id) { addS(relatedById, r.id, x); addS(relatedById, x, r.id); }
  }
  const idx = { byId, childrenByParent, blockersById, relatedById, progressById };
  if (Array.isArray(ts)) rc.set(ts, idx);
  return idx;
}

const subProg = (r, ts = []) => (Number.isFinite(r.progress?.total) ? r.progress : relIdx(ts).progressById.get(r.id) || { done: 0, total: 0 });
const blockersOf = (r, ts = []) => relIdx(ts).blockersById.get(r.id) || [];
const relTasks = (snap, r) => [...(relIdx(snap?.tasks || []).relatedById.get(r?.id) || [])];
const descOf = (id, ts) => {
  const ch = relIdx(ts).childrenByParent, out = new Set(), st = [id];
  while (st.length) for (const c of ch.get(st.pop()) || []) if (c.id !== id && !out.has(c.id)) {
    out.add(c.id);
    st.push(c.id);
  } return out;
  };

function hierarchy(rs) {
  const byId = new Map(rs.map(r => [r.id, r])), ch = new Map(), seen = new Set(), out = [];
  for (const r of rs) {
    const p = r.values.parentId !== r.id && byId.has(r.values.parentId) ? r.values.parentId : "";
    (ch.get(p) || ch.set(p, []).get(p)).push(r);
    }
  const walk = xs => {
    const st = xs.map(r => [r, 0]).reverse();
    while (st.length) {
      const [r, d] = st.pop();
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({ record: r, depth: d });
      for (const c of [...(ch.get(r.id) || [])].reverse()) st.push([c, d + 1]);
    } };
  walk(ch.get("") || []);
  for (const r of rs) if (!seen.has(r.id)) walk([r]);
  return out;
}

const day = (o = 0) => dayKey(addDays(today(), o));
const isOverdue = v => Boolean(v?.due) && v.due < day() && !CLOSED.has(v.status);
const dueLabel = v => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || "");
  if (!m) return fr(v);
  try {
    return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric" });
  } catch {
    return v;
  } };

function matches(task, f = {}) {
  const v = task.values, st = f.status || [], du = f.due || [], q = qText(f.query);
  if ((v.archived ? !st.includes("archived") : st.length && !st.includes(v.status)) || (f.priority?.length && !f.priority.includes(v.priority
    || "none")) || (f.project?.length && !f.project.includes(v.project || "")) || (f.labels?.length && !(v.labels
    || []).some(x => f.labels.includes(x)))) return false;
  if (du.length) {
    const td = day(), wk = day(7), dv = v.due || "";
    if (!du.some(k => (k === "none" ? !dv : k === "overdue" ? isOverdue(v) : k === "today" ? dv === td : k === "week" && dv >= td && dv <= wk))) return false;
    }
  return !q || `${v.title || ""} ${v.description || ""} ${v.project || ""} ${(v.labels || []).join(" ")} ${task.source?.path || ""}`.toLocaleLowerCase().includes(q);
}

const collator = () => {
  try {
    return new Intl.Collator(language() === "en" ? "en" : "zh-CN", { numeric: true, sensitivity: "base" });
  } catch {
    return {
      compare: (a, b) => String(a).localeCompare(String(b)) };
    } };
const newer = (a, b) => (Date.parse(b.values?.createdAt || "") || 0) - (Date.parse(a.values?.createdAt || "") || 0) || rank(a) - rank(b);

function compareTasks(by, upd, dir) {
  const col = by === "title" ? collator() : null, s = dir && NAT[by] && dir !== NAT[by] ? -1 : 1;
  return (a, b) => {
    const va = a.values, vb = b.values;
    const o = by === "priority" ? (Number(PRIORITIES.indexOf(va.priority) <= 0) - Number(PRIORITIES.indexOf(vb.priority) <= 0)
      || s * (PRIORITIES.indexOf(vb.priority) - PRIORITIES.indexOf(va.priority)))
      : by === "due" ? (Number(!va.due) - Number(!vb.due) || s * String(va.due || "").localeCompare(String(vb.due || "")))
      : by === "updated" && upd ? s * (upd(b) - upd(a))
      : by === "rank" ? rank(a) - rank(b)
      : col ? s * col.compare(fr(va.title), fr(vb.title))
      : by === "created" ? s * newer(a, b) : 0;
    return o || newer(a, b) || a.id.localeCompare(b.id);
  };
}

const between = (a, b) => {
  const lo = a ? rank(a) : null, hi = b ? rank(b) : null, v = lo === null ? (hi === null ? 1024 : hi - 1024) : hi === null ? lo + 1024 : (lo + hi) / 2;
  if (!Number.isFinite(v) || (lo !== null && v <= lo) || (hi !== null && v >= hi)) throw new Error("The target position changed or is filtered out. Retry the move.");
  return v;
  };
function rankPlan(order, at) {
  const spread = (from, to) => {
    const lo = from ? rank(order[from - 1]) : null, hi = to + 1 < order.length ? rank(order[to + 1]) : null, count = to - from + 1;
    const step = lo === null || hi === null ? 1024 : (hi - lo) / (count + 1), start = lo ?? (hi === null ? 0 : hi - step * (count + 1));
    const plan = order.slice(from, to + 1).map((task, i) => ({ task, rank: start + step * (i + 1) }));
    const line = [lo ?? -Infinity, ...plan.map(p => p.rank), hi ?? Infinity];
    return line.every((v, i) => !i || v > line[i - 1]) ? plan : null;
  };
  for (let n = 0; n < order.length; n++) {
    const plan = (at >= n && spread(at - n, at)) || (at + n < order.length && spread(at, at + n));
    if (plan) return plan;
  }
  return spread(0, order.length - 1);
}
const nextRank = ts => between({ values: { rank: Math.max(0, ...ts.map(rank)) } }, null);
const firstRank = ts => between(null, { values: { rank: Math.min(0, ...ts.map(rank)) } });
const assertUnchanged = (base, cur, fs) => {
  const ch = fs.filter(f => !same(base[f], cur[f]));
  if (ch.length) throw new Error(t("Changed elsewhere: {fields}. Your text is kept. Save again to use it, or take the latest values.", { fields: ch.map(fieldName).join(t(", ")) }));
  };
const errorText = (e, report) => {
  const s = e instanceof Error ? e.message : "", m = t(s, e?.values && typeof e.values === "object" ? e.values : {});
  const readable = readableError({ name: e?.name, message: s, memberMessage: s, syscall: e?.syscall, errno: e?.errno });
  if (readable && (m !== s || language() === "en" || /[㐀-鿿]/u.test(m))) return fr(m);
  report?.(e);
  return t("The action could not be completed.");
  };
const canShow = view => leafVisible(view) && view.banner?.isConnected !== false;
const openSrc = async (p, r) => {
  if (!hasSourceNote(r)) throw new Error("This task has no source document.");
  const a = p.provider();
  if (!a) throw new Error(NO_API);
  return a.workspace.openSource(r.id);
};

function openMenu(p, es, ev, anc, view = null) {
  if (typeof Menu !== "function") return null;
  const menu = new Menu(); let sep = true;
  for (const e of es) {
    if (e === "separator") { if (!sep) menu.addSeparator(); sep = true; continue; }
    sep = false;
    menu.addItem(i => { i.setTitle(e.label ?? t(e.title)); if (e.icon) i.setIcon(e.icon); if (e.disabled) i.setDisabled?.(true); i.onClick(() => { if (!e.disabled) void p.run(e.title,
      e.action, null, view); }); });
  }
  const b = anc?.getBoundingClientRect?.();
  ev?.detail && (ev.clientX || ev.clientY) ? menu.showAtMouseEvent(ev) : b && menu.showAtPosition({ x: b.left, y: b.bottom + 4 }, anc.ownerDocument);
  return menu;
}

const selIn = n => { const s = n?.ownerDocument?.getSelection?.(); return Boolean(s && !s.isCollapsed && n.contains(s.anchorNode)); };
const relCk = ts => {
  const prep = graph.prepare(ts), { byId } = relIdx(ts);
  return (k, a, b) => {
    const r = prep.refusal(k, a, b);
    if (r || k !== "related") return r ? t(r) : "";
    const ta = byId.get(a), tb = byId.get(b);
    return graph.relatedOf(ta).includes(b) || graph.relatedOf(tb).includes(a) || holdsRel(ta) || holdsRel(tb) ? "" : t("Checkboxes of notes cannot hold related tasks.");
  };
};
const relationRefusal = (snap, k, a, b, ts = snap.tasks) => relCk(ts)(k, a, b);
const pickerReasons = (ts, k, ends, row) => {
  const ck = relCk(ts);
  return x => {
    const r = ck(k, ...ends(x));
    return r ? {
      ...row(x), disabled: true, hint: r
    } : row(x);
    };
    };

async function modRel(p, add, k, a, b) {
  const snap = p.snapshot(), { byId } = relIdx(snap.tasks);
  if (add) { const ref = relationRefusal(snap, k, a, b); if (ref) throw new Error(ref); }
  const holds = x => (byId.get(x)?.values?.related || []).includes(x === a ? b : a);
  const ends = k !== "related" ? [b] : add ? [a, b].filter(x => holdsRel(byId.get(x))).slice(0, 1) : [a, b].filter(holds);
  if (add && !ends.length) throw new Error(t("Checkboxes of notes cannot hold related tasks."));
  const f = k === "parent" ? "parentId" : k === "blocks" ? "blockedBy" : "related", api = await p.readyProvider(true);
  for (const id of ends) {
    const ot = id === a ? b : a, r = api.get("task", id);
    if (!r) throw new Error(NO_TASK);
    const cur = f === "parentId" ? r.values.parentId || "" : [...(r.values[f] || [])];
    const next = f === "parentId" ? (add ? a : cur === a ? "" : cur) : (add ? (cur.includes(ot) ? cur : [...cur, ot]) : cur.filter(x => x !== ot));
    if (!same(next, cur)) await api.workspace.updateTask(id, { [f]: next }, { expectedHeads: r.heads });
  }
}

function reconcile(body, map, items, { idOf, sigOf, make, fill, before }) {
  const keep = new Set(items.map(idOf));
  for (const [id, n] of map) if (!keep.has(id)) { n.remove(); map.delete(id); }
  items.forEach((it, i) => {
    const id = idOf(it), sig = sigOf(it);
    let n = map.get(id);
    if (!n) map.set(id, (n = make(it, sig)));
    else if (n.dataset.sig !== sig) fill(n, it, sig);
    else n.orbitItem = it;
    if (body.children[i] !== n) body.insertBefore(n, body.children[i] || before || null);
  });
}

const mkList = (p, cols, compact, cls = "") => {
  const l = kit.rows(p, { cols });
  l.classList.add("ob-rows", ...(cls ? [cls] : []));
  l.classList.toggle("mod-compact", Boolean(compact));
  return l;
  };
const mkRow = (l, onOpen, cls = "") => { const r = kit.row(l, { onOpen }); r.classList.add("ob-row", ...(cls ? [cls] : [])); return r; };
const ico = (p, ic, tone = "") => {
  const b = kit.el(p, "span", "ob-kind");
  typeof ic === "string" ? setIcon(b, ic) : ic && b.appendChild(ic);
  if (tone) b.dataset.tone = tone;
  return b;
  };
const tCell = (r, at) => {
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  kit.cell(r, "mod-num", ms > 0 ? kit.relativeTime(ms) : "");
  };

module.exports = {
  VIEW_TYPE, DRAG_TYPE, CLOSED, STARTING, NO_API, NO_TASK, canShow, DEF_TASK, isTodo, holdsRel, hasSourceNote, getRouter, el, inp, sel, btn, tCase, same, fr, qText, srcMd,
    renderMarkdown, hierarchy, matches, rank, compareTasks, collator, between, rankPlan, nextRank, firstRank, assertUnchanged, errorText, day, isOverdue, dueLabel,
    relIdx, subProg, blockersOf, relTasks, descOf, docLinks, noteName, fieldName, openSrc, chip, openMenu, selIn, relationRefusal, pickerReasons, modRel,
    plainTitle, reconcile, mkList, mkRow, ico, tCell };
