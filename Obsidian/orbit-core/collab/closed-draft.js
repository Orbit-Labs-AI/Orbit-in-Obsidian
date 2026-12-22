"use strict";

const { t } = require("../runtime/i18n");

const UNDO_MS = 10000;
const GIVEN_BACK = ["action", "withdrawn"];

function offerDraft(target, offer) {
  const { owner, authors, actor, run, reopen, expired, text = t("Closed without saving your draft."), label = t("Undo"), timeoutMs = UNDO_MS } = offer;
  let shown = null;
  const show = ms => {
    if (owner && !owner.active) { expired?.(); return; }
    shown = require("../ui/overlay").toast(target, {
      owner, timeoutMs: ms, text,
      onClose: reason => { if (!GIVEN_BACK.includes(reason)) expired?.(); },
      action: { label, onClick: () => run(async () => {
        try {
          if (!authors.includes(actor())) throw new Error("Reopen drafts with the account that wrote them.");
          await reopen();
        } catch (error) { show(0); throw error; }
      }) },
    });
  };
  show(timeoutMs);
  return { close: () => { shown?.close("withdrawn"); } };
}

module.exports = { offerDraft };
