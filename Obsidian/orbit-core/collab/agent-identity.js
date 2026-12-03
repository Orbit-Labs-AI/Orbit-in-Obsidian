"use strict";

const AGENT_TEXT_MAX = 40;
const AGENT_KEYS = Object.freeze(["harness", "model"]);
const REFUSED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}@\u{FF20}\u{FE6B}]/u;
const SPACES = /\p{Zs}+/gu;
const INVALID_AGENT = "Name the agent as {harness, model}: two texts of 1 to 40 characters each, without line breaks, control characters or @.";

function agentText(value) {
  if (typeof value !== "string" || REFUSED.test(value)) return null;
  const text = value.normalize("NFC").replace(SPACES, " ").trim();
  const length = [...text].length;
  return length >= 1 && length <= AGENT_TEXT_MAX && !REFUSED.test(text) ? text : null;
}

function normalizeAgent(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== AGENT_KEYS.length || !AGENT_KEYS.every(key => Object.hasOwn(value, key))) return null;
  const harness = agentText(value.harness), model = agentText(value.model);
  return harness && model ? Object.freeze({ harness, model }) : null;
}

function validateAgent(value) {
  const agent = normalizeAgent(value);
  if (!agent) throw Object.assign(new Error(INVALID_AGENT), { code: "INVALID_ARGUMENT" });
  return agent;
}

function agentLabel(agent) {
  const known = normalizeAgent(agent);
  return known ? `${known.harness}/${known.model}` : "";
}

function sameAgent(a, b) {
  const left = normalizeAgent(a), right = normalizeAgent(b);
  return Boolean(left && right && left.harness === right.harness && left.model === right.model);
}

function agentTags(agent, operator = "") {
  const known = normalizeAgent(agent);
  if (!known) return [];
  const tags = [{ kind: "model", text: `@${known.harness}/${known.model}` }, { kind: "agent", text: "@Agent" }];
  if (typeof operator === "string" && operator && !REFUSED.test(operator)) tags.push({ kind: "operator", text: `@${operator}`, login: operator });
  return tags;
}

function agentLine(agent, operator = "") {
  return agentTags(agent, operator).map(tag => tag.text).join(" ");
}

module.exports = { AGENT_TEXT_MAX, INVALID_AGENT, normalizeAgent, validateAgent, agentLabel, sameAgent, agentTags, agentLine };
