"use strict";

const { chip } = require("../ui/controls");
const { personColor } = require("./person-style");
const { agentTags, agentLabel, memberAuthors } = require("./agent-identity");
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
  if (!label) return "";
  const people = Array.isArray(operators) ? memberAuthors(operators) : operators ? [operators] : [];
  return people.length ? t("Written by the agent {agent} for @{login}", { agent: label, login: people.join(", @") }) : t("Written by the agent {agent}", { agent: label });
}

function renderAgentTags(parent, { agent, authors = null, operator = "", members, size = "s", className = "" } = {}) {
  const tags = agentTags(agent, Array.isArray(authors) ? authors : operator);
  if (!tags.length || !parent?.ownerDocument) return null;
  const row = parent.ownerDocument.createElement("span");
  row.className = className ? `orbit-ui-agent-tags ${className}` : "orbit-ui-agent-tags";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", agentTagsLabel(agent, tags.filter(tag => tag.kind === "operator").map(tag => tag.login)));
  parent.appendChild(row);
  for (const tag of tags) {
    const options = tag.kind === "operator" ? { text: tag.text, size, hex: hueHex(personColor(tag.login, members)) } : { text: tag.text, size, tone: TAG_TONES[tag.kind] };
    const element = chip(row, options);
    element.dataset.agentTag = tag.kind;
    if (tag.kind === "operator") element.dataset.orbitLogin = tag.login;
  }
  return row;
}

module.exports = { renderAgentTags, agentTagsLabel, hueHex };
