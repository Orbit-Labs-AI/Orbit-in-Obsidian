"use strict";

const w = require("../../../../orbit-core/ui/ui-widgets");
const { STATUSES } = require("../../../core/constants");
const { LINK_WEIGHTS, t } = require("./stats-data");

const n = v => (Number.isFinite(v) ? v : 0), D = i => `var(--orbit-ui-data-${i})`, cm = p => `color-mix(in srgb,var(--text-faint) ${p}%,transparent)`;
const pl = (c, a, b, v = {}) => t(Number(c) === 1 ? a : b, { count: c, ...v });
const SC = { backlog: cm(45), todo: D("muted"), "in-progress": D(4), "in-review": D(1), done: D(3), canceled: cm(25) };
const SN = {
  backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const LAY = "score:2x2 words:2x1 pages:1x1 changes:1x1 outside:2x1 tasks:1x1 reviews:1x1 heatmap:6x2 trend:4x2 network:2x2 folders:2x2 keywords:2x2 hours:2x2 sources:4x2 overview:2x2 breakdown:6x2 daily:6x3".split(" ").map(s => s.split(":"));
const ABOUT = {
  score: "Your writing, what came from outside, reviews, tasks and rhythm, from 0 to 100",
  words: "Words you wrote in Obsidian on this device",
  pages: "Pages whose text you changed",
  changes: "Changes of notes, from you and from outside",
  outside: "Words that agents, other programs and sync tools wrote",
  tasks: "Tasks completed and created",
  reviews: "Pages you approved or asked to change",
  files: "Files other than notes that were added",
  heatmap: "Each day of the past year by its activity score; a day without word counts by its pages changed",
  trend: "A metric day by day",
  network: "Top-level folders that changed on the same days",
  folders: "Where the words went, by source",
  keywords: "The words written on the most pages in the range or on the focused day",
  hours: "Note changes by weekday and hour",
  sources: "Words from you and from outside, day by day",
  overview: "Version, pages, words and changes; tasks by status; pages waiting for review",
  breakdown: "The open formula with this period's numbers",
  daily: "Every day of the range in one table",
};
const WRITTEN = [
  "Me: what you change in Obsidian on this device: notes you type in, files you add, rename or delete, and what Orbit saves after your click, such as a task ticked in Board or a review step.",
  "Outside: every other change: agents and other programs that write files, a sync tool that brings work from your other devices, and what changed while Obsidian was closed.",
  "The source is a best guess from timing. In a note that is open or was opened or changed lately, the words that changed count; in other notes, the difference between its words before and after. A moved paragraph adds nothing, and properties never count.",
];
const KEYWORDS = [
  "A word counts once for each page it was written on in this range, however often and on however many days.",
  "A word that the text of fewer than three pages holds is left out, unless a page's name holds it: it is those pages' own subject matter, not a subject of your work.",
  "Words of any subject, such as 可以 or 问题, are left out.",
];
const MET = [
  ["pages", "Pages", "file-text"], ["created", "New pages"], ["deleted", "Deleted pages"],
  ["words", "My words", "pen-line", "w"], ["removed", "Words I removed", "", "n", "Removed"],
  ["agentPages", "Pages changed from outside"], ["agentWords", "Words from outside", "globe", "w", "Outside words"],
  ["agentRemoved", "Words removed from outside", "", "n"], ["changes", "Note changes", "history"],
  ["files", "Attachments", "paperclip"], ["tasksCreated", "New tasks"], ["tasksDone", "Completed tasks", "list-checks", "", "Tasks done"],
  ["reviewRequests", "Review requests"], ["reviews", "Reviews", "badge-check"], ["activeDays", "Active days"],
];

function ownModel() {
  const fmt = v => w.formatNumber(v), wd = t("words");
  const d1 = (fn, s) => m => t(s, { count: fmt(fn(m)) }), dp = (k, a, b) => m => pl(n(m[k]), a, b, { count: fmt(n(m[k])) });
  const kinds = Object.keys(LINK_WEIGHTS).map(id => ({ id, label: id === "together" ? t("Changed on the same day") : id }));
  const W = [
    ["score", "Activity score", "activity"],
    ["words", "My words", "pen-line", "words", d1(m => n(m.words) - n(m.removed), "Net {count}")],
    ["pages", "Pages edited", "file-text", "pages", d1(m => n(m.created), "{count} created")],
    ["changes", "Note changes", "history", "changes", dp("activeDays", "{count} active day", "{count} active days")],
    ["outside", "Words from outside", "globe", "agentWords", dp("agentPages", "{count} page", "{count} pages")],
    ["tasks", "Tasks done", "list-checks", "tasksDone", d1(m => n(m.tasksCreated), "{count} created")],
    ["reviews", "Reviews", "badge-check", "reviews", dp("reviewRequests", "{count} request", "{count} requests")],
    ["files", "Attachments", "paperclip", "files"],
    ["heatmap", "Activity heatmap", "calendar-days", { metrics: ["score", "words", "pages", "changes"] }],
    ["trend", "Trend", "chart-spline", { metrics: ["score", "words", "agentWords", "pages", "changes", "tasksDone"] }],
    ["network", "Related folders", "waypoints"], ["folders", "Active folders", "folder-open", { fluid: true }],
    ["keywords", "Keywords", "hash"], ["hours", "Active hours", "clock"], ["sources", "Writing sources", "layers"],
    ["overview", "Vault overview", "layout-dashboard"], ["breakdown", "How the score works", "sigma"],
    ["daily", "Daily details", "table-2", { fluid: true, metrics: ["score", "words", "removed", "agentWords", "pages", "created", "changes", "tasksDone", "reviews"] }],
  ];
  return {
    id: "own", version: 1,
    metrics: Object.fromEntries(MET.map(([id, l, ic, f, sh]) => [id, { label: t(l), ...(ic ? { icon: ic } : {}), ...(f === "w"
      ? { unit: wd } : f === "n" ? { good: "none" } : {}), ...(sh ? { short: t(sh) } : {}) }])),
    sources: [["local", "Me", 1, "words", "removed", "pages"], ["outside", "Outside", 2, "agentWords", "agentRemoved", "agentPages"]].map(([id, l, c,
      words, removed, pages]) => ({ id, label: t(l), color: D(c), words, removed, pages })),
    dimensions: Object.fromEntries([["writing", "Writing", 1], ["agent", "Outside", 2], ["reviews", "Reviews", 3], ["tasks", "Tasks", 5], ["rhythm",
      "Rhythm", 7]].map(([id, l, c]) => [id, { label: t(l), color: D(c) }])),
    statuses: STATUSES.map(id => ({ id, label: t(SN[id] || id), color: SC[id] || D("muted") })),
    widgets: W.map(([id, title, icon, ex, detail]) => (typeof ex === "string" ? { id, kind: "figure", metric: ex, title: t(title), icon, describe: t(ABOUT[id]), ...(detail
      ? { detail } : {}) } : { id, title: t(title), icon, describe: t(ABOUT[id]), ...(ex || {}) })),
    layout: LAY.map(([id, size]) => ({ id, size })),
    overview: [["build", "Version"], ["pages", "Pages", fmt], ["words", "Words", fmt], ["changes", "Note changes", fmt]].map(([id, l, f]) => ({ id,
      label: t(l), value: s => s.project?.[id], ...(f ? { format: f } : {}) })),
    overviewNotes: s => [t("Waiting for review: {count}", { count: fmt(n(s.project?.reviews?.waiting)) })],
    texts: {
      writtenRuleTitle: t("How the source is told"), writtenRule: WRITTEN.map(line => t(line)).join("\n"),
      keywordRuleTitle: t("How keywords are counted"), keywordRule: KEYWORDS.map(line => t(line)).join("\n"),
      board: t("Vault statistics"), score: t("Activity score"), heatScore: t("Activity score"), heatPages: t("Pages changed"),
      scoreNote: t("Activity shows how much you put in, not the quality of the work."), root: t("Vault root"), tasks: t("Tasks"), total: t("Whole vault"),
      estimated: t("Estimated from file times"),
      estimatedDays: v => pl(v.count, "{count} day of this range is estimated from file times: {days}.", "{count} days of this range are estimated from file times: {days}.", v),
      counted: v => (v.whole ? (v.words ? t("Word counts begin on {words}.", v) : "") : v.words
        ? t("The score counts the last {count} days, from {day}; word counts begin on {words}.", v) : t("The score counts the last {count} days, from {day}.", v)),
    },
    scopes: () => [], series: () => [],
    graph(stats) {
      const ls = stats?.links || [], wt = new Map();
      for (const l of ls) for (const id of [l.a, l.b]) wt.set(id, n(wt.get(id)) + n(l.weight));
      const kept = [...wt].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 12).map(([id]) => id), sh = new Set(kept);
      return {
        nodes: kept.map((id, i) => ({ id, label: id, value: wt.get(id), color: i < 8 ? D(i + 1) : D("muted") })),
        links: ls.filter(l => sh.has(l.a) && sh.has(l.b)).map(l => ({ source: l.a, target: l.b, value: n(l.weight), parts: kinds.map(k => ({ id: k.id,
          label: k.label, value: n(l.kinds?.[k.id]) })) })),
        kinds,
      };
    },
    pick(id, ctx) { if (id) ctx.openFolder(id); },
  };
}

module.exports = { ownModel };
