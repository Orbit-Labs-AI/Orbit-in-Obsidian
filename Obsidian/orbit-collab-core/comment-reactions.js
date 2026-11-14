"use strict";
const { validLogin } = require("../orbit-core/runtime/login");
// A member has exactly one actor-owned record per comment, not a counter on it.
function reactionSummary(records, commentId, actor) {
  const result = { like: 0, dislike: 0, own: "neutral", excluded: 0 };
  const groups = new Map();
  for (const record of records) {
    if (record.values?.commentId !== commentId) continue;
    const owner = record.values.owner;
    if (!validLogin(owner) || record.id !== `${commentId}--${owner}`) { result.excluded++; continue; }
    if (!groups.has(owner)) groups.set(owner, new Map());
    groups.get(owner).set(JSON.stringify([record.heads, record.values, record.conflicts]), record);
  }
  for (const [owner, versions] of groups) {
    const record = [...versions.values()][0], value = record.values.value;
    if (versions.size !== 1 || Object.keys(record.conflicts || {}).length || !["like", "dislike", "neutral"].includes(value)) { result.excluded++; continue; }
    if (value !== "neutral") result[value]++;
    if (owner === actor) result.own = value;
  }
  return result;
}
module.exports = { reactionSummary };
