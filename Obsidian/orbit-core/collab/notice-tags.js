"use strict";

const { AGENT_AUTHOR } = require("./notices");
const controls = () => require("../ui/controls");
const AGENT_TAG_TONES = Object.freeze({ model: "purple", agent: "cyan", operator: "green" });

function agentTagTexts({ authors = [], agent = null } = {}) {
  if (!Array.isArray(authors) || !authors.includes(AGENT_AUTHOR)) return [];
  const operator = authors.find(login => login !== AGENT_AUTHOR) || "";
  return [
    ...(agent?.harness && agent?.model ? [["model", `@${agent.harness}/${agent.model}`]] : []),
    ["agent", "@Agent"],
    ...(operator ? [["operator", `@${operator}`]] : []),
  ];
}

function agentTags(parent, record) {
  const texts = agentTagTexts(record);
  if (!texts.length) return null;
  const box = parent.ownerDocument.createElement("span");
  box.className = "orbit-agent-tags";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", texts.map(([, text]) => text).join(" "));
  texts.forEach(([part, text], index) => {
    if (index) box.append(" ");
    controls().chip(box, { text, tone: AGENT_TAG_TONES[part], size: "s" }).dataset.tag = part;
  });
  parent.appendChild(box);
  return box;
}

module.exports = { AGENT_TAG_TONES, agentTagTexts, agentTags };
