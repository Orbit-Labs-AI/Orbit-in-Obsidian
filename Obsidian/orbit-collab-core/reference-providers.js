"use strict";

const { keyOf, pathKey, buildGraph } = require("./reference-graph");
const { isReviewDecision } = require("../orbit-core/collab/core-constants");

const PROVIDER_KEYS = Object.freeze(["kind", "category", "written", "follows", "list"]);
const FOLLOWS = Object.freeze(["rename", "archive", "restore", "delete"]);
const MAX_TODOS_PER_ITEM = 50;
const REVIEW_LINK = /\[\[([^\]|#]+)/;

const text = value => typeof value === "string" ? value : "";
const list = value => Array.isArray(value) ? value : [];
const done = status => status === "done" || status === "canceled";
const excerpt = (value, max = 60) => {
  const plain = text(value).replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, target, label) => label || target).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~>#]+/g, "").replace(/\s+/g, " ").trim();
  return plain.length > max ? plain.slice(0, max - 1) + "…" : plain;
};

function validProvider(provider) {
  if (!provider || typeof provider !== "object") throw new TypeError("A reference provider is an object.");
  for (const key of PROVIDER_KEYS) if (!(key in provider)) throw new TypeError("A reference provider declares " + key + ".");
  if (typeof provider.kind !== "string" || !/^[a-z][a-z-]{0,31}$/.test(provider.kind)) throw new TypeError("Invalid reference provider kind.");
  if (typeof provider.list !== "function") throw new TypeError("A reference provider lists its records.");
  for (const key of FOLLOWS) if (typeof provider.follows?.[key] !== "string" || !provider.follows[key]) throw new TypeError("A reference provider says how " + provider.kind + " follows a " + key + ".");
  return Object.freeze({ ...provider, follows: Object.freeze({ ...provider.follows }) });
}

function createRegistry(initial = []) {
  const providers = new Map();
  const registry = {
    register(provider) {
      const checked = validProvider(provider);
      if (providers.has(checked.kind)) throw new Error("A reference provider for " + checked.kind + " exists already.");
      providers.set(checked.kind, checked);
      return () => { if (providers.get(checked.kind) === checked) providers.delete(checked.kind); };
    },
    get: kind => providers.get(kind) || null,
    kinds: () => [...providers.keys()],
    declarations: () => [...providers.values()].map(provider => ({ kind: provider.kind, category: provider.category, written: provider.written, follows: provider.follows })),
    records(context) {
      const out = [];
      for (const provider of providers.values()) {
        let found = [];
        try { found = provider.list(context) || []; } catch (error) { context?.onProviderError?.(provider.kind, error); continue; }
        for (const record of found) out.push(record);
      }
      return out;
    },
  };
  for (const provider of initial) registry.register(provider);
  return registry;
}

function follow(context, path) {
  if (typeof path !== "string" || !path) return "";
  try { return context.resolve?.(path) || path; } catch { return path; }
}

function mayEdit(context, path) {
  try { return context.canEdit ? context.canEdit(path) !== false : true; } catch { return false; }
}

function nativeRecords(context) {
  return list(context.native).filter(record => record && typeof record.id === "string");
}

function childrenOf(records) {
  const children = new Map();
  for (const record of records) {
    const parent = text(record.parentId || record.values?.parentId);
    if (!parent) continue;
    const entry = children.get(parent);
    if (entry) entry.push(record.id); else children.set(parent, [record.id]);
  }
  return children;
}

function taskChain(record, children) {
  const values = record.values || {};
  const chain = [];
  for (const id of children.get(record.id) || []) chain.push(keyOf("task", id));
  for (const id of list(values.related)) chain.push(keyOf("task", id));
  for (const id of list(values.blockedBy)) chain.push(keyOf("task", id));
  if (values.decisionId) chain.push(keyOf("decision", values.decisionId));
  for (const id of list(values.mentions)) chain.push(keyOf("mention", id));
  return chain;
}

const nativeTasks = {
  kind: "task", category: "tasks", written: "person",
  follows: {
    rename: "The task's note and links follow Path moves when they are read (workspace.follow); a task in a note moves with its note.",
    archive: "A task in the archived note goes with it. A task elsewhere that links the note keeps a link marked Archive; when it loses its last live note it is listed in the impact dialog (keep, or archive as a lifecycle fact; task notes set orbit_archived).",
    restore: "Bringing the note back revives what its operation archived and clears the link marks.",
    delete: "As archive; a task is never deleted from Markdown by the lifecycle.",
  },
  list(context) {
    const records = nativeRecords(context).filter(record => record.nativeKind === "task" || (!record.nativeKind && record.kind === "task"));
    const journalTasks = list(context.journal?.task).filter(record => record && !records.some(item => item.id === record.id));
    const all = [...records, ...journalTasks];
    const children = childrenOf([...nativeRecords(context), ...journalTasks]);
    return all.map(record => {
      const values = record.values || {}, source = text(record.source?.path), native = Boolean(source);
      const container = native && context.personalTaskPath?.(source) === true;
      const refs = [];
      for (const link of list(values.links)) refs.push(follow(context, link));
      if (values.note && values.note !== source) refs.push(follow(context, values.note));
      const taskNote = native && context.taskNotePath?.(source) === true;
      const editable = native ? mayEdit(context, source) : true;
      return {
        kind: "task", id: record.id, category: "tasks", title: text(values.title),
        owner: text(values.owner), people: list(record.assignees).length ? record.assignees : values.assignee ? [values.assignee] : [],
        state: values.archived === true ? "archived" : "active", status: text(values.status), written: "person",
        home: native ? { path: source, subject: !container && !taskNote } : null,
        refs, chain: taskChain(record, children),
        may: { keep: true, archive: editable, delete: false },
        incharge: text(values.assignee) || text(values.owner),
        detail: { step: native ? (taskNote ? "field" : "fact") : "field", due: text(values.due), native },
      };
    });
  },
};

const mentions = {
  kind: "mention", category: "mentions", written: "person",
  follows: {
    rename: "A mention is text in its note and moves with it.",
    archive: "A mention goes with its note; the impact dialog can turn an open one into a task first (Keep).",
    restore: "Bringing the note back brings the mention back.",
    delete: "As archive.",
  },
  list(context) {
    return nativeRecords(context).filter(record => record.nativeKind === "mention" || record.nativeKind === "request").map(record => ({
      kind: "mention", id: record.id, category: "mentions", title: [...list(record.assignees).map(login => "@" + login), excerpt(record.values?.title, 80)].join(" ").trim(), owner: text(record.values?.owner),
      people: list(record.assignees), state: record.values?.archived === true ? "archived" : "active", status: text(record.values?.status), written: "person",
      home: { path: text(record.source?.path), subject: true }, refs: [], chain: [],
      may: { keep: false, archive: true, delete: false, rescue: !done(record.values?.status) && list(record.assignees).length > 0 },
      detail: { step: "none", request: record.nativeKind === "request", line: Number.isInteger(record.source?.line) ? record.source.line : -1 },
    }));
  },
};

function reviewPage(record) {
  const values = record.values || {};
  if (!isReviewDecision(values)) return "";
  const link = REVIEW_LINK.exec(text(values.rationale))?.[1]?.trim();
  return link ? (/\.md$/i.test(link) ? link : link + ".md") : "";
}

const decisions = {
  kind: "decision", category: "decisions", written: "person",
  follows: {
    rename: "Page links and block placements follow Path moves when shown; under decision format 2 the owner's next edit stores the moved path.",
    archive: "A decision placed or linked only in archived notes is listed in the impact dialog; Archive writes the existing archive flag (owner or admin).",
    restore: "Bringing the note back removes the flag that the operation wrote.",
    delete: "A deleted home page archives a document-bound decision by derivation (Decisions of deleted pages); Delete in the dialog purges it with a receipt (owner or admin).",
  },
  list(context) {
    const actor = text(context.actor), admin = context.admin === true;
    return list(context.journal?.decision).map(record => {
      const values = record.values || {}, owner = text(values.owner || record.owner);
      const refs = [];
      const page = reviewPage(record);
      if (page) refs.push(follow(context, page));
      for (const link of list(values.links)) if (link?.kind === "page") refs.push(follow(context, link.target));
      for (const home of list(context.decisionHomes?.(record.id))) refs.push(follow(context, home));
      const chain = [];
      if (values.taskId) chain.push(keyOf("task", values.taskId));
      for (const link of list(values.links)) if (link?.kind === "task" || link?.kind === "decision") chain.push(keyOf(link.kind, link.target));
      const permitted = admin || (Boolean(actor) && owner === actor);
      return {
        kind: "decision", id: record.id, category: page ? "reviews" : "decisions", title: text(values.title), owner,
        people: list(values.eligible), state: record.archived ? "archived" : "active", status: text(values.status), written: "person",
        home: null, refs, chain, may: { keep: true, archive: permitted, delete: permitted }, incharge: owner,
        detail: { step: "flag", heads: list(record.heads), review: Boolean(page), closesAt: text(values.closesAt) },
      };
    });
  },
};

const reviews = {
  kind: "review", category: "reviews", written: "derived",
  follows: {
    rename: "A review is the page's front matter and its review decision; both follow the page.",
    archive: "A review in flight settles with its page: archived pages are not reviewed and their review to-dos end.",
    restore: "The page's review state comes back with the page.",
    delete: "As archive.",
  },
  list(context) {
    return list(context.reviews).filter(row => row && text(row.path)).map(row => ({
      kind: "review", id: row.path, category: "reviews", title: text(row.title), owner: text(row.requester),
      people: list(row.reviewers), state: "active", status: text(row.state), written: "derived",
      home: { path: row.path, subject: true }, refs: [], chain: row.decisionId ? [keyOf("decision", row.decisionId)] : [],
      may: { keep: false, archive: true, delete: false }, detail: { step: "none" },
    }));
  },
};

const comments = {
  kind: "comment", category: "comments", written: "person",
  follows: {
    rename: "A document thread's anchor follows Path moves and the page's orbit_document_id (Anchor identity and states).",
    archive: "A document thread goes with its page; Keep leaves an open thread listed as open.",
    restore: "Bringing the page back brings its threads back.",
    delete: "Threads of a deleted page are archived by derivation; Delete in the dialog purges a thread with a receipt (author or admin).",
  },
  list(context) {
    const actor = text(context.actor), admin = context.admin === true;
    return list(context.journal?.comment).map(record => {
      const values = record.values || {}, author = text(values.owner || record.owner);
      const root = !values.parentId;
      const documentRoot = root && values.documentId === record.id;
      const of = !root ? keyOf("comment", values.parentId)
        : values.taskId ? keyOf("task", values.taskId) : values.decisionId ? keyOf("decision", values.decisionId) : "";
      const path = documentRoot ? follow(context, text(values.anchor?.path)) : "";
      const permitted = admin || (Boolean(actor) && author === actor);
      return {
        kind: "comment", id: record.id, category: "comments", title: [excerpt(values.text), documentRoot && excerpt(values.anchor?.quote || values.anchor?.exact || values.anchor?.text, 24) ? "· 「" + excerpt(values.anchor?.quote || values.anchor?.exact || values.anchor?.text, 24) + "」" : ""].join(" ").trim(), owner: author, people: author ? [author] : [],
        state: values.deleted === true || record.hidden ? "hidden" : "active", status: values.resolved ? "resolved" : "open", written: "person",
        home: documentRoot && path ? { path, subject: true } : null, refs: [], chain: [], of,
        may: { keep: documentRoot && !values.resolved, archive: true, delete: documentRoot && permitted, rescue: documentRoot && !values.resolved },
        incharge: author, detail: { step: documentRoot ? "none" : "none", heads: list(record.heads), thread: documentRoot },
      };
    });
  },
};

const ballots = {
  kind: "ballot", category: "decisions", written: "person",
  follows: { rename: "A ballot names its decision only.", archive: "A ballot follows its decision.", restore: "A ballot follows its decision.", delete: "A ballot is purged with its decision." },
  list(context) {
    return list(context.journal?.ballot).map(record => ({
      kind: "ballot", id: record.id, category: "decisions", owner: text(record.values?.owner), state: "active", written: "person",
      of: keyOf("decision", text(record.values?.decisionId)), may: { keep: false, archive: true }, detail: { step: "none" },
    }));
  },
};

const reactions = {
  kind: "reaction", category: "comments", written: "person",
  follows: { rename: "A reaction names its comment only.", archive: "A reaction follows its comment.", restore: "A reaction follows its comment.", delete: "A reaction is purged with its comment." },
  list(context) {
    return list(context.journal?.reaction).map(record => ({
      kind: "reaction", id: record.id, category: "comments", owner: text(record.values?.owner), state: "active", written: "person",
      of: keyOf("comment", text(record.values?.commentId)), may: { keep: false, archive: true }, detail: { step: "none" },
    }));
  },
};

const positions = {
  kind: "position", category: "background", written: "derived",
  follows: {
    rename: "A whiteboard position names a task ID, which a rename does not change.",
    archive: "A position of a task that no longer exists leaves the device's file at its next write (Whiteboard positions).",
    restore: "A position stays while its task is archived and shows again with it.",
    delete: "As archive.",
  },
  list(context) {
    return list(context.boards).filter(node => node && text(node.id)).map(node => ({
      kind: "position", id: node.id, category: "background", state: "active", written: "derived",
      of: keyOf("task", node.id), may: { keep: false, archive: true }, detail: { step: "none" },
    }));
  },
};

const anchors = {
  kind: "anchor", category: "background", written: "derived",
  follows: {
    rename: "An anchor hint names a comment topic; the thread's anchor follows the page.",
    archive: "Hints of threads that end are removed by Orbit Comments' rules (Store catalog: anchors).",
    restore: "A hint stays while its thread is archived.",
    delete: "As archive.",
  },
  list(context) {
    return list(context.anchors).filter(entry => entry && text(entry.topic)).map(entry => ({
      kind: "anchor", id: text(entry.file) || entry.topic, category: "background", state: "active", written: "derived",
      of: keyOf("comment", entry.topic), may: { keep: false, archive: true }, detail: { step: "none", path: text(entry.path) },
    }));
  },
};

function todoRows(context) {
  const rows = [];
  const push = (kind, id, people, category) => {
    for (const login of list(people).slice(0, MAX_TODOS_PER_ITEM)) {
      if (typeof login !== "string" || !login) continue;
      rows.push({ kind: "todo", id: keyOf(kind, id) + ">" + login, category, owner: login, people: [login], state: "active", written: "derived",
        of: keyOf(kind, id), may: { keep: false, archive: true }, detail: { step: "none", login, item: keyOf(kind, id) } });
    }
  };
  for (const record of nativeRecords(context)) {
    if (record.values?.archived === true || done(record.values?.status)) continue;
    if (record.nativeKind === "mention" || record.nativeKind === "request") push("mention", record.id, record.assignees, "notifications");
    else push("task", record.id, record.assignees, "notifications");
  }
  for (const row of list(context.reviews)) if (row && text(row.path) && ["requested", "changes-requested"].includes(row.state)) push("review", row.path, row.reviewers, "notifications");
  for (const record of list(context.journal?.decision)) {
    if (record.archived || record.values?.status !== "open") continue;
    push("decision", record.id, record.values?.eligible, "notifications");
  }
  return rows;
}

const todos = {
  kind: "todo", category: "notifications", written: "derived",
  follows: {
    rename: "A to-do is derived from its item and shows it at its current path.",
    archive: "A to-do ends when its item is archived; a kept item keeps its to-dos.",
    restore: "A to-do comes back with its item.",
    delete: "As archive.",
  },
  list: todoRows,
};

const reminders = {
  kind: "reminder", category: "reminders", written: "derived",
  follows: {
    rename: "A reminder is derived from its item.",
    archive: "A reminder ends with its item; the device's receipts of it expire with account state.",
    restore: "A reminder comes back with its item.",
    delete: "As archive.",
  },
  list(context) {
    const rows = [];
    for (const record of nativeRecords(context)) {
      if (!record.values?.due || done(record.values?.status) || record.values?.archived === true) continue;
      const kind = record.nativeKind === "mention" || record.nativeKind === "request" ? "mention" : "task";
      rows.push({ kind: "reminder", id: keyOf(kind, record.id) + ">due", category: "reminders", state: "active", written: "derived",
        of: keyOf(kind, record.id), people: list(record.assignees), may: { keep: false, archive: true }, detail: { step: "none", due: record.values.due } });
    }
    for (const record of list(context.journal?.decision)) {
      if (record.archived || record.values?.status !== "open" || !record.values?.closesAt) continue;
      rows.push({ kind: "reminder", id: keyOf("decision", record.id) + ">due", category: "reminders", state: "active", written: "derived",
        of: keyOf("decision", record.id), people: list(record.values?.eligible), may: { keep: false, archive: true }, detail: { step: "none", due: record.values.closesAt } });
    }
    return rows;
  },
};

const packed = {
  kind: "packed", category: "background", written: "person",
  follows: {
    rename: "A packed thread names its page by path; Path moves resolve it.",
    archive: "Packed records go with their page; the pack is never rewritten.",
    restore: "Bringing the page back brings its packed records back.",
    delete: "Packed records of a deleted page stay in their pack until the journal's retention drops the pack.",
  },
  list(context) {
    const out = [], seen = new Set(list(context.journal?.comment).map(record => record.id));
    for (const topic of list(context.cold)) {
      if (topic?.kind !== "thread" || !text(topic.path) || !text(topic.id) || seen.has(topic.id)) continue;
      seen.add(topic.id);
      out.push({
        kind: "comment", id: topic.id, category: "background", title: "", owner: "", people: [], state: "active", status: "", written: "person",
        home: { path: follow(context, text(topic.path)), subject: true }, refs: [], chain: [], of: "",
        may: { keep: false, archive: true, delete: false, rescue: false }, incharge: "", detail: { step: "none", packed: true },
      });
    }
    return out;
  },
};

function builtInProviders() {
  return [nativeTasks, mentions, decisions, reviews, comments, ballots, reactions, positions, anchors, todos, reminders, packed];
}

function documentState(context, path) {
  try {
    const status = context.status?.(path);
    const state = status?.state;
    if (state === "live") return context.archived?.(path) ? "archived" : "live";
    if (state === "archived") return "archived";
    if (state === "deleted") return "deleted";
    const tomb = context.tombstone?.(path);
    if (tomb) return tomb.action === "delete" ? "deleted" : "archived";
    return "missing";
  } catch { return "missing"; }
}

function graphOf(context, registry) {
  const records = registry.records(context);
  const documents = new Map();
  const note = (path, extra = {}) => {
    const key = pathKey(path);
    if (!key || documents.has(key)) return;
    const live = context.exists?.(path) === true;
    const state = live ? (context.archived?.(path) ? "archived" : "live") : documentState(context, path);
    documents.set(key, { path, state, ...extra });
  };
  for (const file of list(context.files)) {
    const path = text(file?.path);
    if (!path) continue;
    const attachment = file.attachment === true;
    documents.set(pathKey(path), { path, state: context.archived?.(path) ? "archived" : "live", attachment, managed: file.managed === true, owner: text(file.owner) });
  }
  for (const record of records) {
    if (record.home?.path) note(record.home.path);
    for (const ref of list(record.refs)) note(ref);
  }
  const links = [], uses = [];
  for (const entry of list(context.links)) {
    if (!entry || !entry.from || !entry.to) continue;
    note(entry.to, { attachment: entry.attachment === true });
    if (entry.attachment) uses.push({ from: entry.from, to: entry.to });
    else links.push({ from: entry.from, to: entry.to });
  }
  return buildGraph({ documents: [...documents.values()], records, links, uses });
}

module.exports = { createRegistry, builtInProviders, validProvider, graphOf, documentState, reviewPage, FOLLOWS };
