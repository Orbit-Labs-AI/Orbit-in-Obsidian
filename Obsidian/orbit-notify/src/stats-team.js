"use strict";
// Orbit Notify: Orbit Collab's model of the statistics dashboard (round Feature 13, 0.1.0-dev.7), the part of the
// dashboard that knows about the team. It names the result's metrics, the three kinds of writing (member-written,
// agent-written, bulk-written; contract section 10) and the score's six dimensions; lists the tiles, their texts, sizes
// and the default layout; and supplies what only a team has: the member scope with Identity's person chips, each member's
// colour (their roster hue at the kit's chart saturation and lightness, --orbit-ui-hue-s and -l, so a theme switch needs no
// redraw), the members' ranking with the parts of their scores, and the graph of links between members. stats-view.js and
// stats-widgets.js draw what it lists (see stats-view.js for the model's fields); the single-vault edition brings its own.
const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const w = require("../../orbit-collab-core/ui-widgets");
const { t } = require("../../orbit-collab-core/i18n");
const { STATUSES } = require("../../orbit-collab-core/core");
const { SMALL_EDIT_WORDS, LINK_WEIGHTS } = require("./stats-data");

// The default board's version: a layout a member saved under another version gives way to the default.
const VERSION = 1;
const num = value => (Number.isFinite(value) ? value : 0);
const round1 = value => Math.round(num(value) * 10) / 10;
const hueColor = hue => `hsl(${Math.round(num(Number(hue)))} var(--orbit-ui-hue-s, 70%) var(--orbit-ui-hue-l, 42%))`;
// A build as members read it: "0.0.9+2026.11.14-dev.7" → "0.0.9-dev.7" (the full build is the figure's tooltip).
const shortBuild = build => String(build || "").replace(/\+\d{4}\.\d{2}\.\d{2}/, "");
// A count in words: the singular key for one (English needs it; Chinese says both the same way).
const plural = (count, one, many, values = {}) => t(Number(count) === 1 ? one : many, { count, ...values });
const STATUS_COLORS = { backlog: "color-mix(in srgb, var(--text-faint) 45%, transparent)", todo: "var(--orbit-ui-data-muted)", "in-progress": "var(--orbit-ui-data-4)",
  "in-review": "var(--orbit-ui-data-1)", done: "var(--orbit-ui-data-3)", canceled: "color-mix(in srgb, var(--text-faint) 25%, transparent)" };
const STATUS_NAMES = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };

// provider() → Identity's API (its renderPerson draws a member's chip).
function teamModel({ provider = () => null } = {}) {
  const api = () => { try { return provider(); } catch { return null; } };
  const fmt = value => w.formatNumber(value);
  // A member's chip, Identity's person chip; commits whose email names no member get a neutral mark.
  const face = id => parent => {
    if (id === "") {
      const mark = kit.el(parent, "span", "orbit-notify-stats-face mod-unknown");
      try { setIcon(mark, "circle-help"); } catch { /* Decoration. */ }
      return mark;
    }
    const render = api()?.renderPerson;
    if (typeof render !== "function") return null;
    try { const chip = render(parent, id); chip?.removeAttribute?.("title"); return chip || null; } catch { return null; }
  };
  const made = draw => {
    const holder = globalThis.activeDocument?.createElement?.("span") || globalThis.document?.createElement?.("span");
    if (!holder) return undefined;
    draw(holder);
    const node = holder.firstElementChild;
    node?.removeAttribute("title"); node?.removeAttribute("aria-label");
    return node || undefined;
  };
  const metric = (label, extra = {}) => ({ label, ...extra });
  const words = t("words"), pages = t("pages");
  const KINDS = { mention: t("Mentions"), reply: t("Replies"), review: t("Reviews"), assign: t("Assignments"), vote: t("Votes"), coedit: t("Edited together") };

  const model = {
    id: "team", version: VERSION,
    metrics: {
      pages: metric(t("Documents"), { unit: pages, icon: "file-text" }), created: metric(t("New documents"), { short: t("New") }), deleted: metric(t("Deleted documents")),
      words: metric(t("Words"), { unit: words, icon: "pen-line" }), removed: metric(t("Words removed"), { short: t("Removed words"), good: "none" }),
      agentPages: metric(t("Agent documents")), agentWords: metric(t("Agent words"), { unit: words, icon: "bot" }), agentRemoved: metric(t("Agent words removed"), { good: "none" }),
      bulkPages: metric(t("Bulk documents")), bulkWords: metric(t("Bulk words"), { unit: words, icon: "package" }), bulkRemoved: metric(t("Bulk words removed"), { good: "none" }),
      commits: metric(t("Commits"), { icon: "git-commit-horizontal" }), files: metric(t("Attachments"), { icon: "paperclip" }),
      comments: metric(t("Comments"), { icon: "message-square" }), resolved: metric(t("Resolved")),
      decisionsStarted: metric(t("Decisions started")), votes: metric(t("Votes")), decisionsClosed: metric(t("Decisions closed")), decisions: metric(t("Decisions"), { icon: "vote" }),
      reviewRequests: metric(t("Review requests")), reviews: metric(t("Reviews")),
      tasksCreated: metric(t("Tasks created")), tasksDone: metric(t("Tasks completed"), { icon: "list-checks" }), assigned: metric(t("Assignments")),
      mentions: metric(t("Mentions")), mentioned: metric(t("Mentioned")), notices: metric(t("Notifications"), { icon: "bell" }), activeDays: metric(t("Active days")),
    },
    // The three kinds of writing, in the colours every tile uses for them.
    sources: [
      { id: "own", label: t("Member-written"), color: "var(--orbit-ui-data-1)", words: "words", removed: "removed", pages: "pages" },
      { id: "agent", label: t("Agent-written"), color: "var(--orbit-ui-data-2)", words: "agentWords", removed: "agentRemoved", pages: "agentPages" },
      { id: "bulk", label: t("Bulk-written"), color: "var(--orbit-ui-data-muted)", words: "bulkWords", removed: "bulkRemoved", pages: "bulkPages" },
    ],
    dimensions: {
      writing: { label: t("Writing"), color: "var(--orbit-ui-data-1)" }, agent: { label: "Agent", color: "var(--orbit-ui-data-2)" },
      discussion: { label: t("Discussion"), color: "var(--orbit-ui-data-3)" }, decisions: { label: t("Decisions"), color: "var(--orbit-ui-data-4)" },
      tasks: { label: t("Tasks"), color: "var(--orbit-ui-data-5)" }, rhythm: { label: t("Rhythm"), color: "var(--orbit-ui-data-7)" },
    },
    statuses: STATUSES.map(id => ({ id, label: t(STATUS_NAMES[id] || id), color: STATUS_COLORS[id] || "var(--orbit-ui-data-muted)" })),
    widgets: [
      { id: "score", title: t("Activity score"), icon: "activity", describe: t("Each member's share in writing, discussion, decisions, tasks and rhythm, from 0 to 100") },
      { id: "words", kind: "figure", metric: "words", title: t("Words"), icon: "pen-line", describe: t("Words members wrote themselves"),
        detail: m => t("Net {count}", { count: w.formatNumber(num(m.words) - num(m.removed)) }) },
      { id: "pages", kind: "figure", metric: "pages", title: t("Documents"), icon: "file-text", describe: t("Documents with a change of their text"),
        detail: m => t("{count} created", { count: fmt(num(m.created)) }) },
      { id: "agent", kind: "figure", metric: "agentWords", title: t("Agent-written"), icon: "bot", describe: t("Words agents wrote, and in how many documents"),
        detail: m => plural(num(m.agentPages), "{count} doc", "{count} docs", { count: fmt(num(m.agentPages)) }) },
      { id: "bulk", kind: "figure", metric: "bulkWords", title: t("Bulk-written"), icon: "package", describe: t("Imports, scripts and large pastes"),
        detail: m => plural(num(m.bulkPages), "{count} doc", "{count} docs", { count: fmt(num(m.bulkPages)) }) },
      { id: "comments", kind: "figure", metric: "comments", title: t("Comments"), icon: "message-square", describe: t("Comment threads started and replies"),
        detail: m => t("{count} resolved", { count: fmt(num(m.resolved)) }) },
      // One cell wide, only the votes: the decisions started do not fit beside the change.
      { id: "decisions", kind: "figure", metric: "decisions", title: t("Decisions"), icon: "vote", describe: t("Decisions started, votes cast and decisions closed"),
        detail: (m, ctx) => [plural(num(m.votes), "{count} vote", "{count} votes", { count: fmt(num(m.votes)) }), ...(ctx?.wide >= 2 ? [t("{count} started", { count: fmt(num(m.decisionsStarted)) })] : [])].join(" · ") },
      { id: "tasks", kind: "figure", metric: "tasksDone", title: t("Tasks done"), icon: "list-checks", describe: t("Tasks completed and created"),
        detail: m => t("{count} created", { count: fmt(num(m.tasksCreated)) }) },
      { id: "notices", kind: "figure", metric: "notices", title: t("Notifications"), icon: "bell", good: "none", describe: t("Mentions, assignments, review requests, vote invitations, replies and verdicts received"),
        detail: m => plural(num(m.mentioned), "{count} mention", "{count} mentions", { count: fmt(num(m.mentioned)) }) },
      { id: "commits", kind: "figure", metric: "commits", title: t("Commits"), icon: "git-commit-horizontal", describe: t("Commits that changed documents"),
        detail: m => plural(num(m.activeDays), "{count} active day", "{count} active days", { count: fmt(num(m.activeDays)) }) },
      { id: "files", kind: "figure", metric: "files", title: t("Attachments"), icon: "paperclip", describe: t("Files other than documents that were added") },
      { id: "heatmap", title: t("Activity heatmap"), icon: "calendar-days", metrics: ["score", "words", "pages", "commits"], describe: t("Each day of the past year by its activity score") },
      { id: "trend", title: t("Trend"), icon: "chart-spline", metrics: ["score", "words", "pages", "comments", "decisions", "tasksDone"], describe: t("A metric day by day, one line per member") },
      { id: "ranking", title: t("Member activity"), icon: "trophy", sizes: ["2x2", "2x3", "4x2"], fluid: true, draw: ranking, table: rankingTable, caption: ctx => ctx.range(),
        describe: t("Members by their activity score, with its parts and change") },
      { id: "network", title: t("Collaboration"), icon: "waypoints", describe: t("Who works with whom: mentions, replies, reviews, assignments, votes and shared documents") },
      { id: "folders", title: t("Active folders"), icon: "folder-open", fluid: true, describe: t("Where the words went, by kind of writing") },
      { id: "keywords", title: t("Keywords"), icon: "hash", describe: t("The most frequent words of the range or of the focused day") },
      { id: "hours", title: t("Active hours"), icon: "clock", describe: t("Commits by weekday and hour") },
      { id: "sources", title: t("Writing sources"), icon: "layers", describe: t("Member-written, agent-written and bulk-written words per day") },
      { id: "overview", title: t("Project overview"), icon: "layout-dashboard", describe: t("Version, documents, tasks by status, reviews and the newest release") },
      { id: "breakdown", title: t("How the score works"), icon: "sigma", describe: t("The open formula with this period's numbers") },
      { id: "daily", title: t("Daily details"), icon: "table-2", fluid: true, metrics: ["score", "words", "removed", "pages", "created", "agentWords", "bulkWords", "comments", "decisions", "tasksDone", "notices", "commits"],
        describe: t("Every day of the range in one table") },
    ],
    layout: [
      { id: "score", size: "2x2" }, { id: "words", size: "1x1" }, { id: "pages", size: "1x1" }, { id: "agent", size: "1x1" }, { id: "bulk", size: "1x1" },
      { id: "comments", size: "1x1" }, { id: "decisions", size: "1x1" }, { id: "tasks", size: "1x1" }, { id: "notices", size: "1x1" },
      { id: "heatmap", size: "6x2" }, { id: "trend", size: "4x2" }, { id: "ranking", size: "2x2" },
      { id: "network", size: "2x2" }, { id: "folders", size: "2x2" }, { id: "keywords", size: "2x2" },
      { id: "hours", size: "2x2" }, { id: "sources", size: "4x2" }, { id: "overview", size: "2x2" }, { id: "breakdown", size: "4x2" }, { id: "daily", size: "6x3" },
    ],
    overview: [
      { id: "build", label: t("Version"), value: stats => shortBuild(stats.project?.build) },
      { id: "pages", label: t("Documents"), value: stats => stats.project?.pages, format: fmt },
      { id: "commits", label: t("Commits"), value: stats => stats.project?.commits, format: fmt },
      { id: "contributors", label: t("Contributors"), value: stats => stats.project?.contributors, format: fmt },
    ],
    overviewNotes: stats => [t("Waiting for review: {reviews} · Decisions in progress: {decisions}", { reviews: fmt(num(stats.project?.reviews?.waiting)), decisions: fmt(num(stats.project?.decisions?.open)) })],
    // The scope list's first row (all members) wears the group icon.
    scopeIcon: "users",
    texts: {
      board: t("Team statistics"), all: t("All members"), scopes: t("Members"), score: t("Activity score"), heatScore: t("Activity score"),
      scoreNote: t("Activity shows how much someone took part, not the quality of the work."), overall: values => plural(values.count, "Average of {count} member", "Average of {count} members"),
      rank: t("Rank {rank} of {count}"),
      notCounted: t("Not in the average"), average: t("Member average"), total: t("Everyone"), root: t("Vault root"), tasks: t("Tasks"), seriesName: t("Member"),
      release: t("Latest release"), writtenRuleTitle: t("Who wrote a change"),
      writtenRule: [
        t("Typed: the commit names the page in an Orbit-Editing trailer, so the member typed it in Obsidian's editor."),
        t("Assisted: the commit has an Assisted-by trailer, so an agent made it."),
        t("Other: neither trailer. A change that adds and removes at most {words} words of a page in one commit is small, a larger one is bulk.", { words: SMALL_EDIT_WORDS }),
        t("Member-written: typed changes, and small changes of pages that are not agent pages. Agent-written: assisted changes, and every other change of agent pages. Bulk-written: bulk changes of other pages, such as imports, scripts and agent output on pages without the mark."),
        t("An agent page says origin: agent in its properties or lies in an agent folder."),
      ].join("\n"),
      keywordRuleTitle: t("How keywords are counted"),
      keywordRule: [
        t("A word counts by the pages it was written on: once for a page and day, however often the page repeats it. The number of a word is this count of pages."),
        t("A word that the text of fewer than three pages holds is left out, unless a page's name holds it: it is those pages' own subject matter, not a subject of the team's work."),
        t("Bulk writes, such as imported files and script output, give no keywords. Neither do the agents' own folders, which hold rules and memory."),
        t("Members' names and words of any subject, such as 可以 or 问题, are left out."),
      ].join("\n"),
    },
    // Lines and rows without a scope: the result's series (the roster first, by score), each in its member's colour.
    series(stats) {
      return (Array.isArray(stats?.series) ? stats.series : []).map(item => ({ id: item.id, label: item.id === "" ? t("Unrecognized") : item.label || item.id,
        color: item.id === "" ? "var(--orbit-ui-data-muted)" : hueColor(item.hue), icon: face(item.id), counted: item.roster === true, agent: item.agent === true }));
    },
    // What the board narrows to: every member with a login, the score as the hint.
    scopes(stats) {
      return model.series(stats).filter(item => item.id !== "").map(item => ({ ...item, hint: String(Math.round(num(stats.scores?.series?.[item.id]?.score))) }));
    },
    // Members as nodes (the roster, and others with links), sized by score, their chips inside; links by kind.
    // Agent accounts stay out of the human collaboration graph; when scoped to one member, show only incident links.
    graph(stats, scope = null) {
      const series = model.series(stats).filter(item => item.id !== "" && !item.agent);
      const allowed = new Set(series.map(item => item.id));
      const kinds = Object.keys(LINK_WEIGHTS).map(id => ({ id, label: KINDS[id] || id }));
      const links = (stats?.links || [])
        .filter(link => link.a && link.b && link.a !== link.b && allowed.has(link.a) && allowed.has(link.b) && (!scope || link.a === scope || link.b === scope))
        .map(link => ({ source: link.a, target: link.b, value: num(link.weight), parts: kinds.map(kind => ({ id: kind.id, label: kind.label, value: num(link.kinds?.[kind.id]) })) }));
      const linked = new Set(links.flatMap(link => [link.source, link.target]));
      const nodes = series.filter(item => (!scope ? (item.counted || linked.has(item.id)) : (item.id === scope || linked.has(item.id))))
        .map(item => ({ id: item.id, label: item.label, value: num(stats.scores?.series?.[item.id]?.score), color: item.color, icon: made(item.icon) }));
      return { nodes, links, kinds };
    },
    // A member's node narrows the board to them (again: back to everyone).
    pick(id, ctx) { ctx.setScope(ctx.scope === id ? null : id); },
  };

  // ---- Member activity: the ranking ----
  // The members by score, the roster first and then those outside it (marked as not in the average): each row the chip,
  // the name, the score and its change against the period before, and under it a thin bar of the score's parts out of
  // 100. A row narrows the board to that member (again: back to everyone).
  function parts(stats, score) {
    return (stats.scores?.table?.dimensions || []).map(dimension => ({ id: dimension.id, label: model.dimensions[dimension.id]?.label || dimension.id, color: model.dimensions[dimension.id]?.color,
      value: num((score?.dimensions || []).find(item => item.id === dimension.id)?.points) }));
  }
  function ranking(ctx) {
    const list = model.series(ctx.stats), scores = ctx.stats.scores || {};
    if (!list.length) { ctx.tile.setEmpty(t("No data")); return; }
    let live = ctx;
    const rows = kit.rows(ctx.body, { cols: "20px minmax(0, 1fr) auto 52px" });
    rows.classList.add("mod-compact", "orbit-notify-stats-rank");
    rows.style.setProperty("--orbit-ui-detail-col", "2 / -1");
    const line = item => {
      const score = scores.series?.[item.id], value = Math.round(num(score?.score)), before = scores.previous?.series?.[item.id], opens = item.id !== "";
      const row = kit.row(rows, { selected: live.scope === item.id, onOpen: opens ? () => live.setScope(live.scope === item.id ? null : item.id) : undefined });
      row.dataset.series = item.id;
      const chip = kit.cell(row, "mod-icon"), icon = made(item.icon);
      if (icon) chip.appendChild(icon);
      kit.cell(row, "mod-title", item.label);
      kit.cell(row, "mod-num orbit-notify-stats-rank-score", String(value));
      const change = kit.cell(row, "orbit-notify-stats-rank-delta");
      if (Number.isFinite(before)) w.delta(change, { value: value - before, format: "number", against: live.against() });
      const own = parts(live.stats, score), scored = own.reduce((sum, part) => sum + part.value, 0);
      live.chart(w.segmentBar(kit.cell(row, "mod-detail"), { parts: [...own, { id: "", label: t("Not scored"), value: Math.max(0, 100 - scored), color: "var(--orbit-ui-heat-0)" }],
        focusable: false, format: points => w.formatNumber(round1(points)), label: item.label }));
    };
    list.filter(item => item.counted).forEach(line);
    const others = list.filter(item => !item.counted);
    if (others.length) {
      const note = kit.el(rows, "div", "orbit-notify-stats-rank-note", t("Not in the average"));
      note.setAttribute("role", "listitem");
      others.forEach(line);
    }
    // The parts' names under the rows, where the tile has room for them (the score tile lists them too).
    const key = w.legend(ctx.body, { items: parts(ctx.stats, null).map(part => ({ id: part.id, label: part.label, color: part.color, shape: "square" })) }).el;
    key.classList.add("orbit-notify-stats-legend");
    if (ctx.body.scrollHeight > ctx.body.clientHeight + 1) key.remove();
    ctx.onUpdate?.(next => {
      if (next.stats !== live.stats) return false;
      live = next;
      for (const rowEl of rows.querySelectorAll("[data-series]")) {
        const selected = Boolean(rowEl.dataset.series && next.scope === rowEl.dataset.series);
        rowEl.classList.toggle("is-selected", selected);
        if (selected) rowEl.setAttribute("aria-current", "true"); else rowEl.removeAttribute("aria-current");
      }
      return true;
    });
  }
  function rankingTable(ctx) {
    const scores = ctx.stats.scores || {}, table = scores.table?.dimensions || [];
    return { columns: [{ id: "label", label: t("Member"), width: "minmax(0, 1.6fr)" }, { id: "score", label: t("Activity score") }, { id: "change", label: t("Change from before"), format: value => (value === null ? "–" : w.formatNumber(value, { sign: true })) },
      ...table.map(dimension => ({ id: dimension.id, label: model.dimensions[dimension.id]?.label || dimension.id }))],
    rows: model.series(ctx.stats).map(item => {
      const score = scores.series?.[item.id], before = scores.previous?.series?.[item.id], value = Math.round(num(score?.score));
      return { label: item.counted ? item.label : `${item.label} (${t("Not in the average")})`, score: value, change: Number.isFinite(before) ? value - before : null,
        ...Object.fromEntries(parts(ctx.stats, score).map(part => [part.id, round1(part.value)])) };
    }), sort: { id: "score", dir: "desc" } };
  }
  return model;
}

module.exports = { teamModel, hueColor };
