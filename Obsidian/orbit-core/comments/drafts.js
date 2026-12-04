"use strict";

const DRAFTS_STORAGE_PREFIX = "orbit-comments-drafts:", DRAFTS_VERSION = 1, DRAFTS_SAVE_MS = 400, DRAFTS_MAX_ENTRIES = 64, DRAFTS_MAX_CHARS = 200000;
const REPLY_FIELDS = Object.freeze(["text", "open", "compose", "parentId", "parentHeads", "topicRevision", "actor"]);
const filled = text => typeof text === "string" && text.trim().length > 0;

class KeptDrafts extends Map {
  constructor(onChange = null) { super(); this.onChange = onChange; }
  set(key, value) { super.set(key, value); this.onChange?.(); return this; }
  delete(key) { const removed = super.delete(key); if (removed) this.onChange?.(); return removed; }
  touch() { this.onChange?.(); }
  restore(key, value) { if (!super.has(key)) super.set(key, value); }
  forget() { super.clear(); }
}

function draftsSnapshot(compose, replies) {
  const snapshot = { version: DRAFTS_VERSION, compose: {}, replies: {} };
  let entries = 0, chars = 0;
  const fits = text => entries < DRAFTS_MAX_ENTRIES && chars + text.length <= DRAFTS_MAX_CHARS;
  for (const [k, text] of compose) if (filled(text) && fits(text)) { snapshot.compose[k] = text; entries++; chars += text.length; }
  for (const [k, d] of replies) {
    if (!d || typeof d !== "object" || !filled(d.text) || !fits(d.text)) continue;
    const kept = {}; for (const f of REPLY_FIELDS) if (d[f] !== undefined) kept[f] = d[f];
    try { snapshot.replies[k] = JSON.parse(JSON.stringify(kept)); entries++; chars += d.text.length; } catch {}
  }
  return snapshot;
}

function draftKeeper(app, { compose, replies, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = h => clearTimeout(h) } = {}) {
  let login = "", timer = null, disposed = false;
  const storage = name => `${DRAFTS_STORAGE_PREFIX}${name}`;
  function write() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (!login) return;
    const snap = draftsSnapshot(compose, replies), empty = !Object.keys(snap.compose).length && !Object.keys(snap.replies).length;
    try { app?.saveLocalStorage?.(storage(login), empty ? null : snap); } catch {}
  }
  function read(name) {
    let stored = null;
    try { stored = app?.loadLocalStorage?.(storage(name)); } catch {}
    if (typeof stored === "string") { try { stored = JSON.parse(stored); } catch { stored = null; } }
    if (!stored || typeof stored !== "object" || stored.version !== DRAFTS_VERSION) return;
    for (const [k, text] of Object.entries(stored.compose || {})) if (filled(text)) compose.restore(k, text);
    for (const [k, d] of Object.entries(stored.replies || {})) if (d && typeof d === "object" && filled(d.text)) replies.restore(k, { ...d });
  }
  return {
    get account() { return login; },
    useAccount(next) {
      const name = typeof next === "string" ? next : "";
      if (disposed || name === login) return false;
      if (login) { write(); compose.forget(); replies.forget(); }
      login = name;
      if (login) read(login);
      return true;
    },
    changed() { if (!disposed && login && timer === null) timer = setTimer(() => { timer = null; write(); }, DRAFTS_SAVE_MS); },
    flush: write,
    dispose() { if (!disposed) { write(); disposed = true; } },
  };
}

module.exports = { DRAFTS_STORAGE_PREFIX, DRAFTS_VERSION, DRAFTS_SAVE_MS, DRAFTS_MAX_ENTRIES, DRAFTS_MAX_CHARS, KeptDrafts, draftsSnapshot, draftKeeper };
