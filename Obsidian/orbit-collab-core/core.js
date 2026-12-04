"use strict";

const baseCore = require("../orbit-core/collab/core");
const NONE = Object.freeze([]);

const ballotPrefix = id => (typeof id === "string" && id.length > 38 && id.indexOf("--") === 36 ? id.slice(0, 36) : "");
const addSlot = (map, k, item) => { if (!k) return; let set = map.get(k); if (!set) map.set(k, (set = new Set())); set.add(item); };
const delSlot = (map, k, item) => { if (!k) return; const set = map.get(k); if (!set) return; set.delete(item); if (!set.size) map.delete(k); };

function recordSlots(rec) {
  const v = rec.values, out = [["byKind", rec.kind]];
  if (rec.kind === "ballot") {
    const d = v?.decisionId || "", p = ballotPrefix(rec.id);
    if (d) out.push(["ballotsByDecision", d]);
    if (p && p !== d) out.push(["ballotsByDecision", p]);
  } else if (rec.kind === "comment") {
    if (v?.decisionId) out.push(["commentsByDecision", v.decisionId]);
    if (v?.documentId) out.push(["commentsByDocument", v.documentId]);
    if (v?.parentId) out.push(["childrenByParent", v.parentId]);
  } else if (rec.kind === "reaction" && v?.commentId) {
    out.push(["reactionsByComment", v.commentId]);
  }
  return out;
}

function createIndex(records) {
  const idx = {
    records, byKind: new Map(), ballotsByDecision: new Map(), commentsByDecision: new Map(),
    commentsByDocument: new Map(), childrenByParent: new Map(), reactionsByComment: new Map(),
    reactionOrder: new WeakMap(), nextOrder: 0,
  };
  for (const rec of records.values()) {
    if (rec.kind === "reaction") idx.reactionOrder.set(rec, idx.nextOrder++);
    for (const [bag, key] of recordSlots(rec)) addSlot(idx[bag], key, rec);
  }
  return idx;
}

function updateIndex(prev, nextRecords) {
  if (!prev || prev.records.size === 0) return createIndex(nextRecords);
  const removed = [], added = [];
  for (const [k, oldRec] of prev.records) {
    const cur = nextRecords.get(k);
    if (cur !== oldRec) { removed.push(oldRec); if (cur) added.push(cur); }
  }
  for (const [k, cur] of nextRecords) if (!prev.records.has(k)) added.push(cur);
  if (removed.length + added.length > Math.max(32, Math.floor(prev.records.size * 0.25))) return createIndex(nextRecords);
  for (const oldRec of removed) for (const [bag, key] of recordSlots(oldRec)) delSlot(prev[bag], key, oldRec);
  for (const cur of added) {
    if (cur.kind === "reaction") prev.reactionOrder.set(cur, prev.nextOrder++);
    for (const [bag, key] of recordSlots(cur)) addSlot(prev[bag], key, cur);
  }
  prev.records = nextRecords;
  return prev;
}

function adminSig(journal, st) {
  const r = journal.adminReceipts;
  if (!r || !r.size) return "";
  if (st.receiptSource !== r) {
    const admins = new Set();
    for (const x of r.values()) if (typeof x?.admin === "string" && x.admin) admins.add(x.admin);
    st.receiptSource = r;
    st.receiptAdmins = [...admins].sort();
  }
  return st.receiptAdmins.length ? st.receiptAdmins.map(l => (journal.isAdmin(l) ? l : "")).join(",") : "";
}

function enhanceJournal(journal) {
  if (!journal || journal._orbitIndexed || typeof journal.revision !== "function" || typeof journal.attributed !== "function" || !(journal.records instanceof Map)) return journal;
  const origGet = journal.get.bind(journal);
  const origErrors = typeof journal.errors === "function" ? journal.errors.bind(journal) : null;
  const origNotices = typeof journal.notices === "function" ? journal.notices.bind(journal) : null;
  const origColdTopics = typeof journal.coldTopics === "function" ? journal.coldTopics.bind(journal) : null;

  const st = { raw: null, receiptSource: null, receiptAdmins: NONE, rev: -1, sig: "", byKind: new Map(), byKey: new Map(), coldKey: "", coldMap: new Map() };
  const ensureRaw = () => (st.raw?.records === journal.records ? st.raw : (st.raw = updateIndex(st.raw, journal.records)));
  const ensureSnap = () => {
    const rev = journal.revision(), sig = adminSig(journal, st);
    if (st.rev !== rev || st.sig !== sig) { st.rev = rev; st.sig = sig; st.byKind.clear(); st.byKey.clear(); }
    return ensureRaw();
  };
  const attr = raw => {
    const k = `${raw.kind}/${raw.id}`;
    let c = st.byKey.get(k);
    if (!c) st.byKey.set(k, (c = journal.attributed(raw)));
    return c;
  };

  journal.list = function indexedList(kind) {
    const raw = ensureSnap();
    let cached = st.byKind.get(kind);
    if (!cached) {
      const set = raw.byKind.get(kind);
      cached = set?.size ? Object.freeze([...set].map(attr)) : NONE;
      st.byKind.set(kind, cached);
    }
    return cached === NONE ? [] : cached.slice();
  };
  journal.get = function indexedGet(kind, id) {
    const k = `${kind}/${id}`;
    if (journal.records.has(k)) { ensureSnap(); return attr(journal.records.get(k)); }
    return origGet(kind, id);
  };
  journal.decisionBallots = function indexedDecisionBallots(id) {
    const set = ensureRaw().ballotsByDecision.get(id);
    return set ? [...set].map(attr) : [];
  };
  journal.purgeTargets = function indexedPurgeTargets(kind, id) {
    const raw = ensureRaw(), keys = new Set([`${kind}/${id}`]), cids = [];
    const addC = cid => { const ck = `comment/${cid}`; if (!keys.has(ck)) { keys.add(ck); cids.push(cid); } };
    const walk = rootId => {
      const q = [rootId];
      for (let i = 0; i < q.length; i++) {
        addC(q[i]);
        for (const ch of raw.childrenByParent.get(q[i]) || NONE) if (!keys.has(`comment/${ch.id}`)) q.push(ch.id);
      }
    };
    if (kind === "comment") {
      if (journal.records.get(`comment/${id}`)?.values?.documentId === id) {
        for (const c of raw.commentsByDocument.get(id) || NONE) addC(c.id);
      }
      if (keys.has(`comment/${id}`) && !cids.includes(id)) cids.push(id);
      walk(id);
    } else if (kind === "decision") {
      for (const b of raw.ballotsByDecision.get(id) || NONE) keys.add(`ballot/${b.id}`);
      for (const c of raw.commentsByDecision.get(id) || NONE) walk(c.id);
    }
    if (cids.length && raw.reactionsByComment.size) {
      const rx = [];
      for (const cid of cids) for (const r of raw.reactionsByComment.get(cid) || NONE) rx.push(r);
      if (rx.length > 1) rx.sort((a, b) => (raw.reactionOrder.get(a) || 0) - (raw.reactionOrder.get(b) || 0));
      for (const r of rx) keys.add(`reaction/${r.id}`);
    }
    return [...keys];
  };
  if (origErrors) journal.errors = () => (!Array.isArray(journal.diagnostics) || !journal.diagnostics.length ? [] : origErrors());
  if (origNotices) journal.notices = () => ((!Array.isArray(journal.notes) || !journal.notes.length) && (!Array.isArray(journal.passNotes) || !journal.passNotes.length) ? [] : origNotices());
  if (origColdTopics) {
    journal.coldTopics = function fastColdTopics(spec = {}) {
      const empty = spec && typeof spec === "object" && !Array.isArray(spec)
        && (Object.getPrototypeOf(spec) === Object.prototype || Object.getPrototypeOf(spec) === null) && !Object.keys(spec).length;
      if (!empty) return origColdTopics(spec);
      if (journal.coldTopicInfo instanceof Map && !journal.coldTopicInfo.size) return { count: 0, topics: [] };
      const mk = `${journal.generations?.meta || 0}:${journal.generations?.thawed || 0}:${journal.warm?.size || 0}:${journal.purged?.size || 0}:${journal.receipts?.size || 0}`;
      if (st.coldKey !== mk) { st.coldKey = mk; st.coldMap.clear(); }
      if (!st.coldMap.has("")) st.coldMap.set("", origColdTopics(spec));
      const hit = st.coldMap.get("");
      return { count: hit.count, topics: hit.topics.map(t => ({ ...t, records: t.records.map(p => [...p]) })) };
    };
  }
  Object.defineProperty(journal, "_orbitIndexed", { value: true, enumerable: false });
  return journal;
}

class IndexedJournal extends baseCore.Journal {
  constructor(options) { super(options); enhanceJournal(this); }
}

const exported = {};
Object.defineProperties(exported, Object.getOwnPropertyDescriptors(baseCore));
exported.Journal = IndexedJournal;
exported.enhanceJournal = enhanceJournal;
module.exports = exported;
