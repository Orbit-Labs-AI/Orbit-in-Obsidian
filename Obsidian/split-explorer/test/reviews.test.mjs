import test from "node:test";
import assert from "node:assert/strict";

import { collabPlugin, identityFake, flush } from "./collab-host.mjs";

function fakeButton() {
  const classes = new Set();
  const attrs = new Map();
  return {
    dataset: {},
    classes,
    attrs,
    toggleClass(name, on) { if (on) classes.add(name); else classes.delete(name); },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
  };
}

function reviewPlugin({ waiting = { "Notes/a.md": { state: "pending", waiting: true, round: 1 } }, identity = true } = {}) {
  let asked = 0;
  const reviews = {
    get: path => {
      asked += 1;
      if (!(path in waiting)) throw new Error("This page is not available for review.");
      return waiting[path];
    },
  };
  const fake = identity ? identityFake({ actor: "bob", reviews }) : null;
  const harness = collabPlugin({ identity: fake, tree: ["Notes/", "Notes/a.md", "Notes/b.md", "Notes/data.json"] }, { layout: "panes" });
  const { plugin, app, items } = harness;
  app.metadataCache.getFileCache = file => (file.path.endsWith(".md") ? { frontmatter: { orbit_reviewers: ["bob"] } } : null);
  app.vault.getMarkdownFiles = () => [items.get("Notes/a.md"), items.get("Notes/b.md")];
  const view = {};
  const button = fakeButton();
  const row = { _refs: { modeButtons: [] }, querySelector: selector => (selector === ".split-explorer-review-button" ? button : null) };
  plugin.isPanes = () => true;
  plugin.paneOf = () => "upper";
  plugin.modePane = () => "upper";
  plugin.viewSection = () => "human";
  plugin.explorerViews = () => [view];
  plugin.paneTops = () => new Set(["Notes"]);
  plugin.classifier = { sectionOf: () => "human", generation: 0 };
  plugin.hidesExtension = () => false;
  plugin.refresh = () => {};
  plugin.redrawSettings = () => {};
  plugin.rows.set(view, row);
  let paints = 0;
  plugin.paintRow = () => { paints += 1; };
  return { ...harness, fake, view, row, button, asked: () => asked, paints: () => paints };
}

test("the review switch shows that it is on, and says it is pressed and usable", () => {
  const { plugin, view, row, button } = reviewPlugin();
  plugin.modes.upper = { review: true };
  plugin.suite.reviews.updateRowActions(view, row);
  assert.equal(button.classes.has("is-active"), true);
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.equal(button.getAttribute("aria-disabled"), "false");
  plugin.modes.upper = { review: false };
  plugin.suite.reviews.updateRowActions(view, row);
  assert.equal(button.classes.has("is-active"), false);
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.equal(button.getAttribute("aria-disabled"), "false");
});

test("To review lists and counts every waiting page in the pane, including Agent pages and hidden file types", () => {
  const waiting = { "Notes/a.md": { state: "pending", waiting: true }, "Notes/b.md": { state: "revised", waiting: true } };
  const { plugin, button } = reviewPlugin({ waiting });
  plugin.classifier.sectionOf = file => file.path === "Notes/a.md" ? "agent" : "human";
  plugin.hidesExtension = file => file.path === "Notes/b.md";
  plugin.paneTops = pane => new Set(pane === "upper" ? ["Notes"] : ["Other"]);
  plugin.loadReviews();
  assert.equal(button.dataset.count, "2");
  assert.deepEqual(plugin.reviewPages("upper").map(page => page.file.path), Object.keys(waiting));
  assert.equal(plugin.reviewPages("middle").length, 0);
});

test("a change of the waiting pages updates the review button without rebuilding the pane's row", () => {
  const { plugin, button, paints } = reviewPlugin({ waiting: { "Notes/a.md": { state: "pending", waiting: true, round: 1 }, "Notes/b.md": { state: "pending", waiting: true, round: 2 } } });
  plugin.loadReviews();
  assert.equal(paints(), 0);
  assert.equal(button.dataset.count, "2");
  assert.equal(button.classes.has("is-empty"), false);
});

test("a pane's row drawn again for other folders shows the count and the hidden state on its new review button", () => {
  const { plugin, app, view, row, button } = reviewPlugin({ waiting: { "Notes/a.md": { state: "pending", waiting: true, round: 1 }, "Notes/b.md": { state: "pending", waiting: true, round: 2 } } });
  plugin.loadReviews();
  assert.equal(button.dataset.count, "2");
  const fresh = fakeButton();
  row._refs = { modeButtons: [] };
  row.querySelector = selector => (selector === ".split-explorer-review-button" ? fresh : null);
  plugin.suite.reviews.updateRowActions(view, row);
  assert.equal(fresh.dataset.count, "2");
  app.plugins.enabledPlugins.delete("orbit-identity");
  delete app.plugins.plugins["orbit-identity"];
  plugin.suite.reviews.updateRowActions(view, row);
  assert.equal(fresh.classes.has("split-explorer-hidden"), true);
  assert.equal(fresh.dataset.count, "");
});

test("an orbit-reviews:changed for one tracked page asks Identity once", () => {
  const { plugin, asked } = reviewPlugin();
  plugin.loadReviews();
  const before = asked();
  plugin.suite.reviews.onReviewEvent("Notes/a.md");
  assert.equal(asked(), before + 1);
});

test("an orbit-reviews:changed for a path that is neither a tracked page nor a note asks Identity nothing", () => {
  const { plugin, asked } = reviewPlugin();
  plugin.loadReviews();
  const before = asked();
  plugin.suite.reviews.onReviewEvent("Notes/data.json");
  plugin.suite.reviews.onReviewEvent("Gone/missing.json");
  assert.equal(asked(), before);
});

test("a page whose review state changes is shown at once without a second question", () => {
  const waiting = { "Notes/a.md": { state: "pending", waiting: true, round: 1 } };
  const { plugin, asked, button } = reviewPlugin({ waiting });
  plugin.loadReviews();
  waiting["Notes/b.md"] = { state: "changes-requested", waiting: true, round: 1 };
  const before = asked();
  plugin.suite.reviews.onReviewEvent("Notes/b.md");
  assert.equal(asked(), before + 1);
  assert.equal(button.dataset.count, "2");
  assert.deepEqual(plugin.reviewPages("upper").map(page => [page.file.path, page.state]), [["Notes/a.md", "pending"], ["Notes/b.md", "changes-requested"]]);
});

test("the switch follows Identity's arrival even when no page changed", async () => {
  const { plugin, app, fake, view, row, button, workspace } = reviewPlugin({ identity: true });
  app.plugins.enabledPlugins.delete("orbit-identity");
  plugin.suite.attachEvents();
  plugin.suite.reviews.updateRowActions(view, row);
  assert.equal(button.classes.has("split-explorer-hidden"), true);
  app.plugins.enabledPlugins.add("orbit-identity");
  app.plugins.plugins["orbit-identity"] = fake.plugin;
  workspace.trigger("orbit-identity:loaded");
  await flush();
  assert.equal(button.classes.has("split-explorer-hidden"), false);
});

test("a login refresh collects the review candidates once", async () => {
  const { plugin } = reviewPlugin();
  let loads = 0;
  const load = plugin.suite.reviews.loadReviews.bind(plugin.suite.reviews);
  plugin.suite.reviews.loadReviews = options => { loads += 1; return load(options); };
  plugin.suite.refreshIdentity();
  await flush();
  assert.equal(loads, 1);
});

test("an orbit-collab:changed that leaves Identity's journal as it was asks Identity nothing; a journal change rechecks every candidate once", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { plugin, fake, asked } = reviewPlugin();
  let revision = "7:maint";
  fake.plugin.api.journalRevision = () => revision;
  plugin.loadReviews();
  const before = asked();
  plugin.suite.reviews.onCollabChanged();
  plugin.suite.reviews.onCollabChanged();
  t.mock.timers.tick(1000);
  assert.equal(asked(), before);
  revision = "8:maint";
  plugin.suite.reviews.onCollabChanged();
  plugin.suite.reviews.onCollabChanged();
  t.mock.timers.tick(1000);
  assert.equal(asked(), before + 2);
});

test("without a journal revision from Identity every orbit-collab:changed rechecks the candidates", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { plugin, asked } = reviewPlugin();
  plugin.loadReviews();
  const before = asked();
  plugin.suite.reviews.onCollabChanged();
  t.mock.timers.tick(1000);
  assert.equal(asked(), before + 2);
});

test("redrawing an expanded review list rounds up to full REVIEW_PAGE multiples so newly arriving pages appear at once", () => {
  const { plugin, view } = reviewPlugin();
  const makePages = n => Array.from({ length: n }, (_, i) => ({
    file: { path: `Notes/p${String(i + 1).padStart(2, "0")}.md`, basename: `p${i + 1}` },
    state: "pending",
    round: 1,
  }));
  let currentPages = makePages(40);
  plugin.suite.reviews.reviewPages = () => currentPages;
  const rows = [];
  const el = {
    scrollTop: 0,
    setAttribute() {},
    querySelector() { return null; },
    querySelectorAll() { return rows; },
    createDiv() { return { remove() {} }; },
    insertBefore() {},
  };
  const st = { el, pages: [], shown: 0, rowMap: new Map(), observer: null, emptyEl: null, signature: "" };
  plugin.suite.reviews.reviewLists.set(view, st);
  const prevIO = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
  plugin.suite.reviews.reviewRow = (_list, item) => {
    const r = { parentElement: el, dataset: { path: item.file.path }, remove() {} };
    rows.push(r);
    return r;
  };
  plugin.suite.reviews._updateRow = () => {};
  try {
    plugin.suite.reviews.renderReviewList(view);
    assert.equal(st.shown, 30);
    plugin.suite.reviews.moreReviewRows(view, st);
    assert.equal(st.shown, 40);
    currentPages = makePages(37);
    plugin.suite.reviews.renderReviewList(view);
    assert.equal(st.shown, 37);
    currentPages = makePages(38);
    plugin.suite.reviews.renderReviewList(view);
    assert.equal(st.shown, 38);
  } finally {
    plugin.suite.reviews.reviewLists.delete(view);
    globalThis.IntersectionObserver = prevIO;
  }
});
