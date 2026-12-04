"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { element, input } = require("./ui");
const identities = () => require("../../orbit-core/collab/identities");
const agentTags = () => require("../../orbit-core/collab/agent-tags");

const EVERYONE = "*";

function memberName(member) {
  const label = member?.values?.label || member?.name || "";
  return label ? `${label} (@${member.id})` : `@${member.id}`;
}

function addressingOptions({ actor = "", members = [], agents = [] } = {}) {
  const ids = identities(), tags = agentTags(), roster = members.filter(member => member?.id), logins = new Set(roster.map(member => member.id));
  const known = (Array.isArray(agents) ? agents : []).map(value => ids.parseIdentity(value)).filter(identity => identity && identity.agent !== null && identity.agent !== EVERYONE && logins.has(identity.login));
  const unique = [...new Map(known.map(identity => [ids.identityId(identity), identity])).values()].sort((a, b) => ids.identityKey(a).localeCompare(ids.identityKey(b)));
  const agentOption = identity => ({ key: ids.identityKey(identity), label: tags.identityLabel(identity, actor) });
  const others = roster.filter(member => member.id !== actor);
  const recipients = [
    { group: "everyone", legend: "Everyone", options: [{ key: EVERYONE, label: t("Every member") }] },
    { group: "members", legend: "Members", options: others.map(member => ({ key: member.id, label: memberName(member) })) },
    { group: "agents", legend: "Agents", options: [...unique.map(agentOption), ...roster.map(member => ({ key: `${member.id}@${EVERYONE}`, label: tags.identityLabel(ids.parseIdentity(`${member.id}@${EVERYONE}`), actor) }))] },
  ].filter(group => group.options.length);
  const senders = [
    { group: "members", legend: "Members", options: others.map(member => ({ key: member.id, label: memberName(member) })) },
    { group: "agents", legend: "Agents", options: unique.map(agentOption) },
  ].filter(group => group.options.length);
  return { recipients, senders };
}

let groupSerial = 0;
function checkGroups(parent, groups, { checked = [], onChange }) {
  const boxes = new Map();
  for (const { group, legend, options } of groups) {
    const set = element(parent, "div", "orbit-ui-field orbit-board-check-group");
    set.dataset.group = group;
    set.setAttribute("role", "group");
    const label = element(set, "span", "orbit-ui-field-label", legend);
    label.id = `orbit-board-addressing-${++groupSerial}`;
    set.setAttribute("aria-labelledby", label.id);
    for (const option of options) {
      const row = element(set, "label", "orbit-board-check-row");
      const box = input(row, "checkbox", checked.includes(option.key));
      box.dataset.identity = option.key;
      box.addEventListener("change", () => onChange?.());
      const text = element(row, "span", "orbit-board-check-text");
      text.textContent = option.label;
      boxes.set(option.key, box);
    }
  }
  return boxes;
}

function renderNoticeAddressing(form, { actor = "", members = [], agents = [], onChange } = {}) {
  const options = addressingOptions({ actor, members, agents });
  const to = element(form, "div", "orbit-ui-field orbit-board-addressing");
  to.dataset.field = "to";
  element(to, "span", "orbit-ui-field-label", "To");
  const recipients = checkGroups(to, options.recipients, { checked: [EVERYONE], onChange });
  const more = element(form, "details", "orbit-ui-section orbit-board-cosenders");
  more.dataset.field = "with";
  element(element(more, "summary", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Also from (optional)");
  element(more, "p", "orbit-ui-field-help", "Name the members or agents who send this notice with you. You stay its first sender.");
  const senders = checkGroups(element(more, "div", "orbit-ui-field"), options.senders, { onChange });
  const chosen = boxes => [...boxes].filter(([, box]) => box.checked).map(([key]) => key);
  return {
    recipients: () => chosen(recipients),
    senders: () => chosen(senders),
    problem: () => (chosen(recipients).length ? "" : "Choose at least one recipient."),
    boxes: { recipients, senders },
  };
}

module.exports = { addressingOptions, renderNoticeAddressing, EVERYONE };
