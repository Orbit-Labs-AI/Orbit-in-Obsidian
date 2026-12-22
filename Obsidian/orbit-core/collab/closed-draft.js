"use strict";

const { t } = require("../runtime/i18n");

const UNDO_MS = 10000;

function offerDraft(target, { owner, author, actor, run, reopen }) {
  require("../ui/overlay").toast(target, {
    owner, timeoutMs: UNDO_MS, text: t("Closed without saving your draft."),
    action: { label: t("Undo"), onClick: () => run(() => {
      if (author && actor() !== author) throw new Error("Reopen drafts with the account that wrote them.");
      reopen();
    }) },
  });
}

module.exports = { offerDraft };
