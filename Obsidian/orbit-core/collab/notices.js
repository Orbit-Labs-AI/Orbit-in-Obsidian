"use strict";

const { validLogin } = require("../runtime/login");
const { AGENT_AUTHOR, normalizeAgent, validateAgent } = require("./agent-identity");
const { safePath } = require("../storage/vault-paths");
const { parseIdentity, identityId, storedIdentity, serializeIdentity, identityOfAuthors, memberIdentity, addressedTo: identitiesInclude } = require("./identities");

const NOTICE_SCHEMA = 1, EVERYONE = "*", NOTICE_TITLE_MAX = 120, NOTICE_BODY_MAX = 2000;
const NOTICE_RECIPIENTS_MAX = 50, NOTICE_REFERENCES_MAX = 20, NOTICE_BYTES_MAX = 16384, DAY_MS = 86400000;
const NOTICE_SHOWN_DAYS = 30, NOTICE_SHOWN_MAX_DAYS = 90, NOTICE_PRUNE_AFTER_DAYS = 30;
const NOTICE_KEY = /^[A-Za-z0-9._:-]{1,128}$/;
const NOTICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NOTICE_KEYS = Object.freeze(["schema", "id", "at", "by", "authors", "agent", "to", "title", "body", "paths", "tasks", "decisions", "key", "expires"]);
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/, LINE_BREAK = /[\r\n\u{2028}\u{2029}]/u;
const SYSTEM_KEY_PREFIX = "orbit:";
const ADDRESSES_SCHEMA = 1, NOTICE_SENDERS_MAX = 10;
const ADDRESSES_KEYS = Object.freeze(["schema", "id", "at", "by", "from", "to"]);
const ADDRESSES_REQUIRED = Object.freeze(["schema", "id", "at", "by", "to"]);
const EVERYONE_IDENTITY = parseIdentity(EVERYONE);

const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
function isoTime(value) {
  if (typeof value !== "string" || value.length > 40) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/.exec(value);
  if (!m) return false;
  const dt = new Date(Date.parse(value));
  return !Number.isNaN(dt.getTime()) && dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3]
    && dt.getUTCHours() === +m[4] && dt.getUTCMinutes() === +m[5] && dt.getUTCSeconds() === +m[6];
}

const authorsOf = (by, agent) => (agent ? [AGENT_AUTHOR, by] : [by]);
function validAuthors(authors, by, agent) {
  if (!Array.isArray(authors)) return false;
  const exp = authorsOf(by, agent);
  return authors.length === exp.length && authors.every((l, i) => l === exp[i]);
}
function recipients(value) {
  if (!Array.isArray(value) || !value.length) return null;
  if (value.length === 1 && value[0] === EVERYONE) return [EVERYONE];
  if (value.length > NOTICE_RECIPIENTS_MAX || value.some(l => !validLogin(l)) || new Set(value).size !== value.length) return null;
  return [...value];
}
function references(value, max, test) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > NOTICE_REFERENCES_MAX || new Set(value).size !== value.length) return null;
  return value.every(i => typeof i === "string" && i.length > 0 && i.length <= max && test(i)) ? [...value] : null;
}
const bodyText = v => { if (typeof v !== "string") return ""; const s = v.replace(/\r\n?/g, "\n").trim(); return s.length <= NOTICE_BODY_MAX && !CONTROL.test(s) ? s : ""; };
const titleText = v => { if (v === undefined || v === "") return ""; if (typeof v !== "string") return null; const s = v.trim(); return s.length <= NOTICE_TITLE_MAX && !CONTROL.test(s) && !LINE_BREAK.test(s) ? s : null; };

function validNotice(v, fileName = "") {
  if (!plain(v) || Object.keys(v).some(k => !NOTICE_KEYS.includes(k)) || v.schema !== NOTICE_SCHEMA) return null;
  if (typeof v.id !== "string" || !NOTICE_ID.test(v.id) || (fileName && fileName !== `${v.id}.json`)) return null;
  if (!isoTime(v.at) || !validLogin(v.by)) return null;
  const agent = v.agent === undefined ? null : normalizeAgent(v.agent);
  if (v.agent !== undefined && !agent) return null;
  const named = Array.isArray(v.authors) && v.authors.includes(AGENT_AUTHOR);
  if (!validAuthors(v.authors, v.by, named) || (agent && !named)) return null;
  const to = recipients(v.to), title = titleText(v.title), body = bodyText(v.body);
  if (!to || title === null || !body) return null;
  const paths = references(v.paths, 1024, safePath), tasks = references(v.tasks, 256, () => true), decisions = references(v.decisions, 256, () => true);
  if (!paths || !tasks || !decisions) return null;
  if (v.key !== undefined && (typeof v.key !== "string" || !NOTICE_KEY.test(v.key))) return null;
  const at = Date.parse(v.at);
  if (v.expires !== undefined && (!isoTime(v.expires) || Date.parse(v.expires) < at || Date.parse(v.expires) > at + NOTICE_SHOWN_MAX_DAYS * DAY_MS)) return null;
  return Object.freeze({
    schema: NOTICE_SCHEMA, id: v.id, at: v.at, by: v.by, authors: Object.freeze([...v.authors]), ...(agent ? { agent: Object.freeze(agent) } : {}),
    to: Object.freeze(to), ...(title ? { title } : {}), body, ...(paths.length ? { paths: Object.freeze(paths) } : {}),
    ...(tasks.length ? { tasks: Object.freeze(tasks) } : {}), ...(decisions.length ? { decisions: Object.freeze(decisions) } : {}),
    ...(v.key ? { key: v.key } : {}), ...(v.expires ? { expires: v.expires } : {}),
  });
}

const invalidNotice = message => Object.assign(new Error(message), { code: "INVALID_ARGUMENT" });
function createNotice({ id, at, by, agent = null, byAgent = false, to, title = "", body, paths, tasks, decisions, key, days = NOTICE_SHOWN_DAYS }) {
  if (!validLogin(by)) throw invalidNotice("A notice needs the sender's login.");
  const label = agent == null ? null : validateAgent(agent), list = recipients(to);
  if (!list) throw invalidNotice(`to must be ["*"] for everyone, or 1–${NOTICE_RECIPIENTS_MAX} member logins.`);
  const cleanTitle = titleText(title), text = bodyText(body);
  if (cleanTitle === null) throw invalidNotice(`title must be one line of at most ${NOTICE_TITLE_MAX} characters.`);
  if (!text) throw invalidNotice(`body must be 1–${NOTICE_BODY_MAX} characters.`);
  if (!Number.isSafeInteger(days) || days < 1 || days > NOTICE_SHOWN_MAX_DAYS) throw invalidNotice(`days must be 1–${NOTICE_SHOWN_MAX_DAYS}.`);
  const expires = new Date(Date.parse(at) + days * DAY_MS).toISOString();
  const record = { schema: NOTICE_SCHEMA, id, at, by, authors: authorsOf(by, label || byAgent), ...(label ? { agent: label } : {}), to: list, ...(cleanTitle ? { title: cleanTitle } : {}), body: text, ...(paths?.length ? { paths } : {}), ...(tasks?.length ? { tasks } : {}), ...(decisions?.length ? { decisions } : {}), ...(key ? { key } : {}), expires };
  const valid = validNotice(record, `${id}.json`);
  if (!valid) throw invalidNotice("The notice is invalid: check its links, its key and its time.");
  if (Buffer.byteLength(JSON.stringify(record), "utf8") > NOTICE_BYTES_MAX) throw invalidNotice("The notice is too large.");
  return valid;
}

const shownUntil = n => (n.expires ? Date.parse(n.expires) : Date.parse(n.at) + NOTICE_SHOWN_DAYS * DAY_MS);
const fromAgent = n => n.authors.includes(AGENT_AUTHOR);
const forEveryone = n => n.to.length === 1 && n.to[0] === EVERYONE;
const addressedTo = (n, login) => forEveryone(n) || n.to.includes(login);
const sentBy = (n, login) => n.by === login;
const notifies = (n, login) => addressedTo(n, login) && (!sentBy(n, login) || (fromAgent(n) && n.to.includes(login)));
const prunable = (n, login, now) => sentBy(n, login) && now - shownUntil(n) > NOTICE_PRUNE_AFTER_DAYS * DAY_MS;
const systemNotice = n => typeof n?.key === "string" && n.key.startsWith(SYSTEM_KEY_PREFIX) && Array.isArray(n.authors) && !n.authors.includes(AGENT_AUTHOR);
const systemKey = k => (typeof k === "string" && NOTICE_KEY.test(SYSTEM_KEY_PREFIX + k) && !k.startsWith(SYSTEM_KEY_PREFIX) ? SYSTEM_KEY_PREFIX + k : "");
const earlier = (a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function withoutRepeatedSystemNotices(items, recordOf = i => i.record) {
  const first = new Map();
  for (const item of items) {
    const rec = recordOf(item);
    if (!systemNotice(rec)) continue;
    const kept = first.get(rec.key);
    if (!kept || earlier(rec, recordOf(kept)) < 0) first.set(rec.key, item);
  }
  return items.filter(i => !systemNotice(recordOf(i)) || first.get(recordOf(i).key) === i);
}

function validAddresses(v, fileName = "") {
  if (!plain(v) || Object.keys(v).some(k => !ADDRESSES_KEYS.includes(k)) || ADDRESSES_REQUIRED.some(k => !Object.hasOwn(v, k)) || v.schema !== ADDRESSES_SCHEMA) return null;
  if (typeof v.id !== "string" || !NOTICE_ID.test(v.id) || (fileName && fileName !== `${v.id}.json`)) return null;
  if (!isoTime(v.at) || !validLogin(v.by) || !Array.isArray(v.to) || !v.to.length || v.to.length > NOTICE_RECIPIENTS_MAX) return null;
  const to = [], seen = new Set();
  for (const item of v.to) {
    const id = storedIdentity(item), key = id ? identityId(id) : "";
    if (!id || seen.has(key)) return null;
    seen.add(key); to.push(id);
  }
  let from = null;
  if (Object.hasOwn(v, "from")) {
    if (!Array.isArray(v.from) || v.from.length < 2 || v.from.length > NOTICE_SENDERS_MAX) return null;
    from = [];
    const senders = new Set();
    for (const item of v.from) {
      const id = storedIdentity(item), key = id ? identityId(id) : "";
      if (!id || id.login === EVERYONE || id.agent === EVERYONE || senders.has(key)) return null;
      senders.add(key); from.push(id);
    }
  }
  return Object.freeze({ schema: ADDRESSES_SCHEMA, id: v.id, at: v.at, by: v.by, ...(from ? { from: Object.freeze(from) } : {}), to: Object.freeze(to) });
}

const needsAddresses = (ids, senders = []) => (Array.isArray(ids) && ids.some(i => i.agent !== null)) || (Array.isArray(senders) && senders.length > 1);
const loginsOf = ids => (ids.some(i => i.login === EVERYONE) ? [EVERYONE] : [...new Set(ids.map(i => i.login))]);
function createAddresses({ id, at, by, from = [], to }) {
  const record = { schema: ADDRESSES_SCHEMA, id, at, by, ...(from.length > 1 ? { from: from.map(serializeIdentity) } : {}), to: to.map(serializeIdentity) };
  const valid = validAddresses(record, `${id}.json`);
  if (!valid) throw invalidNotice("The recipients of the notice are invalid.");
  return { record, valid };
}

const noticeSender = n => identityOfAuthors(n.authors, n.agent || null, n.by);
const projectedRecipients = n => Object.freeze(forEveryone(n) ? [EVERYONE_IDENTITY] : n.to.map(memberIdentity).filter(Boolean));
const consistentAddresses = (n, a) => Boolean(a) && a.id === n.id && a.by === n.by
  && a.to.every(i => (i.login === EVERYONE ? forEveryone(n) : forEveryone(n) || n.to.includes(i.login)))
  && (!a.from || identityId(a.from[0]) === identityId(noticeSender(n)));
const noticeRecipients = (n, a = null) => (consistentAddresses(n, a) ? a.to : projectedRecipients(n));
const noticeSenders = (n, a = null) => Object.freeze(consistentAddresses(n, a) && a.from ? a.from : [noticeSender(n)]);
function notifiesMember(n, recs, login) {
  const me = memberIdentity(login);
  if (!me || !identitiesInclude(recs, me)) return false;
  return systemNotice(n) || n.by !== login || (fromAgent(n) && recs.some(i => i.login === login && i.agent === null));
}
const notifiesIdentity = (n, recs, id) => (!id ? false : id.agent === null ? notifiesMember(n, recs, id.login) : identitiesInclude(recs, id) && identityId(noticeSender(n)) !== identityId(id));
const toAgentsOf = (recs, login) => recs.some(i => (i.login === login || i.login === EVERYONE) && i.agent !== null);
const sentByIdentity = (n, id, a = null) => Boolean(id) && noticeSenders(n, a).some(s => identityId(s) === identityId(id));
const sentByMember = (n, login, a = null) => noticeSenders(n, a).some(s => s.login === login);

module.exports = {
  NOTICE_SCHEMA, EVERYONE, AGENT_AUTHOR, NOTICE_TITLE_MAX, NOTICE_BODY_MAX, NOTICE_RECIPIENTS_MAX, NOTICE_REFERENCES_MAX, NOTICE_BYTES_MAX,
  NOTICE_SHOWN_DAYS, NOTICE_SHOWN_MAX_DAYS, NOTICE_PRUNE_AFTER_DAYS, NOTICE_KEYS,
  authorsOf, validNotice, createNotice, shownUntil, fromAgent, forEveryone, addressedTo, sentBy, notifies, prunable,
  ADDRESSES_SCHEMA, ADDRESSES_KEYS, NOTICE_SENDERS_MAX, validAddresses, needsAddresses, loginsOf, createAddresses, noticeSender, noticeSenders, projectedRecipients, consistentAddresses, noticeRecipients,
  notifiesMember, notifiesIdentity, toAgentsOf, sentByIdentity, sentByMember, SYSTEM_KEY_PREFIX, systemNotice, systemKey, withoutRepeatedSystemNotices,
};
