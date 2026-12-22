"use strict";

const OPEN_NOTE_CHANGED = "This note changed a moment ago. Try again in a moment.";
const ROUNDS = 20;
const cutShort = new WeakMap();

const plain = text => String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
const styleOf = raw => ({ bom: raw.startsWith("\uFEFF"), crlf: raw.includes("\r\n") });
const inStyle = (text, { bom, crlf }) => (bom ? "\uFEFF" : "") + (crlf ? text.replace(/\n/g, "\r\n") : text);
const textOf = view => plain(view.getViewData());
const showing = (view, file) => Boolean(file) && view?.file === file && typeof view.lastSavedData === "string" && typeof view.getViewData === "function";
const panesOf = (app, file) => app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(view => showing(view, file));
const stateOf = view => ({ base: view.lastSavedData, text: view.getViewData(), sent: view.data ?? view.getViewData() });

function takenIn(view, text) {
  const now = view.getViewData(), same = plain(now) === text;
  Object.assign(view, { lastSavedData: same ? now : text, dirty: !same });
}

function typings(states) {
  const typed = states.map(({ base, text, sent = text }) => ({ base: plain(base), text: plain(text), sent: plain(sent) })).filter(t => t.text !== t.base);
  const copied = new Set(typed.filter(t => t.sent !== t.text).map(t => t.sent)), seen = new Set();
  return typed.filter(t => !copied.has(t.text) && !seen.has(t.text) && seen.add(t.text))
    .map((t, i, [first]) => (i && t.sent !== t.text && t.sent === first.sent ? { ...t, base: t.sent } : t));
}

function together(raw, typed, join) {
  const disputes = new Map();
  let text = plain(raw), other = raw;
  for (const { base, text: ours } of typed) {
    if (ours === text) continue;
    const out = base === text ? { text: ours, conflicts: [] } : join(base, ours, text);
    for (const conflict of out.conflicts) {
      const same = JSON.stringify([conflict.kind, conflict.pointer ?? null, conflict.base, conflict.ours, conflict.theirs]);
      let key = same;
      for (let i = 1; disputes.has(key); i++) key = `${same}${i}`;
      disputes.set(key, { conflict, base, ours, other });
    }
    text = other = out.text;
  }
  return { text, disputes };
}

function savedAlone(raw, panes) {
  const disk = plain(raw), typed = panes.find(view => view.dirty && plain(view.lastSavedData) === disk && textOf(view) !== disk), text = typed ? textOf(typed) : disk;
  return panes.every(view => [disk, text].includes(textOf(view))) ? { text, disputes: new Map() } : null;
}

async function meet(app, file, { view = null, left = () => [], join = null, show = () => false, kept = new Map(), keep = null } = {}) {
  const path = file.path;
  for (let round = 0; round < ROUNDS; round++) {
    let met = null, level = [], behind = [], writing = null;
    try {
      await app.vault.process(file, found => {
        if (file.path !== path) return found;
        const cut = cutShort.get(file), raw = cut && found !== cut.was && cut.wanted.startsWith(found.replace(/\uFFFD+$/, "")) ? cut.was : found;
        const panes = [...new Set([view, ...panesOf(app, file)])].filter(pane => showing(pane, file));
        const out = join ? together(raw, typings([...panes.map(stateOf), ...(view && showing(view, file) ? [] : left())]), join) : savedAlone(raw, panes);
        met = { answer: "changed", disputes: out?.disputes, style: styleOf(raw) };
        if (!out || [...out.disputes.keys()].some(key => !kept.has(key))) return found;
        const { text } = out, same = text === plain(raw), next = same ? raw : inStyle(text, met.style);
        level = panes.filter(pane => textOf(pane) === text || show(pane, text));
        behind = panes.filter(pane => !level.includes(pane)).map(pane => [pane, textOf(pane)]);
        for (const pane of level) {
          if (plain(pane.data) !== text) pane.loadFrontmatter?.(text);
          Object.assign(pane, { data: pane.getViewData(), lastSavedData: raw.replace(/^\uFEFF/, ""), dirty: !same });
        }
        Object.assign(met, { answer: same ? "clean" : "saved", text });
        if (next !== found) writing = { was: raw, wanted: next };
        return next;
      });
    } catch (error) {
      if (writing) cutShort.set(file, writing);
      throw Object.assign(error, { cut: Boolean(writing) });
    }
    if (!met) return { answer: "moved" };
    if (met.text !== undefined) {
      cutShort.delete(file);
      for (const pane of level) if (showing(pane, file)) takenIn(pane, met.text);
      for (const [pane, text] of behind) if (showing(pane, file)) takenIn(pane, text);
    }
    if (met.text !== undefined || !met.disputes) return met;
    await keep([...met.disputes].filter(([key]) => !kept.has(key)));
  }
  throw Object.assign(new Error(OPEN_NOTE_CHANGED), { code: "BUSY" });
}

async function saveOpenNote(app, file) {
  const open = panesOf(app, file);
  if (!open.length) return "clean";
  for (const view of open) if (view.saving) await Promise.resolve(view.savePromise).catch(() => {});
  return (await meet(app, file)).answer;
}

module.exports = { OPEN_NOTE_CHANGED, saveOpenNote, meet, plain, inStyle, showing, panesOf, stateOf, takenIn };
