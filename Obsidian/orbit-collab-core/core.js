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
