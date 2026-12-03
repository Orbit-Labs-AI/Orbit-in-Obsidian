"use strict";

const { chip } = require("../ui/controls");
const { personColor } = require("./person-style");
const { AGENT_AUTHOR, agentTags, agentLabel, agentAuthored, memberAuthors } = require("./agent-identity");
const { validLogin } = require("../runtime/login");
const { t } = require("../runtime/i18n");

const TAG_TONES = Object.freeze({ model: "blue", agent: "purple" });
const OPERATOR_SATURATION = 58, OPERATOR_LIGHTNESS = 46;

function hueHex(hue) {
  const s = OPERATOR_SATURATION / 100, l = OPERATOR_LIGHTNESS / 100, k = n => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l), channel = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return `#${[0, 8, 4].map(n => channel(n).toString(16).padStart(2, "0")).join("")}`;
}

function agentTagsLabel(agent, operators = "") {
  const label = agentLabel(agent);
  if (!label && !agentAuthored(operators)) return "";
  const people = Array.isArray(operators) ? memberAuthors(operators) : validLogin(operators) && operators !== AGENT_AUTHOR ? [operators] : [];
  const login = people.join(", @");
  if (!label) return people.length ? t("Written by an agent for @{login}", { login }) : t("Written by an agent");
  return people.length ? t("Written by the agent {agent} for @{login}", { agent: label, login }) : t("Written by the agent {agent}", { agent: label });
}

function renderAgentTags(parent, { agent, authors = null, operator = "", members, size = "s", className = "" } = {}) {
  const source = Array.isArray(authors) ? authors : operator, tags = agentTags(agent, source);
  if (!tags.length || !parent?.ownerDocument) return null;
  const row = parent.ownerDocument.createElement("span");
  row.className = className ? `orbit-ui-agent-tags ${className}` : "orbit-ui-agent-tags";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", agentTagsLabel(agent, source));
  parent.appendChild(row);
  for (const tag of tags) {
    const options = tag.kind === "operator" ? { text: tag.text, size, hex: hueHex(personColor(tag.login, members)) } : { text: tag.text, size, tone: TAG_TONES[tag.kind], title: tag.kind === "model" ? tag.text : "" };
    const element = chip(row, options);
    element.dataset.agentTag = tag.kind;
    if (tag.kind === "operator") element.dataset.orbitLogin = tag.login;
  }
  return row;
}

module.exports = { renderAgentTags, agentTagsLabel, hueHex };
