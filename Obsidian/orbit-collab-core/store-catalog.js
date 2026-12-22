"use strict";
const { PLACES, LEGACY_ROOT, ROOT } = require("./store-layout");
const canonicalRoot = layout => (layout === 2 ? ROOT : LEGACY_ROOT);

const CATALOG_SCHEMA = 1;
const DOCUMENT_STORE = "Identity (document store)";
const PLACE_INFO = Object.freeze({
  readme: ["md", 0, "Identity (ensureStore)", "kept", "Store index page."],
  scope: ["json", 1, "Board (workspace.configure)", "kept", "Watched/excluded folders and rosterSource: {version, rosterSource, watchedFolders, excludedFolders, maxFiles, maxFileBytes}."],
  team: ["json", 0, "Identity (team.set)", "kept", "Team settings: tie-breaker and decision format."],
  members: ["json", 1, "Identity (roster scan)", "rewritten when roster changes", "Login-only roster projection: {schema, source, sourceHash, members}."],
  memberFolders: ["json", 1, "Identity (member folders)", "kept", "Member folder maps and pending ops: <login>.json."],
  tasks: ["md", 0, "Board and agents (task.*)", "kept", "Earlier single-task notes <uuid>.md (orbit_kind: task)."],
  tasksDb: ["jsonl", 1, DOCUMENT_STORE, "append-only per device and month, never rewritten", "What the team set for a page: permission, editors, priority, assignees, linked decision and pinned ID, <YYYY-MM>/<login>--<device>.jsonl. Old Board task copies are read-only."],
  tasksBase: ["base", 0, "Builds before 0.1.0-dev.8", "retired", "Legacy task Bases file retired in 0.1.0-dev.8."],
  decisions: ["md", 0, "Decisions", "kept", "Reference notes of decisions <uuid>.md; definition lives in journal."],
  canvases: ["canvas", 0, "Board (Canvas export)", "kept", "Canvas snapshots <uuid>.canvas."],
  releases: ["json", 1, "Maintainer", "kept", "Release records <tool>-v<version>.json."],
  publications: ["json", 1, "Orbit Projects", "newest per page kept", "Publication records <uuid>.json: {schema, id, at, by, page, repo, path, hash, pr}."],
  notices: [
    "json", 1, "Notify", "until expires + 30d or withdrawn",
    "Notices <uuid>.json in <YYYY-MM>/: {schema, id, at, by, authors, agent?, to, title?, body, paths?, tasks?, decisions?, key?, expires}.",
  ],
  noticeAddresses: ["json", 1, "Notify", "removed with its notice", "Recipient identities <uuid>.json in <YYYY-MM>/: {schema, id, at, by, to}."],
  events: ["json", 1, "Identity journal", "packed after settling", "Immutable journal events <uuid>.json in <YYYY-MM>/: comments, decisions, ballots, members, views."],
  history: [
    "json", 1, "Identity", "packed after 30 days",
    "Append-only history records <uuid>.json in <YYYY-MM>/: {schema, id, observedBy, at, action, actor, before, after, ids?, changes?, note}.",
  ],
  packs: ["json", 1, "Identity (journal packing)", "kept", "Immutable journal packs: <uuid>.json and <uuid>.index.json."],
  historyPacks: ["json", 1, "Identity (history packing)", "kept", "Immutable history packs: <uuid>.json and <uuid>.index.json."],
  purged: ["json", 1, "Identity (purge)", "kept while deletion holds", "Content-free deletion receipts <uuid>.json."],
  flags: ["json", 1, "Identity (archive, tiebreak)", "kept while flag holds", "Content-free record flags <uuid>.json."],
  admin: ["json", 1, "Identity (admin writes)", "kept", "Admin receipts <event-id>.json in <YYYY-MM>/."],
  documents: ["json", 1, "Identity (document lifecycle)", "kept", "Content-free document lifecycle records <id>.json in <YYYY-MM>/."],
  accounts: ["json", 1, "Each device of the account", "entries expire 30-180d", "Account state <login>/<namespace>--<device>.json."],
  devices: ["json", 1, "Identity", "rewritten when build changes", "Device records <login>--<device>.json: login, device, build, decision format, time."],
  anchors: [
    "json", 1, "Comments",
    "removed by the device that wrote it; by another device once the hint predates the anchor revision,"
      + " the resolve or the deletion that device holds, or once a newer hand-chosen hint replaces it;"
      + " and 30 days after it was written for a thread that device does not know or that is packed,"
      + " or when no device record names its device",
    "Anchor hints <topic>--<login>--<device>.json.",
  ],
  index: ["json", 1, "Builds before 0.1.0", "retired (device-local)", "Legacy observed source snapshots <login>.json."],
  conflicts: ["json", 1, "Orbit Sync", "kept until resolved", "Sync conflict records <uuid>.json."],
  reports: ["md", 0, "Agents", "kept", "Agent run reports."],
  diagnostics: ["jsonl", 1, "Identity on each device", "kept 3 months", "Diagnostics <YYYY-MM>/<login>--<device>.jsonl."],
  catalog: ["json", CATALOG_SCHEMA, "Maintainer devices", "rewritten when catalog changes", "This map of the store."],
  explorer: ["jsonl", 1, "Orbit Split View", "one file per device and month", "Split View change history <YYYY-MM>/<device>.jsonl."],
  boards: ["jsonl", 1, "Board on each device", "rewritten by owning device", "Whiteboard positions default/<login>--<device>.jsonl."],
  lifecycle: ["json", 1, "Identity (document lifecycle)", "kept", "Lifecycle ops <uuid>.json and <device>.actions.jsonl in <YYYY-MM>/."],
  staging: ["tmp", 0, "Identity journal", "renamed at once; leftover removed after 1d", "Temporary staging files <kind>-<uuid>.json.tmp."],
});

const UNCH = ["unchanged", "unchanged", "unchanged", "unchanged"];
const LIFECYCLE = Object.freeze({
  readme: ["Identity", "nothing", "generated text, unchanged", "never archived", "unchanged", "written again when missing"],
  scope: ["Board settings", "watched and excluded folder paths", "kept as written", "unchanged", "unchanged", "the default scope applies"],
  team: ["Identity admins", "nothing", "unchanged", "unchanged", "unchanged", "defaults apply"],
  members: ["Identity, derived", "logins", "unchanged", "unchanged", "unchanged", "derived again from the roster"],
  memberFolders: ["Identity", "member and weekly folder paths", "managed folder move updates map", "unchanged", "unchanged", "rewritten at next start"],
  tasks: [
    "Board and agents", "related notes, parent, blocking, related tasks, decisions",
    "task note moves; links follow Path moves", "archived via impact dialog",
    "restored via operation", "never deleted by lifecycle",
  ],
  tasksDb: [
    DOCUMENT_STORE, "pages by path and linked decisions",
    "a move line or Path moves", "follows the move into the archive",
    "follows the move back or a restore line after deletion", "a delete line retires the page record",
  ],
  tasksBase: ["builds before 0.1.0-dev.8", "the tasks folder", "unchanged", "unchanged", "unchanged", "no longer written"],
  decisions: ["Decisions", "its decision", "kept with its decision", "follows its decision", "follows its decision", "trashed and recreated by restore"],
  canvases: ["Board", "tasks and notes as file nodes", "Obsidian updates file nodes", "listed by collection scan", "unchanged", "unchanged"],
  releases: ["a maintainer", "nothing", ...UNCH],
  publications: ["Orbit Projects", "vault page by path, repo path, PR", "follows Path moves when read", "unchanged", "unchanged", "kept; Git keeps history"],
  events: [
    "every plugin via journal", "tasks, decisions, comments, ballots, reactions, documents",
    "records keep paths; readers follow Path moves", "archived by flag or lifecycle fact",
    "flags and facts undone", "purge receipts hide; events stay",
  ],
  history: ["Identity", "item IDs and source snapshots", "append-only", "moved-to-archive observation", "restored source becomes live", "source-deleted observation"],
  packs: ["Identity", "settled journal topics", ...UNCH],
  historyPacks: ["Identity", "settled history records", ...UNCH],
  purged: ["Identity", "comments and decisions", "unchanged", "unchanged", "restore removes receipt", "receipt is the deletion"],
  flags: ["Identity", "one record", "unchanged", "archive writes a flag", "unarchive removes flags", "unchanged"],
  admin: ["Identity", "journal events", ...UNCH],
  documents: ["Identity", "deleted pages and pages holding their ID", "immutable facts", "derived from Git", "derived from Git", "derived from Git"],
  accounts: ["each device of account", "item and row IDs", "rows follow items", "marks expire with namespace", "marks come back", "marks expire after 30-180d"],
  devices: ["Identity", "device and login", "unchanged", "unchanged", "unchanged", "cleaned after 180d silence"],
  anchors: ["Comments", "one comment thread", "follows its page", "removed once thread ends", "kept while archived", "removed by Comments rules"],
  index: ["builds before 0.1.0", "item snapshots", "unchanged", "unchanged", "unchanged", "removed by clean-up"],
  conflicts: ["Orbit Sync", "conflicted note", "kept with old path", "unchanged", "unchanged", "removed by resolving"],
  reports: ["agents", "anything", ...UNCH],
  diagnostics: ["Identity", "paths and counts only", "unchanged", "unchanged", "unchanged", "removed after 3 months"],
  catalog: ["Maintainer devices", "store places", "derived", "derived", "derived", "rewritten when missing"],
  explorer: ["Orbit Split View", "shared section paths", "rename entries record move", "unchanged", "unchanged", "one file per device and month"],
  boards: ["Board", "task IDs", "IDs do not change", "gone task positions dropped on next write", "kept while archived", "as archive"],
  lifecycle: [
    "Identity", "documents, items, attachments",
    "keeps paths of its time; follows Path moves", "archive op is archive mark",
    "restore op undoes prior ops", "delete op is tombstone until Git records it",
  ],
  notices: ["Notify", "documents, tasks, decisions", "kept as written", "stays until expires", "unchanged", "removed 30d after expiry or on Withdraw"],
  noticeAddresses: ["Notify", "notice ID", "unchanged", "unchanged", "unchanged", "removed with its notice"],
  staging: ["Identity journal", "temporary write file", "renamed into place at once", "never archived", "unchanged", "leftover removed after 1d"],
});

const LIFECYCLE_KEYS = Object.freeze(["owner", "references", "rename", "archive", "restore", "delete"]);
const LOCAL_LIFECYCLE = Object.freeze(["this device", "paths and IDs of the vault", "rebuilt from vault, Git or store", "rebuilt", "rebuilt", "rebuilt when missing or damaged"]);
const lifecycleOf = entry => Object.fromEntries(LIFECYCLE_KEYS.map((k, i) => [k, entry[i]]));

const LOCAL = Object.freeze([
  { path: "<config>/plugins/orbit-identity/index/<login>.json", format: "json", schema: 1, holds: "Device history baseline snapshot of an observer." },
  { path: "<config>/plugins/orbit-identity/history-entries.json", format: "json", schema: 1, holds: "Device cache of history record entries; rebuilt when missing." },
  { path: "<config>/plugins/orbit-identity/journal-cache/<name>.json", format: "json", schema: 1, holds: "Device cache of parsed journal files per folder; never shared; rebuilt when missing." },
  { path: "<config>/plugins/orbit-identity/index/sources.cache.json", format: "json", schema: 1, holds: "Device parse cache of watched notes; never shared; rebuilt when damaged." },
  { path: "<config>/plugins/orbit-identity/snapshots/moves-index.<device>.json", format: "json", schema: 1, holds: "Device Git move and lifecycle index; never shared; rebuilt from Git when missing." },
]);

function catalogOf(layout) {
  const places = Object.keys(PLACES).map(key => {
    const [format, schema, writer, retention, holds] = PLACE_INFO[key] || ["json", 0, "", "", ""];
    return { key, path: `${canonicalRoot(layout)}/${PLACES[key][layout - 1]}`, format, schema, writer, retention, shared: true, holds, lifecycle: LIFECYCLE[key] ? lifecycleOf(LIFECYCLE[key]) : null };
  });
  return { schema: CATALOG_SCHEMA, layout, root: canonicalRoot(layout), places, local: LOCAL.map(e => ({ ...e, shared: false, lifecycle: lifecycleOf(LOCAL_LIFECYCLE) })) };
}
const catalogText = layout => `${JSON.stringify(catalogOf(layout), null, 2)}\n`;

module.exports = { catalogOf, catalogText, LIFECYCLE_KEYS };
