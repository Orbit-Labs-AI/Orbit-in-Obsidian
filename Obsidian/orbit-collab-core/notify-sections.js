"use strict";
const { inCategoryOrder } = require("./categories");
const COLLAB_SECTIONS = Object.freeze(["tasks", "decisions", "reviews", "mentions", "discussions", "notices"]);
const TODO_SECTIONS = Object.freeze(inCategoryOrder(["tasks", "decisions", "reviews", "system"]));
const ACTIVITY_SECTIONS = Object.freeze(inCategoryOrder(["mentions", "discussions", "progress", "edits", "notices"]));
const TODO_CATEGORIES = Object.freeze({
  tasks: ["assignment", "deadline", "document-review"],
  decisions: ["vote", "draft", "expired", "decision-tie", "decision-unanswered", "decision-edited", "decision-close"],
  reviews: ["page-review", "page-rereview", "page-revise", "review-request"],
  system: ["sync-conflict", "release-update"],
});
const MENTION_CATEGORIES = Object.freeze(["mention-candidate", "decision-request-candidate", "comment-mention"]);
const DISCUSSION_CATEGORIES = Object.freeze(["comment-mention"]);
const NEWS_CATEGORIES = Object.freeze(["decision-ended"]);
const MENTION_REASONS = Object.freeze(["mention", "mention-all", "decision-request", "comment-mention", "comment-mention-all"]);
const DISCUSSION_REASONS = Object.freeze(["comment-mention", "comment-mention-all"]);
const ACTIVITY_KINDS = Object.freeze({
  mentions: ["mention"],
  discussions: ["comment"],
  progress: ["assignment", "task", "decision"],
  edits: ["edit", "summary"],
  notices: ["message", "agent", "release", "notice"],
});
const SECTION_INFO = Object.freeze({
  tasks: Object.freeze({ label: "Tasks", tone: "blue", board: "tasks", describe: "Tasks assigned to you, their deadlines, and tasks that wait for your acceptance or your document review." }),
  decisions: Object.freeze({ label: "Decisions", tone: "purple", board: "decisions", describe: "Votes to cast, drafts to start, and votes that wait for you to end them or break a tie." }),
  reviews: Object.freeze({ label: "Reviews", tone: "accent", board: "reviews", describe: "Pages that wait for your review or re-review, and your pages with requested changes." }),
  system: Object.freeze({ label: "Conflicts & upgrades", tone: "orange", board: "", describe: "Sync conflicts that only you can resolve, and a new Orbit release to install on this device." }),
  mentions: Object.freeze({ label: "Mentions", tone: "cyan", board: "mentions", describe: "Lines in notes that mention you or @all, and decision requests." }),
  discussions: Object.freeze({ label: "Discussions", tone: "pink", board: "posts", describe: "New comments and replies in discussions that concern you, comments that mention you included." }),
  progress: Object.freeze({ label: "Progress", tone: "blue", board: "", describe: "Work assigned to you, tasks completed, decision results and votes that ended." }),
  edits: Object.freeze({ label: "Edits", tone: "yellow", board: "", describe: "Changes another member made to text you wrote or to pages you are responsible for." }),
  notices: Object.freeze({ label: "Notices", tone: "gray", board: "notices", describe: "Announcements to everyone, messages to you, your agents' reports and Orbit releases." }),
});
const LEGACY_SECTIONS = Object.freeze({ comments: "discussions", updates: "progress" });
const BOARD_PANELS = Object.freeze(Object.fromEntries(Object.entries(SECTION_INFO).filter(([, i]) => i.board).map(([id, i]) => [i.board, id])));
const invert = tbl => { const m = new Map(); for (const [s, l] of Object.entries(tbl)) for (const x of l) m.set(x, s); return m; };
const TODO_BY_CAT = invert(TODO_CATEGORIES), ACT_BY_KIND = invert(ACTIVITY_KINDS);
const MENTION_CAT_SET = new Set(MENTION_CATEGORIES), DISC_CAT_SET = new Set(DISCUSSION_CATEGORIES), NEWS_CAT_SET = new Set(NEWS_CATEGORIES);
const MENTION_REASON_SET = new Set(MENTION_REASONS), DISC_REASON_SET = new Set(DISCUSSION_REASONS);
const KIND_FALLBACK = Object.freeze({ decision: "decisions", page: "reviews", sync: "system", release: "system" });
const legacyCommentMention = row => row?.category === undefined && Boolean(row?.sender && row?.commentId);

function todoSection(row) {
  const cat = row?.category;
  if (MENTION_CAT_SET.has(cat) || NEWS_CAT_SET.has(cat) || legacyCommentMention(row)) return "";
  return TODO_BY_CAT.get(cat) || KIND_FALLBACK[row?.kind] || "tasks";
}
function activitySection(row) {
  const cat = row?.category;
  if (row?.kind === "comment" || DISC_CAT_SET.has(cat) || DISC_REASON_SET.has(row?.reason) || legacyCommentMention(row)) return "discussions";
  if (MENTION_CAT_SET.has(cat) || MENTION_REASON_SET.has(row?.reason)) return "mentions";
  if (NEWS_CAT_SET.has(cat)) return "progress";
  return ACT_BY_KIND.get(row?.kind) || "progress";
}
const legacyPaneOf = id => Object.keys(LEGACY_SECTIONS).find(o => LEGACY_SECTIONS[o] === id) || "";
const topicKey = (kind, id) => `topic:${kind || "task"}:${id}`;
function sectionKeyOf(row) {
  if (row?.kind === "provided") return `request:${row.id}`;
  if (row?.kind === "page") return `page:${row.targetId}`;
  return `${row?.kind}:${row?.targetId || row?.id}`;
}
const namesOf = row => [...new Set([row.path, row.reused ? "" : row.origin].filter(Boolean))];
function activityKeysOf(row) {
  const r = row?.reminder;
  if (r) return [r.commentId ? topicKey(r.kind, r.targetId) : `${r.kind || "task"}:${r.targetId}`];
  if (row?.kind === "comment" && row.topicId) return [topicKey(row.topicKind, row.topicId)];
  if (row?.kind === "mention") return namesOf(row).map(p => `line:${p}:${row.line}`);
  return [`row:${row?.id}`];
}
function mentionKeysOf(record) {
  const keys = [`task:${record?.id}`], s = record?.source;
  if (typeof s?.path === "string" && Number.isSafeInteger(s.line) && s.line >= 0) {
    const end = Number.isSafeInteger(s.endLine) ? Math.min(Math.max(s.endLine, s.line), s.line + 50) : s.line;
    for (let l = s.line; l <= end; l++) keys.push(`line:${s.path}:${l + 1}`);
  }
  return keys;
}

module.exports = {
  COLLAB_SECTIONS, TODO_SECTIONS, ACTIVITY_SECTIONS, TODO_CATEGORIES, MENTION_CATEGORIES, DISCUSSION_CATEGORIES, NEWS_CATEGORIES,
  MENTION_REASONS, DISCUSSION_REASONS, ACTIVITY_KINDS, SECTION_INFO, LEGACY_SECTIONS, BOARD_PANELS,
  todoSection, activitySection, legacyPaneOf, topicKey, sectionKeyOf, namesOf, activityKeysOf, mentionKeysOf,
};
