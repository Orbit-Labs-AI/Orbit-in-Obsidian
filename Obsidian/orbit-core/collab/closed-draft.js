"use strict";

const { t } = require("../runtime/i18n");

const UNDO_MS = 10000;
const offered = new WeakMap();

const waitsForUndo = owner => Boolean(offered.get(owner)?.some(offer => offer.open));

function offerDraft(target, offer) {
  const { owner, authors, actor, run, reopen, expired, text = t("Closed without saving your draft."), label = t("Undo"), timeoutMs = UNDO_MS } = offer;
  let shown = null, open = false;
  const end = () => { open = false; expired?.(); };
  const undo = async () => {
    try {
      if (!authors.includes(actor())) throw new Error("Reopen drafts with the account that wrote them.");
      await reopen();
      open = false;
    } catch (error) { show(0); throw error; }
  };
  const show = ms => {
    if (owner && !owner.active) { end(); return; }
    open = true;
    shown = require("../ui/overlay").toast(target, {
      owner, timeoutMs: ms, text, action: { label, onClick: () => run(undo) },
      onClose: reason => { if (reason === "withdrawn") open = false; else if (reason !== "action") end(); },
    });
  };
  show(timeoutMs);
  const kept = { get open() { return open; }, close: () => { shown?.close("withdrawn"); } };
  if (owner) offered.set(owner, [...(offered.get(owner) || []).filter(earlier => earlier.open), kept]);
  return kept;
}

module.exports = { offerDraft, waitsForUndo };
