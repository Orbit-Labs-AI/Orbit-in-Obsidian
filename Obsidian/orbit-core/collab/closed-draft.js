"use strict";

const { t } = require("../runtime/i18n");

const UNDO_MS = 10000;

function offerDraft(target, offer, timeoutMs = UNDO_MS) {
  const { owner, authors, actor, run, reopen, expired } = offer;
  if (!owner.active) { expired?.(); return; }
  require("../ui/overlay").toast(target, {
    owner, timeoutMs, text: t("Closed without saving your draft."),
    onClose: reason => { if (reason !== "action") expired?.(); },
    action: { label: t("Undo"), onClick: () => run(async () => {
      try {
        if (!authors.includes(actor())) throw new Error("Reopen drafts with the account that wrote them.");
        await reopen();
      } catch (error) { offerDraft(target, offer, 0); throw error; }
    }) },
  });
}

module.exports = { offerDraft };
