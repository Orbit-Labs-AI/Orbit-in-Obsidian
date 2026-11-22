"use strict";
const { t } = require("../../orbit-core/runtime/i18n");

const { LOAD_TIMEOUT_CODE: SEND_TIMEOUT_CODE } = require("../../orbit-core/ui/load-state");
const loading = () => require("../../orbit-core/ui/loading");
const messageOf = error => (error instanceof Error ? error.message : "");

function createSender({ text, write, written = () => {}, shown, posted, failed, sentNode, live }) {
  let attempt = null, sending = false;
  const settleLate = current => current.done.then(result => {
    if (attempt !== current || sending || !live()) return;
    attempt = null; posted(result);
  }, error => {
    if (attempt !== current || sending || !live()) return;
    attempt = null; failed(messageOf(error));
  });
  async function send() {
    if (sending || !live()) return;
    const body = attempt ? attempt.text : text();
    if (!attempt && !String(body || "").trim()) { failed("Enter a comment first."); return; }
    sending = true; shown(body);
    const current = attempt ||= { text: body, done: Promise.resolve().then(() => write(body)).then(result => { written(result); return result; }) };
    try {
      const result = await loading().runBusy(null, () => current.done);
      if (attempt === current) attempt = null;
      if (live()) posted(result);
    } catch (error) {
      if (!live()) return;
      if (error?.code === SEND_TIMEOUT_CODE) {
        loading().markFailed(sentNode(), { message: t("Not saved."), retry: () => send() });
        settleLate(current);
        return;
      }
      if (attempt === current) attempt = null;
      failed(messageOf(error));
    } finally { sending = false; }
  }
  return { send, get busy() { return sending || Boolean(attempt); } };
}

module.exports = { SEND_TIMEOUT_CODE, createSender };
