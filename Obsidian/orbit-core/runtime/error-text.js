"use strict";

const { catalogText } = require("../runtime/i18n");

const PROGRAM_ERRORS = new Set(["TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "EvalError"]);
const SYSTEM_MESSAGE = /^E[A-Z0-9]+: /;

function memberError(text, cause) {
  return Object.assign(new Error(text, { cause }), { memberMessage: text });
}

function worded(error, words) {
  return Object.assign(memberError(words(error), readableError(error) ? error.cause : error), error?.code === undefined ? {} : { code: error.code });
}

async function inWords(work, words) {
  try { return await work(); }
  catch (error) { throw worded(error, words); }
}

function readableError(error, report) {
  const message = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : "";
  const system = error?.syscall || error?.errno !== undefined || PROGRAM_ERRORS.has(error?.name) || SYSTEM_MESSAGE.test(message);
  const text = system || !message.trim() ? "" : catalogText(message) || (error?.memberMessage === message ? message : "");
  if (error && (!text || error.cause)) report?.(error.cause ?? error);
  return text;
}

module.exports = { memberError, worded, inWords, readableError };
