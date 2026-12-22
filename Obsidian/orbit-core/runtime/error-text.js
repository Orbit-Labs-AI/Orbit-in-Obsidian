"use strict";

const { catalogText, t } = require("../runtime/i18n");

const PROGRAM_ERRORS = new Set(["TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "EvalError"]);
const SYSTEM_MESSAGE = /^E[A-Z0-9]+: /;

function memberError(text, cause) {
  return Object.assign(new Error(text, { cause }), { memberMessage: text });
}

function readableError(error, report) {
  const message = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : "";
  const system = error?.syscall || error?.errno !== undefined || PROGRAM_ERRORS.has(error?.name) || SYSTEM_MESSAGE.test(message);
  const text = system || !message.trim() ? "" : error?.memberMessage === message ? message : catalogText(message);
  if (error && (!text || error.cause)) report?.(error.cause ?? error);
  return text;
}

function actionError(err, report) {
  const text = readableError(err, report);
  if (text) return text;
  return typeof err?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(err.code)
    ? t("This did not work ({code}). Orbit's diagnostics hold the details.", { code: err.code })
    : t("This did not work. Orbit's diagnostics hold the details.");
}

module.exports = { memberError, readableError, actionError };
