"use strict";

const { t } = require("../runtime/i18n");
const { offerDraft } = require("../collab/closed-draft");

class UnsentComments {
  constructor({ owner, body, account, run, reopen }) { Object.assign(this, { owner, body, account, run, reopen, waiting: new Set() }); }

  tell(capture, name) {
    capture.draft.notice?.close();
    const entry = { capture, text: t("Your comment on “{name}” was not saved. The text is kept.", { name }), offer: null };
    this.waiting.add(entry);
    capture.draft.notice = { close: () => { this.waiting.delete(entry); entry.offer?.close(); } };
    this.show();
  }

  show() {
    const now = this.account();
    for (const entry of this.waiting) {
      const { capture, text } = entry;
      if (now && now !== capture.actor) { entry.offer?.close(); entry.offer = null; }
      else entry.offer ||= offerDraft(this.body(), {
        owner: this.owner, authors: [capture.actor], actor: this.account, run: this.run, timeoutMs: 0, text, label: t("Open"),
        reopen: () => this.reopen(capture), expired: () => this.waiting.delete(entry),
      });
    }
  }
}

module.exports = { UnsentComments };
