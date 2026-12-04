"use strict";

const { validLogin } = require("../runtime/login");
const { AGENT_AUTHOR, normalizeAgent, validateAgent } = require("./agent-identity");
const { safePath } = require("../storage/vault-paths");
const { parseIdentity, identityId, storedIdentity, serializeIdentity, identityOfAuthors, memberIdentity, addressedTo: identitiesInclude } = require("./identities");

const NOTICE_SCHEMA = 1;
const EVERYONE = "*";
const NOTICE_TITLE_MAX = 120;
const NOTICE_BODY_MAX = 2000;
const NOTICE_RECIPIENTS_MAX = 50;
const NOTICE_REFERENCES_MAX = 20;
const NOTICE_BYTES_MAX = 16384;
const DAY_MS = 86400000;
const NOTICE_SHOWN_DAYS = 30;
const NOTICE_SHOWN_MAX_DAYS = 90;
const NOTICE_PRUNE_AFTER_DAYS = 30;
const NOTICE_KEY = /^[A-Za-z0-9._:-]{1,128}$/;
const NOTICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NOTICE_KEYS = Object.freeze(["schema", "id", "at", "by", "authors", "agent", "to", "title", "body", "paths", "tasks", "decisions", "key", "expires"]);
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
const LINE_BREAK = /[\r\n\u{2028}\u{2029}]/u;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const isoTime = value => typeof value === "string" && value.length <= 40 && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));

function authorsOf(by, agent) {
  return agent ? [AGENT_AUTHOR, by] : [by];
}

function validAuthors(authors, by, agent) {
  if (!Array.isArray(authors)) return false;
  const expected = authorsOf(by, agent);
  return authors.length === expected.length && authors.every((login, index) => login === expected[index]);
}

function recipients(value) {
  if (!Array.isArray(value) || !value.length) return null;
  if (value.length === 1 && value[0] === EVERYONE) return [EVERYONE];
  if (value.length > NOTICE_RECIPIENTS_MAX || value.some(login => !validLogin(login)) || new Set(value).size !== value.length) return null;
  return [...value];
}

function references(value, max, test) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > NOTICE_REFERENCES_MAX || new Set(value).size !== value.length) return null;
  return value.every(item => typeof item === "string" && item.length > 0 && item.length <= max && test(item)) ? [...value] : null;
}

function bodyText(value) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\r\n?/g, "\n").trim();
  return text.length <= NOTICE_BODY_MAX && !CONTROL.test(text) ? text : "";
}

function titleText(value) {
  if (value === undefined || value === "") return "";
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length <= NOTICE_TITLE_MAX && !CONTROL.test(text) && !LINE_BREAK.test(text) ? text : null;
}

function validNotice(value, fileName = "") {
  if (!plain(value) || Object.keys(value).some(key => !NOTICE_KEYS.includes(key)) || value.schema !== NOTICE_SCHEMA) return null;
  if (typeof value.id !== "string" || !NOTICE_ID.test(value.id) || (fileName && fileName !== `${value.id}.json`)) return null;
  if (!isoTime(value.at) || !validLogin(value.by)) return null;
  const agent = value.agent === undefined ? null : normalizeAgent(value.agent);
  if (value.agent !== undefined && !agent) return null;
  const named = Array.isArray(value.authors) && value.authors.includes(AGENT_AUTHOR);
  if (!validAuthors(value.authors, value.by, named) || (agent && !named)) return null;
  const to = recipients(value.to), title = titleText(value.title), body = bodyText(value.body);
  if (!to || title === null || !body) return null;
  const paths = references(value.paths, 1024, path => safePath(path)), tasks = references(value.tasks, 256, () => true), decisions = references(value.decisions, 256, () => true);
  if (!paths || !tasks || !decisions) return null;
  if (value.key !== undefined && (typeof value.key !== "string" || !NOTICE_KEY.test(value.key))) return null;
  const at = Date.parse(value.at);
  if (value.expires !== undefined && (!isoTime(value.expires) || Date.parse(value.expires) < at || Date.parse(value.expires) > at + NOTICE_SHOWN_MAX_DAYS * DAY_MS)) return null;
  return Object.freeze({
    schema: NOTICE_SCHEMA, id: value.id, at: value.at, by: value.by, authors: Object.freeze([...value.authors]), ...(agent ? { agent: Object.freeze(agent) } : {}),
    to: Object.freeze(to), ...(title ? { title } : {}), body, ...(paths.length ? { paths: Object.freeze(paths) } : {}), ...(tasks.length ? { tasks: Object.freeze(tasks) } : {}),
    ...(decisions.length ? { decisions: Object.freeze(decisions) } : {}), ...(value.key ? { key: value.key } : {}), ...(value.expires ? { expires: value.expires } : {}),
  });
}

const invalidNotice = message => Object.assign(new Error(message), { code: "INVALID_ARGUMENT" });
function createNotice({ id, at, by, agent = null, byAgent = false, to, title = "", body, paths, tasks, decisions, key, days = NOTICE_SHOWN_DAYS }) {
  if (!validLogin(by)) throw invalidNotice("A notice needs the sender's login.");
  const label = agent === null || agent === undefined ? null : validateAgent(agent);
  const list = recipients(to);
  if (!list) throw invalidNotice(`to must be ["*"] for everyone, or 1–${NOTICE_RECIPIENTS_MAX} member logins.`);
  const cleanTitle = titleText(title);
  if (cleanTitle === null) throw invalidNotice(`title must be one line of at most ${NOTICE_TITLE_MAX} characters.`);
  const text = bodyText(body);
  if (!text) throw invalidNotice(`body must be 1–${NOTICE_BODY_MAX} characters.`);
  if (!Number.isSafeInteger(days) || days < 1 || days > NOTICE_SHOWN_MAX_DAYS) throw invalidNotice(`days must be 1–${NOTICE_SHOWN_MAX_DAYS}.`);
  const time = Date.parse(at), expires = new Date(time + days * DAY_MS).toISOString();
  const record = { schema: NOTICE_SCHEMA, id, at, by, authors: authorsOf(by, label || byAgent), ...(label ? { agent: label } : {}), to: list, ...(cleanTitle ? { title: cleanTitle } : {}), body: text,
    ...(paths?.length ? { paths } : {}), ...(tasks?.length ? { tasks } : {}), ...(decisions?.length ? { decisions } : {}), ...(key ? { key } : {}), expires };
  const valid = validNotice(record, `${id}.json`);
  if (!valid) throw invalidNotice("The notice is invalid: check its links, its key and its time.");
  if (JSON.stringify(record).length > NOTICE_BYTES_MAX) throw invalidNotice("The notice is too large.");
  return valid;
}

const shownUntil = notice => (notice.expires ? Date.parse(notice.expires) : Date.parse(notice.at) + NOTICE_SHOWN_DAYS * DAY_MS);
const fromAgent = notice => notice.authors.includes(AGENT_AUTHOR);
const forEveryone = notice => notice.to.length === 1 && notice.to[0] === EVERYONE;
const addressedTo = (notice, login) => forEveryone(notice) || notice.to.includes(login);
const sentBy = (notice, login) => notice.by === login;
const notifies = (notice, login) => addressedTo(notice, login) && (!sentBy(notice, login) || (fromAgent(notice) && notice.to.includes(login)));
const prunable = (notice, login, now) => sentBy(notice, login) && now - shownUntil(notice) > NOTICE_PRUNE_AFTER_DAYS * DAY_MS;
const SYSTEM_KEY_PREFIX = "orbit:";
const systemNotice = notice => typeof notice?.key === "string" && notice.key.startsWith(SYSTEM_KEY_PREFIX) && Array.isArray(notice.authors) && !notice.authors.includes(AGENT_AUTHOR);
const systemKey = key => (typeof key === "string" && NOTICE_KEY.test(SYSTEM_KEY_PREFIX + key) && !key.startsWith(SYSTEM_KEY_PREFIX) ? SYSTEM_KEY_PREFIX + key : "");
const earlier = (a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
function withoutRepeatedSystemNotices(items, recordOf = item => item.record) {
  const first = new Map();
  for (const item of items) {
    const record = recordOf(item);
    if (!systemNotice(record)) continue;
    const kept = first.get(record.key);
    if (!kept || earlier(record, recordOf(kept)) < 0) first.set(record.key, item);
  }
  return items.filter(item => !systemNotice(recordOf(item)) || first.get(recordOf(item).key) === item);
}

const ADDRESSES_SCHEMA = 1;
const ADDRESSES_KEYS = Object.freeze(["schema", "id", "at", "by", "from", "to"]);
const ADDRESSES_REQUIRED = Object.freeze(["schema", "id", "at", "by", "to"]);
const NOTICE_SENDERS_MAX = 10;
const EVERYONE_IDENTITY = parseIdentity(EVERYONE);

function validAddresses(value, fileName = "") {
  if (!plain(value) || Object.keys(value).some(key => !ADDRESSES_KEYS.includes(key)) || ADDRESSES_REQUIRED.some(key => !Object.hasOwn(value, key)) || value.schema !== ADDRESSES_SCHEMA) return null;
  if (typeof value.id !== "string" || !NOTICE_ID.test(value.id) || (fileName && fileName !== `${value.id}.json`)) return null;
  if (!isoTime(value.at) || !validLogin(value.by) || !Array.isArray(value.to) || !value.to.length || value.to.length > NOTICE_RECIPIENTS_MAX) return null;
  const to = [], seen = new Set();
  for (const item of value.to) {
    const identity = storedIdentity(item), id = identity ? identityId(identity) : "";
    if (!identity || seen.has(id)) return null;
    seen.add(id); to.push(identity);
  }
  let from = null;
  if (Object.hasOwn(value, "from")) {
    if (!Array.isArray(value.from) || value.from.length < 2 || value.from.length > NOTICE_SENDERS_MAX) return null;
    from = [];
    const senders = new Set();
    for (const item of value.from) {
      const identity = storedIdentity(item), id = identity ? identityId(identity) : "";
      if (!identity || identity.login === EVERYONE || identity.agent === EVERYONE || senders.has(id)) return null;
      senders.add(id); from.push(identity);
    }
  }
  return Object.freeze({ schema: ADDRESSES_SCHEMA, id: value.id, at: value.at, by: value.by, ...(from ? { from: Object.freeze(from) } : {}), to: Object.freeze(to) });
}

const needsAddresses = (identities, senders = []) => (Array.isArray(identities) && identities.some(identity => identity.agent !== null)) || (Array.isArray(senders) && senders.length > 1);
function loginsOf(identities) {
  if (identities.some(identity => identity.login === EVERYONE)) return [EVERYONE];
  return [...new Set(identities.map(identity => identity.login))];
}

function createAddresses({ id, at, by, from = [], to }) {
  const record = { schema: ADDRESSES_SCHEMA, id, at, by, ...(from.length > 1 ? { from: from.map(serializeIdentity) } : {}), to: to.map(serializeIdentity) };
  const valid = validAddresses(record, `${id}.json`);
  if (!valid) throw invalidNotice("The recipients of the notice are invalid.");
  return { record, valid };
}

const noticeSender = notice => identityOfAuthors(notice.authors, notice.agent || null, notice.by);
const projectedRecipients = notice => Object.freeze(forEveryone(notice) ? [EVERYONE_IDENTITY] : notice.to.map(memberIdentity).filter(Boolean));
function consistentAddresses(notice, addresses) {
  return Boolean(addresses) && addresses.id === notice.id && addresses.by === notice.by
    && addresses.to.every(identity => (identity.login === EVERYONE ? forEveryone(notice) : forEveryone(notice) || notice.to.includes(identity.login)))
    && (!addresses.from || identityId(addresses.from[0]) === identityId(noticeSender(notice)));
}
const noticeRecipients = (notice, addresses = null) => (consistentAddresses(notice, addresses) ? addresses.to : projectedRecipients(notice));
const noticeSenders = (notice, addresses = null) => Object.freeze(consistentAddresses(notice, addresses) && addresses.from ? addresses.from : [noticeSender(notice)]);

function notifiesMember(notice, recipients, login) {
  const me = memberIdentity(login);
  if (!me || !identitiesInclude(recipients, me)) return false;
  if (systemNotice(notice)) return true;
  return notice.by !== login || (fromAgent(notice) && recipients.some(identity => identity.login === login && identity.agent === null));
}

function notifiesIdentity(notice, recipients, identity) {
  if (!identity) return false;
  if (identity.agent === null) return notifiesMember(notice, recipients, identity.login);
  return identitiesInclude(recipients, identity) && identityId(noticeSender(notice)) !== identityId(identity);
}

const toAgentsOf = (recipients, login) => recipients.some(identity => (identity.login === login || identity.login === EVERYONE) && identity.agent !== null);
const sentByIdentity = (notice, identity, addresses = null) => Boolean(identity) && noticeSenders(notice, addresses).some(sender => identityId(sender) === identityId(identity));
const sentByMember = (notice, login, addresses = null) => noticeSenders(notice, addresses).some(sender => sender.login === login);

module.exports = {
  NOTICE_SCHEMA, EVERYONE, AGENT_AUTHOR, NOTICE_TITLE_MAX, NOTICE_BODY_MAX, NOTICE_RECIPIENTS_MAX, NOTICE_REFERENCES_MAX, NOTICE_BYTES_MAX,
  NOTICE_SHOWN_DAYS, NOTICE_SHOWN_MAX_DAYS, NOTICE_PRUNE_AFTER_DAYS, NOTICE_KEYS,
  authorsOf, validNotice, createNotice, shownUntil, fromAgent, forEveryone, addressedTo, sentBy, notifies, prunable,
  ADDRESSES_SCHEMA, ADDRESSES_KEYS, NOTICE_SENDERS_MAX, validAddresses, needsAddresses, loginsOf, createAddresses, noticeSender, noticeSenders, projectedRecipients, consistentAddresses, noticeRecipients,
  notifiesMember, notifiesIdentity, toAgentsOf, sentByIdentity, sentByMember, SYSTEM_KEY_PREFIX, systemNotice, systemKey, withoutRepeatedSystemNotices,
};
