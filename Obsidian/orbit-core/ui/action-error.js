"use strict";

const { t, registerCatalogs } = require("../runtime/i18n");
const { readableError, inWords } = require("../runtime/error-text");

registerCatalogs?.([() => require("../locales/shared/structures")]);

function actionWords(err, report) {
  const text = readableError(err, report);
  if (text) return text;
  return typeof err?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(err.code)
    ? t("This did not work ({code}). Orbit's diagnostics hold the details.", { code: err.code })
    : t("This did not work. Orbit's diagnostics hold the details.");
}

const actionError = (err, win, event, action) => actionWords(err, cause => require("../runtime/frame").reportUncaught(win, cause, event, { action }));
const inActionWords = work => inWords(work, err => actionWords(err));

module.exports = { actionWords, actionError, inActionWords };
