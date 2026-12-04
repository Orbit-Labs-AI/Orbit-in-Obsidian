"use strict";

const { chip } = require("../ui/controls");
const { personColor } = require("./person-style");
const { AGENT_AUTHOR, agentTags, agentLabel, agentAuthored, memberAuthors } = require("./agent-identity");
const { validLogin } = require("../runtime/login");
const { t } = require("../runtime/i18n");
const { identityKey } = require("./identities");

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
    const options = tag.kind === "operator" ? { text: tag.text, size, hex: hueHex(personColor(tag.login, members)) } : { text: tag.text, size, tone: TAG_TONES[tag.kind] };
    const element = chip(row, options);
    element.dataset.agentTag = tag.kind;
    if (tag.kind === "operator") element.dataset.orbitLogin = tag.login;
  }
  return row;
}

function identityLabel(identity, actor = "") {
  if (!identity) return "";
  if (identity.agent === null) return identity.login === "*" ? t("Everyone") : identity.login === actor ? t("Yourself") : `@${identity.login}`;
  const agent = identity.agent === "*" ? "" : `${identity.agent.harness}/${identity.agent.model}`;
  if (identity.login === "*") return agent ? t("{agent} of every member", { agent }) : t("Every agent");
  if (!agent) return identity.login === actor ? t("All your agents") : t("Every agent of @{login}", { login: identity.login });
  return identity.login === actor ? t("Your agent {agent}", { agent }) : t("{agent} of @{login}", { agent, login: identity.login });
}

function renderRecipients(parent, recipients, { actor = "", members, shown = 3, size = "s", className = "" } = {}) {
  const list = Array.isArray(recipients) ? recipients.filter(Boolean) : [];
  if (!list.length || !parent?.ownerDocument) return null;
  const doc = parent.ownerDocument, names = list.map(identity => identityLabel(identity, actor));
  const group = doc.createElement("span");
  group.className = ["orbit-ui-recipients", "orbit-ui-meta-plain", className].filter(Boolean).join(" ");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", t("To {names}", { names: names.join(t(", ")) }));
  parent.appendChild(group);
  const arrow = doc.createElement("span");
  arrow.className = "orbit-ui-recipients-arrow"; arrow.textContent = "→"; arrow.setAttribute("aria-hidden", "true");
  group.appendChild(arrow);
  list.slice(0, shown).forEach((identity, index) => {
    const member = identity.agent === null && identity.login !== "*";
    const element = chip(group, { text: names[index], size, ...(member ? { hex: hueHex(personColor(identity.login, members)) } : { tone: identity.agent === null ? "accent" : TAG_TONES.agent }) });
    element.dataset.recipient = identityKey(identity);
  });
  if (list.length > shown) {
    const more = doc.createElement("span");
    more.className = "orbit-ui-recipients-more"; more.textContent = t("+{count} more recipients", { count: list.length - shown });
    group.appendChild(more);
  }
  return group;
}

module.exports = { renderAgentTags, agentTagsLabel, hueHex, identityLabel, renderRecipients };
