"use strict";

const { isCanvas, plainIn } = require("../../orbit-core/storage/note-text");
const { plain, textOf: textInPane } = require("../../orbit-core/storage/open-editor");
const { showText } = require("../../orbit-core/storage/pane-text");

const joinNote = (...args) => require("./note-merge").joinNote(...args);
const isCard = view => typeof view.getViewData !== "function";
const inView = (view, text) => plainIn(view.file?.path, text);
const textOf = view => (isCard(view) ? plain(view.data) : textInPane(view));
const isUnsaved = view => textOf(view) !== inView(view, view.lastSavedData);
const showIn = (view, text) => (isCanvas(view.file.path) ? require("./canvas-view").showInCanvas : showText)(view, text);

function moved(view, from, to, text) {
  if (text === from) return to;
  const joined = joinNote(view.file.path, from, to, text);
  return joined.conflicts.length ? to : joined.text;
}

class PaneTalk {
  constructor() { Object.assign(this, { known: new WeakMap(), short: new WeakMap(), fresh: new WeakMap(), count: 0, speaker: null }); }

  knownOf(view) {
    const known = this.known.get(view), base = inView(view, view.lastSavedData), at = known?.base === view.lastSavedData ? known : { told: inView(view, view.data), heard: base, from: [] };
    return { told: isCard(view) ? plain(view.data) : at.told, heard: at.heard, from: at.from };
  }
  freshOf(view) { return this.fresh.get(view) || 0; }
  stateOf(view) {
    return { view, base: inView(view, view.lastSavedData), text: textOf(view), ...this.knownOf(view), short: this.short.has(view), fresh: this.freshOf(view), known: this.known.get(view) };
  }
  note(view, { told, heard, from = [] }, base = view.lastSavedData) { this.known.set(view, { told, heard, from, base }); }
  settle(view, text) { this.note(view, { told: text, heard: text }); }
  savedAs(view, text) {
    const known = this.known.get(view);
    if (known?.base === view.lastSavedData) known.base = text;
    view.lastSavedData = text;
  }

  opened(view, others) {
    this.settle(view, textOf(view));
    this.fresh.set(view, ++this.count);
    if (others.some(isUnsaved)) this.short.set(view, true); else this.short.delete(view);
  }

  speak(view, cannotHear, say) {
    const before = this.speaker, { told, heard, from } = this.knownOf(view);
    this.speaker = { view, told, base: plain(view.lastSavedData) };
    try { return say(); }
    finally {
      this.speaker = before;
      this.note(view, { told: textOf(view), heard, from });
      for (const other of cannotHear) if (other !== view) this.short.set(other, true);
    }
  }

  hear(view, text, show = next => showText(view, next)) {
    const { speaker } = this;
    if (!speaker || speaker.view === view || speaker.view.file !== view.file) return;
    const after = plain(text), known = this.knownOf(view), isOld = this.freshOf(view) < this.freshOf(speaker.view) && plain(view.lastSavedData) !== speaker.base;
    const withNews = at => {
      if (at === speaker.told) return after;
      const joined = joinNote(view.file.path, speaker.told, at, after);
      return joined.conflicts.length ? null : joined.text;
    };
    const [told, next] = isOld ? [null] : [known.told, textOf(view)].map(withNews);
    if ([told, next].includes(null) || !show(next)) { this.short.set(view, true); return; }
    const clear = withNews(known.heard), heard = clear ?? joinNote(view.file.path, speaker.told, after, known.heard).text;
    view.data = told;
    this.note(view, { told, heard, from: [...new Set([...known.from, speaker.view, ...(clear === null ? [null] : [])])] });
  }

  counted(state, meeting) {
    const { view, text, heard, from } = state;
    if (this.short.has(view)) this.short.set(view, meeting);
    this.note(view, { told: text, heard, from });
    state.mark = this.known.get(view);
  }

  show(view, text, base, meeting) {
    const { told, heard } = this.knownOf(view), isTakenBack = this.freshOf(view) === meeting.at;
    if (!showIn(view, text)) { this.short.set(view, meeting); return false; }
    this.note(view, isTakenBack ? { told: moved(view, meeting.text, text, told), heard: moved(view, meeting.text, text, heard) } : { told: textOf(view), heard: text }, base);
    if (!isTakenBack) meeting.text = text;
    if (this.short.get(view) === meeting) this.short.delete(view);
    this.level(view, meeting);
    return true;
  }

  level(view, meeting) { this.fresh.set(view, (meeting.at ||= ++this.count)); }

  filed(state, meeting) {
    const { view, text, heard, mark } = state, now = this.known.get(view);
    if (now === mark) this.settle(view, text);
    else if (this.freshOf(view) !== meeting.at) now.heard = moved(view, heard, text, now.heard);
    this.known.get(view).base = view.lastSavedData;
    if (this.short.get(view) === meeting) this.short.delete(view);
  }

  failed({ view, text, told, known, mark }, meeting) {
    const now = this.known.get(view);
    if (!meeting.at) { if (now === mark) this.known.set(view, known); else now.told = moved(view, text, told, now.told); }
    else if (this.freshOf(view) === meeting.at) now.from = [null];
    else this.short.set(view, true);
  }
}

module.exports = { PaneTalk, isCard, isUnsaved, textOf };
