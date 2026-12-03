"use strict";
const { PLACES, LEGACY_ROOT, ROOT } = require("./store-layout");
const canonicalRoot = layout => layout === 2 ? ROOT : LEGACY_ROOT;

const CATALOG_SCHEMA = 1;
const PLACE_INFO = Object.freeze({
  readme: ["md", 0, "Identity (ensureStore), when missing", "kept", "The store's index page for people."],
  scope: ["json", 1, "Board settings (workspace.configure)", "kept", "Watched and excluded folders and the optional roster source: {version, rosterSource, watchedFolders, excludedFolders, maxFiles, maxFileBytes}."],
  team: ["json", 0, "Identity setTeam (team.set)", "kept", "Team settings: tie-breaker and decision format."],
  members: ["json", 1, "Identity (roster scan), derived", "rewritten when the roster changes", "Login-only roster projection: {schema, source, sourceHash, members}."],
  memberFolders: ["json", 1, "Identity (member folders), one file per login", "kept", "Member folder ownership maps and pending folder operations: <login>.json."],
  tasks: ["md", 0, "Board and agents (task.*)", "kept", "Earlier single-task notes <uuid>.md (front matter orbit_kind: task)."],
  tasksBase: ["base", 0, "Identity of builds before 0.1.0-dev.8 only", "no longer written from 0.1.0-dev.8 (retired)", "Legacy task Bases file retired in 0.1.0-dev.8 (Orbit Board uses its native view)."],
  decisions: ["md", 0, "Decisions", "kept", "Reference notes of decisions <uuid>.md; the definition lives in the journal."],
  canvases: ["canvas", 0, "Board (Canvas export)", "kept", "Canvas snapshots <uuid>.canvas, one per export."],
  releases: ["json", 1, "a maintainer, by hand, when a release is installed", "kept", "Release records <tool>-v<version>.json that give every member an update to-do."],
  notices: ["json", 1, "Notify on the sender's device (the message board, notify.notice, notify.review), written once", "shown until expires (30 days by default, at most 90); the sender's devices remove a notice 30 days after it expired, and the sender removes it at once with Withdraw", "Notices <uuid>.json in month folders <YYYY-MM>/: {schema, id, at, by, authors, agent?, to, title?, body, paths?, tasks?, decisions?, key?, expires}; the text a member or an agent wrote for the team, never credentials."],
  events: ["json", 1, "every plugin through Identity's journal", "packed after they settle", "Immutable journal events <uuid>.json in month folders <YYYY-MM>/ (layout 2): comments, decisions, ballots, members, views."],
  history: ["json", 1, "Identity (index observations, action records)", "packed by the observing device after 30 days", "Append-only history records <uuid>.json in month folders: {schema, id, observedBy, at, action, actor, before, after, ids?, changes?, note}; changes: \"fields\" means before/after hold only the changed fields (0.1.0)."],
  packs: ["json", 1, "Identity (journal packing)", "kept", "Immutable packs of settled journal topics: <uuid>.json (body) and <uuid>.index.json."],
  historyPacks: ["json", 1, "Identity (history packing)", "kept", "Immutable packs of one device's settled history records: <uuid>.json (body) and <uuid>.index.json."],
  purged: ["json", 1, "Identity (purge), removed by restore", "kept while the deletion holds", "Content-free deletion receipts <uuid>.json."],
  flags: ["json", 1, "Identity (archive, tiebreak)", "kept while the flag holds", "Content-free record flags <uuid>.json."],
  admin: ["json", 1, "Identity, when an admin writes in an owner's name", "kept", "Admin receipts <event-id>.json in month folders."],
  documents: ["json", 1, "Identity (document lifecycle)", "kept", "Content-free document lifecycle records <id>.json in month folders. From 0.1.0-dev.5 only the move of a deleted page whose orbit_document_id lives on in another page; earlier builds also wrote every deletion, restoration and move of an identical file, which every device derives from Git."],
  accounts: ["json", 1, "each device of the account, its own file", "entries expire by namespace (30-180 days)", "Account state <login>/<namespace>--<device>.json: read marks, archive, snoozes, receipts, open tabs."],
  devices: ["json", 1, "Identity, one file per device", "rewritten when the device's build changes", "Device readiness records <login>--<device>.json: login, device, build, decision format, time."],
  anchors: ["json", 1, "Comments, one file per device and topic", "removed by the device that wrote it; by another device once the hint predates the anchor revision, the resolve or the deletion that device holds, or once a newer hand-chosen hint replaces it; and 30 days after it was written for a thread that device does not know or that is packed, or when no device record names its device", "Anchor hints <topic>--<login>--<device>.json: where a comment's passage moved."],
  index: ["json", 1, "Identity of builds before 0.1.0 only", "no longer written from 0.1.0 (the snapshot is device-local)", "Observed source snapshots <login>.json of builds before 0.1.0: {schema, observer, observedAt, scope, items, archived?}."],
  conflicts: ["json", 1, "Orbit Sync (merge), removed by resolving", "kept until resolved", "Sync conflict records <uuid>.json: the other side of a passage both members changed."],
  reports: ["md", 0, "agents", "kept", "Agent run reports."],
  diagnostics: ["jsonl", 1, "Identity on each device, appended (diagnostics.js)", "one file per device and month, appended; the device removes its own files of months that ended more than three months ago", "Diagnostics <YYYY-MM>/<login>--<device>.jsonl: one JSON object per line {v, ts, login, device, plugin, build, version?, level (error|warn|perf|info), event, ms?, data?}; per flush the three slowest perf records of an event, the rest counted in perf.summary; no note text, tokens or e-mail addresses."],
  catalog: ["json", CATALOG_SCHEMA, "Identity on the maintainers' devices, when it differs", "rewritten when the catalog changes", "This map of the store."],
  explorer: ["jsonl", 1, "Orbit Split View on each device, appended", "one file per device and month", "Orbit Split View's change history <YYYY-MM>/<device>.jsonl: one JSON object per line for a change of the shared sections, order or rules."],
  boards: ["jsonl", 1, "Board on each device, its own file", "rewritten by the device that owns it", "Whiteboard positions default/<login>--<device>.jsonl: one JSON Lines file per device; a device rewrites only its own."],
  provenance: ["json", 1, "the device that writes the journal event it describes (Comments; any plugin through the journal's provenance option)", "packed with its event: when the journal packs settled topics into a pack, the records of those events move into the provenance pack of the same ID and the loose files are removed; a record whose event no longer exists is ignored by readers and may be collected", "Provenance records <event-id>.json in month folders: who wrote an event through an agent ({harness, model}) and, for comments, the version and passage the comment was written against (origin) and the extended anchor (range)."],
  provenancePacks: ["json", 1, "Identity (journal packing), one file per journal pack", "kept while the journal pack of the same ID or any of its events is kept", "Provenance packs <pack-id>.json: {schema, pack, records} with the provenance records of the events packed in the journal pack of the same ID."],
  lifecycle: ["json", 1, "Identity (document lifecycle operations), the device that ran the operation", "kept", "Content-free lifecycle operations <uuid>.json in month folders: an archive, delete or restore of documents with the choice for every affected item and attachment, written before the operation changes anything and completed after it (Document references and lifecycle operations)."],
  staging: ["tmp", 0, "Identity's journal, the device that writes", "renamed into its place at once; a leftover of an interrupted write is removed after a day by the journal's packing pass", "Temporary files <kind>-<uuid>.json.tmp of journal writes (events, admin receipts, flags, provenance) before they are renamed into place, so an interrupted write never leaves a partial record where builds read."],
  commentFormat: ["json", 1, "a maintainer, through Orbit Comments' settings or comment.format.set", "kept", "The team's comment format: {schema, format, formatBy, formatAt, changedBy, changedAt}; format 2 writes authors, agent, origin and range in comment records."],
  capabilities: ["json", 1, "Identity, one file per device", "rewritten when the device's build changes", "Device capability records <login>--<device>.json: {schema, login, device, build, commentFormat, at}, the comment format the device's build reads."],
});
const LIFECYCLE = Object.freeze({
  readme: ["Identity", "nothing", "generated text, unchanged", "never archived", "unchanged", "written again when missing"],
  scope: ["Board settings", "watched and excluded folder paths", "kept as written; a renamed folder needs a new scope", "unchanged", "unchanged", "the default scope applies"],
  team: ["Identity's admins", "nothing", "unchanged", "unchanged", "unchanged", "defaults apply"],
  members: ["Identity, derived", "logins", "unchanged", "unchanged", "unchanged", "derived again from the roster"],
  memberFolders: ["Identity, one file per login", "member and weekly folder paths", "a managed folder move updates the map; the pending operation records it", "unchanged", "unchanged", "the map is written again at the next start"],
  tasks: ["Board and agents", "related notes, parent, blocking and related tasks, decisions", "the task note moves; its links follow Path moves when read", "the impact dialog sets orbit_archived when a task note loses its last note", "the operation that archived it removes the flag", "never deleted by the lifecycle"],
  tasksBase: ["builds before 0.1.0-dev.8", "the tasks folder", "unchanged", "unchanged", "unchanged", "no longer written"],
  decisions: ["Decisions", "its decision", "kept with its decision", "follows its decision", "follows its decision", "trashed with a deleted decision and recreated by a restore"],
  canvases: ["Board", "tasks and notes as file nodes", "Obsidian updates file nodes", "a snapshot is an attachment of no note: the collection scan lists it", "unchanged", "unchanged"],
  releases: ["a maintainer", "nothing", "unchanged", "unchanged", "unchanged", "unchanged"],
  events: ["every plugin through the journal", "tasks, decisions, comments, ballots, reactions, documents by path and ID", "records keep their paths; readers follow Path moves and orbit_document_id", "records of archived documents are archived by flag, by derivation or by a lifecycle fact; events are never rewritten", "flags and facts of the operation are undone", "purge receipts hide; events stay"],
  history: ["Identity", "item IDs and source snapshots", "append-only", "a moved-to-archive observation", "a restored source becomes live again", "a source-deleted observation"],
  packs: ["Identity", "settled journal topics", "unchanged", "unchanged", "unchanged", "unchanged"],
  historyPacks: ["Identity", "settled history records", "unchanged", "unchanged", "unchanged", "unchanged"],
  purged: ["Identity", "comments, decisions and what belongs to them", "unchanged", "unchanged", "a restore removes the receipt", "the receipt is the deletion"],
  flags: ["Identity", "one record", "unchanged", "an archive writes a flag", "an unarchive removes the record's flags", "unchanged"],
  admin: ["Identity", "journal events", "unchanged", "unchanged", "unchanged", "unchanged"],
  documents: ["Identity (document lifecycle)", "deleted pages and the page that holds their orbit_document_id", "immutable facts", "derived from Git", "derived from Git", "derived from Git"],
  accounts: ["each device of the account", "item and row IDs", "rows follow their items", "marks of gone items expire with their namespace", "marks come back with their items", "marks expire after 30-180 days"],
  devices: ["Identity, one file per device", "the device and its login", "unchanged", "unchanged", "unchanged", "removed by the maintainers' clean-up after 180 days of silence"],
  anchors: ["Comments, one file per device and topic", "one comment thread", "the thread's anchor follows its page", "removed by Comments' rules once the thread ends", "kept while the thread is archived", "removed by Comments' rules"],
  index: ["builds before 0.1.0", "item snapshots", "unchanged", "unchanged", "unchanged", "removed by the maintainers' clean-up"],
  conflicts: ["Orbit Sync", "the note both members changed", "kept with the old path", "unchanged", "unchanged", "removed by resolving"],
  reports: ["agents", "anything", "unchanged", "unchanged", "unchanged", "unchanged"],
  diagnostics: ["Identity on each device", "paths and counts only", "unchanged", "unchanged", "unchanged", "the device removes months that ended more than three months ago"],
  catalog: ["Identity on the maintainers' devices", "the store's places", "derived", "derived", "derived", "written again when missing"],
  explorer: ["Orbit Split View on each device", "shared section paths", "rename entries record the move", "unchanged", "unchanged", "one file per device and month"],
  boards: ["Board on each device", "task IDs", "IDs do not change", "positions of tasks that no longer exist leave at the device's next write", "kept while the task is archived", "as archive"],
  provenance: ["the device that wrote the journal event", "one journal event by its ID, entity and record", "follows its event, which keeps its IDs", "follows its record: an archived record keeps its provenance", "follows its record", "stays with its hidden event while a deletion receipt holds it; once its record is gone for 30 days a maintainer's collection removes it"],
  provenancePacks: ["Identity (journal packing)", "the events of one journal pack by their IDs", "follows its events", "follows its events", "follows its events", "kept while any of its events is kept; the collection scan never removes a pack by itself"],
  lifecycle: ["Identity, the device that ran the operation", "documents by path and orbit_document_id, items by kind and ID, attachments by path", "an operation keeps the paths of its time; documents are followed through Path moves", "an archive operation records the choices and is the document's archive mark", "a restore operation names the operations it undoes; an operation whose documents are all live again no longer applies", "a delete operation is the document's tombstone until Git records the deletion"],
  notices: ["Notify on the sender's device (the message board, notify.notice, notify.review)", "documents by path, tasks and decisions by ID, as the sender named them", "kept as written: a notice keeps the paths of its time", "unchanged: a notice that names an archived document stays until it expires", "unchanged", "the sender's devices remove a notice 30 days after it expired and Withdraw removes it at once; a deleted document leaves the notice as written"],
  staging: ["Identity's journal, the device that writes", "one journal write (an event, an admin receipt, a flag or a provenance record) under its temporary name", "none: the file is renamed into its place at once", "never archived", "unchanged", "a leftover of an interrupted write is removed after a day by the journal's packing pass"],
  commentFormat: ["a maintainer, through Orbit Comments' settings or comment.format.set", "nothing", "unchanged", "never archived", "unchanged", "kept; without it the team writes comment format 1"],
  capabilities: ["Identity, one file per device", "the device and its login", "unchanged", "unchanged", "unchanged", "rewritten when the device's build changes; the readiness view reads it only beside its device record"],
});
const LIFECYCLE_KEYS = Object.freeze(["owner", "references", "rename", "archive", "restore", "delete"]);
const LOCAL_LIFECYCLE = Object.freeze(["this device", "paths and IDs of the vault", "rebuilt from the vault, Git or the store", "rebuilt", "rebuilt", "rebuilt when missing or damaged"]);
const lifecycleOf = entry => Object.fromEntries(LIFECYCLE_KEYS.map((key, index) => [key, entry[index]]));
const LOCAL = Object.freeze([
  { path: "<config>/plugins/orbit-identity/index/<login>.json", format: "json", schema: 1, holds: "This device's index snapshot (history baseline) of an observer, from 0.1.0: {schema, observer, observedAt, items}." },
  { path: "<config>/plugins/orbit-identity/history-entries.json", format: "json", schema: 1, holds: "This device's cache of history record entries, from 0.1.0: {schema, entries: {<file>: [id, at, action, items, taskId, observedBy]}}; rebuilt from the files when missing." },
  { path: "<config>/plugins/orbit-identity/journal-cache/<name>.json", format: "json", schema: 1, holds: "This device's cache of parsed journal files, from 0.1.0-dev.5, one file per store folder (a month of events is <YYYY-MM>.json; also purged, flags, packs, admin-<YYYY-MM>): {schema, folder, entries: {<file>: [size, mtime, value]}}; holds what the journal's files hold (comment text included), never shared; rebuilt from the files when missing." },
  { path: "<config>/plugins/orbit-identity/index/sources.cache.json", format: "json", schema: 1, holds: "This device's parse cache of the notes in the watched folders, from 0.1.0-dev.12: {schema, identity, context, entries: [[path, \"size:mtime:ctime\", sha256, records, document, namesPeople]]}; a start publishes it before the first scan and reads again only the notes whose size or times changed; holds the notes' task blocks and properties, never shared; ignored and rewritten when it is damaged or another build or store layout wrote it." },
  { path: "<config>/plugins/orbit-identity/snapshots/moves-index.<device>.json", format: "json", schema: 1, holds: "This device's index of document moves and lifecycle facts read from Git, from 0.1.0-dev.12: {v, version, account, device, at, sig, model: {head, paths, commits, moves, readers: {lifecycle: {events, last, blobs}}}}, the head it was read up to, the moves, the lifecycle events and the orbit_document_id of deleted pages' blobs; a start reads only the commits after that head; holds paths, logins, commit e-mail addresses, SHAs and times, never shared; rebuilt from Git when missing, damaged or when the history was rewritten." },
]);

function catalogOf(layout) {
  const places = Object.keys(PLACES).map(key => {
    const [format, schema, writer, retention, holds] = PLACE_INFO[key] || ["json", 0, "", "", ""];
    return { key, path: `${canonicalRoot(layout)}/${PLACES[key][layout - 1]}`, format, schema, writer, retention, shared: true, holds, lifecycle: LIFECYCLE[key] ? lifecycleOf(LIFECYCLE[key]) : null };
  });
  return { schema: CATALOG_SCHEMA, layout, root: canonicalRoot(layout), places, local: LOCAL.map(entry => ({ ...entry, shared: false, lifecycle: lifecycleOf(LOCAL_LIFECYCLE) })) };
}
const catalogText = layout => `${JSON.stringify(catalogOf(layout), null, 2)}\n`;

module.exports = { catalogOf, catalogText, LIFECYCLE_KEYS };
