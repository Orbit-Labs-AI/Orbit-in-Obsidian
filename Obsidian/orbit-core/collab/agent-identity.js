"use strict";

const { validLogin } = require("../runtime/login");

const AGENT_AUTHOR = "agent", AGENT_TEXT_MAX = 40, AUTHORS_MAX = 32;
const AGENT_KEYS = Object.freeze(["harness", "model"]);
const REFUSED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}@\u{FF20}\u{FE6B}]/u;
const SPACES = /\p{Zs}+/gu;
const INVALID_AGENT = "Name the agent as {harness, model}: two texts of 1 to 40 characters each, without line breaks, control characters or @.";
const INVALID_AUTHORS = "Give authors as a list of member logins with at most one \"agent\" and at least one member.";
const badArg = msg => Object.assign(new Error(msg), { code: "INVALID_ARGUMENT" });

function agentText(value) {
  if (typeof value !== "string" || REFUSED.test(value)) return null;
  const text = value.normalize("NFC").replace(SPACES, " ").trim(), len = [...text].length;
  return len >= 1 && len <= AGENT_TEXT_MAX && !REFUSED.test(text) ? text : null;
}

function normalizeAgent(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== AGENT_KEYS.length || !AGENT_KEYS.every(k => Object.hasOwn(value, k))) return null;
  const harness = agentText(value.harness), model = agentText(value.model);
  return harness && model ? Object.freeze({ harness, model }) : null;
}

function validateAgent(value) {
  const agent = normalizeAgent(value);
  if (!agent) throw badArg(INVALID_AGENT);
  return agent;
}

const agentLabel = agent => { const k = normalizeAgent(agent); return k ? `${k.harness}/${k.model}` : ""; };
const sameAgent = (a, b) => {
  const l = normalizeAgent(a), r = normalizeAgent(b);
  return Boolean(l && r && l.harness === r.harness && l.model === r.model);
};

function authorLogin(value) {
  if (typeof value !== "string") return null;
  const login = value.trim().replace(/^@/, "").toLowerCase();
  return validLogin(login) ? login : null;
}

function normalizeAuthors(value) {
  if (!Array.isArray(value) || !value.length || value.length > AUTHORS_MAX) return null;
  const list = [];
  for (const item of value) {
    const login = authorLogin(item);
    if (!login) return null;
    if (!list.includes(login)) list.push(login);
  }
  return list.some(l => l !== AGENT_AUTHOR) ? Object.freeze(list) : null;
}

function validateAuthors(value) {
  const authors = normalizeAuthors(value);
  if (!authors) throw badArg(INVALID_AUTHORS);
  return authors;
}

function authorsFor(operator, agent = null) {
  if (!validLogin(operator) || operator === AGENT_AUTHOR) throw badArg("The operator must be a member's login.");
  return Object.freeze(normalizeAgent(agent) ? [AGENT_AUTHOR, operator] : [operator]);
}

function authorsOf(authors, owner = "") {
  const known = normalizeAuthors(authors);
  if (known) return known;
  return validLogin(owner) && owner !== AGENT_AUTHOR ? Object.freeze([owner]) : Object.freeze([]);
}

const agentAuthored = authors => Array.isArray(authors) && authors.includes(AGENT_AUTHOR);
const memberAuthors = authors => (Array.isArray(authors) ? authors.filter(l => l !== AGENT_AUTHOR && validLogin(l)) : []);

function agentTags(agent, operators = "") {
  const known = normalizeAgent(agent);
  if (!known && !agentAuthored(operators)) return [];
  const tags = [...(known ? [{ kind: "model", text: `@${known.harness}/${known.model}` }] : []), { kind: "agent", text: "@Agent" }];
  const people = Array.isArray(operators)
    ? memberAuthors(operators)
    : typeof operators === "string" && operators && validLogin(operators) && operators !== AGENT_AUTHOR ? [operators] : [];
  for (const login of people) tags.push({ kind: "operator", text: `@${login}`, login });
  return tags;
}

const agentLine = (agent, operators = "") => agentTags(agent, operators).map(tag => tag.text).join(" ");

module.exports = {
  AGENT_AUTHOR, AGENT_TEXT_MAX, INVALID_AGENT, normalizeAgent, validateAgent, agentLabel, sameAgent,
  normalizeAuthors, validateAuthors, authorsFor, authorsOf, agentAuthored, memberAuthors, agentTags, agentLine,
};
