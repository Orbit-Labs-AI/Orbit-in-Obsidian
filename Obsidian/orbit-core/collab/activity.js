"use strict";

// Activity rows for Orbit Notify (Orbit-Tools/docs/orbit-notifications-design.md, sections 3 and 4): the net change from
// base to head made by other members, classified for one reader. Rows hold kinds, logins, paths, lines, IDs and times, never text.
const { validLogin } = require("../runtime/login");
const { validateFields, adminReceiptEnvelope, LEGACY_ROOT, RECHECK_FIELDS } = require("./core-constants");
const { storePath, recordPath, recordAt, inStore, ROOT, PLACES, canonicalPath, spelledLike } = require("./store-layout");
const { digest, safePath, protectedPath, within, mentionSpans, resolveAssignments, splitFrontmatter } = require("./markdown");
const { documentAuthors, documentOwner } = require("./document-metadata");
const { resolveAnchor, commentTopic, normalized } = require("./comment-anchor");
const { isPersonalTaskPath, parsePersonalTasks, MEMBER_FILE } = require("./personal-tasks");
const { OPTIONS: REVIEW_OPTIONS } = require("./review-state");
// Content keys (short digests, never text) let navigation and excerpts find a row's lines again after later edits.
const { contentKeys } = require("./reveal");
const { parseTrailers, HOLD_MS, STALE_MS, GROUP_GAP_MS } = require("./editing");
// The line diff (Myers) lives in diff.js, shared with Notify's excerpts and the diff view of document changes.
const { diffKeys } = require("../ui/diff");
const { lineStarts, lineAt } = require("./excerpt");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Journal event files in either store layout: events/<id>.json (layout 1) or log/events/<YYYY-MM>/<id>.json (layout 2).
// Paths come from Git as committed, so a layout 2 root may be spelled collaboration/ or Collaboration/ (0.1.0): the root
// is compared without regard to case, and paths built here take the spelling of the path they belong to.
const LAYOUT2_EVENTS = () => canonicalPath(`${ROOT}/${PLACES.events[1]}`);
const EVENT = { test: path => typeof path === "string" && (new RegExp(`^${storePath(1, "events")}/[0-9a-f-]{36}\\.json$`).test(path)
  || new RegExp(`^${LAYOUT2_EVENTS()}/\\d{4}-(?:0[1-9]|1[0-2])/[0-9a-f-]{36}\\.json$`).test(canonicalPath(path))) };
const layout2Event = path => canonicalPath(path).startsWith(`${LAYOUT2_EVENTS()}/`);
// Where an event's file belongs in the layout of `path`.
const eventHome = (path, event) => layout2Event(path) ? spelledLike(path, recordPath(2, "events", event.id, event.at)) : `${storePath(1, "events")}/${event.id}.json`;
// Where the admin receipt of an event at `path` lives, in the same layout (core.js: the admin behind an event written in
// the record owner's name).
const receiptHome = (path, event) => layout2Event(path) ? spelledLike(path, recordPath(2, "admin", event.id, event.at)) : `${storePath(1, "admin")}/${event.id}.json`;
const BOARD = MEMBER_FILE("个人看板\\.md");
const MANAGED = new Set(["personal-tasks", "personal-board"]);
// The scanner's decision tags (markdown.js); a tag inside inline code never marks a request.
const DECISION_TAG = /(?:^|\s)#(?:decision|decision-needed|决策|待决策)(?![\w/-])/;
// Orbit markers: ^orbit-… block anchors and the orbit-id, orbit-container-id and orbit-status comments.
const MARKERS = /(?:^|\s)\^orbit-[A-Za-z0-9-]+(?=\s*$)|<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g;
const FRONTMATTER = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const REGULAR = /^100(?:644|755)$/;
const MAX_EVENT = 65536, CHUNK = 100, SIMILAR = 0.8;
// An agent-assisted commit carries an `Assisted-by: <agent>:<model>` trailer (TeamHub requires it on every commit an agent
// helped write; Orbit Sync's own commits never carry one). Rows whose sender made such a commit say so (`agent: true`).
const ASSISTED = /^Assisted-by:[ \t]*\S/mi;
const has = (object, key) => object != null && Object.prototype.hasOwnProperty.call(object, key);
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const byTime = (a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id));
// Key-order-independent JSON, to tell a changed field value from a repeated one.
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(",")}]` : plain(value) ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}` : JSON.stringify(value);
// The review decision of an agent page, recognized by its shape (as in reminders.js): its page review is its notice.
const REVIEW_OPTION_IDS = REVIEW_OPTIONS.map(option => option.id).join(",");
const reviewDecision = values => String(values?.title || "").startsWith("审阅：") && (values?.options || []).map(option => option.id).join(",") === REVIEW_OPTION_IDS;
const limit = (value, fallback) => Number.isSafeInteger(value) && value >= 0 ? value : fallback;
const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, index) => from + index);
// Missing Git, a disposed reader or a refused spawn fail the whole batch, so Notify keeps its cursor.
const fatal = error => ["ENOENT", "EACCES", "ORBIT_GIT_DISPOSED"].includes(error?.code);
// A line's text as mention row IDs key it: Orbit markers out, white space collapsed (not reveal.js's hashed lineKey).
const mentionText = line => line.replace(MARKERS, " ").replace(/\s+/g, " ").trim();
const squash = keys => keys.join("").replace(/\s+/g, "");
// Link destinations: what Obsidian rewrites in other notes (and in a moved note) when a page moves or is renamed. A wikilink
// keeps only its alias, a Markdown link its text and title, so a changed target, relative depth or %20 encoding is no edit.
const LINKS = /(!?\[\[)[^\]|\n]*(\|[^\]\n]*)?\]\]|\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(\s+"[^"\n]*")?\)/g;
const linkless = key => key.replace(LINKS, (match, open, alias, title) => (open ? `${open}${alias || ""}]]` : `](${title || ""})`));
const stripCode = line => line.replace(/(`+)[\s\S]*?\1/g, " ");
function rowId(actor, ...parts) { return digest(JSON.stringify([actor, ...parts])); }
function iso(value) {
  try { return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value; } catch { return false; }
}
function entityId(kind, id) {
  if (kind === "member") return validLogin(id);
  if (kind === "ballot" || kind === "reaction") return typeof id === "string" && UUID.test(id.slice(0, 36)) && id.slice(36, 38) === "--" && validLogin(id.slice(38));
  return typeof id === "string" && UUID.test(id);
}
// The journal's envelope rules (core.js), applied to an event read from Git before Identity has loaded it. A marked admin
// event (written by 0.0.9 only) carries `admin: true`, never on a creation and only for comments, decisions and tasks.
function parseEvent(path, blob) {
  try {
    if (typeof blob?.text !== "string" || Buffer.byteLength(blob.text, "utf8") > MAX_EVENT) return null;
    const event = JSON.parse(blob.text), marked = plain(event) && has(event, "admin");
    if (!plain(event) || Object.keys(event).sort().join(",") !== (marked ? "actor,admin,at,entity,entityId,id,parents,patch,schema" : "actor,at,entity,entityId,id,parents,patch,schema")
      || (marked && (event.admin !== true || !["comment", "decision", "task"].includes(event.entity))) || event.schema !== 1 || !UUID.test(event.id)
      || path !== eventHome(path, event) || !validLogin(event.actor) || !iso(event.at) || !entityId(event.entity, event.entityId) || !plain(event.patch)
      || !Array.isArray(event.parents) || event.parents.length > 1000 || new Set(event.parents).size !== event.parents.length
      || event.parents.some(id => typeof id !== "string" || !UUID.test(id) || id === event.id)) return null;
    const creation = !event.parents.length;
    if (!Object.keys(event.patch).length || (creation ? marked || event.patch.owner !== event.actor : has(event.patch, "owner"))) return null;
    validateFields(event.entity, event.patch, creation);
    return event;
  } catch { return null; }
}
function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map(); let hits = 0;
  for (let i = 0; i < a.length - 1; i++) { const gram = a.slice(i, i + 2); grams.set(gram, (grams.get(gram) || 0) + 1); }
  for (let i = 0; i < b.length - 1; i++) { const gram = b.slice(i, i + 2), left = grams.get(gram); if (left) { hits++; grams.set(gram, left - 1); } }
  return (2 * hits) / (a.length + b.length - 2);
}
// Sending a page's mentions again: raising its `orbit_notify_round` announces every mention in it once more, once per
// round. The page's owner and contributors, the team's maintainers and the logins the page lists in
// `orbit_notify_senders` may do it (`all` lets every member); otherwise each mention is announced once.
const notifyRound = properties => { const value = Number(properties?.orbit_notify_round); return Number.isSafeInteger(value) && value > 0 ? value : 0; };
function notifySenders(properties) {
  const value = properties?.orbit_notify_senders, list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return list.filter(item => typeof item === "string").map(item => item.trim().replace(/^@/, "").toLowerCase()).filter(Boolean);
}
function mayResend(login, properties = {}, maintainers = []) {
  if (!validLogin(login)) return false;
  const senders = notifySenders(properties), team = (Array.isArray(maintainers) ? maintainers : []).map(item => String(item).toLowerCase());
  return team.includes(login) || documentOwner(properties) === login || documentAuthors(properties).includes(login) || senders.includes("all") || senders.includes(login);
}
// The file line (1-based) of `orbit_notify_round` in a page's front matter, or 0.
const roundLine = prefix => { const index = String(prefix || "").split("\n").findIndex(text => /^\s*(?:"orbit_notify_round"|'orbit_notify_round'|orbit_notify_round)\s*:/.test(text)); return index < 0 ? 0 : index + 1; };
async function planBatch({ git, cursor }) {
  const head = await git.head();
  if (!head) return { action: "none", head: null };
  if (typeof cursor !== "string" || !cursor) return { action: "baseline", head };
  if (cursor === head) return { action: "none", head };
  if (!SHA.test(cursor) || !await git.exists(cursor)) return { action: "rewritten", head, cursor };
  if (await git.isAncestor(head, cursor)) return { action: "none", head };
  const base = await git.mergeBase(cursor, head);
  return base ? { action: "analyze", base, head } : { action: "rewritten", head, cursor };
}

// scope (optional) narrows a batch: { events: false } skips journal event files, { pages: false } skips pages and member
// task documents, and a change scope { paths, sender, key, at } analyzes one editing change of one note (groupChanges):
// only the diff of those paths, only rows whose sender is the change's author ("<login>" or "email:<address>"), row IDs
// keyed by the change instead of the batch head, and the change's last commit time as the rows' time. commits (optional)
// are the batch's commits as git.log returns them, so a caller that already read them saves a Git call.
async function analyzeBatch({ git, actor, members = [], base, head, allowed, parseYaml, journal, locate = null, limits = { maxPaths: 2000, bulkFiles: 20 }, scope = null, commits: given = null, maintainers = [] }) {
  if (!validLogin(actor) || !SHA.test(base || "") || !SHA.test(head || "")) throw new Error("Activity needs a reader login and base and head commits.");
  if (typeof allowed !== "function" || typeof parseYaml !== "function") throw new Error("Activity needs Identity's scope predicate and parseYaml.");
  const maxPaths = limit(limits?.maxPaths, 2000), bulkFiles = limit(limits?.bulkFiles, 20), budget = Number.isFinite(limits?.budget) && limits.budget > 0 ? limits.budget : Infinity;
  const started = Date.now(), roster = Array.isArray(members) ? members : [];
  const only = scope && typeof scope.key === "string" && scope.key ? scope : null, wantEvents = scope?.events !== false && !only, wantPages = scope?.pages !== false;
  // With details, so each commit's message tells whether an agent helped write it.
  // A batch of journal events only (pages: false) diffs only the event folders of both layouts and both root spellings,
  // never the whole tree (0.1.0).
  const eventRoots = () => [...new Set([storePath(1, "events"), LAYOUT2_EVENTS(), spelledLike("Collaboration/x", LAYOUT2_EVENTS())])];
  const commits = Array.isArray(given) ? given : await git.log(base, head, { details: true });
  const changes = only ? await git.diff(base, head, only.paths) : await git.diff(base, head, !wantPages && wantEvents ? eventRoots() : []);
  // In a change scope only the change's author sends rows: another member's lines in the same span belong to their own change.
  const authorKey = author => (author?.login ? author.login : `email:${String(author?.email || "").toLowerCase()}`);
  const fromChange = author => !only || !only.sender || authorKey(author) === only.sender;
  const rows = new Map(), notices = new Map(), touched = new Map();
  for (const commit of commits) for (const entry of commit.paths || []) for (const path of new Set([entry.path, entry.oldPath].filter(Boolean))) {
    if (!touched.has(path)) touched.set(path, []);
    touched.get(path).push({ login: commit.login || null, email: String(commit.email || "").toLowerCase(), at: commit.at || 0, deleted: entry.status === "D",
      assisted: ASSISTED.test(String(commit.message || "")) });
  }
  // Whether the author's commits among `who` (one path's touchers) include an agent-assisted one.
  const assistedBy = (who, author) => {
    const login = author?.login || null, email = String(author?.email || "").toLowerCase();
    return (who || []).some(entry => entry.assisted && (login ? entry.login === login : Boolean(email) && entry.email === email));
  };
  const headAt = commits.reduce((latest, commit) => Math.max(latest, commit.at || 0), 0) || Date.now();
  // Renames count for both names; the list is ordered by commit time, oldest first.
  const touchers = change => [...new Set([change.path, change.oldPath].filter(Boolean))].flatMap(path => touched.get(path) || []).sort((a, b) => a.at - b.at);
  const latestAt = (who, author = null) => {
    const email = String(author?.email || "").toLowerCase();
    const own = author ? who.filter(entry => author.login ? entry.login === author.login : entry.email === email) : who;
    return (own.length ? own : who).reduce((latest, entry) => Math.max(latest, entry.at), 0) || headAt;
  };
  const notice = (reason, path, key) => {
    const id = rowId(actor, "notice", reason, path || "", key || "");
    if (!notices.has(id)) notices.set(id, { id, kind: "notice", reason, ...(path ? { path } : {}), at: latestAt(touched.get(path) || []) });
  };
  // The observing reader is never the sender of a row.
  const add = row => { if (row.sender !== actor && !rows.has(row.id)) rows.set(row.id, row); };
  const permitted = path => { try { return allowed(path) === true; } catch { return false; } };
  const visible = path => typeof path === "string" && safePath(path) && !protectedPath(path) && !inStore(path) && permitted(path);
  const managed = path => isPersonalTaskPath(path) || BOARD.test(path);

  // Git pairs a rename only above its similarity threshold. An edited move into or out of a place the reader cannot see
  // (Archive, private, out of scope) shows as a delete and an add; match those by name so the move produces nothing.
  const leaf = path => path.split("/").at(-1);
  const unseen = { A: new Map(), D: new Map() };
  for (const change of changes) if (unseen[change.status] && !visible(change.path)) {
    const names = unseen[change.status]; if (!names.has(leaf(change.path))) names.set(leaf(change.path), []); names.get(leaf(change.path)).push(change.path);
  }
  const movedUnseen = change => change.status in unseen && Boolean(unseen[change.status === "D" ? "A" : "D"].get(leaf(change.path))?.length);
  // Path checks run before any read; paths only the reader's commits touched (or only merges) are skipped unread.
  const eventFiles = [], pages = [], taskFiles = [];
  for (const change of changes) {
    const who = touchers(change);
    if (who.every(entry => entry.login === actor)) continue;
    if (change.status === "A" && EVENT.test(change.path) && REGULAR.test(change.newMode || "100644")) { if (wantEvents) eventFiles.push({ change, who }); continue; }
    if (!wantPages) continue;
    // Member task documents are read for their task blocks only (assigned-task rows), never for mentions or edits.
    if ([change.path, change.oldPath].some(path => path && isPersonalTaskPath(path))) {
      if (visible(change.path) && !movedUnseen(change) && (change.status !== "R" || visible(change.oldPath))) taskFiles.push({ change, who });
      continue;
    }
    if (!visible(change.path) || managed(change.path) || movedUnseen(change)) continue;
    // A move out of a skipped place is never read; a move into one already failed the check above.
    if (change.status === "R" && (!visible(change.oldPath) || managed(change.oldPath))) continue;
    pages.push({ change, who });
  }
  let chain;
  // A batch that spans one commit cannot be split, so it is analyzed whatever its size.
  const split = async () => {
    if (chain === undefined) chain = typeof git.ancestry === "function" ? await git.ancestry(base, head) : [...new Set([...commits.map(commit => commit.sha), head])];
    return chain.length > 1 ? { rows: [], notices: [], tooLarge: { commits: [...chain] } } : null;
  };
  const overBudget = () => Date.now() - started > budget;
  if (eventFiles.length + pages.length + taskFiles.length > maxPaths) { const parts = await split(); if (parts) return parts; }

  // Journal lookups: the event content comes from Git; the journal (one poll behind at most) supplies older records.
  const batch = new Map();
  // Event ID → the admin who wrote it in the record owner's name (admin receipts, below).
  const authors = new Map();
  // Event ID → the commits that added its file, so a row can say that an agent helped write it.
  const eventWho = new Map();
  const recordOf = (kind, id) => { try { return journal?.get?.(kind, id) || null; } catch { return null; } };
  // Deleting hides a comment thread or decision behind a receipt while its event files stay: hidden records announce nothing.
  const hiddenOf = (kind, id) => { try { return Boolean(id && journal?.hidden?.(kind, id)); } catch { return false; } };
  const historyOf = (kind, id) => {
    const all = new Map();
    for (const event of recordOf(kind, id)?.history || []) if (event?.id) all.set(event.id, event);
    for (const event of batch.get(`${kind}/${id}`) || []) all.set(event.id, event);
    return [...all.values()].sort(byTime);
  };
  const valuesOf = (kind, id) => {
    const record = recordOf(kind, id);
    if (record?.values) return { ...record.values, ...(Array.isArray(record.assignees) ? { assignees: record.assignees } : {}), ...(record.source?.path ? { sourcePath: record.source.path } : {}) };
    const root = historyOf(kind, id).find(event => !event.parents?.length);
    return root ? { ...root.patch, owner: root.patch.owner || root.actor } : null;
  };
  // Who sends an event's rows: its actor, or the admin of a valid receipt when the event went out in the owner's name.
  const senderOf = event => {
    const by = authors.get(event.id);
    return by && valuesOf(event.entity, event.entityId)?.owner === event.actor ? by : event.actor;
  };
  // An event whose file the sender committed with an Assisted-by trailer was written with an agent's help. Events that an
  // agent wrote through the agent bridge reach Git in Orbit Sync's commits, which carry no trailer: they cannot be told apart.
  const agentOf = event => assistedBy(eventWho.get(event.id), { login: senderOf(event) });
  const latest = (kind, id, field) => { let value; for (const event of historyOf(kind, id)) if (has(event.patch, field)) value = event.patch[field]; return value; };
  const ancestors = (event, kind, id) => {
    const known = new Map(historyOf(kind, id).map(item => [item.id, item])), seen = new Set(), stack = [...event.parents], found = [];
    while (stack.length) {
      const parent = known.get(stack.pop());
      if (!parent || seen.has(parent.id)) continue;
      seen.add(parent.id); found.push(parent); stack.push(...(parent.parents || []));
    }
    return found.sort(byTime);
  };
  // The record as the event's ancestors left it, applied parents first: times can tie, or differ between devices.
  const priorOf = (event, kind, id) => {
    const found = ancestors(event, kind, id), inside = new Set(found.map(item => item.id)), waiting = new Map(), children = new Map(), prior = {};
    for (const item of found) {
      const parents = (item.parents || []).filter(parent => inside.has(parent));
      waiting.set(item.id, parents.length);
      for (const parent of parents) { if (!children.has(parent)) children.set(parent, []); children.get(parent).push(item); }
    }
    const ready = found.filter(item => !waiting.get(item.id));
    while (ready.length) {
      ready.sort(byTime);
      const item = ready.shift();
      Object.assign(prior, item.patch);
      for (const child of children.get(item.id) || []) { waiting.set(child.id, waiting.get(child.id) - 1); if (!waiting.get(child.id)) ready.push(child); }
    }
    return prior;
  };
  const hit = text => {
    let all = false;
    for (const span of mentionSpans(typeof text === "string" ? text : "", roster)) { if (span.login === actor) return "direct"; if (span.all === true) all = true; }
    return all ? "all" : null;
  };
  const headTexts = new Map();
  const headText = async path => {
    if (!headTexts.has(path)) {
      const blob = (await git.blobs([`${head}:${path}`])).get(`${head}:${path}`);
      if (blob?.tooLarge) notice("file-too-large", path, String(blob.size));
      headTexts.set(path, typeof blob?.text === "string" ? blob.text : null);
    }
    return headTexts.get(path);
  };
  const frontmatter = raw => { try { const value = splitFrontmatter(raw, parseYaml).properties; return plain(value) ? value : {}; } catch { return {}; } };
  const ownsPage = fm => documentAuthors(fm).includes(actor) || documentOwner(fm) === actor;

  const loaded = [];
  if (eventFiles.length) {
    // A mirror of a legacy event that the repository already held at base is not new, nor is an event that the store
    // move (or a later tidy) carried from Agent/collaboration/events/ into layout 2. Existence only: nothing is read.
    const name = change => change.path.slice(change.path.lastIndexOf("/") + 1);
    const specs = change => [`${base}:${LEGACY_ROOT}/${name(change)}`, ...(layout2Event(change.path) ? [`${base}:${storePath(1, "events")}/${name(change)}`] : [])];
    const mirrors = await git.blobs(eventFiles.flatMap(({ change }) => specs(change)), { check: true });
    const fresh = eventFiles.filter(({ change }) => specs(change).every(spec => { const found = mirrors.get(spec); return !found || found.missing; }));
    const bodies = fresh.length ? await git.blobs(fresh.map(({ change }) => `${head}:${change.path}`)) : new Map();
    // An event equal to its copy in a history pack was written back (a restore, a repair or a write to a packed topic):
    // it is old, not new. It still serves as an ancestor of the batch's new events; a late event no pack holds is new.
    // One token per batch: the journal refreshes at most once per batch for records it does not know yet.
    const token = {};
    const packedOf = async (event, key) => {
      try { const copy = await journal?.packedEvent?.(event.id, key, token); return Boolean(copy) && JSON.stringify(copy) === JSON.stringify(event); }
      catch { return false; }
    };
    const paths = new Map();
    for (const { change } of fresh) {
      const event = parseEvent(change.path, bodies.get(`${head}:${change.path}`));
      if (!event) { notice("event-unreadable", change.path); continue; }
      const key = `${event.entity}/${event.entityId}`;
      if (!batch.has(key)) batch.set(key, []);
      batch.get(key).push(event);
      if (!await packedOf(event, key)) { loaded.push(event); paths.set(event.id, change.path); eventWho.set(event.id, touched.get(change.path) || []); }
    }
    // Admin receipts at head of the new events that are not creations: an admin wrote them in the owner's name, so the
    // admin sends their rows (a receipt is checked against its event here and against the record's owner below).
    const candidates = loaded.filter(event => event.parents.length && event.admin !== true && ["comment", "decision", "task"].includes(event.entity));
    if (candidates.length) {
      let receipts = new Map();
      try { receipts = await git.blobs(candidates.map(event => `${head}:${receiptHome(paths.get(event.id), event)}`)); } catch (error) { if (fatal(error)) throw error; }
      for (const event of candidates) {
        const blob = receipts.get(`${head}:${receiptHome(paths.get(event.id), event)}`);
        if (typeof blob?.text !== "string") continue;
        try {
          const receipt = JSON.parse(blob.text);
          adminReceiptEnvelope(receipt);
          if (receipt.event === event.id && receipt.entity === event.entity && receipt.entityId === event.entityId && receipt.at === event.at && receipt.owner === event.actor) authors.set(event.id, receipt.admin);
        } catch { /* Not a receipt of this event: the owner stays the sender. */ }
      }
    }
    // Packed records that the new events belong to or refer to (parent, document root, decision, comment) are loaded
    // first, in one thaw, so a late reply under a packed comment still finds its parent and topic.
    if (loaded.length && typeof journal?.thaw === "function") {
      const keys = new Set();
      for (const event of loaded) {
        const patch = event.patch;
        keys.add(`${event.entity}/${event.entityId}`);
        if (patch.decisionId) keys.add(`decision/${patch.decisionId}`);
        if (patch.documentId) keys.add(`comment/${patch.documentId}`);
        if (patch.commentId) keys.add(`comment/${patch.commentId}`);
        if (patch.parentId) keys.add(`${event.entity === "task" ? "task" : "comment"}/${patch.parentId}`);
      }
      const list = [...keys];
      for (let at = 0; at < list.length; at += 1000) {
        try { await journal.thaw({ keys: list.slice(at, at + 1000) }); } catch { /* An unreadable pack leaves those records unresolved. */ }
      }
    }
  }
  const topicContext = async (topic, values, id) => {
    if (topic.kind === "document") {
      const root = topic.id === id ? values : valuesOf("comment", topic.id), anchor = root?.anchor;
      if (!plain(anchor) || typeof anchor.path !== "string") return null;
      let location = null;
      try { location = locate ? await locate(topic.id) : null; } catch { location = null; }
      const path = typeof location?.path === "string" && location.path ? location.path : anchor.path;
      return visible(path) ? { path, location, readable: !managed(path) } : null;
    }
    const info = valuesOf(topic.kind, topic.id), path = typeof info?.sourcePath === "string" ? info.sourcePath : "";
    if (path && (!permitted(path) || protectedPath(path))) return null;
    return { path, info };
  };
  // First line of a range thread root when the reader wrote any of its anchored lines (resolved and blamed at head), else 0.
  const anchoredLine = async (context, anchor) => {
    const raw = await headText(context.path);
    if (raw === null) return 0;
    const text = normalized(raw), located = context.location;
    let found = located?.status === "attached" && located.path === context.path && Number.isInteger(located.from) && Number.isInteger(located.to)
      && text.slice(located.from, located.to) === anchor.quote ? { from: located.from, to: located.to } : null;
    if (!found) { try { const resolved = resolveAnchor(anchor, raw); if (resolved.status === "attached") found = resolved; } catch { found = null; } }
    if (!found) return 0;
    const lines = text.split("\n"), first = text.slice(0, found.from).split("\n").length, span = text.slice(found.from, found.to).replace(/\n$/, "").split("\n").length;
    const wanted = range(first, first + Math.min(span, 500)).filter(line => lines[line - 1]?.trim());
    const authors = await git.blame(head, context.path, wanted);
    return [...authors.values()].some(author => author.login === actor) ? first : 0;
  };
  const threadOwner = (topic, values, id) => {
    if (topic.kind === "document") return topic.id === id ? values.owner : valuesOf("comment", topic.id)?.owner;
    let owner = values.owner, parent = values.parentId || "", guard = 0;
    while (parent && guard++ < 1000) { const next = valuesOf("comment", parent); if (!next) break; owner = next.owner; parent = next.parentId || ""; }
    return owner;
  };
  let joinedAt = null;
  // Earliest comment of the reader per topic, from the journal: the reader's own event files are never read from Git.
  const joined = topic => {
    if (!joinedAt) {
      joinedAt = new Map();
      let list = [];
      try { list = journal?.list?.("comment") || []; } catch { list = []; }
      for (const record of list) {
        if (record?.values?.owner !== actor || record.values.deleted) continue;
        const own = commentTopic(record.values), key = `${own.kind}:${own.id}`, at = record.history?.[0]?.at || "";
        if (!joinedAt.has(key) || at < joinedAt.get(key)) joinedAt.set(key, at);
      }
    }
    return joinedAt.get(`${topic.kind}:${topic.id}`);
  };
  const commentEvent = async event => {
    const id = event.entityId, creation = !event.parents.length, values = creation ? { ...event.patch, owner: event.actor } : valuesOf("comment", id);
    if (!values || event.patch.deleted === true || latest("comment", id, "deleted") === true || hiddenOf("comment", id)) return;
    // A creation, or a later text edit that adds a mention, is announced; other edits are not.
    if (!creation && !has(event.patch, "text")) return;
    const topic = commentTopic(values);
    // A hidden decision hides its discussion; a hidden document thread root hides its replies.
    if (!topic.id || (topic.kind === "decision" && hiddenOf("decision", topic.id)) || (topic.kind === "document" && hiddenOf("comment", topic.id))) return;
    const context = await topicContext(topic, values, id);
    if (!context) return;
    // One sender's comments on one document fold together whatever thread they are in; task and decision topics fold per topic.
    const sender = senderOf(event);
    const group = topic.kind === "document" ? `thread:document:${context.path}:${sender}` : `thread:${topic.kind}:${topic.id}:${sender}`;
    const row = (key, reason, line = 0) => add({ id: key, group, kind: "comment", reason, sender, senders: [sender],
      path: context.path, line, eventId: event.id, commentId: id, topicKind: topic.kind, topicId: topic.id, decisionId: topic.kind === "decision" ? topic.id : "",
      agent: agentOf(event), request: false, at: Date.parse(event.at), count: 1, head });
    const mention = hit(event.patch.text);
    // One mention row per comment: an edit announces only a mention that none of its earlier versions had.
    if (mention && (creation || !ancestors(event, "comment", id).some(item => hit(item.patch.text)))) {
      return row(rowId(actor, "comment-mention", id), mention === "all" ? "comment-mention-all" : "comment-mention");
    }
    if (!creation) return;
    const parentId = values.parentId || "", key = rowId(actor, "comment", event.id);
    if (parentId && valuesOf("comment", parentId)?.owner === actor) return row(key, "replied-to-you");
    if (topic.kind === "document" && !parentId && topic.id === id && context.readable) {
      if (values.anchor?.kind === "range") { const line = await anchoredLine(context, values.anchor); if (line) return row(key, "commented-your-text", line); }
      // A whole-page thread, or a range on lines that others wrote, tells the page's author or owner.
      if (["range", "document"].includes(values.anchor?.kind)) { const raw = await headText(context.path); if (raw !== null && ownsPage(frontmatter(raw))) return row(key, "commented-your-document"); }
    }
    if (topic.kind === "task" && context.info && (context.info.owner === actor || [...(context.info.assignees || []), context.info.assignee].includes(actor))) return row(key, "commented-your-task");
    if (topic.kind === "decision" && context.info?.owner === actor) return row(key, "commented-your-decision");
    const first = joined(topic);
    if (threadOwner(topic, values, id) === actor || (first !== undefined && first < event.at)) return row(key, "replied-in-thread");
  };
  // A result is the owner's step into "closed with a result": closing after the outcome was set, setting it after closing,
  // or closing a multiple-choice vote, whose counts are its result. Otherwise the owner's change of what an open vote asks
  // (decision format 2) asks every eligible member, the voters among them, to review it and vote again. The end of voting
  // at a deadline and the 3-day steps of an unanswered vote are computed, not events: reminders announce them.
  const decisionEvent = async event => {
    const id = event.entityId, patch = event.patch;
    if (hiddenOf("decision", id)) return;
    const values = valuesOf("decision", id) || {};
    // The owner's steps, and an admin's (in the owner's name with an admin receipt, or a marked 0.0.9 event), count;
    // nobody else writes a decision.
    if (!values.owner || (event.actor !== values.owner && event.admin !== true)) return;
    const sender = senderOf(event);
    // The record as the event's ancestors left it; without them (an unknown history) nothing counts as a change.
    const prior = priorOf(event, "decision", id);
    const after = field => has(patch, field) ? patch[field] : prior[field];
    const row = (reason, key, extra = {}) => add({ id: key, group: `decision:${id}`, kind: "decision", reason, sender, senders: [sender], path: "", line: 0,
      eventId: event.id, commentId: "", topicKind: "decision", topicId: id, decisionId: id, agent: agentOf(event), request: false, at: Date.parse(event.at), count: 1, head, ...extra });
    if (has(patch, "status") || has(patch, "outcome")) {
      const status = after("status"), outcome = after("outcome");
      if (status === "closed" && (outcome || after("mode") === "multiple") && !(prior.status === "closed" && prior.outcome === outcome)) {
        const eligible = Array.isArray(values.eligible) ? values.eligible : [];
        if (eligible.length && !eligible.includes(actor) && !recordOf("ballot", `${id}--${actor}`)) return;
        return row("decision-result", rowId(actor, "decision-result", id, event.id));
      }
    }
    if (!event.parents.length) return;
    if (after("status") !== "open" || reviewDecision({ title: after("title"), options: after("options") })) return;
    if (!RECHECK_FIELDS.some(field => has(patch, field) && has(prior, field) && stable(patch[field]) !== stable(prior[field]))) return;
    const eligible = after("eligible");
    if (Array.isArray(eligible) && eligible.length && !eligible.includes(actor)) return;
    row("decision-edited", rowId(actor, "decision-edited", id, event.id));
  };
  // Another member set a task the reader created to done: one row per completion (a reopened task that is done again
  // announces again). Task permissions let editors and assignees write a task, so the owner is the record's creator.
  const taskEvent = async event => {
    const id = event.entityId, patch = event.patch;
    if (!has(patch, "status") || patch.status !== "done" || !event.parents.length || hiddenOf("task", id)) return;
    const values = valuesOf("task", id) || {};
    if (values.owner !== actor || values.archived === true || priorOf(event, "task", id).status === "done") return;
    add({ id: rowId(actor, "task-completed", id, event.id), group: `task-done:${id}`, kind: "task", reason: "completed-your-task", sender: senderOf(event), senders: [senderOf(event)],
      path: typeof values.sourcePath === "string" ? values.sourcePath : "", line: 0, eventId: event.id, commentId: "", topicKind: "task", topicId: id, decisionId: "",
      agent: agentOf(event), request: false, at: Date.parse(event.at), count: 1, head });
  };
  for (const event of loaded.sort(byTime)) {
    // The reader's own changes announce nothing, also those an admin reader wrote in another member's name.
    if (senderOf(event) === actor) continue;
    try {
      if (event.entity === "comment") await commentEvent(event);
      else if (event.entity === "decision") await decisionEvent(event);
      else if (event.entity === "task") await taskEvent(event);
    } catch (error) { if (fatal(error)) throw error; notice("git-failed", recordAt("events", event.id, event.at), head); }
  }

  const self = roster.find(member => String(member?.id || member?.login || "").toLowerCase() === actor) || {};
  const names = [actor, self.label, self.alias, ...(Array.isArray(self.aliases) ? self.aliases : [])]
    .filter(name => typeof name === "string" && name.trim()).map(name => name.trim().normalize("NFKC").toLowerCase());
  const parsePage = raw => {
    let properties = {}, body = raw, offset = 0, prefix = "";
    try { ({ properties, body, offset, prefix } = splitFrontmatter(raw, parseYaml)); }
    catch { properties = {}; const match = FRONTMATTER.exec(raw); if (match) { prefix = match[0]; body = raw.slice(prefix.length); offset = prefix.split("\n").length - 1; } }
    const lines = body.split("\n");
    return { properties: plain(properties) ? properties : {}, body, offset, prefix, lines, keys: lines.map(mentionText), size: lines.length - (!body || body.endsWith("\n") ? 1 : 0) };
  };
  // Reader mentions per body line, one per occurrence: each span naming the reader or everyone (@all) counts.
  const mentionLines = body => {
    const result = new Map(), starts = lineStarts(body);
    for (const span of mentionSpans(body, roster)) {
      const direct = span.login === actor;
      if (!direct && span.all !== true) continue;
      const line = lineAt(starts, span.from), entry = result.get(line) || { direct: 0, all: 0 };
      entry[direct ? "direct" : "all"]++; result.set(line, entry);
    }
    for (const entry of result.values()) entry.count = entry.direct + entry.all;
    return result;
  };
  const total = lines => [...lines.values()].reduce((sum, entry) => sum + entry.count, 0);
  const specsOf = change => ({
    old: change.status !== "A" && REGULAR.test(change.oldMode || "100644") ? `${base}:${change.oldPath || change.path}` : null,
    next: change.status !== "D" && REGULAR.test(change.newMode || "100644") ? `${head}:${change.path}` : null,
  });
  // Both versions of a path as text (null where the path is absent), or a notice and null when Git cannot supply them.
  const versions = (change, blobs) => {
    const spec = specsOf(change), oldBlob = spec.old ? blobs.get(spec.old) : null, newBlob = spec.next ? blobs.get(spec.next) : null;
    if (oldBlob?.tooLarge || newBlob?.tooLarge) { notice("file-too-large", change.path, change.newBlob || change.oldBlob || head); return null; }
    if ((spec.old && typeof oldBlob?.text !== "string") || (spec.next && typeof newBlob?.text !== "string")) { notice("git-failed", change.path, head); return null; }
    return { old: spec.old ? oldBlob.text : null, next: spec.next ? newBlob.text : null };
  };
  // Member task documents, analyzed together once every page is read (a task can move between member files).
  const taskTexts = [];
  // Pages with a real body change in this batch (not a pure move, a link rewrite or a front matter change): bulk summaries count only these.
  const changedPages = new Set();
  const page = async ({ change, who }, blobs) => {
    const path = change.path, texts = versions(change, blobs);
    if (!texts) return;
    const before = texts.old !== null ? parsePage(texts.old) : null, after = texts.next !== null ? parsePage(texts.next) : null;
    if ((!before && !after) || [before, after].some(item => item && MANAGED.has(item.properties.orbit_kind))) {
      if ([before, after].some(item => item?.properties.orbit_kind === "personal-tasks")) taskTexts.push({ change, who, ...texts });
      return;
    }
    const readerTouched = who.some(entry => entry.login === actor), authors = new Set(who.map(entry => entry.login || `email:${entry.email}`));
    // A path with one author in the batch: every line that is new at head is theirs, so head needs no blame.
    const sole = authors.size === 1 && !readerTouched ? { login: who[0].login, email: who[0].email } : null;
    const agent = (after || before).properties.origin === "agent", fileLine = (item, index) => item.offset + index + 1;
    const all = before && after ? diffKeys(before.keys, after.keys) : [{ a0: 0, a1: before ? before.lines.length : 0, b0: 0, b1: after ? after.lines.length : 0 }];
    // Whitespace-only and marker-only hunks (markers are already out of the keys) are not edits, nor are hunks that only
    // change link destinations (a move or rename elsewhere, or of this page, rewrote them).
    const plainKeys = item => (item?.keys || []).map(linkless);
    const oldPlain = plainKeys(before), newPlain = plainKeys(after);
    const significant = all.filter(h => squash(oldPlain.slice(h.a0, h.a1)) !== squash(newPlain.slice(h.b0, h.b1)));
    if (significant.length) changedPages.add(path);
    // Rows that point into the page at head also carry the content keys of their lines (R7), and an edit row its
    // base commit, so the inbox can show what changed even after later commits.
    const keysAt = (line, endLine = line) => { try { return texts.next !== null && line > 0 ? contentKeys(texts.next, line - 1, Math.max(line, endLine) - 1) : {}; } catch { return {}; } };
    const docRow = (kind, reason, author, { id, line = 0, endLine = 0, request = false, added = 0, removed = 0, keys = {}, since = "" }) => {
      if (!fromChange(author)) return;
      const sender = author?.login || "", at = only?.at || latestAt(who, author);
      // An edit row carries its change (changes.js): the net diff base..head that the diff view shows and the note flashes.
      const change = kind === "edit" && sender && since ? { change: { path, base: since, head, editor: sender, at: new Date(at).toISOString() } } : {};
      add({ id, group: `doc:${path}:${sender}`, kind, reason, sender, senders: sender ? [sender] : [], path, line, eventId: "", commentId: "", topicKind: "", topicId: "", decisionId: "",
        agent: agent || assistedBy(who, author), request, at, count: 1, head, ...(added ? { added } : {}), ...(removed ? { removed } : {}),
        ...(endLine > line ? { endLine } : {}), ...keys, ...(since ? { base: since } : {}), ...change });
    };

    // Mentions, each announced once by default: the reader's count must rise, and the new occurrences come from lines whose
    // text is not in the old line multiset. Content written anew counts too: a mention line unlike every removed mention
    // line (a section that is erased and written again) announces even when the count did not rise, while a light edit of
    // a mention line stays quiet; `orbit_notify_rewrites: false` keeps a page to rising counts. A re-send announces every
    // mention in the page again, sent by the member who raised the round; the page as it was decides whether they may.
    let wanted = 0, candidates = [], counted = new Map(), resend = null;
    if (after) {
      const oldLines = before ? mentionLines(before.body) : new Map(), newLines = mentionLines(after.body);
      wanted = total(newLines) - total(oldLines);
      const round = notifyRound(after.properties);
      if (before && newLines.size && round > notifyRound(before.properties)) {
        const line = roundLine(after.prefix), author = !line ? null : sole || (await git.blame(head, path, [line])).get(line) || null;
        if (author?.login && mayResend(author.login, before.properties, maintainers)) resend = { round, author };
      }
      if (newLines.size) {
        const added = new Set(all.flatMap(h => range(h.b0, h.b1))), removed = new Set(all.flatMap(h => range(h.a0, h.a1))), moved = new Map();
        for (const i of removed) { const key = before.keys[i]; if (key) moved.set(key, (moved.get(key) || 0) + 1); }
        for (const [j, entry] of [...newLines].sort((p, q) => p[0] - q[0])) {
          const key = after.keys[j];
          // Lines not newly written here (kept or merely shifted) are old occurrences; during a resend they take the
          // resender's identity, while newly written/edited lines are still blamed to whoever wrote them.
          const isNew = added.has(j) && !(moved.get(key) > 0);
          if (!isNew) {
            if (added.has(j)) moved.set(key, moved.get(key) - 1);
            if (!resend) { counted.set(key, (counted.get(key) || 0) + entry.count); continue; }
          }
          candidates.push({ j, key, entry, similar: false, isNew });
        }
        if (resend) {
          wanted = total(newLines);
        } else {
          const previous = before ? [...oldLines.keys()].filter(i => removed.has(i)).map(i => before.keys[i]) : [];
          const comparable = previous.length * candidates.length <= 250000;
          if (comparable) for (const item of candidates) item.similar = previous.some(key => dice(key, item.key) >= SIMILAR);
          const rewritten = comparable && after.properties.orbit_notify_rewrites !== false ? candidates.filter(item => !item.similar).reduce((sum, item) => sum + item.entry.count, 0) : 0;
          wanted = Math.max(wanted, rewritten);
        }
      }
      if (wanted <= 0) candidates = [];
    }
    // Edits need the authors of replacement lines when a hunk removes text, or on the reader's own page.
    // The page's owner and authors before or after the change: an editor who removes them from Author still tells them.
    const edits = before ? significant : [], pageOwner = Boolean(before) && (ownsPage(before.properties) || Boolean(after && ownsPage(after.properties)));
    const removing = edits.some(h => range(h.a0, h.a1).some(i => before.keys[i]));
    const addedLines = after && (removing || pageOwner) ? edits.flatMap(h => range(h.b0, h.b1).filter(j => after.keys[j])) : [];
    const gained = Boolean(after) && resolveAssignments(after.properties.orbit_assignees, roster).includes(actor)
      && !(before && resolveAssignments(before.properties.orbit_assignees, roster).includes(actor));
    let assignment = [];
    if (gained) {
      const old = new Map(), lines = after.prefix.split("\n");
      for (const text of (before?.prefix || "").split("\n")) old.set(text.trim(), (old.get(text.trim()) || 0) + 1);
      const changed = lines.map((text, index) => ({ text, line: index + 1 })).filter(({ text }) => {
        const key = text.trim();
        if (!key || key === "---") return false;
        if (old.get(key) > 0) { old.set(key, old.get(key) - 1); return false; }
        return true;
      });
      // The sender is whoever wrote the changed orbit_assignees lines (the key and its indented list), else a changed line naming the reader.
      const start = lines.findIndex(text => /^orbit_assignees\s*:/.test(text));
      let end = start; while (start >= 0 && end + 1 < lines.length && /^(?:\s|-)/.test(lines[end + 1])) end++;
      const inBlock = ({ line }) => start >= 0 && line - 1 >= start && line - 1 <= end;
      assignment = [...changed.filter(inBlock), ...changed.filter(({ text }) => names.some(name => text.toLowerCase().includes(name))), ...changed];
    }
    const headLines = [...new Set([...candidates.filter(item => !resend || item.isNew).map(item => fileLine(after, item.j)), ...addedLines.map(j => fileLine(after, j)), ...assignment.map(item => item.line)])];
    const headAuthors = sole || !headLines.length ? new Map() : await git.blame(head, path, headLines);
    const authorAt = line => sole || headAuthors.get(line) || { login: null, email: "" };

    // Lines unlike any removed mention line come first, then other members' lines. The reader's own new occurrences use up
    // the count without a row, so an old mention that someone else retyped never stands in for the reader's new one.
    const picks = candidates.map(item => ({ ...item, line: fileLine(after, item.j), author: !item.isNew && resend ? resend.author : authorAt(fileLine(after, item.j)) }))
      .sort((p, q) => Number(p.similar) - Number(q.similar) || Number(p.author.login === actor) - Number(q.author.login === actor) || p.j - q.j);
    // One mention row per sender and page per change, however many new occurrences (several on one line, or on several
    // lines): it keeps the ID of its first line's first new occurrence, and names a decision request or a direct mention
    // when any occurrence is one.
    let remaining = wanted;
    const mentioned = new Map();
    for (const item of picks) {
      if (remaining <= 0) break;
      const request = DECISION_TAG.test(stripCode(after.lines[item.j]));
      for (let k = 0; k < item.entry.count && remaining > 0; k++, remaining--) {
        const occurrence = counted.get(item.key) || 0; counted.set(item.key, occurrence + 1);
        if (item.author.login === actor) continue;
        const sender = item.author.login || "", found = mentioned.get(sender);
        if (!found || item.j < found.item.j) mentioned.set(sender, { item, occurrence, request: request || Boolean(found?.request), direct: item.entry.direct > 0 || Boolean(found?.direct) });
        else { found.request ||= request; found.direct ||= item.entry.direct > 0; }
      }
    }
    for (const { item, occurrence, request, direct } of mentioned.values()) {
      docRow("mention", request ? "decision-request" : direct ? "mention" : "mention-all", item.author, { id: rowId(actor, "mention", path, item.key, occurrence, ...(!item.isNew && resend ? [resend.round] : [])), line: item.line, request, keys: keysAt(item.line) });
    }
    if (edits.length) {
      const marks = new Map(), sizes = new Map();
      const mark = (author, field, line) => {
        const sender = author?.login || "", entry = marks.get(sender) || { author, text: null, page: null };
        if (entry[field] === null || line < entry[field]) entry[field] = line;
        marks.set(sender, entry);
      };
      // The size of each sender's edit, for the row's context: the lines they wrote, and the lines their hunks removed.
      const grow = (sender, lines, removed) => { const entry = sizes.get(sender) || { lines: new Set(), removed: 0 }; for (const line of lines) entry.lines.add(line); entry.removed += removed; sizes.set(sender, entry); };
      const replaced = [], deletions = [];
      for (const h of edits) {
        const gone = range(h.a0, h.a1).filter(i => before.keys[i]), fresh = after ? range(h.b0, h.b1).filter(j => after.keys[j]) : [];
        const writers = addedLines.length ? fresh.map(j => ({ line: fileLine(after, j), author: authorAt(fileLine(after, j)) })).filter(item => item.author.login !== actor) : [];
        for (const sender of new Set(writers.map(item => item.author.login || ""))) grow(sender, writers.filter(item => (item.author.login || "") === sender).map(item => item.line), gone.length);
        if (pageOwner) for (const { line, author } of writers) mark(author, "page", line);
        if (!gone.length) continue;
        if (writers.length) replaced.push({ gone, writers });
        // A pure deletion counts only when the reader did not touch the path in this batch.
        else if (!fresh.length && !readerTouched) deletions.push({ h, gone });
      }
      const baseLines = [...new Set([...replaced, ...deletions].flatMap(item => item.gone.map(i => fileLine(before, i))))];
      const baseAuthors = baseLines.length ? await git.blame(base, change.oldPath || path, baseLines) : new Map();
      const readerWrote = gone => gone.some(i => baseAuthors.get(fileLine(before, i))?.login === actor);
      for (const { gone, writers } of replaced) if (readerWrote(gone)) for (const { line, author } of writers) mark(author, "text", line);
      const removal = deletions.find(({ gone }) => readerWrote(gone));
      if (removal) {
        // Blame cannot name who deleted lines: the commit that deleted the file, else the latest other author of the path.
        const others = who.filter(entry => entry.login !== actor), remover = [...others].reverse().find(entry => entry.deleted) || others.at(-1);
        if (remover) { mark({ login: remover.login, email: remover.email }, "text", after ? Math.min(fileLine(after, removal.h.b0), after.offset + after.size) : 0); grow(remover.login || "", [], removal.gone.length); }
      }
      for (const [sender, entry] of marks) {
        // The changed span at head: from the first marked line through the sender's lines that follow it (a blank line
        // between them still counts), so the excerpt and the flash cover the whole change, not just its first line.
        const line = entry.text ?? entry.page, written = sizes.get(sender)?.lines || new Set();
        let endLine = line; while (written.has(endLine + 1) || (written.has(endLine + 2) && !after?.keys[endLine + 1 - after.offset - 1])) endLine += written.has(endLine + 1) ? 1 : 2;
        docRow("edit", entry.text !== null ? "edited-your-text" : "edited-your-page", entry.author, { id: rowId(actor, "edit", path, sender, only ? only.key : head), line, endLine,
          added: written.size, removed: sizes.get(sender)?.removed || 0, keys: keysAt(line, endLine), since: base });
      }
    }
    if (gained) {
      const pick = assignment.map(item => ({ line: item.line, author: authorAt(item.line) })).find(item => item.author.login !== actor);
      if (pick) docRow("assignment", "assigned-page", pick.author, { id: rowId(actor, "assignment", path, only ? only.key : head), line: pick.line });
    }
  };
  for (let index = 0; index < pages.length; index += CHUNK) {
    if (overBudget()) { const parts = await split(); if (parts) return parts; }
    const chunk = pages.slice(index, index + CHUNK);
    const blobs = await git.blobs(chunk.flatMap(({ change }) => Object.values(specsOf(change)).filter(Boolean)));
    for (const item of chunk) {
      try { await page(item, blobs); }
      catch (error) { if (fatal(error)) throw error; notice("git-failed", item.change.path, head); }
    }
  }
  for (let index = 0; index < taskFiles.length; index += CHUNK) {
    if (overBudget()) { const parts = await split(); if (parts) return parts; }
    const chunk = taskFiles.slice(index, index + CHUNK);
    const blobs = await git.blobs(chunk.flatMap(({ change }) => Object.values(specsOf(change)).filter(Boolean)));
    for (const item of chunk) { const texts = versions(item.change, blobs); if (texts) taskTexts.push({ ...item, ...texts }); }
  }
  // Task blocks whose assignees newly include the reader: one assigned-task row per task, sent by whoever wrote the
  // task's lines (blamed at head). A task keeps its ID when it moves between member files, so every old block in the
  // batch counts as the task's earlier state; an unreadable block never guesses.
  const blocks = text => { if (text === null) return []; try { return parsePersonalTasks(text)?.tasks || []; } catch { return null; } };
  // A task block of the reader's that another member set to done gives a completed-your-task row the same way.
  const tasked = taskTexts.map(item => ({ ...item, before: blocks(item.old), after: blocks(item.next) })), earlier = new Map(), earlierStatus = new Map();
  for (const { before } of tasked) for (const task of before || []) { earlier.set(task.data.id, task.data.assignees); earlierStatus.set(task.data.id, task.data.status); }
  for (const { change, who, next, before, after } of tasked) {
    if (!before || !after) continue;
    const assigned = after.filter(({ data }) => data.assignees.includes(actor) && !data.archived && !["done", "canceled"].includes(data.status) && !(earlier.get(data.id) || []).includes(actor));
    const completed = after.filter(({ data }) => data.owner === actor && !data.archived && data.status === "done" && earlierStatus.has(data.id) && earlierStatus.get(data.id) !== "done");
    const fresh = [...assigned.map(task => ({ task, done: false })), ...completed.map(task => ({ task, done: true }))];
    if (!fresh.length) continue;
    try {
      const starts = lineStarts(next), lineOf = offset => lineAt(starts, offset) + 1;
      const authors = new Set(who.map(entry => entry.login || `email:${entry.email}`));
      const sole = authors.size === 1 && !who.some(entry => entry.login === actor) ? { login: who[0].login, email: who[0].email } : null;
      // The metadata line holds the assignees, the readable meta line names them, the checkbox line holds the title.
      const picks = fresh.map(({ task, done }) => { const meta = /^[^\r\n]*<!-- orbit-meta -->/m.exec(task.text); return { task, done, lines: [lineOf(task.start), ...(meta ? [lineOf(task.start + meta.index)] : []), lineOf(task.primaryStart)] }; });
      const blamed = sole ? new Map() : await git.blame(head, change.path, picks.flatMap(pick => pick.lines));
      for (const { task, done, lines } of picks) {
        // The checkbox line holds the done state: its author completed the task.
        const order = done ? [lines.at(-1), ...lines.slice(0, -1)] : lines;
        const author = sole || order.map(line => blamed.get(line) || { login: null, email: "" }).find(item => item.login !== actor);
        if (!author || !fromChange(author)) continue;
        const sender = author.login || "";
        if (done) {
          add({ id: rowId(actor, "task-completed", task.data.id, only ? only.key : head), group: `task-done:${task.data.id}`, kind: "task", reason: "completed-your-task", sender, senders: sender ? [sender] : [],
            path: change.path, line: lines[0], eventId: "", commentId: "", topicKind: "task", topicId: task.data.id, decisionId: "", agent: assistedBy(who, author), request: false,
            at: only?.at || latestAt(who, author), count: 1, head });
          continue;
        }
        add({ id: rowId(actor, "assigned-task", task.data.id), group: `task:${task.data.id}`, kind: "assignment", reason: "assigned-task", sender, senders: sender ? [sender] : [],
          path: change.path, line: lines[0], eventId: "", commentId: "", topicKind: "task", topicId: task.data.id, decisionId: "", agent: assistedBy(who, author), request: false,
          at: only?.at || latestAt(who, author), count: 1, head });
      }
    } catch (error) { if (fatal(error)) throw error; notice("git-failed", change.path, head); }
  }

  // A sender who changed more than bulkFiles relevant pages gets one summary row instead of their edit rows.
  // Mentions and assignments stay separate rows: a bulk change never hides them.
  const changedBy = new Map();
  for (const { change, who } of pages) for (const entry of who) {
    if (entry.login === actor || !changedPages.has(change.path)) continue;
    const key = entry.login || "";
    if (!changedBy.has(key)) changedBy.set(key, new Set());
    changedBy.get(key).add(change.path);
  }
  for (const [sender, files] of changedBy) {
    if (only || files.size <= bulkFiles) continue;
    const own = [...rows.values()].filter(row => row.kind === "edit" && row.sender === sender);
    if (!own.length) continue;
    for (const row of own) rows.delete(row.id);
    add({ id: rowId(actor, "summary", sender, head), group: `doc:*:${sender}`, kind: "summary", reason: "bulk-change", sender, senders: sender ? [sender] : [],
      path: own.map(row => row.path).sort()[0], line: 0, eventId: "", commentId: "", topicKind: "", topicId: "", decisionId: "",
      agent: own.some(row => row.agent), request: own.some(row => row.request), at: Math.max(...own.map(row => row.at)), count: files.size, head });
  }
  return { rows: [...rows.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)), notices: [...notices.values()], tooLarge: null };
}

// Editing changes (editing.js): the commits of a batch (git.log with details, oldest first) grouped per note into the
// changes that the feed analyzes one by one, so every device of a reader derives the same rows whatever its pull timing.
// A change is one author's commits to one note: those that name the same editing session in an `Orbit-Editing` trailer,
// else consecutive commits without a trailer less than GROUP_GAP_MS apart by commit time (from GROUP_GAP_MS before the
// change's first commit to GROUP_GAP_MS after its newest one; a commit dated earlier starts a change of its own, 0.1.0).
// A change has ended when the same author's next commit to that note starts another change, when its last commit is
// older than STALE_MS (commit time), or when that commit arrived HOLD_MS ago (GROUP_GAP_MS for changes without a
// trailer); arrived(sha) is when this device first saw a commit. Commits that touch more than bulkFiles pages
// (bulk(commit) says so) are units of their own and end the changes they touch. Returns { units, commits } where units are
//   { type: "change", key: "s:<session>" | "c:<first sha>", sender, path, paths, first, last, base, at, finished, shas }
//   { type: "bulk", key: "b:<sha>", commit, base, at, finished: true }
// in the order of their first commit, and commits maps each SHA to the keys of the units it belongs to. Grouping uses
// commit data only; arrival times only decide when a change is released. seeds are changes analyzed before (the feed's
// memory: { key, sender, paths, base, at, firstAt, session }): a commit by that author to that note with the same session,
// or without a trailer from firstAt until GROUP_GAP_MS after at (commit time), joins the seed and keeps its key and base,
// so a window that starts inside a change, or a commit pushed late, updates that change's row instead of adding one.
function groupChanges(commits, { now = Date.now(), arrived = () => now, bulk = () => false, relevant = () => true, seeds = [] } = {}) {
  const units = [], open = new Map(), byCommit = new Map(), seeded = new Map();
  // Seeds are matched before ordinary grouping and never closed by other commits, so a commit dated earlier (from an
  // offline device) cannot cut a late commit off its change.
  for (const seed of Array.isArray(seeds) ? seeds : []) {
    if (!seed || typeof seed.key !== "string" || !Array.isArray(seed.paths) || !seed.paths.length) continue;
    const unit = { type: "change", key: seed.key, session: seed.session || "", sender: seed.sender, path: seed.paths[0], paths: [...seed.paths], first: "", last: "", base: seed.base,
      at: seed.at || 0, firstAt: seed.firstAt || seed.at || 0, index: -1, shas: [], seeded: true, pushed: false };
    for (const path of unit.paths) { const key = `${unit.sender}\0${path}`; if (!seeded.has(key)) seeded.set(key, []); seeded.get(key).push(unit); }
  }
  const seedFor = (sender, path, session, at) => (seeded.get(`${sender}\0${path}`) || []).find(unit => (session ? unit.session === session : !unit.session && at >= unit.firstAt && at - unit.at < GROUP_GAP_MS));
  const senderOf = commit => (commit.login ? commit.login : `email:${String(commit.email || "").toLowerCase()}`);
  const join = (sha, unit) => { if (!byCommit.has(sha)) byCommit.set(sha, []); byCommit.get(sha).push(unit); };
  const close = (sender, path) => { const key = `${sender}\0${path}`, unit = open.get(key); if (unit) { unit.closed = true; open.delete(key); } };
  commits.forEach((commit, index) => {
    const parent = (commit.parents || [])[0] || "", sender = senderOf(commit);
    if (bulk(commit)) {
      const unit = { type: "bulk", key: `b:${commit.sha}`, sender, commit, base: parent, at: commit.at || 0, index, finished: true, shas: [commit.sha] };
      units.push(unit); join(commit.sha, unit);
      for (const entry of commit.paths || []) for (const path of [entry.path, entry.oldPath]) if (path) close(sender, path);
      return;
    }
    // The first trailer for a path wins: the sender lists the session typed most recently first.
    const sessions = new Map();
    for (const item of parseTrailers(commit.message)) if (!sessions.has(item.path)) sessions.set(item.path, item.session);
    for (const entry of commit.paths || []) {
      const path = entry.path, previous = entry.oldPath && entry.oldPath !== path ? entry.oldPath : "";
      if (!path || !relevant(path, previous)) continue;
      const session = sessions.get(path) || (previous ? sessions.get(previous) : "") || "";
      const key = `${sender}\0${previous || path}`;
      const seed = seedFor(sender, previous || path, session, commit.at || 0);
      if (seed) {
        if (!seed.pushed) { seed.pushed = true; seed.first = commit.sha; seed.index = index; units.push(seed); }
        if (!seed.paths.includes(path)) seed.paths.push(path);
        seed.path = path; seed.last = commit.sha; seed.at = Math.max(seed.at, commit.at || 0); seed.shas.push(commit.sha);
        // A rename carries the change to the new name.
        if (previous) { const renamed = `${sender}\0${path}`; seeded.set(renamed, [...(seeded.get(renamed) || []), seed]); }
        join(commit.sha, seed);
        continue;
      }
      let unit = open.get(key);
      // Without a trailer, "apart" counts in both directions: a commit dated well before the change (a backdated or
      // rebased commit, a device whose clock was behind, a commit of another branch) is not part of it. Before 0.1.0 any
      // earlier date continued the change, so such an edit vanished into the change's net diff, for example into the
      // author's creation of the page, and the merged change waited out a hold that its own date had already passed.
      const at = commit.at || 0, continues = unit && (session ? unit.session === session : !unit.session && at - unit.at < GROUP_GAP_MS && unit.firstAt - at < GROUP_GAP_MS);
      if (!continues) {
        if (unit) close(sender, previous || path);
        unit = { type: "change", key: session ? `s:${session}` : `c:${commit.sha}`, session, sender, path, paths: [path], first: commit.sha, last: commit.sha, base: parent, at, firstAt: at, index, shas: [] };
        units.push(unit);
      }
      if (previous) { open.delete(key); if (!unit.paths.includes(previous)) unit.paths.push(previous); }
      if (!unit.paths.includes(path)) unit.paths.push(path);
      unit.path = path; unit.last = commit.sha; unit.at = Math.max(unit.at, commit.at || 0); unit.shas.push(commit.sha);
      open.set(`${sender}\0${path}`, unit); join(commit.sha, unit);
    }
  });
  for (const unit of units) {
    if (unit.type !== "change") continue;
    const age = now - (Number(arrived(unit.last)) || now), hold = unit.session ? HOLD_MS : Math.max(HOLD_MS, GROUP_GAP_MS);
    unit.finished = Boolean(unit.closed) || now - unit.at >= STALE_MS || age >= hold;
    if (!unit.firstAt) { const first = commits[unit.index]; unit.firstAt = first?.at || unit.at; }
    delete unit.closed; delete unit.pushed;
  }
  return { units, commits: byCommit };
}

// mentionText lets the inbox find a mention row's line again by its ID after edits above it.
// diffKeys serves Notify's edit excerpts, which diff a block's old and new lines and words with the same algorithm.
// Whether two versions of a page say the same, by the rules edits are judged by: the body after front matter, with Orbit
// markers, white space and link destinations left out. The feed withdraws an edit row only when its episode's base and
// newest version say the same (the editor restored the text), never merely because a re-analysis found no row.
function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const plainText = text => squash(splitFrontmatter(text).body.split("\n").map(mentionText).map(linkless));
  return plainText(a) === plainText(b);
}
module.exports = { planBatch, analyzeBatch, groupChanges, rowId, mentionText, diffKeys, sameText, mayResend, notifyRound };
