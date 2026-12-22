"use strict";

const { Component } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { openTrajectory, reviewsByDecision, stateChip } = require("../../orbit-collab-core/trajectory");
const { shownRationale } = require("../../orbit-core/collab/review-replay");
const { tallyDecision, voteWakeAt } = require("../../orbit-core/collab/decisions-tally");
const { PRIORITY_TONES } = require("../../orbit-collab-core/pickers");
const { pluginApi, element, titleCase, conflicted, friendly, renderMarkdown, renderConflicts, chip } = require("./ui");
const { coldRecord, retryCold } = require("./rows");
const { BoardModal, kitButton } = require("./modals");
const { decisionState, heldBallotsFor, outcomeLabel, shortDateTime, shortTime, teamOf, watchVotes } = require("./decision-state");

function renderDecisionSummary(host, plugin, app, id, { embedded = false } = {}) {
  const snap = plugin.snapshot(), rec = snap.decisions.find(d => d.id === id);
  const ballots = snap.ballotsByDecision ? (snap.ballotsByDecision.get(id) || []) : (snap.ballots || []);
  const review = reviewsByDecision(app).get(id) || null, team = teamOf(plugin), now = Date.now();
  const ownBallots = ballots
    .filter(i => i.values?.decisionId === id || String(i.id || "").startsWith(`${id}--`))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(i => [i.id, i.heads, i.values, i.conflicts, i.archived]);
  const state = rec ? decisionState(rec, ballots, { team, now, heldBallots: heldBallotsFor(app).of }) : null;
  const decApi = pluginApi(app, "orbit-decisions"), decReady = decApi?.version === 1 && typeof decApi.openDecision === "function";
  const cold = rec ? null : coldRecord(plugin, "decision", id);
  const sig = JSON.stringify([
    rec?.heads, rec?.values, rec?.conflicts, rec?.archived, review?.state, ownBallots, team?.decisionFormat, team?.tieBreaker,
    state?.key, state?.label, state?.note?.text, state?.held, state?.vote?.deadline, state?.vote?.counting, decReady, snap.available,
    host.error, cold && [cold.loading, cold.error],
  ]);
  host.voteTimer = watchVotes(host.voteTimer, [state], now, () => { if (!host.disposed) host.update(); }).timer;
  if (sig === host.signature) return;
  host.signature = sig;
  for (const el of [host.chips, host.body, host.footerStart, host.footerEnd]) el.replaceChildren();
  if (host.markdownOwner) host.renderOwner.removeChild(host.markdownOwner);
  host.markdownOwner = new Component();
  host.renderOwner.addChild(host.markdownOwner);
  if (!rec) {
    if (cold?.loading) host.setStatus(host.banner, "Loading decision", "info");
    else if (cold?.error) {
      host.setStatus(host.banner, t("{field}: {value}", { field: t("Could not load this decision"), value: cold.error }), "error");
      kitButton(host.footerStart, "Retry", () => retryCold(plugin, "decision", id), { icon: "refresh-cw", mods: ["quiet"] });
    } else host.setStatus(host.banner, snap.available ? "The linked decision is not available in this journal." : snap.reason);
    return;
  }
  const readyAt = state?.vote?.counting && state.vote.deadline ? shortTime(new Date(voteWakeAt(state.vote)).toISOString()) : "";
  const statusMsg = host.error
    || (state?.vote?.counting ? (readyAt ? t("The deadline has passed. The votes are being counted; the result follows at {time}.", { time: readyAt }) : t("Counting votes"))
      : !decReady ? "Enable Orbit Decisions to vote or manage this decision." : "");
  host.setStatus(host.banner, statusMsg, host.error ? "error" : state?.vote?.counting ? "warning" : "info");
  const v = rec.values;
  let result = state.vote?.tally;
  if (!result && Array.isArray(v.options) && !conflicted(rec)) try { result = tallyDecision(rec, ballots); } catch {}
  const out = outcomeLabel(rec, state.vote ? state.vote.outcome : v.outcome);
  host.heading.textContent = friendly(v.title) || t("Decision needs resolution");
  chip(host.chips, state.label, state.tone);
  for (const note of [state.note, state.held]) if (note && !rec.archived) chip(host.chips, note.text, note.tone, true);
  if (rec.archived) chip(host.chips, rec.archived.derived === "document-deleted" ? "Document deleted" : "Archived", "gray");
  if (review) { chip(host.chips, "Page review", "cyan"); stateChip(host.chips, review.state); }
  if (PRIORITY_TONES[v.priority] && state.key !== "closed") chip(host.chips, titleCase(v.priority), PRIORITY_TONES[v.priority]);
  if (state.key === "closed" && out) chip(host.chips, t("Outcome: {label}", { label: out }), "green", true);
  const section = title => { const s = element(host.body, "section", "orbit-ui-modal-section"); element(s, "h3", "orbit-ui-modal-section-title", title); return s; };
  const list = element(section("Options"), "ul", "orbit-board-summary-options");
  const incOther = v.allowOther || v.outcome === "other" || state.vote?.outcome === "other" || Boolean(result?.counts?.other);
  for (const opt of [...(v.options || []), ...(incOther ? [{ id: "other", label: t("Other") }] : [])]) {
    const li = element(list, "li");
    element(li, "span", "orbit-board-summary-option").textContent = friendly(opt.label);
    if (result) element(li, "span", "orbit-ui-count", String(result.counts[opt.id] || 0));
  }
  const props = element(section("Details"), "dl", "orbit-ui-props"), closes = state.vote?.deadline || v.closesAt;
  for (const [f, l, txt] of [
    ["mode", "Voting mode", v.mode === "multiple" ? "Multiple choices" : "Single choice"],
    ["closesAt", "Deadline", closes ? shortDateTime(closes) : "No deadline"],
    ["quorum", "Quorum", String(v.quorum ?? "—")],
    ["eligible", "Eligible voters", v.eligible?.length ? v.eligible.map(u => `@${u}`).join(", ") : "All identified members"],
    ["owner", "Owner", v.owner ? `@${v.owner}` : "Unknown"],
  ]) {
    element(props, "dt", "", l);
    element(props, "dd").textContent = rec.conflicts?.[f] ? t("Unresolved") : (f === "closesAt" && closes ? txt : t(txt));
  }
  if (v.rationale) renderMarkdown(plugin, element(section(state.key === "closed" ? "Outcome rationale" : "Context"), "div", "orbit-ui-markdown"), shownRationale(v), "", host.markdownOwner);
  renderConflicts(host.body, rec, snap);
  const act = (label, fn, icon) => kitButton(host.footerStart, label, () => { void host.attempt(label, fn); }, { icon, mods: ["quiet"] });
  if (v.taskId) act("Open linked task", () => (host.openTask ? host.openTask(v.taskId) : plugin.openTask(v.taskId)), "list-checks");
  if (review) {
    act("Open document", async () => { await plugin.openNote(review.path); if (!embedded) host.close?.(); }, "file-text");
    act("Review trajectory", () => openTrajectory(app, review.path), "git-graph");
  }
  const open = host.primary = kitButton(host.footerEnd, "Open voting controls", () => {
    void host.attempt("Open voting controls", async () => {
      const api = pluginApi(app, "orbit-decisions");
      if (api?.version !== 1 || typeof api.openDecision !== "function") throw new Error("Enable Orbit Decisions to vote or manage this decision.");
      await api.openDecision(id);
      if (!embedded) host.close?.();
    }, open);
  }, { icon: "vote", mods: ["primary"] });
  if (!decReady) { open.disabled = true; open.title = t("Enable Orbit Decisions to vote or manage this decision."); }
}

function mountDecisionSummary(host, plugin, app, id, opts = {}) {
  host.chips = element(host.hero, "div", "orbit-board-dialog-chips");
  host.banner = host.statusLine();
  host.body = element(host.contentEl, "div", "orbit-board-summary-body");
  const { start, end } = host.footer();
  host.footerStart = start;
  host.footerEnd = end;
  host.update = () => renderDecisionSummary(host, plugin, app, id, opts);
  host.showError = () => { host.signature = null; host.update(); };
  host.watch(() => host.update());
  host.update();
  return () => { clearTimeout(host.voteTimer); host.voteTimer = null; };
}

class DecisionSummaryModal extends BoardModal {
  constructor(plugin, id) { super(plugin); this.id = id; }
  onOpen() { this.mount("Linked decision", "narrow"); this.stopSummary = mountDecisionSummary(this, this.plugin, this.app, this.id); }
  onClose() { this.stopSummary?.(); super.onClose(); }
}

module.exports = { DecisionSummaryModal, mountDecisionSummary };
