"use strict";

const { safe } = require("./draft-store");

const PAGE_GONE = "The page you wrote this for was moved, replaced or deleted. Nothing was sent; your text is kept.";
const nfc = path => path.normalize("NFC");
const carried = (path, from, to) => (path === from || path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : "");

class DraftPages {
  constructor({ comments = null, moves = null, fileAt = null } = {}) { Object.assign(this, { comments, moves, fileAt }); }

  bind({ path, documentKey = "" }, account = "") {
    return { account, documentKey, path, file: this.fileAt?.(path) || null, ...this.seenAt(path) };
  }

  knows(path) { return safe(() => this.moves.ready(path)) === true; }
  seenAt(path) {
    const { gone, ahead } = safe(() => this.moves.leftFrom(path)) || {};
    return { since: Date.now(), gone, ahead };
  }
  goneFrom(path) { return this.seenAt(path).gone; }
  trail({ path, since, gone, ahead }) {
    const places = this.knows(path) && safe(() => this.moves.trail(path, { since, gone, ahead, here: true }));
    return places && places.every(place => this.knows(place)) ? places : null;
  }
  withKey(key) { return (safe(() => this.comments.documents()) || []).filter(d => d.documentKey === key).map(d => d.path); }

  standing(path) {
    if (!this.fileAt) return path;
    const file = [path, nfc(path), path.normalize("NFD")].map(p => this.fileAt(p)).find(Boolean);
    return file ? file.path || path : "";
  }

  replaced({ path, file, gone }) {
    const left = this.goneFrom(path), cameBack = gone !== undefined && left !== undefined && left !== gone;
    return Boolean(file) && !cameBack && this.fileAt(path) !== file;
  }

  placeOf(bound) {
    const { documentKey, path, file } = bound, here = file && this.fileAt(file.path) === file ? file.path : "";
    const trail = documentKey ? null : this.trail(bound);
    if (!documentKey && !trail && this.goneFrom(path) !== undefined) return "";
    const places = documentKey ? this.withKey(documentKey) : (trail || [here || path]).map(p => this.standing(p)).filter(Boolean);
    const at = places.includes(here) ? here : places.length === 1 ? places[0] : documentKey && places.includes(path) ? path : "";
    return at === path && !documentKey && this.replaced(bound) ? "" : at;
  }

  isAt(bound, path) {
    const at = this.placeOf(bound);
    return at ? at === path : bound.path === path ? null : false;
  }

  follow(bound, from, to) {
    const path = carried(bound.path, from, to), known = path && this.trail(bound);
    if (!path || (known && !known.some(p => [bound.path, path].some(q => nfc(p) === nfc(q))))) return false;
    Object.assign(bound, { path, ...this.seenAt(path) });
    return true;
  }

  async upToDate() { await Promise.resolve(safe(() => this.moves.current())).catch(() => false); }

  async find(bound, seen, read) {
    const { digest } = require("../markdown/markdown"), { documentOf } = require("./comment-ranges");
    await this.upToDate();
    for (let scanned = false; ; scanned = true) {
      const at = this.placeOf(bound), path = at || (bound.documentKey ? "" : bound.path), file = path && this.fileAt(path);
      const raw = file ? await read(file) : null, hash = raw === null ? "" : digest(raw), doc = file && documentOf(this.comments, path);
      if (scanned || (doc && doc.documentHash === hash)) {
        if (doc && (at || hash === seen)) return { path, file, raw, hash };
        throw new Error(this.comments.healthy?.() === false ? "" : PAGE_GONE);
      }
      await this.comments.refresh({ scan: true });
    }
  }
}

module.exports = { DraftPages, PAGE_GONE };
