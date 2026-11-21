"use strict";
// The review interface that Board and Notify draw with: the state chip of a page under review and the buttons of the
// steps the person can take now (Approve, Request changes). A page with requested changes waits for its writer and
// shows its state only. Steps go through the record service's api.reviews (review.js). Styles: "Reviews (shared)" in
// orbit-personal/styles.css.
const { t } = require("../runtime/i18n");
const { getCapability } = require("../runtime/capabilities");
const { button } = require("./ui-kit");
const { ensureKitStyles } = require("./kit-styles");

// Review states: chip label and tone, and the title of the state's group on the Board.
const REVIEW_STATES = Object.freeze({
  pending: Object.freeze({ label: "Pending review", tone: "accent", lane: "Pending review" }),
  "changes-requested": Object.freeze({ label: "Changes requested", tone: "orange", lane: "Changes requested" }),
  revised: Object.freeze({ label: "Revised, waiting for review", tone: "blue", lane: "Revised, waiting for review" }),
  approved: Object.freeze({ label: "Approved", tone: "green", lane: "Approved" }),
});
// The person's steps (api.reviews.transition targets), in button order.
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
// The record service's review API, or null while Orbit Personal is off.
function reviewsApi(app) {
  const cap = getCapability(app, "reviews");
  if (cap?.version === 1) return cap;
  const api = app?.plugins?.plugins?.["orbit-personal"]?.api;
  const reviews = api?.version === 1 ? api.reviews : null;
  return reviews?.version === 1 ? reviews : null;
}
function message(error) { return t(error instanceof Error ? error.message : String(error || "")); }

// A highlighter chip with the review state.
function stateChip(parent, state, className = "") {
  ensureKitStyles(parent, "review");
  const info = REVIEW_STATES[state];
  const node = el(parent, "span", `orbit-ui-chip orbit-review-state${className ? ` ${className}` : ""}`, t(info?.label || "Unknown"));
  node.dataset.tone = info?.tone || "gray"; node.dataset.state = state || "";
  return node;
}
// The confirmation after a step.
function doneText(to) { return t("Now {state}.", { state: t(REVIEW_STATES[to]?.label || "Unknown") }); }

// One step through the record service, guarded by the state the caller displayed.
async function performStep(app, row, to) {
  const reviews = reviewsApi(app);
  if (!reviews) throw new Error("Enable Orbit Personal first.");
  return reviews.transition(row.path, to, { expected: row.state });
}
// Kit buttons for the steps the person can take now (`steps`, by default the row's `next`); the first one is the primary
// button and approval reads green. report(message, tone) receives the result, onDone(to) runs after a successful step.
function reviewSteps(parent, row, { app, steps = row?.next || [], report = () => {}, onDone = null, small = true, focusKey = "" } = {}) {
  ensureKitStyles(parent, "review");
  const group = el(parent, "div", "orbit-review-steps");
  const shown = STEP_ORDER.filter(to => steps.includes(to));
  shown.forEach((to, index) => {
    const control = button(group, { label: t(REVIEW_STEPS[to].label), icon: REVIEW_STEPS[to].icon, size: small ? "small" : undefined, variant: index === 0 ? "primary" : "quiet" });
    control.dataset.step = to;
    control.classList.toggle("orbit-review-approve", to === "approved");
    if (focusKey) control.dataset.focusKey = `${focusKey}-${to}`;
    control.addEventListener("click", async event => {
      event.stopPropagation();
      if (control.dataset.busy === "true") return;
      const buttons = [...group.querySelectorAll("button")];
      for (const node of buttons) node.disabled = true;
      control.dataset.busy = "true"; control.setAttribute("aria-busy", "true");
      report("", "");
      try { await performStep(app, row, to); report(doneText(to), "success"); await onDone?.(to); }
      catch (error) { report(message(error), "error"); }
      finally { for (const node of buttons) node.disabled = false; delete control.dataset.busy; control.removeAttribute("aria-busy"); }
    });
  });
  group.hidden = !shown.length;
  return group;
}

module.exports = { reviewsApi, stateChip, doneText, performStep, reviewSteps, REVIEW_STATES, REVIEW_STEPS };
