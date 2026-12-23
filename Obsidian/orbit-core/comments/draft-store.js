"use strict";

const NOT_KEPT = "What you are writing in comments cannot be kept on this device right now. Send it, or copy it before you close Obsidian.";
const VERSION = 1, SAVE_MS = 400, MAX_ENTRIES = 64, MAX_CHARS = 200000;
const REPLY_FIELDS = Object.freeze(["text", "open", "compose", "parentId", "parentHeads", "topicRevision", "actor", "at"]);
const POST_FIELDS = Object.freeze(["text", "parentId", "parentHeads", "topicRevision", "actor", "at", "message"]);
const PAGE_FIELDS = Object.freeze(["documentKey", "since", "gone", "ahead"]);

const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };
const filled = s => typeof s === "string" && s.trim().length > 0;
const plain = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const pick = (src, fields) => Object.fromEntries(fields.filter(f => src[f] !== undefined).map(f => [f, src[f]]));
const timeOf = at => (Number.isFinite(at) ? at : Date.parse(at || "") || 0);
const hiddenOf = (api, id) => safe(() => api?.hidden?.("comment", id) || null);
const landed = (api, id) => id && (safe(() => api?.get?.("comment", id)) || hiddenOf(api, id));
const joined = (a, b) => (filled(a) && filled(b) ? `${a}\n\n${b}` : filled(b) ? b : a);

class KeptDrafts extends Map {
  constructor(onChange = null) { super(); this.onChange = onChange; }
  set(k, v) { super.set(k, Object.assign(v, { at: v.at ?? Date.now() })); this.onChange?.(); return this; }
  delete(k) { const r = super.delete(k); if (r) this.onChange?.(); return r; }
  touch(k, now = false) { const d = super.get(k); if (d) d.at = Date.now(); this.onChange?.(now); }
  restore(k, { text = "", pendingPosts = [], editDrafts = {}, editId = "", ...rest }) {
    if (!super.has(k)) super.set(k, { text: "", open: false, parentId: "" });
    const d = super.get(k);
    if (filled(text) && text !== d.text) Object.assign(d, filled(d.text) ? {} : rest, { text: joined(text, d.text) });
    if (pendingPosts.length) d.pendingPosts = [...pendingPosts, ...(d.pendingPosts || [])];
    if (Object.keys(editDrafts).length) d.editDrafts = { ...editDrafts, ...d.editDrafts };
    d.editId ||= editId;
  }
  forget() { for (const d of this.values()) d.notice?.close(); super.clear(); }
}

function keyOf(draft, taken) {
  const { path } = draft.bound, base = draft.whole ? `${path}::document` : `${path}::range::${draft.from}::${draft.to}`;
  let key = base;
  for (let n = 2; Object.hasOwn(taken, key); n++) key = `${base}::${n}`;
  return key;
}

function newestThatFit(items, required) {
  let left = MAX_ENTRIES, chars = MAX_CHARS, complete = true;
  for (const item of items.sort((a, b) => b.at - a.at)) {
    if (left > 0 && item.size <= chars) { left--; chars -= item.size; item.add(); }
    else if (required(item)) complete = false;
  }
  return complete;
}

function snapshotOf(compose, replies, since, login) {
  const texts = { version: VERSION, compose: {}, replies: {} }, unsent = { version: VERSION, posts: {}, edits: {}, places: {} }, typed = [], work = [];
  for (const [topic, d] of replies) {
    if (filled(d?.text)) typed.push({ at: timeOf(d.at), size: d.text.length, add() { texts.replies[topic] = pick(d, REPLY_FIELDS); } });
    for (const p of Array.isArray(d?.pendingPosts) ? d.pendingPosts : []) if (filled(p?.text) && (p.state === "pending" || p.state === "failed")) {
      work.push({ at: timeOf(p.at), size: p.text.length, add() { unsent.posts[p.token] = { topic, ...pick(p, POST_FIELDS) }; } });
    }
    for (const [id, e] of Object.entries(d?.editDrafts || {})) if (filled(e?.text)) {
      work.push({ at: timeOf(e.at), size: e.text.length + String(e.original || "").length, add() { unsent.edits[id] = { topic, text: e.text, original: e.original, at: e.at, ...(d.editId === id ? { open: true } : {}) }; } });
    }
  }
  for (const d of compose?.values() || []) if (filled(d.text) && (!login || !d.bound.account || d.bound.account === login)) {
    typed.push({ at: d.at, size: d.text.length, add() { const key = keyOf(d, texts.compose); texts.compose[key] = d.text; unsent.places[key] = { id: d.id, at: d.at, place: d.place, ...pick(d.bound, PAGE_FIELDS) }; } });
  }
  const complete = [newestThatFit(typed, item => item.at >= since), newestThatFit(work, () => true)].every(Boolean);
  return { texts, unsent, complete, empty: !typed.length && !work.length };
}

function unsentByTopic({ posts, edits }) {
  const topics = new Map(), of = topic => topics.get(topic) || topics.set(topic, { pendingPosts: [], editDrafts: {} }).get(topic);
  for (const [token, p] of Object.entries(posts)) if (filled(p?.text) && filled(p.topic)) of(p.topic).pendingPosts.push({ message: "", ...pick(p, POST_FIELDS), token, state: "failed" });
  for (const [id, e] of Object.entries(edits)) if (filled(e?.text) && filled(e.topic)) {
    const kept = of(e.topic);
    kept.editDrafts[id] = { text: e.text, original: String(e.original ?? ""), at: e.at };
    if (e.open) kept.editId = id;
  }
  for (const kept of topics.values()) kept.pendingPosts.sort((a, b) => timeOf(a.at) - timeOf(b.at));
  return topics;
}

const hasEntries = value => Object.values(value).some(v => Object.keys(plain(v)).length > 0);
const wordsIn = value => JSON.stringify(["compose", "replies", "posts", "edits"].map(part => Object.entries(plain(plain(value)[part])).map(([k, v]) => [k, v?.text ?? v]).sort()));

function draftKeeper(app, { compose, replies, prefix, report = () => {}, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = h => clearTimeout(h) } = {}) {
  if (!filled(prefix)) throw new TypeError("A draft storage prefix is required.");
  const TEXTS_PREFIX = `${prefix}drafts:`, UNSENT_PREFIX = `${prefix}unsent:`;
  const since = Date.now(), written = new Map(), deskOf = login => ({ login, kept: true, unsent: { posts: {}, edits: {}, places: {} } });
  let desk = deskOf(""), away = [], timer = null, disposed = false, kept = true;
  const load = key => {
    const value = safe(() => app.loadLocalStorage(key)), stored = typeof value === "string" ? safe(() => JSON.parse(value)) : value;
    return plain(stored).version === VERSION ? stored : {};
  };
  const put = (key, value) => {
    const next = hasEntries(value) ? value : null, json = JSON.stringify(next);
    if (written.get(key) === json) return true;
    safe(() => app.saveLocalStorage(key, next));
    const held = safe(() => app.loadLocalStorage(key));
    if (JSON.stringify(held) !== json) return wordsIn(held) === wordsIn(next);
    written.set(key, json);
    return true;
  };
  const save = (owner, drafts) => {
    const { login, unsent } = owner, next = snapshotOf(compose, drafts, since, login), both = { ...next.unsent };
    for (const part of ["posts", "edits", "places"]) both[part] = { ...unsent[part], ...next.unsent[part] };
    const stored = login ? put(UNSENT_PREFIX + login, both) && put(TEXTS_PREFIX + login, next.texts) && put(UNSENT_PREFIX + login, next.unsent) : next.empty;
    if (login && stored) owner.unsent = next.unsent;
    return (owner.kept = stored && next.complete);
  };
  const write = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    away = away.filter(owner => !save(owner, owner.replies));
    const ok = save(desk, replies) && !away.length;
    if (ok !== kept) { kept = ok; report(ok); }
    return ok;
  };
  const read = () => {
    const { login } = desk, texts = load(TEXTS_PREFIX + login), stored = load(UNSENT_PREFIX + login);
    const unsent = desk.unsent = { posts: plain(stored.posts), edits: plain(stored.edits), places: plain(stored.places) };
    for (const [key, text] of Object.entries(plain(texts.compose))) if (filled(text)) compose?.restore(key, text, plain(unsent.places[key]), login);
    for (const [topic, d] of Object.entries(plain(texts.replies))) if (filled(d?.text)) replies.restore(topic, d);
    for (const [topic, work] of unsentByTopic(unsent)) replies.restore(topic, work);
  };
  return {
    get account() { return desk.login; },
    useAccount(next) {
      if (disposed || !filled(next) || next === desk.login) return false;
      if (desk.login) {
        write();
        if (!desk.kept) away.push({ ...desk, replies: new Map(replies) });
        replies.forget();
      }
      const early = !snapshotOf(compose, replies, since, next).empty, back = away.find(owner => owner.login === next);
      written.clear();
      away = away.filter(owner => owner !== back);
      desk = back || deskOf(next);
      if (back) for (const [topic, draft] of back.replies) replies.set(topic, draft);
      else read();
      if (early) this.changed();
      return true;
    },
    changed(now = false) {
      if (disposed || !desk.login) return;
      if (now) write();
      else if (timer === null) timer = setTimer(() => { timer = null; write(); }, SAVE_MS);
    },
    flush: () => disposed || write(),
    dispose() { if (!disposed) { if (desk.login) write(); disposed = true; } },
  };
}

function repliesBusy(replies, keeper) {
  for (const d of replies?.values() || []) if ((d?.pendingPosts || []).some(p => p?.state === "pending")) return true;
  return keeper?.flush() === false;
}

function discussionDrafts(app, account, report) {
  const stores = new Map();
  const open = namespace => {
    const actor = safe(account) || "", key = `${namespace}:${actor}`;
    if (!stores.has(key)) {
      const replies = new KeptDrafts(now => keeper.changed(now));
      const keeper = draftKeeper(app, { prefix: `${namespace}-`, replies, report });
      replies.current = () => (safe(account) ? open(namespace) : replies);
      keeper.useAccount(actor);
      stores.set(key, { replies, keeper });
    }
    return stores.get(key).replies;
  };
  return {
    open,
    busy() {
      for (const { replies, keeper } of stores.values()) if (repliesBusy(replies, keeper)) return true;
      return false;
    },
    dispose() { for (const { keeper } of stores.values()) keeper.dispose(); },
  };
}

module.exports = { KeptDrafts, draftKeeper, discussionDrafts, repliesBusy, NOT_KEPT, safe, filled, hiddenOf, landed, joined };
