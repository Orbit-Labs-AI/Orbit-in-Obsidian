"use strict";
// An issue or a pull request inside the projects view (Orbit Projects 0.0.1): a back row, the item's header, its body
// and every comment and review from GitHub's own body_html through safe-html.js, for a pull request its checks and files
// (collapsed, at most 400 diff lines each), and the composer: Comment, and for an open pull request by someone else
// Approve and Request changes. Each post asks once, "Post to GitHub as @login?". There is no merge button.
// The small DOM helpers at the top are shared with the list (workspace-view.js).
const { Notice, setIcon } = require("obsidian");
const { t, language } = require("../../orbit-collab-core/i18n");
const { renderBody } = require("./safe-html");

const MAX_DIFF_LINES = 400;

function node(parent, tag, className = "", text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}
function button(parent, label, onClick, className = "orbit-ui-btn mod-small") {
  const el = node(parent, "button", className, label); el.type = "button";
  el.addEventListener("click", event => { event.stopPropagation(); onClick(event); });
  return el;
}
function iconButton(parent, icon, label, onClick) {
  const el = button(parent, "", onClick, "orbit-ui-icon-btn mod-small");
  el.setAttribute("aria-label", label); el.title = label;
  try { setIcon(el, icon); } catch { el.textContent = label; }
  return el;
}
function chip(parent, text, tone = "gray") { const el = node(parent, "span", "orbit-ui-chip", text); el.dataset.tone = tone; return el; }
// The state chip of an issue or pull request (GitHub's colours: open green, merged purple, closed red, draft gray).
function stateChip(parent, item) {
  const merged = Boolean(item.merged_at || item.merged || item.pull_request?.merged_at);
  if (merged) return chip(parent, t("Merged"), "purple");
  if (item.state === "closed") return chip(parent, t("Closed"), "red");
  if (item.draft) return chip(parent, t("Draft"), "gray");
  return chip(parent, t("Open"), "green");
}
// A GitHub login as the suite draws members (logins are the members' ids), or plain text without Identity.
function person(plugin, parent, login) {
  const id = String(login || "").toLowerCase();
  try { const api = plugin.identity(); if (id && typeof api?.renderPerson === "function") return api.renderPerson(parent, id); } catch { /* Plain text below. */ }
  return node(parent, "span", "orbit-projects-login", `@${login}`);
}
function relativeTime(at, now = Date.now()) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((time - now) / 1000), size = Math.abs(seconds);
  const [unit, span] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]].find(([, value]) => size >= value) || ["second", 1];
  try { return new Intl.RelativeTimeFormat(language(), { numeric: "auto" }).format(Math.round(seconds / span), unit); } catch { return new Date(time).toLocaleString(); }
}
// Row and header actions: Create a task, Copy link.
function itemActions(parent, plugin, project, item) {
  iconButton(parent, "list-plus", t("Create a task"), () => { void plugin.run(() => plugin.createTask(project, item)); });
  iconButton(parent, "link", t("Copy link"), () => {
    void navigator.clipboard.writeText(String(item.html_url || "")).then(() => new Notice(t("Link copied.")), () => new Notice(t("The link could not be copied.")));
  });
}

// Fills `parent` with the item; `view.detailToken` guards against a newer render.
async function renderDetail(view, parent, project, number) {
  const plugin = view.plugin, token = (view.detailToken = {});
  parent.replaceChildren();
  const back = node(parent, "div", "orbit-projects-back");
  button(back, t("Back to the list"), () => view.closeDetail(), "orbit-ui-btn mod-quiet mod-small mod-flush");
  const body = node(parent, "div", "orbit-projects-detail");
  node(body, "div", "orbit-ui-empty", t("Loading…"));
  let data;
  try { data = await plugin.loadItem(project, number); }
  catch (error) {
    if (view.detailToken !== token) return;
    body.replaceChildren();
    const banner = node(body, "div", "orbit-ui-banner", error?.message || t("GitHub could not be reached.")); banner.dataset.tone = "error";
    return;
  }
  if (view.detailToken !== token || !parent.isConnected) return;
  body.replaceChildren();
  const { item, pull, comments, reviews, files, checks } = data, shown = pull || item, viewer = plugin.connection.state().login;
  // Header.
  const header = node(body, "div", "orbit-ui-card orbit-projects-detail-header");
  const top = node(header, "div", "orbit-ui-card-header");
  const heading = node(top, "div", "orbit-ui-card-heading");
  const chips = node(heading, "div", "orbit-ui-meta"); stateChip(chips, shown);
  for (const label of item.labels || []) if (label?.name) chip(chips, label.name, "blue");
  node(heading, "h3", "orbit-ui-card-title", `${item.title} #${item.number}`);
  const meta = node(heading, "div", "orbit-ui-meta");
  person(plugin, meta, item.user?.login); node(meta, "span", "", t("opened {time}", { time: relativeTime(item.created_at) }));
  if (pull) {
    node(meta, "span", "", `${pull.head?.ref || "?"} → ${pull.base?.ref || "?"}`);
    if (Number.isInteger(pull.additions)) node(meta, "span", "", `+${pull.additions} −${pull.deletions || 0}`);
  }
  const actions = node(top, "div", "orbit-ui-card-actions");
  itemActions(actions, plugin, project, item);
  iconButton(actions, "external-link", t("Open on GitHub"), () => view.openExternal(item.html_url));
  renderBody(node(header, "div", "orbit-ui-card-body orbit-ui-markdown orbit-projects-html"), shown);
  // Comments and reviews, oldest first.
  const timeline = [...comments.map(comment => ({ at: comment.created_at, comment })),
    ...reviews.filter(review => review.body || ["APPROVED", "CHANGES_REQUESTED"].includes(review.state)).map(review => ({ at: review.submitted_at, review }))]
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
  for (const entry of timeline) {
    const source = entry.comment || entry.review, card = node(body, "div", "orbit-ui-card orbit-projects-comment");
    const line = node(card, "div", "orbit-ui-meta");
    person(plugin, line, source.user?.login); node(line, "span", "", relativeTime(entry.at));
    if (entry.review?.state === "APPROVED") chip(line, t("Approved"), "green");
    if (entry.review?.state === "CHANGES_REQUESTED") chip(line, t("Changes requested"), "red");
    if (source.body_html || source.body) renderBody(node(card, "div", "orbit-ui-card-body orbit-ui-markdown orbit-projects-html"), source);
  }
  if (pull) {
    if (checks.length) {
      const section = node(body, "details", "orbit-projects-section"); node(section, "summary", "", t("Checks ({count})", { count: checks.length }));
      for (const run of checks) {
        const row = node(section, "div", "orbit-ui-meta");
        const done = run.status === "completed", good = ["success", "neutral", "skipped"].includes(run.conclusion);
        chip(row, done ? (good ? t("Passed") : t("Failed")) : t("Running"), done ? (good ? "green" : "red") : "yellow");
        node(row, "span", "", String(run.name || ""));
      }
    }
    if (files.length) {
      const section = node(body, "details", "orbit-projects-section"); node(section, "summary", "", t("Files ({count})", { count: files.length }));
      for (const file of files) {
        const entry = node(section, "details", "orbit-projects-file");
        node(entry, "summary", "", `${file.filename} +${file.additions || 0} −${file.deletions || 0}`);
        const lines = String(file.patch || "").split("\n");
        node(entry, "pre", "orbit-projects-diff", lines.slice(0, MAX_DIFF_LINES).join("\n"));
        if (lines.length > MAX_DIFF_LINES) node(entry, "p", "orbit-ui-meta", t("{count} more lines on GitHub.", { count: lines.length - MAX_DIFF_LINES }));
        if (!file.patch) node(entry, "p", "orbit-ui-meta", t("No text diff."));
      }
    }
  }
  // Composer.
  const composer = node(body, "div", "orbit-projects-composer");
  const input = node(composer, "textarea", "orbit-projects-input");
  input.placeholder = t("Write on GitHub…"); input.rows = 4;
  const bar = node(composer, "div", "orbit-ui-toolbar");
  const post = action => async () => {
    for (const control of bar.querySelectorAll("button")) control.disabled = true;
    try { if (await plugin.confirmPost(project, number, { action, body: input.value })) { input.value = ""; await renderDetail(view, parent, project, number); return; } }
    catch (error) { new Notice(error?.message || String(error)); }
    for (const control of bar.querySelectorAll("button")) control.disabled = false;
  };
  button(bar, t("Comment"), post("comment"), "orbit-ui-btn mod-small mod-primary");
  if (pull && pull.state === "open" && pull.user?.login?.toLowerCase() !== String(viewer || "").toLowerCase()) {
    button(bar, t("Approve"), post("approve"));
    button(bar, t("Request changes"), post("changes"));
  }
}

module.exports = { MAX_DIFF_LINES, node, button, iconButton, chip, stateChip, person, relativeTime, itemActions, renderDetail };
