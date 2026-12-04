"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { element, input } = require("./ui");
const identities = () => require("../../orbit-core/collab/identities");
const agentTags = () => require("../../orbit-core/collab/agent-tags");

const EVERYONE = "*";
const memberName = m => { const l = m?.values?.label || m?.name || ""; return l ? `${l} (@${m.id})` : `@${m.id}`; };
let groupSerial = 0;

function addressingOptions({ actor = "", members = [], agents = [] } = {}) {
  const ids = identities(), tags = agentTags(), roster = members.filter(m => m?.id), logins = new Set(roster.map(m => m.id));
  const known = (Array.isArray(agents) ? agents : []).map(v => ids.parseIdentity(v)).filter(i => i && i.agent !== null && i.agent !== EVERYONE && logins.has(i.login));
  const unique = [...new Map(known.map(i => [ids.identityId(i), i])).values()].sort((a, b) => ids.identityKey(a).localeCompare(ids.identityKey(b)));
  const agentOpt = i => ({ key: ids.identityKey(i), label: tags.identityLabel(i, actor) }), others = roster.filter(m => m.id !== actor);
  const recipients = [
    { group: "everyone", legend: "Everyone", options: [{ key: EVERYONE, label: t("Every member") }] },
    { group: "members", legend: "Members", options: others.map(m => ({ key: m.id, label: memberName(m) })) },
    { group: "agents", legend: "Agents", options: [...unique.map(agentOpt), ...roster.map(m => ({ key: `${m.id}@${EVERYONE}`, label: tags.identityLabel(ids.parseIdentity(`${m.id}@${EVERYONE}`), actor) }))] },
  ].filter(g => g.options.length);
  const senders = [
    { group: "members", legend: "Members", options: others.map(m => ({ key: m.id, label: memberName(m) })) },
    { group: "agents", legend: "Agents", options: unique.map(agentOpt) },
  ].filter(g => g.options.length);
  return { recipients, senders };
}

function checkGroups(parent, groups, { checked = [], onChange }) {
  const boxes = new Map();
  for (const { group, legend, options } of groups) {
    const set = element(parent, "div", "orbit-ui-field orbit-board-check-group");
    set.dataset.group = group; set.setAttribute("role", "group");
    const label = element(set, "span", "orbit-ui-field-label", legend);
    label.id = `orbit-board-addressing-${++groupSerial}`; set.setAttribute("aria-labelledby", label.id);
    for (const opt of options) {
      const row = element(set, "label", "orbit-board-check-row"), box = input(row, "checkbox", checked.includes(opt.key));
      box.dataset.identity = opt.key; box.addEventListener("change", () => onChange?.());
      element(row, "span", "orbit-board-check-text").textContent = opt.label;
      boxes.set(opt.key, box);
    }
  }
  return boxes;
}

function renderNoticeAddressing(form, { actor = "", members = [], agents = [], onChange } = {}) {
  const opts = addressingOptions({ actor, members, agents });
  const to = element(form, "div", "orbit-ui-field orbit-board-addressing");
  to.dataset.field = "to"; element(to, "span", "orbit-ui-field-label", "To");
  const recipients = checkGroups(to, opts.recipients, { checked: [EVERYONE], onChange });
  const more = element(form, "details", "orbit-ui-section orbit-board-cosenders");
  more.dataset.field = "with";
  element(element(more, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Also from (optional)");
  element(more, "p", "orbit-ui-field-help", "Name the members or agents who send this notice with you. You stay its first sender.");
  const senders = checkGroups(element(more, "div", "orbit-ui-field"), opts.senders, { onChange });
  const chosen = boxes => [...boxes].filter(([, b]) => b.checked).map(([k]) => k);
  return { recipients: () => chosen(recipients), senders: () => chosen(senders), problem: () => chosen(recipients).length ? "" : "Choose at least one recipient.", boxes: { recipients, senders } };
}

module.exports = { addressingOptions, renderNoticeAddressing, EVERYONE };
