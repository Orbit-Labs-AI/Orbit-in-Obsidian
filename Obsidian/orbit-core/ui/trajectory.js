"use strict";
const { t } = require("../runtime/i18n");
const { getCapability } = require("../runtime/capabilities");
const { button } = require("./ui-kit");
const { ensureKitStyles } = require("./kit-styles");

const REVIEW_STATES = Object.freeze({
  pending: Object.freeze({ label: "Pending review", tone: "accent", lane: "Pending review" }),
  "changes-requested": Object.freeze({ label: "Changes requested", tone: "orange", lane: "Changes requested" }),
  revised: Object.freeze({ label: "Revised, waiting for review", tone: "blue", lane: "Revised, waiting for review" }),
  approved: Object.freeze({ label: "Approved", tone: "green", lane: "Approved" }),
});
const REVIEW_STEPS = Object.freeze({
  approved: Object.freeze({ label: "Approve", icon: "check" }),
  "changes-requested": Object.freeze({ label: "Request changes", icon: "pencil-line" }),
});
const STEP_ORDER = Object.freeze(Object.keys(REVIEW_STEPS));

function el(parent, tag, className = "", text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  parent.appendChild(node);
  return node;
}
function reviewsApi(app) {
  const cap = getCapability(app, "reviews");
  if (cap?.version === 1) return cap;
  const api = app?.plugins?.plugins?.["orbit-personal"]?.api;
  const reviews = api?.version === 1 ? api.reviews : null;
  return reviews?.version === 1 ? reviews : null;
}
function message(error) { return t(error instanceof Error ? error.message : String(error || "")); }
function stepError(error) {
  const { LOAD_TIMEOUT_CODE } = require("./load-state");
  return error?.code === LOAD_TIMEOUT_CODE ? t("The step took too long. Check the review state before you try again.") : message(error);
}
function stepButtons(parent, row, { app, steps, order, labels, perform, done, report = () => {}, onDone = null, small = true, focusKey = "", primary = () => true }) {
  ensureKitStyles(parent, "review");
  const group = el(parent, "div", "orbit-review-steps");
  const shown = order.filter(to => steps.includes(to));
  shown.forEach((to, index) => {
    const control = button(group, { label: t(labels[to].label), icon: labels[to].icon, size: small ? "small" : undefined, variant: index === 0 && primary(to) ? "primary" : "quiet" });
    control.dataset.step = to;
    control.classList.toggle("orbit-review-approve", to === "approved");
    if (focusKey) control.dataset.focusKey = `${focusKey}-${to}`;
    control.addEventListener("click", event => {
      event.stopPropagation();
      const others = [...group.querySelectorAll("button")].filter(node => node !== control && !node.disabled);
      for (const node of others) node.disabled = true;
      report("", "");
      const step = require("./loading").runBusy(control, () => perform(app, row, to));
      step.then(() => { for (const node of others) node.disabled = false; }, () => { for (const node of others) node.disabled = false; });
      step.then(() => { report(done(to), "success"); return onDone?.(to); }).catch(error => report(stepError(error), "error"));
    });
  });
  group.hidden = !shown.length;
  return group;
}

function stateChip(parent, state, className = "") {
  ensureKitStyles(parent, "review");
  const info = REVIEW_STATES[state];
  const node = el(parent, "span", `orbit-ui-chip orbit-review-state${className ? ` ${className}` : ""}`, t(info?.label || "Unknown"));
  node.dataset.tone = info?.tone || "gray"; node.dataset.state = state || "";
  return node;
}
function doneText(to) { return t("Now {state}.", { state: t(REVIEW_STATES[to]?.label || "Unknown") }); }

async function performStep(app, row, to) {
  const reviews = reviewsApi(app);
  if (!reviews) throw new Error("Enable Orbit in Obsidian Personal first.");
  return reviews.transition(row.path, to, { expected: row.state });
}
function reviewSteps(parent, row, { app, steps = row?.next || [], report = () => {}, onDone = null, small = true, focusKey = "" } = {}) {
  return stepButtons(parent, row, { app, steps, order: STEP_ORDER, labels: REVIEW_STEPS, perform: performStep, done: doneText, report, onDone, small, focusKey });
}

module.exports = { reviewsApi, stateChip, doneText, performStep, reviewSteps, stepButtons, REVIEW_STATES, REVIEW_STEPS };
