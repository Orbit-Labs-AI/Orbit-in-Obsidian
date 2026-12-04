"use strict";
const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const w = require("../../orbit-collab-core/ui-widgets");
const { t } = require("../../orbit-core/runtime/i18n");
const { STATUSES } = require("../../orbit-core/collab/core-constants");
const { SMALL_EDIT_WORDS, LINK_WEIGHTS, num } = require("./stats-records");

const RANKING_ROW_PX = 38, RANKING_NOTE_PX = 26, RANKING_LEGEND_LINE_PX = 22, RANKING_LEGEND_ITEM_PX = 80;
function rankingLegendFits({ width, height, rows, notes, items }) {
  const perLine = Math.max(1, Math.floor((Number.isFinite(width) ? width : 0) / RANKING_LEGEND_ITEM_PX));
  return rows * RANKING_ROW_PX + notes * RANKING_NOTE_PX + Math.ceil(items / perLine) * RANKING_LEGEND_LINE_PX <= (Number.isFinite(height) ? height : 0);
}
const round1 = v => Math.round(num(v) * 10) / 10;
const dataVar = n => `var(--orbit-ui-data-${n})`;
const hueColor = h => `hsl(${Math.round(num(Number(h)))} var(--orbit-ui-hue-s, 70%) var(--orbit-ui-hue-l, 42%))`;
const plural = (c, one, many, vals = {}) => t(Number(c) === 1 ? one : many, { count: c, ...vals });
const STATUS_STYLE = {
  backlog: ["Backlog", "color-mix(in srgb, var(--text-faint) 45%, transparent)"],
  todo: ["To do", dataVar("muted")],
  "in-progress": ["In progress", dataVar(4)],
  "in-review": ["In review", dataVar(1)],
  done: ["Done", dataVar(3)],
  canceled: ["Canceled", "color-mix(in srgb, var(--text-faint) 25%, transparent)"],
};

function teamModel({ provider = () => null } = {}) {
  const api = () => { try { return provider(); } catch { return null; } };
  const fmt = v => w.formatNumber(v);
  const face = id => parent => {
    if (id === "") {
      const mark = kit.el(parent, "span", "orbit-notify-stats-face mod-unknown");
      try { setIcon(mark, "circle-help"); } catch {}
      return mark;
    }
    try {
      const chip = api()?.renderPerson?.(parent, id);
      chip?.removeAttribute?.("title");
      return chip || null;
    } catch { return null; }
  };
  const made = draw => {
    const holder = (globalThis.activeDocument || globalThis.document)?.createElement?.("span");
    if (!holder) return undefined;
    draw(holder);
    const el = holder.firstElementChild;
    el?.removeAttribute("title");
    el?.removeAttribute("aria-label");
    return el || undefined;
  };
  const words = t("words"), pages = t("pages");
  const KINDS = {
    mention: t("Mentions"), reply: t("Replies"), review: t("Reviews"),
    assign: t("Assignments"), vote: t("Votes"), coedit: t("Edited together"),
  };
  const fig = (id, metric, title, icon, describe, detail, extra) => (
    { id, kind: "figure", metric, title, icon, describe, ...(detail ? { detail } : {}), ...extra }
  );
  const tile = (id, title, icon, describe, extra) => ({ id, title, icon, describe, ...extra });
  const docDetail = k => m => plural(num(m[k]), "{count} doc", "{count} docs", { count: fmt(num(m[k])) });
  const cnt = (tpl, k) => m => t(tpl, { count: fmt(num(m[k])) });
  const toggleScope = (ctx, id) => ctx.setScope(ctx.scope === id ? null : id);

  const model = {
    version: 1,
    metrics: Object.fromEntries([
      ["pages", t("Documents"), { unit: pages, icon: "file-text" }],
      ["created", t("New documents"), { short: t("New") }],
      ["deleted", t("Deleted documents")],
      ["words", t("Words"), { unit: words, icon: "pen-line" }],
      ["removed", t("Words removed"), { short: t("Removed words"), good: "none" }],
      ["agentPages", t("Agent documents")],
      ["agentWords", t("Agent words"), { unit: words, icon: "bot" }],
      ["agentRemoved", t("Agent words removed"), { good: "none" }],
      ["bulkPages", t("Bulk documents")],
      ["bulkWords", t("Bulk words"), { unit: words, icon: "package" }],
      ["bulkRemoved", t("Bulk words removed"), { good: "none" }],
      ["commits", t("Commits"), { icon: "git-commit-horizontal" }],
      ["files", t("Attachments"), { icon: "paperclip" }],
      ["comments", t("Comments"), { icon: "message-square" }],
      ["resolved", t("Resolved")],
      ["decisionsStarted", t("Decisions started")],
      ["votes", t("Votes")],
      ["decisionsClosed", t("Decisions closed")],
      ["decisions", t("Decisions"), { icon: "vote" }],
      ["reviewRequests", t("Review requests")],
      ["reviews", t("Reviews")],
      ["tasksCreated", t("Tasks created")],
      ["tasksDone", t("Tasks completed"), { icon: "list-checks" }],
      ["assigned", t("Assignments")],
      ["mentions", t("Mentions")],
      ["mentioned", t("Mentioned")],
      ["notices", t("Notifications"), { icon: "bell" }],
      ["activeDays", t("Active days")],
    ].map(([id, label, extra]) => [id, { label, ...extra }])),
    sources: [
      ["own", t("Member-written"), 1, "words", "removed", "pages"],
      ["agent", t("Agent-written"), 2, "agentWords", "agentRemoved", "agentPages"],
      ["bulk", t("Bulk-written"), "muted", "bulkWords", "bulkRemoved", "bulkPages"],
    ].map(([id, label, c, wordsKey, removed, pagesKey]) => ({ id, label, color: dataVar(c), words: wordsKey, removed, pages: pagesKey })),
    dimensions: Object.fromEntries([
      ["writing", t("Writing"), 1], ["agent", "Agent", 2], ["discussion", t("Discussion"), 3],
      ["decisions", t("Decisions"), 4], ["tasks", t("Tasks"), 5], ["rhythm", t("Rhythm"), 7],
    ].map(([id, label, c]) => [id, { label, color: dataVar(c) }])),
    statuses: STATUSES.map(id => ({ id, label: t(STATUS_STYLE[id]?.[0] || id), color: STATUS_STYLE[id]?.[1] || dataVar("muted") })),
    widgets: [
      tile("score", t("Activity score"), "activity", t("Each member's share in writing, discussion, decisions, tasks and rhythm, from 0 to 100")),
      fig("words", "words", t("Words"), "pen-line", t("Words members wrote themselves"), m => t("Net {count}", { count: fmt(num(m.words) - num(m.removed)) })),
      fig("pages", "pages", t("Documents"), "file-text", t("Documents with a change of their text"), cnt("{count} created", "created")),
      fig("agent", "agentWords", t("Agent-written"), "bot", t("Words agents wrote, and in how many documents"), docDetail("agentPages")),
      fig("bulk", "bulkWords", t("Bulk-written"), "package", t("Imports, scripts and large pastes"), docDetail("bulkPages")),
      fig("comments", "comments", t("Comments"), "message-square", t("Comment threads started and replies"), cnt("{count} resolved", "resolved")),
      fig("decisions", "decisions", t("Decisions"), "vote", t("Decisions started, votes cast and decisions closed"), (m, ctx) => [
        plural(num(m.votes), "{count} vote", "{count} votes", { count: fmt(num(m.votes)) }),
        ...(ctx?.wide >= 2 ? [t("{count} started", { count: fmt(num(m.decisionsStarted)) })] : []),
      ].join(" · ")),
      fig("tasks", "tasksDone", t("Tasks done"), "list-checks", t("Tasks completed and created"), cnt("{count} created", "tasksCreated")),
      fig(
        "notices", "notices", t("Notifications"), "bell",
        t("Mentions, assignments, review requests, vote invitations, replies and verdicts received"),
        m => plural(num(m.mentioned), "{count} mention", "{count} mentions", { count: fmt(num(m.mentioned)) }),
        { good: "none" },
      ),
      fig("commits", "commits", t("Commits"), "git-commit-horizontal", t("Commits that changed documents"), m => plural(num(m.activeDays), "{count} active day", "{count} active days", { count: fmt(num(m.activeDays)) })),
      fig("files", "files", t("Attachments"), "paperclip", t("Files other than documents that were added")),
      tile("heatmap", t("Activity heatmap"), "calendar-days", t("Each day of the past year by its activity score"), { metrics: ["score", "words", "pages", "commits"] }),
      tile("trend", t("Trend"), "chart-spline", t("A metric day by day, one line per member"), { metrics: ["score", "words", "pages", "comments", "decisions", "tasksDone"] }),
      tile("ranking", t("Member activity"), "trophy", t("Members by their activity score, with its parts and change"), {
        sizes: ["2x2", "2x3", "4x2"], fluid: true, draw: ranking, table: rankingTable, caption: ctx => ctx.range(),
      }),
      tile("network", t("Collaboration"), "waypoints", t("Who works with whom: mentions, replies, reviews, assignments, votes and shared documents")),
      tile("folders", t("Active folders"), "folder-open", t("Where the words went, by kind of writing"), { fluid: true }),
      tile("keywords", t("Keywords"), "hash", t("The most frequent words of the range or of the focused day")),
      tile("hours", t("Active hours"), "clock", t("Commits by weekday and hour")),
      tile("sources", t("Writing sources"), "layers", t("Member-written, agent-written and bulk-written words per day")),
      tile("overview", t("Project overview"), "layout-dashboard", t("Version, documents, tasks by status, reviews and the newest release")),
      tile("breakdown", t("How the score works"), "sigma", t("The open formula with this period's numbers")),
      tile("daily", t("Daily details"), "table-2", t("Every day of the range in one table"), {
        fluid: true, metrics: ["score", "words", "removed", "pages", "created", "agentWords", "bulkWords", "comments", "decisions", "tasksDone", "notices", "commits"],
      }),
    ],
    layout: [
      ["score", "2x2"], ["words", "1x1"], ["pages", "1x1"], ["agent", "1x1"], ["bulk", "1x1"],
      ["comments", "1x1"], ["decisions", "1x1"], ["tasks", "1x1"], ["notices", "1x1"],
      ["heatmap", "6x2"], ["trend", "4x2"], ["ranking", "2x2"], ["network", "2x2"],
      ["folders", "2x2"], ["keywords", "2x2"], ["hours", "2x2"], ["sources", "4x2"],
      ["overview", "2x2"], ["breakdown", "4x2"], ["daily", "6x3"],
    ].map(([id, size]) => ({ id, size })),
    overview: [
      { id: "build", label: t("Version"), value: s => String(s.project?.build || "").replace(/\+\d{4}\.\d{2}\.\d{2}/, "") },
      ...[["pages", t("Documents")], ["commits", t("Commits")], ["contributors", t("Contributors")]]
        .map(([id, label]) => ({ id, label, value: s => s.project?.[id], format: fmt })),
    ],
    overviewNotes: s => [t("Waiting for review: {reviews} · Decisions in progress: {decisions}", {
      reviews: fmt(num(s.project?.reviews?.waiting)),
      decisions: fmt(num(s.project?.decisions?.open)),
    })],
    scopeIcon: "users",
    texts: {
      board: t("Team statistics"), all: t("All members"), scopes: t("Members"),
      score: t("Activity score"), heatScore: t("Activity score"),
      scoreNote: t("Activity shows how much someone took part, not the quality of the work."),
      overall: v => plural(v.count, "Average of {count} member", "Average of {count} members"),
      rank: t("Rank {rank} of {count}"), notCounted: t("Not in the average"), average: t("Member average"),
      total: t("Everyone"), root: t("Vault root"), tasks: t("Tasks"), seriesName: t("Member"),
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
        t("A word that fewer than three pages hold is left out: it is those pages' own subject matter, not a subject of the team's work."),
        t("Bulk writes, such as imported files and script output, give no keywords. Neither do the agents' own folders, which hold rules and memory."),
        t("Members' names and words of any subject, such as 可以 or 问题, are left out."),
      ].join("\n"),
    },
    series: stats => (Array.isArray(stats?.series) ? stats.series : []).map(i => ({
      id: i.id, label: i.id === "" ? t("Unrecognized") : i.label || i.id,
      color: i.id === "" ? dataVar("muted") : hueColor(i.hue),
      icon: face(i.id), counted: i.roster === true, agent: i.agent === true,
    })),
    scopes: stats => model.series(stats).filter(i => i.id !== "")
      .map(i => ({ ...i, hint: String(Math.round(num(stats.scores?.series?.[i.id]?.score))) })),
    graph(stats, scope = null) {
      const series = model.series(stats).filter(i => i.id !== "" && !i.agent);
      const allowed = new Set(series.map(i => i.id));
      const kinds = Object.keys(LINK_WEIGHTS).map(id => ({ id, label: KINDS[id] || id }));
      const links = (stats?.links || [])
        .filter(l => l.a && l.b && l.a !== l.b && allowed.has(l.a) && allowed.has(l.b) && (!scope || l.a === scope || l.b === scope))
        .map(l => ({
          source: l.a, target: l.b, value: num(l.weight),
          parts: kinds.map(k => ({ id: k.id, label: k.label, value: num(l.kinds?.[k.id]) })),
        }));
      const linked = new Set(links.flatMap(l => [l.source, l.target]));
      const nodes = series
        .filter(i => (!scope ? (i.counted || linked.has(i.id)) : (i.id === scope || linked.has(i.id))))
        .map(i => ({ id: i.id, label: i.label, value: num(stats.scores?.series?.[i.id]?.score), color: i.color, icon: made(i.icon) }));
      return { nodes, links, kinds };
    },
    pick: (id, ctx) => toggleScope(ctx, id),
  };

  const parts = (stats, score) => (stats.scores?.table?.dimensions || []).map(d => ({
    id: d.id, label: model.dimensions[d.id]?.label || d.id, color: model.dimensions[d.id]?.color,
    value: num((score?.dimensions || []).find(i => i.id === d.id)?.points),
  }));
  function ranking(ctx) {
    const list = model.series(ctx.stats), scores = ctx.stats.scores || {};
    if (!list.length) { ctx.tile.setEmpty(t("No data")); return; }
    let live = ctx;
    const rows = kit.rows(ctx.body, { cols: "20px minmax(0, 1fr) auto 52px" });
    rows.classList.add("mod-compact", "orbit-notify-stats-bars", "orbit-notify-stats-rank");
    rows.style.setProperty("--orbit-ui-detail-col", "2 / -1");
    const line = item => {
      const score = scores.series?.[item.id], val = Math.round(num(score?.score));
      const before = scores.previous?.series?.[item.id];
      const row = kit.row(rows, { selected: live.scope === item.id, onOpen: item.id !== "" ? () => toggleScope(live, item.id) : undefined });
      row.dataset.series = item.id;
      const chip = kit.cell(row, "mod-icon"), icon = made(item.icon);
      if (icon) chip.appendChild(icon);
      kit.cell(row, "mod-title", item.label);
      kit.cell(row, "mod-num orbit-notify-stats-rank-score", String(val));
      const change = kit.cell(row, "orbit-notify-stats-rank-delta");
      if (Number.isFinite(before)) w.delta(change, { value: val - before, format: "number", against: live.against() });
      const own = parts(live.stats, score), scored = own.reduce((s, p) => s + p.value, 0);
      live.chart(w.segmentBar(kit.cell(row, "mod-detail"), {
        parts: [...own, { id: "", label: t("Not scored"), value: Math.max(0, 100 - scored), color: "var(--orbit-ui-heat-0)" }],
        focusable: false, format: pts => fmt(round1(pts)), label: item.label,
      }));
    };
    list.filter(i => i.counted).forEach(line);
    const others = list.filter(i => !i.counted);
    if (others.length) {
      kit.el(rows, "div", "orbit-notify-stats-rank-note", t("Not in the average")).setAttribute("role", "listitem");
      others.forEach(line);
    }
    const legendItems = parts(ctx.stats, null).map(p => ({ id: p.id, label: p.label, color: p.color, shape: "square" }));
    if (rankingLegendFits({ width: ctx.width?.(), height: ctx.height?.(), rows: list.length, notes: others.length ? 1 : 0, items: legendItems.length })) {
      w.legend(ctx.body, { items: legendItems }).el.classList.add("orbit-notify-stats-legend");
    }
    ctx.onUpdate?.(next => {
      if (next.stats !== live.stats) return false;
      live = next;
      for (const el of rows.querySelectorAll("[data-series]")) {
        const sel = Boolean(el.dataset.series && next.scope === el.dataset.series);
        el.classList.toggle("is-selected", sel);
        if (sel) el.setAttribute("aria-current", "true"); else el.removeAttribute("aria-current");
      }
      return true;
    });
  }
  function rankingTable(ctx) {
    const scores = ctx.stats.scores || {}, table = scores.table?.dimensions || [];
    return {
      columns: [
        { id: "label", label: t("Member"), width: "minmax(0, 1.6fr)" },
        { id: "score", label: t("Activity score") },
        { id: "change", label: t("Change from before"), format: v => (v === null ? "–" : w.formatNumber(v, { sign: true })) },
        ...table.map(d => ({ id: d.id, label: model.dimensions[d.id]?.label || d.id })),
      ],
      rows: model.series(ctx.stats).map(item => {
        const score = scores.series?.[item.id], before = scores.previous?.series?.[item.id];
        const val = Math.round(num(score?.score));
        return {
          label: item.counted ? item.label : `${item.label} (${t("Not in the average")})`,
          score: val, change: Number.isFinite(before) ? val - before : null,
          ...Object.fromEntries(parts(ctx.stats, score).map(p => [p.id, round1(p.value)])),
        };
      }),
      sort: { id: "score", dir: "desc" },
    };
  }
  return model;
}
module.exports = { teamModel, rankingLegendFits, RANKING_ROW_PX, RANKING_LEGEND_LINE_PX, RANKING_LEGEND_ITEM_PX };
