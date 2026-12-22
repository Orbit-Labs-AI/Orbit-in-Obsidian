"use strict";

const newId = () => require("../runtime/ids").newId();
const anchors = () => require("../collab/comment-anchor");

const { safe, filled, ...store } = require("./draft-store");
const PLACE_CHARS = 400;
const COMPOSE_KEY = /^(.+)::(?:document|range::(\d+)::(\d+))(?:::\d+)?$/;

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

module.exports = { ...store, ComposeDrafts, samePassage };
