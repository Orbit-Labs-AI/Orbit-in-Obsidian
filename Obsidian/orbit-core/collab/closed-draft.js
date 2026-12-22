"use strict";

const { t, registerCatalogs } = require("../runtime/i18n");

registerCatalogs?.([() => require("../locales/shared/drafts")]);

const WINDOW_LOOK_MS = 1000;
const UNDO_MS = 10000;
const offered = new WeakMap();

const waitsForUndo = owner => Boolean(offered.get(owner)?.some(offer => offer.open));

function offerDraft(target, offer) {
  const { owner, authors, actor, run, reopen, expired, label = t("Undo"), timeoutMs = UNDO_MS } = offer;
  const account = actor(), away = Boolean(account) && !authors.includes(account);
  const { text = away ? t("Text that @{login} did not save is kept here until that account is signed in again.", { login: authors.join(", @") }) : t("Closed without saving your draft.") } = offer;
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
    const { documentOf, closedDocument } = require("../ui/floating"), main = globalThis.document, gone = at => closedDocument(documentOf(at));
    const place = [target, main].find(at => !gone(at));
    if (!place || (owner && !owner.active)) { end(); return; }
    open = true;
    const watch = documentOf(place) === main ? null : setInterval(() => { if (gone(place)) notice.close("window"); }, WINDOW_LOOK_MS);
    watch?.unref?.();
    const notice = shown = require("../ui/overlay").toast(place, {
      owner, timeoutMs: ms, text, action: { label, onClick: () => run(undo) },
      onClose: reason => {
        clearInterval(watch);
        if (reason === "withdrawn") open = false;
        else if (reason === "window") show(ms);
        else if (reason !== "action") end();
      },
    });
  };
  show(away ? 0 : timeoutMs);
  const kept = { get open() { return open; }, close: () => { shown?.close("withdrawn"); } };
  if (owner) offered.set(owner, [...(offered.get(owner) || []).filter(earlier => earlier.open), kept]);
  return kept;
}

module.exports = { offerDraft, waitsForUndo };
