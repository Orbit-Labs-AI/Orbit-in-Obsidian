"use strict";

const DRAFTS_STORAGE_PREFIX = "orbit-comments-drafts:";
const DRAFTS_VERSION = 1;
const DRAFTS_SAVE_MS = 400;
const DRAFTS_MAX_ENTRIES = 64;
const DRAFTS_MAX_CHARS = 200000;
const REPLY_FIELDS = Object.freeze(["text", "open", "compose", "parentId", "parentHeads", "topicRevision", "actor"]);

class KeptDrafts extends Map {
  constructor(onChange = null) {
    super();
    this.onChange = onChange;
  }
  set(key, value) {
    super.set(key, value);
    this.onChange?.();
    return this;
  }
  delete(key) {
    const removed = super.delete(key);
    if (removed) this.onChange?.();
    return removed;
  }
  restore(key, value) {
    if (!super.has(key)) super.set(key, value);
  }
  forget() {
    super.clear();
  }
}

const filled = text => typeof text === "string" && text.trim().length > 0;

function replyFields(draft) {
  const kept = {};
  for (const field of REPLY_FIELDS) if (draft[field] !== undefined) kept[field] = draft[field];
  return kept;
}

function draftsSnapshot(compose, replies) {
  const snapshot = { version: DRAFTS_VERSION, compose: {}, replies: {} };
  let entries = 0, chars = 0;
  const fits = text => entries < DRAFTS_MAX_ENTRIES && chars + text.length <= DRAFTS_MAX_CHARS;
  for (const [key, text] of compose) {
    if (!filled(text) || !fits(text)) continue;
    snapshot.compose[key] = text; entries++; chars += text.length;
  }
  for (const [key, draft] of replies) {
    if (!draft || typeof draft !== "object" || !filled(draft.text) || !fits(draft.text)) continue;
    try { snapshot.replies[key] = JSON.parse(JSON.stringify(replyFields(draft))); } catch { continue; }
    entries++; chars += draft.text.length;
  }
  return snapshot;
}

function draftKeeper(app, { compose, replies, setTimer = (run, ms) => setTimeout(run, ms), clearTimer = handle => clearTimeout(handle) } = {}) {
  let login = "", timer = null, disposed = false;
  const storage = name => `${DRAFTS_STORAGE_PREFIX}${name}`;
  function write() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (!login) return;
    const snapshot = draftsSnapshot(compose, replies), empty = !Object.keys(snapshot.compose).length && !Object.keys(snapshot.replies).length;
    try { app?.saveLocalStorage?.(storage(login), empty ? null : snapshot); } catch { return; }
  }
  function read(name) {
    let stored = null;
    try { stored = app?.loadLocalStorage?.(storage(name)); } catch { stored = null; }
    if (typeof stored === "string") { try { stored = JSON.parse(stored); } catch { stored = null; } }
    if (!stored || typeof stored !== "object" || stored.version !== DRAFTS_VERSION) return;
    for (const [key, text] of Object.entries(stored.compose || {})) if (filled(text)) compose.restore(key, text);
    for (const [key, draft] of Object.entries(stored.replies || {})) if (draft && typeof draft === "object" && filled(draft.text)) replies.restore(key, { ...draft });
  }
  return {
    get account() { return login; },
    useAccount(next) {
      const name = typeof next === "string" ? next : "";
      if (disposed || name === login) return false;
      if (login) write();
      if (login && name) { compose.forget(); replies.forget(); }
      login = name;
      if (login) read(login);
      return true;
    },
    changed() {
      if (disposed || !login || timer !== null) return;
      timer = setTimer(() => { timer = null; write(); }, DRAFTS_SAVE_MS);
    },
    flush: write,
    dispose() {
      if (disposed) return;
      write();
      disposed = true;
    },
  };
}

module.exports = { DRAFTS_STORAGE_PREFIX, DRAFTS_VERSION, DRAFTS_SAVE_MS, DRAFTS_MAX_ENTRIES, DRAFTS_MAX_CHARS, KeptDrafts, draftsSnapshot, draftKeeper };
