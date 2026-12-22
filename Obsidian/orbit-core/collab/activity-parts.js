"use strict";
const { digest } = require("../markdown/markdown");

const MAX_PARTS = 300;
const rowId = (actor, ...parts) => digest(JSON.stringify([actor, ...parts]));
const partsOf = row => row.parts || [row.id];
const combined = (prior, next) => ({ ...next, id: prior.id, parts: [...new Set([...partsOf(prior), ...partsOf(next)])] });

module.exports = { MAX_PARTS, rowId, partsOf, combined };
