"use strict";

const { t } = require("../runtime/i18n");
const { readableError } = require("../runtime/error-text");

function actionError(err, win, event, action) {
  const text = readableError(err, cause => require("../runtime/frame").reportUncaught(win, cause, event, { action }));
  if (text) return text;
  return typeof err?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(err.code)
    ? t("This did not work ({code}). Orbit's diagnostics hold the details.", { code: err.code })
    : t("This did not work. Orbit's diagnostics hold the details.");
}

module.exports = { actionError };
