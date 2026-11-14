"use strict";
// Orbit Notify: Orbit Personal's model of the statistics dashboard, the second view of My activity. It names the result's
// metrics (stats-data.js), the change log's two sources as the activity view calls them (Me and Outside), the score's
// five parts, the tiles with their texts, sizes and default layout, the vault overview, and the graph of top-level
// folders that changed on the same days. The vault is one whole: the model lists no scopes and no series, so every tile
// shows the vault's totals. stats-view.js and stats-widgets.js draw what it lists (stats-view.js describes the model's
// fields); they are the same files as in Orbit Collab.
const w = require("../../../../orbit-core/ui/ui-widgets");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { STATUSES } = require("../../../core/constants");
const { LINK_WEIGHTS } = require("./stats-data");

// The default board's version: a layout saved under another version gives way to the default.
const VERSION = 1;
// The graph keeps the folders with the most links, each in a colour of the kit's categorical order; past the eighth
// they share the muted ink.
const GRAPH_NODES = 12, GRAPH_COLORS = 8;
const num = value => (Number.isFinite(value) ? value : 0);
// A count in words: the singular key for one (English needs it; Chinese says both the same way).
const plural = (count, one, many, values = {}) => t(Number(count) === 1 ? one : many, { count, ...values });
const STATUS_COLORS = { backlog: "color-mix(in srgb, var(--text-faint) 45%, transparent)", todo: "var(--orbit-ui-data-muted)", "in-progress": "var(--orbit-ui-data-4)",
  "in-review": "var(--orbit-ui-data-1)", done: "var(--orbit-ui-data-3)", canceled: "color-mix(in srgb, var(--text-faint) 25%, transparent)" };
const STATUS_NAMES = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };

function ownModel() {
  const fmt = value => w.formatNumber(value);
  const metric = (label, extra = {}) => ({ label, ...extra });
  const words = t("words");
  const kinds = Object.keys(LINK_WEIGHTS).map(id => ({ id, label: id === "together" ? t("Changed on the same day") : id }));

  const model = {
    id: "own", version: VERSION,
    metrics: {
      pages: metric(t("Pages"), { icon: "file-text" }), created: metric(t("New pages")), deleted: metric(t("Deleted pages")),
      words: metric(t("My words"), { unit: words, icon: "pen-line" }), removed: metric(t("Words I removed"), { short: t("Removed"), good: "none" }),
      agentPages: metric(t("Pages changed from outside")), agentWords: metric(t("Words from outside"), { short: t("Outside words"), unit: words, icon: "globe" }),
      agentRemoved: metric(t("Words removed from outside"), { good: "none" }),
      changes: metric(t("Note changes"), { icon: "history" }), files: metric(t("Attachments"), { icon: "paperclip" }),
      tasksCreated: metric(t("New tasks")), tasksDone: metric(t("Completed tasks"), { short: t("Tasks done"), icon: "list-checks" }),
      reviewRequests: metric(t("Review requests")), reviews: metric(t("Reviews"), { icon: "badge-check" }), activeDays: metric(t("Active days")),
    },
    // The change log's two sources, in the colours every tile uses for them.
    sources: [
      { id: "local", label: t("Me"), color: "var(--orbit-ui-data-1)", words: "words", removed: "removed", pages: "pages" },
      { id: "outside", label: t("Outside"), color: "var(--orbit-ui-data-2)", words: "agentWords", removed: "agentRemoved", pages: "agentPages" },
    ],
    // The score table's parts (stats-data.js SCORE); the outside part keeps the table's id "agent".
    dimensions: {
      writing: { label: t("Writing"), color: "var(--orbit-ui-data-1)" }, agent: { label: t("Outside"), color: "var(--orbit-ui-data-2)" },
      reviews: { label: t("Reviews"), color: "var(--orbit-ui-data-3)" }, tasks: { label: t("Tasks"), color: "var(--orbit-ui-data-5)" },
      rhythm: { label: t("Rhythm"), color: "var(--orbit-ui-data-7)" },
    },
    statuses: STATUSES.map(id => ({ id, label: t(STATUS_NAMES[id] || id), color: STATUS_COLORS[id] || "var(--orbit-ui-data-muted)" })),
    widgets: [
      { id: "score", title: t("Activity score"), icon: "activity", describe: t("Your writing, what came from outside, reviews, tasks and rhythm, from 0 to 100") },
      { id: "words", kind: "figure", metric: "words", title: t("My words"), icon: "pen-line", describe: t("Words you wrote in Obsidian on this device"),
        detail: m => t("Net {count}", { count: fmt(num(m.words) - num(m.removed)) }) },
      { id: "pages", kind: "figure", metric: "pages", title: t("Pages edited"), icon: "file-text", describe: t("Pages whose text you changed"),
        detail: m => t("{count} created", { count: fmt(num(m.created)) }) },
      { id: "changes", kind: "figure", metric: "changes", title: t("Note changes"), icon: "history", describe: t("Changes of notes, from you and from outside"),
        detail: m => plural(num(m.activeDays), "{count} active day", "{count} active days", { count: fmt(num(m.activeDays)) }) },
      { id: "outside", kind: "figure", metric: "agentWords", title: t("Words from outside"), icon: "globe", describe: t("Words that agents, other programs and sync tools wrote"),
        detail: m => plural(num(m.agentPages), "{count} page", "{count} pages", { count: fmt(num(m.agentPages)) }) },
      { id: "tasks", kind: "figure", metric: "tasksDone", title: t("Tasks done"), icon: "list-checks", describe: t("Tasks completed and created"),
        detail: m => t("{count} created", { count: fmt(num(m.tasksCreated)) }) },
      { id: "reviews", kind: "figure", metric: "reviews", title: t("Reviews"), icon: "badge-check", describe: t("Pages you approved or asked to change"),
        detail: m => plural(num(m.reviewRequests), "{count} request", "{count} requests", { count: fmt(num(m.reviewRequests)) }) },
      { id: "files", kind: "figure", metric: "files", title: t("Attachments"), icon: "paperclip", describe: t("Files other than notes that were added") },
      { id: "heatmap", title: t("Activity heatmap"), icon: "calendar-days", metrics: ["score", "words", "pages", "changes"],
        describe: t("Each day of the past year by its activity score; a day without word counts by its pages changed") },
      { id: "trend", title: t("Trend"), icon: "chart-spline", metrics: ["score", "words", "agentWords", "pages", "changes", "tasksDone"], describe: t("A metric day by day") },
      { id: "network", title: t("Related folders"), icon: "waypoints", describe: t("Top-level folders that changed on the same days") },
      { id: "folders", title: t("Active folders"), icon: "folder-open", fluid: true, describe: t("Where the words went, by source") },
      { id: "keywords", title: t("Keywords"), icon: "hash", describe: t("The words written on the most pages in the range or on the focused day") },
      { id: "hours", title: t("Active hours"), icon: "clock", describe: t("Note changes by weekday and hour") },
      { id: "sources", title: t("Writing sources"), icon: "layers", describe: t("Words from you and from outside, day by day") },
      { id: "overview", title: t("Vault overview"), icon: "layout-dashboard", describe: t("Version, pages, words and changes; tasks by status; pages waiting for review") },
      { id: "breakdown", title: t("How the score works"), icon: "sigma", describe: t("The open formula with this period's numbers") },
      { id: "daily", title: t("Daily details"), icon: "table-2", fluid: true, metrics: ["score", "words", "removed", "agentWords", "pages", "created", "changes", "tasksDone", "reviews"],
        describe: t("Every day of the range in one table") },
    ],
    // Six columns: the score beside the figures (two of them wide), then the year, and the charts in rows that fill.
    layout: [
      { id: "score", size: "2x2" }, { id: "words", size: "2x1" }, { id: "pages", size: "1x1" }, { id: "changes", size: "1x1" },
      { id: "outside", size: "2x1" }, { id: "tasks", size: "1x1" }, { id: "reviews", size: "1x1" },
      { id: "heatmap", size: "6x2" }, { id: "trend", size: "4x2" }, { id: "network", size: "2x2" },
      { id: "folders", size: "2x2" }, { id: "keywords", size: "2x2" }, { id: "hours", size: "2x2" },
      { id: "sources", size: "4x2" }, { id: "overview", size: "2x2" }, { id: "breakdown", size: "6x2" }, { id: "daily", size: "6x3" },
    ],
    overview: [
      { id: "build", label: t("Version"), value: stats => stats.project?.build },
      { id: "pages", label: t("Pages"), value: stats => stats.project?.pages, format: fmt },
      { id: "words", label: t("Words"), value: stats => stats.project?.words, format: fmt },
      { id: "changes", label: t("Note changes"), value: stats => stats.project?.changes, format: fmt },
    ],
    overviewNotes: stats => [t("Waiting for review: {count}", { count: fmt(num(stats.project?.reviews?.waiting)) })],
    texts: {
      board: t("Vault statistics"), score: t("Activity score"), heatScore: t("Activity score"), heatPages: t("Pages changed"),
      scoreNote: t("Activity shows how much you put in, not the quality of the work."), root: t("Vault root"), tasks: t("Tasks"), total: t("Whole vault"),
      estimated: t("Estimated from file times"),
      estimatedDays: values => plural(values.count, "{count} day of this range is estimated from file times: {days}.", "{count} days of this range are estimated from file times: {days}.", values),
      // The days the score reads, and from which day word counts exist when that comes later (in the first week after the
      // statistics' first run): values { day, count, words, whole } from the board (stats-view.js).
      counted: values => (values.whole ? (values.words ? t("Word counts begin on {words}.", values) : "")
        : values.words ? t("The score counts the last {count} days, from {day}; word counts begin on {words}.", values)
          : t("The score counts the last {count} days, from {day}.", values)),
      writtenRuleTitle: t("How the source is told"),
      writtenRule: [
        t("Me: what you change in Obsidian on this device: notes you type in, files you add, rename or delete, and what Orbit saves after your click, such as a task ticked in Board or a review step."),
        t("Outside: every other change: agents and other programs that write files, a sync tool that brings work from your other devices, and what changed while Obsidian was closed."),
        t("The source is a best guess from timing. In a note that is open or was opened or changed lately, a changed line counts the words that changed in it; in other notes, the whole line. A moved paragraph adds nothing, and properties never count."),
      ].join("\n"),
      // The keywords tile's ⓘ: keywords count pages, not occurrences (stats-data.js, change-stats.js).
      keywordRuleTitle: t("How keywords are counted"),
      keywordRule: [
        t("A word counts by the pages it was written on: once for a page and day, however often the page repeats it. The number of a word is this count of pages."),
        t("A word that the text of fewer than three pages holds is left out, unless a page's name holds it: it is those pages' own subject matter, not a subject of your work."),
        t("Words of any subject, such as 可以 or 问题, are left out."),
      ].join("\n"),
    },
    // One whole vault: nothing to narrow to and no lines per series.
    scopes() { return []; },
    series() { return []; },
    // The top-level folders with links (the result's links of kind "together": the days on which both changed), sized by
    // their links' weight; a folder opens in the file explorer.
    graph(stats) {
      const links = Array.isArray(stats?.links) ? stats.links : [], weight = new Map();
      for (const link of links) for (const id of [link.a, link.b]) weight.set(id, num(weight.get(id)) + num(link.weight));
      const kept = [...weight].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, GRAPH_NODES).map(([id]) => id), shown = new Set(kept);
      const nodes = kept.map((id, index) => ({ id, label: id, value: weight.get(id), color: index < GRAPH_COLORS ? `var(--orbit-ui-data-${index + 1})` : "var(--orbit-ui-data-muted)" }));
      const edges = links.filter(link => shown.has(link.a) && shown.has(link.b))
        .map(link => ({ source: link.a, target: link.b, value: num(link.weight), parts: kinds.map(kind => ({ id: kind.id, label: kind.label, value: num(link.kinds?.[kind.id]) })) }));
      return { nodes, links: edges, kinds };
    },
    pick(id, ctx) { if (id) ctx.openFolder(id); },
  };
  return model;
}

module.exports = { ownModel };
