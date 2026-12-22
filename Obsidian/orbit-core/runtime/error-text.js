"use strict";

const { t, language, hasTranslation } = require("../runtime/i18n");

const PROGRAM_ERRORS = new Set(["TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "EvalError"]);
const SYSTEM_MESSAGE = /^E[A-Z0-9]+: /;
const HAN = /\p{Script=Han}/u;

function readableError(error) {
  const message = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : "";
  if (!message.trim() || error?.syscall || error?.errno !== undefined || PROGRAM_ERRORS.has(error?.name) || SYSTEM_MESSAGE.test(message)) return "";
  if (hasTranslation(message)) return t(message);
  return language() === "en" || HAN.test(message) ? message : "";
}

module.exports = { readableError };
