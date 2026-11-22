"use strict";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function newId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const crypto = require("node:crypto");
  return crypto.randomUUID();
}

function isUuid(value) {
  return typeof value === "string" && UUID_RE.test(value);
}

module.exports = {
  newId,
  isUuid,
  UUID_RE,
};
