"use strict";

const { validLogin } = require("../runtime/login");
const { documentAuthors, documentOwner } = require("./document-metadata");

const RESEND_EVERYONE = "all";

function notifyRound(properties) {
  const value = Number(properties?.orbit_notify_round);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function notifySenders(properties) {
  const value = properties?.orbit_notify_senders, list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return list.filter(item => typeof item === "string").map(item => item.trim().replace(/^@/, "").toLowerCase()).filter(Boolean);
}

function mayResend(login, properties = {}, maintainers = []) {
  if (!validLogin(login)) return false;
  const senders = notifySenders(properties), team = (Array.isArray(maintainers) ? maintainers : []).map(item => String(item).toLowerCase());
  return team.includes(login) || documentOwner(properties) === login || documentAuthors(properties).includes(login) || senders.includes(RESEND_EVERYONE) || senders.includes(login);
}

module.exports = { RESEND_EVERYONE, notifyRound, notifySenders, mayResend };
