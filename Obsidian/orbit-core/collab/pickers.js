"use strict";

// Collab extensions to `../ui/pickers`: decision list items and `pickDecision`.
const { t } = require("../runtime/i18n");
const base = require("../ui/pickers");

const { openListPicker, plainText, conflicted } = base;
const DECISION_STATES = { draft: ["Draft", "gray"], open: ["Voting", "accent"], closed: ["Closed", "green"] };

function decisionItem(record) {
  const [text, tone] = conflicted(record) ? ["Conflict", "red"] : record.archived ? ["Archived", "gray"] : DECISION_STATES[record.values?.status] || DECISION_STATES.open;
  return { id: record.id, title: plainText(record.values?.title) || t("Untitled decision"), chip: { text: t(text), tone }, icon: "vote" };
}

function pickDecision(app, { decisions = [], selected = "", onApply, title } = {}) {
  return openListPicker(app, {
    title: title || t("Choose a decision"),
    selected: selected ? [selected] : [],
    placeholder: t("Find a decision…"),
    empty: t("No decisions yet."),
    items: decisions.map(decisionItem),
    onApply,
  });
}

module.exports = {
  ...base,
  DECISION_STATES,
  decisionItem,
  pickDecision,
};
