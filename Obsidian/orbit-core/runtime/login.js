"use strict";

const LOGIN_RE = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

function normalizeLogin(value) {
  return String(value || "").trim().toLowerCase();
}

function validLogin(value) {
  return typeof value === "string" && LOGIN_RE.test(value);
}

function loginFromEmail(email) {
  if (typeof email !== "string") return null;
  const match = /^(?:[0-9]+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/i.exec(email.trim());
  const login = match?.[1]?.toLowerCase();
  return login && validLogin(login) ? login : null;
}

function safeFileSegment(value, fallback = "unknown") {
  const clean = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean || fallback;
}

module.exports = {
  LOGIN_RE,
  normalizeLogin,
  validLogin,
  loginFromEmail,
  safeFileSegment,
};
