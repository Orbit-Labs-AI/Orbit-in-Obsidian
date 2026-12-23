"use strict";

const { validLogin } = require("../runtime/login");
const { textBytes } = require("./packed-ids");
const {
  VERSION, MAX_PACK_EVENTS, MAX_PACK_BYTES, MAX_BYTES, DAY, INVALID_PACK, UUID,
  FIELDS, isUuid, safePath, validId, has, plain, ensure, iso, stable, envelope, keyOf,
} = require("./core-constants");

const PACK_TMP = /^[0-9a-f-]{36}(?:\.index)?\.json\.tmp$/;
const DISAGREE = "Event copies disagree; preserve both and review.";
const TOPIC_KINDS = Object.freeze({ decision: ["decision", "ballot", "comment", "reaction"], thread: ["comment", "reaction"], hidden: Object.keys(FIELDS) });

function packTopics(topics) {
  ensure(Array.isArray(topics) && topics.length > 0 && topics.length <= MAX_PACK_EVENTS, INVALID_PACK);
  const records = new Map(), names = new Set();
  for (const topic of topics) {
    ensure(plain(topic) && has(TOPIC_KINDS, topic.kind), INVALID_PACK);
    const extra = topic.kind === "decision" ? ["status", ...(has(topic, "review") ? ["review"] : [])] : topic.kind === "thread" ? ["path", "taskId"] : [];
    ensure(Object.keys(topic).sort().join(",") === ["id", "kind", "last", "records", ...extra].sort().join(",") && isUuid(topic.id) && iso(topic.last), INVALID_PACK);
    if (topic.kind === "decision") ensure(["draft", "open", "closed"].includes(topic.status) && (!has(topic, "review") || topic.review === true), INVALID_PACK);
    if (topic.kind === "thread") ensure((topic.path === "" || safePath(topic.path)) && (topic.taskId === "" || (typeof topic.taskId === "string" && UUID.test(topic.taskId))), INVALID_PACK);
    ensure(Array.isArray(topic.records) && topic.records.length > 0 && topic.records.length <= MAX_PACK_EVENTS && !names.has(`${topic.kind}:${topic.id}`), INVALID_PACK);
    names.add(`${topic.kind}:${topic.id}`);
    for (const item of topic.records) {
      ensure(Array.isArray(item) && item.length === 2 && TOPIC_KINDS[topic.kind].includes(item[0]) && validId(item[0], item[1]) && !records.has(`${item[0]}/${item[1]}`), INVALID_PACK);
      records.set(`${item[0]}/${item[1]}`, `${topic.kind}:${topic.id}`);
    }
  }
  return records;
}

function packHeader(value, file, keys, suffix) {
  ensure(plain(value) && Object.keys(value).sort().join(",") === keys && value.schema === VERSION && isUuid(value.id) && validLogin(value.actor) && iso(value.at), INVALID_PACK);
  ensure(file === `${value.id}${suffix}`, "History pack ID does not match filename.");
}

function packIndex(index, file) {
  packHeader(index, file, "actor,at,bytes,count,id,schema,topics", ".index.json");
  ensure(Number.isSafeInteger(index.count) && index.count > 0 && index.count <= MAX_PACK_EVENTS && Number.isSafeInteger(index.bytes) && index.bytes > 0 && index.bytes <= MAX_PACK_BYTES, INVALID_PACK);
  packTopics(index.topics);
  return index;
}

function packBody(body, text, file, index = null) {
  packHeader(body, file, "actor,at,events,id,schema,topics", ".json");
  ensure(textBytes(text) <= MAX_PACK_BYTES, "History pack is too large.");
  ensure(Array.isArray(body.events) && body.events.length > 0 && body.events.length <= MAX_PACK_EVENTS, INVALID_PACK);
  const listed = packTopics(body.topics), held = new Set();
  let previous = "";
  for (const event of body.events) {
    envelope(event);
    ensure(typeof event.id === "string" && event.parents.every((parent) => typeof parent === "string") && event.id > previous && listed.has(keyOf(event)), INVALID_PACK);
    ensure(textBytes(`${JSON.stringify(event, null, 2)}\n`) <= MAX_BYTES, "Event is too large.");
    previous = event.id; held.add(keyOf(event));
  }
  ensure(held.size === listed.size, INVALID_PACK);
  if (index) {
    ensure(index.id === body.id && index.actor === body.actor && index.at === body.at && index.count === body.events.length
      && index.bytes === textBytes(text) && stable(index.topics) === stable(body.topics), "History pack index does not match its body.");
  }
  return body;
}

const pushMap = (m, k, v) => { let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(v); };
const parentKey = (kind, id) =>
  ((kind === "ballot" || kind === "reaction") && typeof id === "string"
    ? `${kind === "ballot" ? "decision" : "comment"}/${id.slice(0, 36)}` : "");

function pushRefs(keys, values, pairs) {
  for (const [field, type] of pairs) if (typeof values?.[field] === "string" && values[field]) keys.push(`${type}/${values[field]}`);
  return keys;
}

function references(event) {
  const p = parentKey(event.entity, event.entityId), refs = p ? [p] : [];
  const pairs = [["decisionId", "decision"], ["commentId", "comment"]];
  if (event.entity === "comment") pairs.push(["documentId", "comment"], ["parentId", "comment"]);
  return pushRefs(refs, event.patch, pairs);
}

function refKeys(kind, id, values = {}) {
  const p = parentKey(kind, id), keys = p ? [`${kind}/${id}`, p] : [`${kind}/${id}`];
  return pushRefs(keys, values, [
    ["decisionId", "decision"], ["documentId", "comment"], ["commentId", "comment"],
    ["taskId", "task"], ["parentId", kind === "task" ? "task" : "comment"],
  ]);
}

function touchKeys(kind, id, values = {}) {
  const p = parentKey(kind, id), keys = p ? [`${kind}/${id}`, p] : [`${kind}/${id}`];
  return kind === "comment"
    ? pushRefs(keys, values, [["decisionId", "decision"], ["documentId", "comment"], ["parentId", "comment"]])
    : keys;
}

function settleTimes(active, limit) {
  const [topics, hidden] = active >= limit * 0.6 ? [3, 1] : [7, 3];
  return { days: topics, hiddenDays: hidden, topics: topics * DAY, hidden: hidden * DAY };
}

module.exports = { PACK_TMP, DISAGREE, TOPIC_KINDS, textBytes, packIndex, packBody, pushMap, references, refKeys, touchKeys, settleTimes };
