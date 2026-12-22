"use strict";

const newId = () => require("../runtime/ids").newId();
const anchors = () => require("../collab/comment-anchor");

const NOT_KEPT = "What you are writing in comments cannot be kept on this device right now. Send it, or copy it before you close Obsidian.";
const VERSION = 1, SAVE_MS = 400, MAX_ENTRIES = 64, MAX_CHARS = 200000, PLACE_CHARS = 400;
const REPLY_FIELDS = Object.freeze(["text", "open", "compose", "parentId", "parentHeads", "topicRevision", "actor", "at"]);
const POST_FIELDS = Object.freeze(["text", "parentId", "parentHeads", "topicRevision", "actor", "at", "message"]);
const COMPOSE_KEY = /^(.+)::(?:document|range::(\d+)::(\d+))(?:::\d+)?$/;

const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };
const filled = s => typeof s === "string" && s.trim().length > 0;
const plain = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const pick = (src, fields) => Object.fromEntries(fields.filter(f => src[f] !== undefined).map(f => [f, src[f]]));
const timeOf = at => (Number.isFinite(at) ? at : Date.parse(at || "") || 0);
const joined = (a, b) => (filled(a) && filled(b) && a !== b ? `${a}\n\n${b}` : filled(b) ? b : a);

class KeptDrafts extends Map {
  constructor(onChange = null) { super(); this.onChange = onChange; }
  set(k, v) { super.set(k, Object.assign(v, { at: v.at ?? Date.now() })); this.onChange?.(); return this; }
  delete(k) { const r = super.delete(k); if (r) this.onChange?.(); return r; }
  touch(k, now = false) { const d = super.get(k); if (d) d.at = Date.now(); this.onChange?.(now); }
  restore(k, { text = "", pendingPosts = [], editDrafts = {}, editId = "", ...rest }) {
    if (!super.has(k)) super.set(k, { text: "", open: false, parentId: "" });
    const d = super.get(k);
    if (filled(text)) Object.assign(d, filled(d.text) ? {} : rest, { text: joined(text, d.text) });
    if (pendingPosts.length) d.pendingPosts = [...pendingPosts, ...(d.pendingPosts || [])];
    if (Object.keys(editDrafts).length) d.editDrafts = { ...editDrafts, ...d.editDrafts };
    d.editId ||= editId;
  }
  forget() { super.clear(); }
}

function placeOf(path, text, from, to) {
  const lead = text.slice(from, to).search(/\S/);
  return lead < 0 ? null : safe(() => anchors().captureAnchor(path, text, { from: from + lead, to: Math.min(to, from + lead + PLACE_CHARS) }));
}

function samePassage(passage, text) {
  if (!passage) return null;
  const { from, to } = passage, at = require("../collab/anchor-track").trackAnchor({ base: { text: passage.text, from, to }, versions: [{ text }] });
  const words = passage.text.slice(from, to), stayed = at.rule === "C1" || text.indexOf(words) === text.lastIndexOf(words);
  return at.state === "unchanged" && stayed ? { from: at.from, to: at.to } : null;
}

function overlapOf(draft, spot, text) {
  if (draft.whole) return spot.whole ? 1 : 0;
  const same = !spot.whole && draft.from === spot.from && draft.to === spot.to ? 1 : 0;
  if (text === null) return same;
  if (!draft.place) return same || null;
  const at = safe(() => anchors().resolveAnchor({ ...draft.place, path: spot.path }, text));
  if (at?.status === "ambiguous") return !spot.whole && text.startsWith(draft.place.quote, spot.from) ? 1 : 0;
  if (at?.status !== "attached" || at.to === at.from) return null;
  return spot.whole ? 0 : Math.max(0, Math.min(spot.to, Math.max(at.to, at.from + draft.to - draft.from)) - Math.max(spot.from, at.from));
}

class ComposeDrafts {
  constructor(onChange = null) { this.all = new Set(); this.onChange = onChange; }
  get size() { return this.all.size; }
  values() { return this.all.values(); }

  open({ anchor, text = null, from = anchor.from, to = anchor.to }, { paths = [anchor.path], landed = () => false } = {}) {
    const whole = anchor.kind === "document";
    const spot = { path: anchor.path, whole, from: whole ? 0 : from, to: whole ? 0 : to, place: whole || text === null ? null : placeOf(anchor.path, text, from, to) };
    let best = null, lost = null;
    for (const d of [...this.all]) {
      if (d.sending || !paths.includes(d.path)) continue;
      if (landed(d.id)) { this.drop(d); continue; }
      const overlap = overlapOf(d, spot, text);
      if (overlap === null) { if (!lost || d.at > lost.at) lost = d; }
      else if (overlap > 0 && (!best || overlap > best.overlap || (overlap === best.overlap && d.at > best.draft.at))) best = { draft: d, overlap };
    }
    return { draft: best?.draft || lost || { id: newId(), text: "", at: 0, ...spot }, spot, lost: !best && Boolean(lost) };
  }

  keep(draft, spot = null, now = false) {
    Object.assign(draft, spot, { at: Date.now() });
    if (filled(draft.text)) this.all.add(draft); else this.all.delete(draft);
    this.onChange?.(now);
  }
  drop(draft) { if (this.all.delete(draft)) this.onChange?.(); }
  renamed(from, to) {
    let moved = false;
    for (const d of this.all) if (d.path === from || d.path.startsWith(`${from}/`)) { d.path = `${to}${d.path.slice(from.length)}`; moved = true; }
    if (moved) this.onChange?.();
  }
  restore(key, text, { id = newId(), at = 0, place = null } = {}) {
    const [, path = key, from, to] = COMPOSE_KEY.exec(key) || [];
    this.all.add({ id, text, at, path, whole: from === undefined, from: Number(from) || 0, to: Number(to) || 0, place });
  }
  forget() { this.all.clear(); }
}

function keyOf(draft, taken) {
  const base = draft.whole ? `${draft.path}::document` : `${draft.path}::range::${draft.from}::${draft.to}`;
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

function snapshotOf(compose, replies, since) {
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
  for (const d of compose.values()) if (filled(d.text)) {
    typed.push({ at: d.at, size: d.text.length, add() { const key = keyOf(d, texts.compose); texts.compose[key] = d.text; unsent.places[key] = { id: d.id, at: d.at, place: d.place }; } });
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

function draftKeeper(app, { compose, replies, namespace = "orbit-comments", report = () => {}, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = h => clearTimeout(h) } = {}) {
  const TEXTS_PREFIX = `${namespace}-drafts:`, UNSENT_PREFIX = `${namespace}-unsent:`;
  const since = Date.now(), written = new Map();
  let login = "", timer = null, disposed = false, kept = true, unsent = { posts: {}, edits: {}, places: {} };
  const load = prefix => {
    const value = safe(() => app.loadLocalStorage(`${prefix}${login}`)), stored = typeof value === "string" ? safe(() => JSON.parse(value)) : value;
    return plain(stored).version === VERSION ? stored : {};
  };
  const put = (prefix, value) => {
    const key = `${prefix}${login}`, next = hasEntries(value) ? value : null, json = JSON.stringify(next);
    if (written.get(key) === json) return true;
    safe(() => app.saveLocalStorage(key, next));
    const held = safe(() => app.loadLocalStorage(key));
    if (JSON.stringify(held) !== json) return wordsIn(held) === wordsIn(next);
    written.set(key, json);
    return true;
  };
  const write = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    const next = snapshotOf(compose, replies, since), both = { ...next.unsent };
    for (const part of ["posts", "edits", "places"]) both[part] = { ...unsent[part], ...next.unsent[part] };
    const stored = login ? put(UNSENT_PREFIX, both) && put(TEXTS_PREFIX, next.texts) && put(UNSENT_PREFIX, next.unsent) : next.empty;
    if (login && stored) unsent = next.unsent;
    const ok = stored && next.complete;
    if (ok !== kept) { kept = ok; report(ok); }
    return ok;
  };
  const read = () => {
    const texts = load(TEXTS_PREFIX), stored = load(UNSENT_PREFIX);
    unsent = { posts: plain(stored.posts), edits: plain(stored.edits), places: plain(stored.places) };
    for (const [key, text] of Object.entries(plain(texts.compose))) if (filled(text)) compose.restore(key, text, plain(unsent.places[key]));
    for (const [topic, d] of Object.entries(plain(texts.replies))) if (filled(d?.text)) replies.restore(topic, d);
    for (const [topic, work] of unsentByTopic(unsent)) replies.restore(topic, work);
  };
  return {
    get account() { return login; },
    useAccount(next) {
      if (disposed || !filled(next) || next === login) return false;
      if (login) {
        if (!write()) return false;
        compose.forget();
        replies.forget();
      }
      const early = !snapshotOf(compose, replies, since).empty;
      written.clear();
      login = next;
      read();
      if (early) this.changed();
      return true;
    },
    changed(now = false) {
      if (disposed || !login) return;
      if (now) write();
      else if (timer === null) timer = setTimer(() => { timer = null; write(); }, SAVE_MS);
    },
    flush: () => disposed || write(),
    dispose() { if (!disposed) { if (login) write(); disposed = true; } },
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
      const keeper = draftKeeper(app, { namespace, replies, compose: new ComposeDrafts(), report });
      replies.current = () => open(namespace);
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

module.exports = { KeptDrafts, ComposeDrafts, draftKeeper, samePassage, discussionDrafts, repliesBusy, NOT_KEPT };
