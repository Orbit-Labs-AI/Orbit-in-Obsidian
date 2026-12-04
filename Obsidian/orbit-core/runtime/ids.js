"use strict";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const newId = () => globalThis.crypto.randomUUID();
const isUuid = value => typeof value === "string" && UUID_RE.test(value);

module.exports = { newId, isUuid, UUID_RE };
