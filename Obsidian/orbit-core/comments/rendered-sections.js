"use strict";

const { normalized } = require("../collab/comment-anchor");

const FIRST_LOOK_MS = 50, LOOKS = 8, TEXTS = 8;
const texts = new Map(), places = new WeakMap();

function plainText(text) {
  if (!texts.has(text)) texts.set(text, normalized(text));
  if (texts.size > TEXTS) texts.delete(texts.keys().next().value);
  return texts.get(text);
}

function linesIn(section, snapshot) {
  if (!places.has(snapshot)) places.set(snapshot, new WeakMap());
  const known = places.get(snapshot);
  if (!known.has(section)) {
    const now = section.info;
    if (typeof now?.text !== "string" || plainText(now.text) !== snapshot.text) return null;
    known.set(section, { lineStart: now.lineStart, lineEnd: now.lineEnd });
  }
  return { ...known.get(section), text: snapshot.text };
}

function sectionsIn(sections, snapshot) {
  return sections.map(section => ({ el: section.el, info: linesIn(section, snapshot) }))
    .filter(({ info }) => info).sort((a, b) => a.info.lineStart - b.info.lineStart);
}

class DrawingWait {
  constructor(look) { Object.assign(this, { look, timer: null, looks: 0 }); }

  start() {
    if (this.timer !== null || this.looks >= LOOKS) return;
    this.timer = setTimeout(() => { this.timer = null; this.look(); }, FIRST_LOOK_MS * 2 ** this.looks++);
  }

  restart() { this.stop(); this.looks = 0; }
  stop() { clearTimeout(this.timer); this.timer = null; this.looks = LOOKS; }
}

module.exports = { linesIn, sectionsIn, DrawingWait };
