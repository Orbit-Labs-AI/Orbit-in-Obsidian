"use strict";

const { t } = require("../runtime/i18n");

const UNDO_MS = 10000;

function offerDraft(target, { owner, authors, actor, run, reopen, expired }) {
  let shown = null, open = false;
  const end = () => { open = false; expired?.(); };
  const undo = async () => {
    try {
      if (!authors.includes(actor())) throw new Error("Reopen drafts with the account that wrote them.");
      await reopen();
      open = false;
    } catch (error) { show(0); throw error; }
  };
  const show = timeoutMs => {
    if (!owner.active) { end(); return; }
    open = true;
    shown = require("../ui/overlay").toast(target, {
      owner, timeoutMs, text: t("Closed without saving your draft."), action: { label: t("Undo"), onClick: () => run(undo) },
      onClose: reason => { if (reason !== "action") end(); },
    });
  };
  show(UNDO_MS);
  return { get open() { return open; }, close: () => shown?.close() };
}

module.exports = { offerDraft };
