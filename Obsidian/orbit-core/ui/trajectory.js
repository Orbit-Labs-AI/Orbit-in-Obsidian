"use strict";
const { t } = require("../runtime/i18n");
const { getCapability } = require("../runtime/capabilities");
const { el, button } = require("./ui-kit");
let reviewStyles = false;
function ensureKitStyles(target, layer) {
  const rt = require("./kit-styles-runtime");
  if (!reviewStyles) {
    reviewStyles = true;
    rt.registerKitLayer("review", [() => require("../styles/trajectory.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}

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

function reviewsApi(app) {
  const cap = getCapability(app, "reviews");
  if (cap?.version === 1) return cap;
  const api = app?.plugins?.plugins?.["orbit-personal"]?.api;
  const rev = api?.version === 1 ? api.reviews : null;
  return rev?.version === 1 ? rev : null;
}

function stepError(err) {
  if (err?.code === require("./load-state").LOAD_TIMEOUT_CODE) return t("The step took too long. Check the review state before you try again.");
  return t(err instanceof Error ? err.message : String(err || ""));
}

function stepButtons(parent, row, { app, steps, order, labels, perform, done, report = () => {}, onDone = null, small = true, focusKey = "", primary = () => true }) {
  ensureKitStyles(parent, "review");
  const group = el(parent, "div", "orbit-review-steps");
  const shown = order.filter(to => steps.includes(to));
  shown.forEach((to, i) => {
    const ctrl = button(group, { label: t(labels[to].label), icon: labels[to].icon, size: small ? "small" : undefined, variant: i === 0 && primary(to) ? "primary" : "quiet" });
    ctrl.dataset.step = to;
    ctrl.classList.toggle("orbit-review-approve", to === "approved");
    if (focusKey) ctrl.dataset.focusKey = `${focusKey}-${to}`;
    ctrl.addEventListener("click", e => {
      e.stopPropagation();
      const others = [...group.querySelectorAll("button")].filter(n => n !== ctrl && !n.disabled);
      for (const n of others) n.disabled = true;
      report("", "");
      const step = require("./loading").runBusy(ctrl, () => perform(app, row, to));
      const restore = () => { for (const n of others) n.disabled = false; };
      step.then(restore, restore);
      step.then(() => { report(done(to), "success"); return onDone?.(to); }).catch(err => report(stepError(err), "error"));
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

const doneText = to => t("Now {state}.", { state: t(REVIEW_STATES[to]?.label || "Unknown") });

async function performStep(app, row, to) {
  const rev = reviewsApi(app);
  if (!rev) throw new Error("Enable Orbit in Obsidian Personal first.");
  return rev.transition(row.path, to, { expected: row.state });
}

const reviewSteps = (parent, row, { app, steps = row?.next || [], report = () => {}, onDone = null, small = true, focusKey = "" } = {}) =>
  stepButtons(parent, row, { app, steps, order: STEP_ORDER, labels: REVIEW_STEPS, perform: performStep, done: doneText, report, onDone, small, focusKey });

module.exports = { reviewsApi, stateChip, doneText, performStep, reviewSteps, stepButtons, REVIEW_STATES, REVIEW_STEPS };
