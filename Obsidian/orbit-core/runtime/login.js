"use strict";

const LOGIN_RE = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

function validLogin(value) {
  return typeof value === "string" && LOGIN_RE.test(value);
}

function loginFromEmail(email) {
  if (typeof email !== "string") return null;
  const match = /^(?:[0-9]+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/i.exec(email.trim());
  const login = match?.[1]?.toLowerCase();
  return login && validLogin(login) ? login : null;
}

module.exports = {
  LOGIN_RE,
  validLogin,
  loginFromEmail,
};
