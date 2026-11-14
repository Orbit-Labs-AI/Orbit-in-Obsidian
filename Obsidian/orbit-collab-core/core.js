"use strict";

const baseCore = require("../orbit-core/collab/core");

const NONE = Object.freeze([]);

function ballotPrefixDecisionId(id) {
  if (typeof id !== "string" || id.length <= 38) return "";
  const sep = id.indexOf("--");
  return sep === 36 ? id.slice(0, 36) : "";
}

function pushMap(map, key, item) {
  if (!key) return;
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  arr.push(item);
}

function buildRawIndex(records) {
  const byKind = new Map();
  const ballotsByDecision = new Map();
  const commentsByDecision = new Map();
  const commentsByTask = new Map();
  const commentsByDocument = new Map();
  const childrenByParent = new Map();
  const reactionsByComment = new Map();
  const reactionOrder = new WeakMap();
  let reactionIdx = 0;

  for (const record of records.values()) {
    pushMap(byKind, record.kind, record);
    const v = record.values;
    if (record.kind === "ballot") {
      const dId = v?.decisionId || "";
      const pId = ballotPrefixDecisionId(record.id);
      if (dId) pushMap(ballotsByDecision, dId, record);
      if (pId && pId !== dId) pushMap(ballotsByDecision, pId, record);
    } else if (record.kind === "comment") {
      if (v?.decisionId) pushMap(commentsByDecision, v.decisionId, record);
      if (v?.taskId) pushMap(commentsByTask, v.taskId, record);
      if (v?.documentId) pushMap(commentsByDocument, v.documentId, record);
      if (v?.parentId) pushMap(childrenByParent, v.parentId, record);
    } else if (record.kind === "reaction") {
      reactionOrder.set(record, reactionIdx++);
      if (v?.commentId) pushMap(reactionsByComment, v.commentId, record);
    }
  }

  return {
    records,
    byKind,
    ballotsByDecision,
    commentsByDecision,
    commentsByTask,
    commentsByDocument,
    childrenByParent,
    reactionsByComment,
    reactionOrder,
  };
}

function adminSignatureOf(journal, state) {
  const receipts = journal.adminReceipts;
  if (!receipts || receipts.size === 0) return "";
  if (state.receiptSource !== receipts) {
    const admins = new Set();
    for (const r of receipts.values()) {
      if (typeof r?.admin === "string" && r.admin) admins.add(r.admin);
    }
    state.receiptSource = receipts;
    state.receiptAdmins = [...admins].sort();
  }
  if (!state.receiptAdmins.length) return "";
  return state.receiptAdmins.map(login => (journal.isAdmin(login) ? login : "")).join(",");
}

function enhanceJournal(journal) {
  if (!journal || journal._orbitIndexed || typeof journal.revision !== "function" || typeof journal.attributed !== "function" || !(journal.records instanceof Map)) {
    return journal;
  }

  const origGet = journal.get.bind(journal);
  const origErrors = typeof journal.errors === "function" ? journal.errors.bind(journal) : null;
  const origNotices = typeof journal.notices === "function" ? journal.notices.bind(journal) : null;
  const origColdTopics = typeof journal.coldTopics === "function" ? journal.coldTopics.bind(journal) : null;

  const state = {
    rawIndex: null,
    receiptSource: null,
    receiptAdmins: NONE,
    snapRev: -1,
    snapAdminSig: "",
    attributedByKind: new Map(),
    attributedGet: new Map(),
    topicMemo: new Map(),
    targetMemo: new Map(),
    coldMemoKey: "",
    coldMemoMap: new Map(),
  };

  const ensureRaw = () => {
    if (!state.rawIndex || state.rawIndex.records !== journal.records) {
      state.rawIndex = buildRawIndex(journal.records);
    }
    return state.rawIndex;
  };

  const ensureSnapshot = () => {
    const rev = journal.revision();
    const adminSig = adminSignatureOf(journal, state);
    if (state.snapRev !== rev || state.snapAdminSig !== adminSig) {
      state.snapRev = rev;
      state.snapAdminSig = adminSig;
      state.attributedByKind.clear();
      state.attributedGet.clear();
      state.topicMemo.clear();
      state.targetMemo.clear();
    }
    return ensureRaw();
  };

  const attributedOf = raw => {
    const key = `${raw.kind}/${raw.id}`;
    let copy = state.attributedGet.get(key);
    if (!copy) {
      copy = journal.attributed(raw);
      state.attributedGet.set(key, copy);
    }
    return copy;
  };

  journal.list = function indexedList(kind) {
    const rawIdx = ensureSnapshot();
    let cached = state.attributedByKind.get(kind);
    if (!cached) {
      const rawList = rawIdx.byKind.get(kind);
      cached = rawList && rawList.length ? rawList.map(attributedOf) : NONE;
      state.attributedByKind.set(kind, cached);
    }
    return cached === NONE ? [] : cached.slice();
  };

  journal.get = function indexedGet(kind, id) {
    const key = `${kind}/${id}`;
    if (journal.records.has(key)) {
      ensureSnapshot();
      return attributedOf(journal.records.get(key));
    }
    return origGet(kind, id);
  };

  journal.decisionBallots = function indexedDecisionBallots(id) {
    const rawIdx = ensureRaw();
    const list = rawIdx.ballotsByDecision.get(id);
    return list ? list.slice() : [];
  };

  journal.purgeTargets = function indexedPurgeTargets(kind, id) {
    const rawIdx = ensureRaw();
    const keys = new Set([`${kind}/${id}`]);
    const commentIds = [];
    const addCommentKey = cid => {
      const ck = `comment/${cid}`;
      if (!keys.has(ck)) {
        keys.add(ck);
        commentIds.push(cid);
      }
    };
    const thread = rootId => {
      const queue = [rootId];
      for (let q = 0; q < queue.length; q++) {
        const current = queue[q];
        addCommentKey(current);
        const children = rawIdx.childrenByParent.get(current);
        if (children) {
          for (const child of children) {
            if (!keys.has(`comment/${child.id}`)) queue.push(child.id);
          }
        }
      }
    };
    if (kind === "comment") {
      if ( baseRecordDocMatches(journal.records.get(`comment/${id}`), id) ) {
        const docComments = rawIdx.commentsByDocument.get(id);
        if (docComments) for (const c of docComments) addCommentKey(c.id);
      }
      if (keys.has(`comment/${id}`) && !commentIds.includes(id)) commentIds.push(id);
      thread(id);
    }
    if (kind === "decision") {
      const ballots = rawIdx.ballotsByDecision.get(id);
      if (ballots) for (const b of ballots) keys.add(`ballot/${b.id}`);
      const dComments = rawIdx.commentsByDecision.get(id);
      if (dComments) for (const c of dComments) thread(c.id);
    }
    if (commentIds.length && rawIdx.reactionsByComment.size) {
      const matchedReactions = [];
      for (const cid of commentIds) {
        const rx = rawIdx.reactionsByComment.get(cid);
        if (rx) for (const r of rx) matchedReactions.push(r);
      }
      if (matchedReactions.length > 1) {
        matchedReactions.sort((a, b) => (rawIdx.reactionOrder.get(a) || 0) - (rawIdx.reactionOrder.get(b) || 0));
      }
      for (const r of matchedReactions) keys.add(`reaction/${r.id}`);
    }
    return [...keys];
  };

  journal.listByTopic = function listByTopic(topic) {
    if (typeof topic !== "string" || !topic) return [];
    const rawIdx = ensureSnapshot();
    let cached = state.topicMemo.get(topic);
    if (!cached) {
      const colon = topic.indexOf(":");
      const prefix = colon > 0 ? topic.slice(0, colon) : "";
      const id = colon > 0 ? topic.slice(colon + 1) : "";
      let rawList = null;
      if (prefix === "decision") rawList = rawIdx.commentsByDecision.get(id);
      else if (prefix === "task") rawList = rawIdx.commentsByTask.get(id);
      else if (prefix === "document") rawList = rawIdx.commentsByDocument.get(id);
      else if (prefix === "thread" && id) {
        const acc = [];
        const seen = new Set();
        const root = journal.records.get(`comment/${id}`);
        if (root) { acc.push(root); seen.add(id); }
        const queue = [id];
        for (let q = 0; q < queue.length; q++) {
          const children = rawIdx.childrenByParent.get(queue[q]);
          if (!children) continue;
          for (const child of children) {
            if (!seen.has(child.id)) { seen.add(child.id); acc.push(child); queue.push(child.id); }
          }
        }
        rawList = acc;
      }
      cached = rawList && rawList.length ? rawList.map(attributedOf) : NONE;
      state.topicMemo.set(topic, cached);
    }
    return cached === NONE ? [] : cached.slice();
  };

  journal.listByTarget = function listByTarget(targetOrKind, maybeId) {
    const hasKind = maybeId !== undefined;
    const targetKind = hasKind ? String(targetOrKind || "") : "";
    const targetId = hasKind ? maybeId : targetOrKind;
    if (typeof targetId !== "string" || !targetId) return [];
    const rawIdx = ensureSnapshot();
    const memoKey = hasKind ? `${targetKind}\0${targetId}` : targetId;
    let cached = state.targetMemo.get(memoKey);
    if (!cached) {
      const out = [];
      const seen = new Set();
      const append = list => {
        if (!list) return;
        for (const r of list) {
          const k = `${r.kind}/${r.id}`;
          if (!seen.has(k)) { seen.add(k); out.push(attributedOf(r)); }
        }
      };
      if (!targetKind || targetKind === "decision") {
        append(rawIdx.ballotsByDecision.get(targetId));
        append(rawIdx.commentsByDecision.get(targetId));
      }
      if (!targetKind || targetKind === "task") append(rawIdx.commentsByTask.get(targetId));
      if (!targetKind || targetKind === "document") append(rawIdx.commentsByDocument.get(targetId));
      if (!targetKind || targetKind === "comment") {
        append(rawIdx.childrenByParent.get(targetId));
        append(rawIdx.reactionsByComment.get(targetId));
      }
      cached = out.length ? out : NONE;
      state.targetMemo.set(memoKey, cached);
    }
    return cached === NONE ? [] : cached.slice();
  };

  journal.query = function queryJournal(filter = {}) {
    if (!filter || typeof filter !== "object") return [];
    const { kind = "", topic = "", target = "" } = filter;
    const hasDecisionId = filter.decisionId !== undefined;
    const hasTaskId = filter.taskId !== undefined;
    const hasDocumentId = filter.documentId !== undefined;
    const hasCommentId = filter.commentId !== undefined;
    const hasParentId = filter.parentId !== undefined;
    const decisionId = hasDecisionId ? String(filter.decisionId) : "";
    const taskId = hasTaskId ? String(filter.taskId) : "";
    const documentId = hasDocumentId ? String(filter.documentId) : "";
    const commentId = hasCommentId ? String(filter.commentId) : "";
    const parentId = hasParentId ? String(filter.parentId) : "";

    if (topic && !kind && !target && !hasDecisionId && !hasTaskId && !hasDocumentId && !hasCommentId && !hasParentId) {
      return journal.listByTopic(topic);
    }
    if (target && !kind && !topic && !hasDecisionId && !hasTaskId && !hasDocumentId && !hasCommentId && !hasParentId) {
      return journal.listByTarget(target);
    }
    const rawIdx = ensureSnapshot();
    let candidates = null;
    if (kind === "ballot" && decisionId) candidates = rawIdx.ballotsByDecision.get(decisionId) || NONE;
    else if (kind === "reaction" && commentId) candidates = rawIdx.reactionsByComment.get(commentId) || NONE;
    else if ((!kind || kind === "comment") && decisionId) candidates = rawIdx.commentsByDecision.get(decisionId) || NONE;
    else if ((!kind || kind === "comment") && taskId) candidates = rawIdx.commentsByTask.get(taskId) || NONE;
    else if ((!kind || kind === "comment") && documentId) candidates = rawIdx.commentsByDocument.get(documentId) || NONE;
    else if ((!kind || kind === "comment") && parentId) candidates = rawIdx.childrenByParent.get(parentId) || NONE;
    else if (kind) candidates = rawIdx.byKind.get(kind) || NONE;
    else candidates = [...journal.records.values()];

    const out = [];
    for (const raw of candidates) {
      if (kind && raw.kind !== kind) continue;
      const v = raw.values || {};
      if (hasDecisionId && (v.decisionId || "") !== decisionId && !(raw.kind === "ballot" && ballotPrefixDecisionId(raw.id) === decisionId)) continue;
      if (hasTaskId && (v.taskId || "") !== taskId) continue;
      if (hasDocumentId && (v.documentId || "") !== documentId) continue;
      if (hasCommentId && (v.commentId || "") !== commentId) continue;
      if (hasParentId && (v.parentId || "") !== parentId) continue;
      out.push(attributedOf(raw));
    }
    return out;
  };

  if (origErrors) {
    journal.errors = function fastErrors() {
      if (!Array.isArray(journal.diagnostics) || journal.diagnostics.length === 0) return [];
      return origErrors();
    };
  }

  if (origNotices) {
    journal.notices = function fastNotices() {
      if ((!Array.isArray(journal.notes) || journal.notes.length === 0) && (!Array.isArray(journal.passNotes) || journal.passNotes.length === 0)) {
        return [];
      }
      return origNotices();
    };
  }

  if (origColdTopics) {
    journal.coldTopics = function fastColdTopics(spec = {}) {
      const isEmptyPlain = spec !== null && typeof spec === "object" && !Array.isArray(spec)
        && (Object.getPrototypeOf(spec) === Object.prototype || Object.getPrototypeOf(spec) === null)
        && Object.keys(spec).length === 0;
      if (isEmptyPlain) {
        if (journal.coldTopicInfo instanceof Map && journal.coldTopicInfo.size === 0) {
          return { count: 0, topics: [] };
        }
        const memoKey = `${journal.generations?.meta || 0}:${journal.generations?.thawed || 0}:${journal.warm?.size || 0}:${journal.purged?.size || 0}:${journal.receipts?.size || 0}`;
        if (state.coldMemoKey !== memoKey) {
          state.coldMemoKey = memoKey;
          state.coldMemoMap.clear();
        }
        if (!state.coldMemoMap.has("")) {
          state.coldMemoMap.set("", origColdTopics(spec));
        }
        const hit = state.coldMemoMap.get("");
        return {
          count: hit.count,
          topics: hit.topics.map(t => ({ ...t, records: t.records.map(pair => [...pair]) })),
        };
      }
      return origColdTopics(spec);
    };
  }

  Object.defineProperty(journal, "_orbitIndexed", { value: true, enumerable: false });
  return journal;
}

function baseRecordDocMatches(raw, id) {
  return Boolean(raw && raw.values && raw.values.documentId === id);
}

class IndexedJournal extends baseCore.Journal {
  constructor(options) {
    super(options);
    enhanceJournal(this);
  }
}

const exported = {};
Object.defineProperties(exported, Object.getOwnPropertyDescriptors(baseCore));
exported.Journal = IndexedJournal;
exported.enhanceJournal = enhanceJournal;

module.exports = exported;
