"use strict";

const { validLogin } = require("../runtime/login");
const { AGENT_AUTHOR, normalizeAgent, normalizeAuthors, memberAuthors, agentAuthored, agentTags } = require("./agent-identity");

const ANY = "*";
const SEPARATOR = "@";
const IDENTITIES_MAX = 50;
const IDENTITY_FIELDS = Object.freeze(["login", "agent", "harness", "model"]);
const INVALID_IDENTITY = "Name an identity as a member login (\"bob\"), an agent of a member ({login, harness, model} or \"bob@Claude Code@Opus 5.5\"), every agent of a member (\"bob@*\"), one harness and model of any member (\"*@Claude Code@Opus 5.5\") or everyone (\"*\").";

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const fold = text => text.toLowerCase();

function loginPart(value) {
  if (value === ANY) return ANY;
  if (typeof value !== "string") return null;
  const login = value.trim().replace(/^@/, "").toLowerCase();
  return login !== AGENT_AUTHOR && validLogin(login) ? login : null;
}

function agentPart(value) {
  if (value === undefined || value === null) return null;
  if (value === ANY) return ANY;
  const agent = normalizeAgent(value);
  return agent && agent.harness !== ANY && agent.model !== ANY ? agent : undefined;
}

function build(login, agent) {
  return Object.freeze({ login, agent: agent === null || agent === ANY ? agent : Object.freeze({ harness: agent.harness, model: agent.model }) });
}

function parseKey(text) {
  const value = text.trim().replace(/^@/, "");
  if (!value) return null;
  const parts = value.split(SEPARATOR);
  const login = loginPart(parts[0]);
  if (!login) return null;
  if (parts.length === 1) return build(login, null);
  if (parts.length === 2) return parts[1].trim() === ANY ? build(login, ANY) : null;
  if (parts.length !== 3) return null;
  const agent = agentPart({ harness: parts[1], model: parts[2] });
  return agent ? build(login, agent) : null;
}

function parseIdentity(value) {
  if (typeof value === "string") return parseKey(value);
  if (!plain(value) || Object.keys(value).some(key => !IDENTITY_FIELDS.includes(key))) return null;
  const flat = Object.hasOwn(value, "harness") || Object.hasOwn(value, "model");
  if (flat && Object.hasOwn(value, "agent")) return null;
  const login = loginPart(value.login);
  if (!login) return null;
  const agent = flat ? agentPart({ harness: value.harness, model: value.model }) : agentPart(value.agent);
  return agent === undefined ? null : build(login, agent);
}

function validateIdentity(value) {
  const identity = parseIdentity(value);
  if (!identity) throw Object.assign(new Error(INVALID_IDENTITY), { code: "INVALID_ARGUMENT" });
  return identity;
}

function parseIdentities(value, { max = IDENTITIES_MAX } = {}) {
  const list = value === ANY ? [ANY] : value;
  if (!Array.isArray(list) || !list.length || list.length > max) return null;
  const out = [], seen = new Set();
  for (const item of list) {
    const identity = parseIdentity(item);
    if (!identity) return null;
    const id = identityId(identity);
    if (!seen.has(id)) { seen.add(id); out.push(identity); }
  }
  return Object.freeze(out);
}

function identityKey(identity) {
  if (!identity) return "";
  const { login, agent } = identity;
  if (agent === null) return login;
  if (agent === ANY) return `${login}${SEPARATOR}${ANY}`;
  return [login, agent.harness, agent.model].join(SEPARATOR);
}

const identityId = identity => fold(identityKey(identity));
const sameIdentity = (a, b) => Boolean(a && b) && identityId(a) === identityId(b);
const isPattern = identity => Boolean(identity) && (identity.login === ANY || identity.agent === ANY);
const isAgentIdentity = identity => Boolean(identity) && identity.agent !== null;
const isEveryone = identity => Boolean(identity) && identity.login === ANY && identity.agent === null;
const memberIdentity = login => (loginPart(login) && login !== ANY ? build(loginPart(login), null) : null);

function matchesIdentity(pattern, identity) {
  if (!pattern || !identity || identity.login === ANY) return false;
  if (pattern.login !== ANY && pattern.login !== identity.login) return false;
  if (pattern.agent === null) return identity.agent === null;
  if (pattern.agent === ANY) return identity.agent !== null;
  return plain(identity.agent) && fold(identity.agent.harness) === fold(pattern.agent.harness) && fold(identity.agent.model) === fold(pattern.agent.model);
}

const addressedTo = (recipients, identity) => Array.isArray(recipients) && recipients.some(pattern => matchesIdentity(pattern, identity));

function identityOfAuthors(authors, agent = null, fallback = "") {
  const list = normalizeAuthors(authors);
  const login = (list ? memberAuthors(list)[0] : null) || loginPart(fallback);
  if (!login || login === ANY) return null;
  const named = normalizeAgent(agent);
  return (list ? agentAuthored(list) : Boolean(named)) ? build(login, named || ANY) : build(login, null);
}

function authorsOfIdentity(identity) {
  if (!identity || identity.login === ANY) return null;
  if (identity.agent === null) return Object.freeze({ authors: Object.freeze([identity.login]) });
  return Object.freeze({ authors: Object.freeze([AGENT_AUTHOR, identity.login]), ...(plain(identity.agent) ? { agent: identity.agent } : {}) });
}

function identityTags(identity) {
  if (!identity) return [];
  if (identity.agent === null) return identity.login === ANY ? [{ kind: "everyone", text: "@all" }] : [{ kind: "member", text: `@${identity.login}`, login: identity.login }];
  const tags = agentTags(plain(identity.agent) ? identity.agent : null, identity.login === ANY ? [AGENT_AUTHOR] : [AGENT_AUTHOR, identity.login]);
  return identity.login === ANY ? [...tags, { kind: "everyone", text: "@all" }] : tags;
}

const identityText = identity => identityTags(identity).map(tag => tag.text).join(" ");

function serializeIdentity(identity) {
  if (!identity) return null;
  if (identity.agent === null) return { login: identity.login };
  return { login: identity.login, agent: identity.agent === ANY ? ANY : { harness: identity.agent.harness, model: identity.agent.model } };
}

function storedIdentity(value) {
  if (!plain(value) || Object.keys(value).some(key => key !== "login" && key !== "agent") || !Object.hasOwn(value, "login")) return null;
  if (Object.hasOwn(value, "agent") && (value.agent === null || value.agent === undefined)) return null;
  return parseIdentity(value);
}

module.exports = {
  ANY, SEPARATOR, IDENTITIES_MAX, INVALID_IDENTITY,
  parseIdentity, validateIdentity, parseIdentities, identityKey, identityId, sameIdentity, isPattern, isAgentIdentity, isEveryone, memberIdentity,
  matchesIdentity, addressedTo, identityOfAuthors, authorsOfIdentity, identityTags, identityText, serializeIdentity, storedIdentity,
};
