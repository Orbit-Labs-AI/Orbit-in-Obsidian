"use strict";

const { Component, Notice, setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const permissions = require("../../orbit-collab-core/permissions");
const { canEdit, PERMISSIONS } = permissions;
const { t, language } = require("../../orbit-core/runtime/i18n");
const { dateField } = require("../../orbit-collab-core/date-picker");
const { createLiveEditor } = require("../../orbit-collab-core/live-editor");
const { flashElement } = require("../../orbit-core/collab/flash");
const { observedItem, stable, changeIn } = require("../../orbit-collab-core/history-store");
const { ChangeRuns } = require("../../orbit-collab-core/history-runs");
const { documentEvents, documentLifecycle, deletedDocument } = require("../../orbit-core/collab/notification-links");
const {
  pickTasks, pickDecision, pickNotes, taskItem, statusChip, chipList, tokenField,
  comboField, frequencyField, formatFrequency, PRIORITY_TONES,
} = require("../../orbit-collab-core/pickers");
const { STATUSES, PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { newId } = require("../../orbit-core/runtime/ids");
const { safeNotePath } = require("../../orbit-core/storage/vault-paths");
const {
  VIEW_TYPE, TASK_FIELDS, PERMISSION_LABELS, DEFAULT_TASK, element, input, select, property, titleCase,
  conflicted, same, copy, short, dateTime, taskTitle, friendly, richText, sourceMarkdown,
  renderMarkdown, fieldLabel, fieldValue, canWriteTask, firstRank, changedFields, assertUnchanged,
  renderConflicts, canShowStatus, assigneesOf, errorText, isOverdue, dueLabel, subtaskProgress, taskLocation,
  openTaskLocation, commentsApi, commentsPlaceholder, localDay, options, collator,
  followTasks, chip, kitControls, memberLabelMap, compareTasks, rank, adminState, MENTION_KINDS,
  documentLinks, taskFields, noteName, holdsRelated, plainTitleOf, taskIndexOf, memberTaskNotePath,
  docPolicyOf, noteAccessRefusal, assertNoteAccess, taskCreateTargetPath, isQuarantinedTask,
} = require("./ui");
const {
  BoardModal, kitButton, kitField, sortableList, savingControl,
  draftTasks, relatedLinkState, relationRefuser, addRelation, removeRelation, relatedTasks,
} = require("./modals");
const { breadcrumb, fileName, coldRecord, retryCold, linkedDecisionStates, watchVotes } = require("./panels");

const docState = () => require("../../orbit-core/collab/document-state");
const ACTIVITY_DEADLINE_MS = 15000, MAX_LINKS = 20;
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const CONVERT_FIELDS = new Set(["title", "description", "status", "assignee", "priority", "due", "labels", "project", "cycle"]);
const INLINE_FIELDS = new Set(["title", "status", "assignee"]);
const SAVE_LABELS = {
  status: "Change status", priority: "Change priority", due: "Change due date", links: "Link document",
  note: "Link document", labels: "Change labels", project: "Change project", cycle: "Change cycle",
  parentId: "Change parent task", decisionId: "Change linked decision", blockedBy: "Change prerequisites",
  permission: "Change permissions", archived: "Change status",
};
const ACTIVITY = {
  "create-task-completed": "Created the task", "accept-candidate-completed": "Accepted it as a task",
  "task-update-completed": "Updated the task", "tasks-api-toggle-completed": "Changed completion",
  "source-edit-completed": "Edited the source text", "native-bases-reconcile-completed": "Changed completion",
  "apply-decision-completed": "Applied a decision outcome", "pin-source-completed": "Pinned the source block",
  "tasks-rolled": "Moved to {name}", "tasks-returned": "Moved back to the task list",
};
const DOC_EVENT_TEXT = {
  source: {
    moved: "Source note “{from}” moved to “{to}”",
    deleted: "Source note “{from}” was deleted",
    restored: "Source note “{from}” was restored",
  },
  related: {
    moved: "Related document “{from}” moved to “{to}”",
    deleted: "Related document “{from}” was deleted",
    restored: "Related document “{from}” was restored",
  },
};
const OBSERVATIONS = new Set(["source-observation", "initial-index"]);
const DETAIL_ELS = [
  "chips", "meta", "banner", "main", "side", "summary", "documents", "subtasks", "prerequisites",
  "relatedSection", "mentions", "discussionSection", "threadActions", "thread", "history",
  "historyBadge", "conflictsEl", "activityEl", "footerStart", "footerEnd",
];
const relationsBySnap = new WeakMap();
const conversionsByPlugin = new WeakMap();
let panelSerial = 0;

function taskRelations(snapshot) {
  const known = relationsBySnap.get(snapshot);
  if (known) return known;
  const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
  const children = new Map(), blocking = new Map(), converted = new Map(), holders = new Map();
  const push = (map, k, v) => (map.get(k) || map.set(k, []).get(k)).push(v);
  for (const task of tasks) {
    const v = task?.values;
    if (!v) continue;
    if (v.parentId && v.parentId !== task.id) push(children, v.parentId, task);
    if (Array.isArray(v.blockedBy)) for (const id of new Set(v.blockedBy)) if (id && id !== task.id) push(blocking, id, task);
    if (!task.source?.managed) continue;
    if (v.sourceId && !converted.has(v.sourceId)) converted.set(v.sourceId, task);
    for (const id of Array.isArray(v.mentions) ? v.mentions : []) if (!holders.has(id)) holders.set(id, task);
  }
  const index = taskIndexOf(tasks);
  const rel = { index, byId: index?.byId || new Map(tasks.map(tk => [tk.id, tk])), children, blocking, converted, holders, decisions: null };
  if (snapshot && typeof snapshot === "object") relationsBySnap.set(snapshot, rel);
  return rel;
}

const decisionOf = (snap, rel, id) => (rel.decisions ||= new Map((snap?.decisions || []).map(r => [r.id, r]))).get(id) || null;
const conversionsOf = p => conversionsByPlugin.get(p) || conversionsByPlugin.set(p, new Map()).get(p);
const conversionPending = (p, id) => Boolean(id) && conversionsOf(p).has(id);
const inWeek = () => { const d = new Date(); d.setDate(d.getDate() + 7); return localDay(d); };
const realTasks = snap => snap.tasks.filter(tk => !MENTION_KINDS.includes(tk.nativeKind));
const usedLabels = snap => [...new Set(snap.tasks.filter(tk => !conflicted(tk)).flatMap(tk => tk.values.labels || []))].sort();
const isInlineTask = rec => Boolean(rec?.source && !rec.source.managed && !rec.source.documentTask);
const mergeOrder = (cur, picked, lim = Infinity) => [...cur.filter(id => picked.includes(id)), ...picked.filter(id => !cur.includes(id))].slice(0, lim);
const priorityEntries = () => PRIORITY_ORDER.map(id => [id, titleCase(id)]);
const permEntries = () => PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]);
const statusPatch = (v, next) => next === "archived" ? { archived: true } : { status: next, ...(v.archived ? { archived: false } : {}) };
const qBtn = (p, label, onClick, { icon = "plus", mods = ["quiet", "small"], focus = "", ...rest } = {}) => {
  const b = kitButton(p, label, onClick, { icon, mods, ...rest });
  if (focus) b.dataset.focusKey = focus;
  return b;
};

function usedProjects(plugin, snap) {
  const root = plugin.prefs?.projectRoot || require("./view-options").projectRootOf();
  const folders = (plugin.app.vault?.getAbstractFileByPath?.(root)?.children || []).filter(c => Array.isArray(c.children)).map(c => c.name);
  return [...new Set([...snap.tasks.filter(tk => !conflicted(tk)).map(tk => tk.values.project), ...folders].filter(Boolean))].sort(collator().compare);
}

function statusChoices({ inline = false, archivable = true, current = "" } = {}) {
  const ids = inline ? ["todo", "done"] : [...STATUSES, ...(archivable ? ["archived"] : [])];
  if (current && !ids.includes(current)) ids.push(current);
  return ids.map(id => [id, titleCase(id)]);
}

function kitBlock(parent, label, build, { wide = false, className = "", field = "" } = {}) {
  const wrap = element(parent, "div", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  const name = element(wrap, "span", "orbit-ui-field-label", label);
  name.id = `orbit-board-field-${++panelSerial}`;
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-labelledby", name.id);
  build(wrap);
  return wrap;
}

const taskRow = (rec, id) => rec ? { ...taskItem(rec), chip: statusChip(rec) } : { id, title: t("Unavailable task"), chip: { text: t("Unavailable"), tone: "gray" } };
function taskListRow(rec, id, open) {
  const row = taskRow(rec, id);
  return {
    id, icon: "circle-dot", title: row.title, meta: row.meta, chip: row.chip,
    people: rec ? assigneesOf(rec) : [], status: rec?.values.status || "",
    unavailable: !rec, onOpen: open, hint: open ? t("Open details") : "",
  };
}

function documentRow(path, open, info = null) {
  const folder = String(path).split("/").slice(0, -1).join("/");
  const { DOCUMENT_STATE_LOOKS, documentStateLabel } = docState();
  const look = DOCUMENT_STATE_LOOKS[info?.state];
  if (info?.state === "deleted") {
    return {
      id: path, icon: look.icon, title: noteName(path), meta: folder ? friendly(folder) : "",
      chip: { text: t(look.text), tone: look.tone }, unavailable: true, hint: documentStateLabel(info),
    };
  }
  const row = {
    id: path, icon: look ? look.icon : "file-text", title: noteName(path), meta: folder ? friendly(folder) : "",
    hint: friendly(String(path).replace(/\.md$/i, "")), onOpen: open, openLabel: "Open linked note",
  };
  return look ? { ...row, chip: { text: t(look.text), tone: look.tone }, hint: documentStateLabel(info) } : row;
}

function pickRelatedTasks(app, plugin, { kind, ends, exclude, selected = [], multiple = false, title, tasks = null, onApply }) {
  const snap = plugin.snapshot(), refusal = relationRefuser(snap, tasks || snap.tasks);
  pickTasks(app, {
    tasks: realTasks(snap), exclude, selected, multiple, title: t(title),
    ...(multiple ? { applyLabel: t("Apply") } : {}),
    describe: task => { const [from, to] = ends(task), r = refusal(kind, from, to); return r ? { ...taskRow(task), disabled: true, hint: r } : taskRow(task); },
    onApply,
  });
}

function renderDocList(plugin, app, box, { links, single, editable, exclude, focusKey, empty = "", run, openDoc, onMove, onRemove, onAdd, addParent = box, addFocus = "" }) {
  const max = single ? 1 : MAX_LINKS, states = docState().documentStates(app);
  if (editable && links.length < max && addParent !== box) {
    const add = qBtn(addParent, "Link document", () => pickNotes(app, {
      exclude, max: max - links.length,
      note: single ? t("This task links one document; tasks in member task notes link several.") : "",
      onApply: paths => onAdd(paths, add, max),
    }), { focus: addFocus });
  }
  sortableList(plugin, box, {
    focusKey, empty, removeLabel: "Unlink document", run, onMove, onRemove,
    rows: links.map(p => { const info = states.stateOf(p); return documentRow(p, () => openDoc(info.state === "archived" && info.path ? info.path : p), info); }),
  });
  if (editable && links.length < max && addParent === box) {
    const add = qBtn(box, "Link document", () => pickNotes(app, {
      exclude, max: max - links.length,
      note: single ? t("This task links one document; tasks in member task notes link several.") : "",
      onApply: paths => onAdd(paths, add, max),
    }), { focus: addFocus });
  }
}

function makeRichField(field, plugin, parent, value, onChange) {
  if (field === "labels") return tokenField(parent, { value: value || [], suggestions: () => usedLabels(plugin.snapshot()), placeholder: t("Add a label…"), label: t("Labels"), onChange });
  if (field === "project") {
    return comboField(parent, {
      value: value || "", options: () => usedProjects(plugin, plugin.snapshot()),
      placeholder: t("Choose a project"), label: t("Project"), createLabel: "New project “{name}”", onChange,
    });
  }
  return frequencyField(parent, { value: value || "", label: t("Cycle"), onChange });
}

function clampMarkdown(plugin, parent, text, sourcePath, owner, state, className) {
  const clamp = element(parent, "div", `orbit-ui-markdown orbit-ui-clamp ${className}`);
  renderMarkdown(plugin, clamp, text, sourcePath, owner);
  const longText = String(text || "").length > 360 || String(text || "").split("\n").length > 7;
  let more = null;
  const sync = () => {
    clamp.classList.toggle("is-expanded", !longText || Boolean(state.expanded));
    if (more) { more.textContent = t(state.expanded ? "Show less" : "Show more"); more.setAttribute("aria-expanded", String(Boolean(state.expanded))); }
  };
  if (longText) {
    more = qBtn(parent, state.expanded ? "Show less" : "Show more", () => { state.expanded = !state.expanded; sync(); }, { icon: "" });
    more.classList.add("orbit-ui-more");
  }
  sync();
  return clamp;
}

function personChip(plugin, parent, login, onClick) {
  const name = login ? memberLabelMap(plugin.snapshot()).get(login) || login : t("Unassigned");
  const node = onClick ? kit.button(parent, { label: name, variant: "quiet", onClick }) : kit.el(parent, "span", "orbit-board-person-chip");
  node.classList.add("orbit-board-person");
  const avatar = plugin.provider()?.renderPerson?.(node, login);
  if (avatar) node.prepend(avatar);
  if (!onClick) kit.el(node, "span", "orbit-board-person-name", name);
  return node;
}

function pickAssignees(plugin, task, run) {
  const api = plugin.provider();
  if (!api || (task.source ? typeof api.pickMembers !== "function" : typeof api.pickMember !== "function")) {
    void run(async () => { await plugin.readyProvider(true); });
    return;
  }
  const save = sel => run(async () => {
    const { api: cur, current: live } = await guardTaskWrite(plugin, plugin.app, task.id, {
      missingMsg: "This task is no longer available.",
      check: c => same(assigneesOf(c), assigneesOf(task)),
    });
    await cur.mutate("task", live.id, live.source ? { assignees: sel } : { assignee: sel[0] || "" }, { expectedHeads: live.heads });
  });
  if (task.source) api.pickMembers(assigneesOf(task), save);
  else api.pickMember(sel => save(sel ? [sel] : []), true);
}

async function openSourceById(plugin, id) {
  const api = plugin.provider();
  if (!api) throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
  await api.workspace.openSource(id);
}

async function guardTaskWrite(plugin, app, id, { resolve = false, check = null, missingMsg = "The task changed since it was displayed. Review it and try again.", follow = false } = {}) {
  const api = await plugin.readyProvider(true), raw = api.get("task", id);
  const cur = follow && raw ? followTasks(api, [raw])[0] : raw;
  if (!cur || (!resolve && (conflicted(cur) || cur.lifecycle))) throw new Error(missingMsg);
  if (isQuarantinedTask(plugin.snapshot(), cur)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) }));
  if (!canWriteTask(cur, api.getActor(), resolve)) throw new Error("You do not have permission to edit this item.");
  if (cur.source?.path) await assertNoteAccess(app, api, cur.source.path, { action: "edit", doc: docPolicyOf(cur) });
  if (check && !check(cur)) throw new Error("The task changed since it was displayed. Review it and try again.");
  return { api, current: cur };
}

function documentControls(plugin, parent, record, { compact = false, owner } = {}) {
  const api = plugin.provider(), path = record.source?.path;
  if (!path || record.source.managed || typeof api?.workspace?.updateDocument !== "function") return null;
  const { readDocument, DOCUMENTS_CHANGED } = require("../../orbit-core/collab/document-store");
  const section = element(parent, compact ? "div" : "details", `orbit-board-document-controls${compact ? " is-compact" : ""}`);
  if (!compact) element(section, "summary", "orbit-board-help", "Source document properties");
  element(section, "p", "orbit-board-help", "These properties apply to the whole source document. Contributors are separate from ownership; only the explicit owner can change permissions.");
  const controls = new Map(), actor = api.getActor();
  let hash = record.source.documentHash, shown, saving = false, refresh = false;
  const policy = cur => {
    const doc = readDocument(plugin.app, path);
    return doc.state === "absent" ? { ...doc, ...docPolicyOf(cur), priority: cur.values.priority } : doc;
  };
  const allowed = (doc, field) => doc.state !== "loading" && canEdit(doc, actor) && (field !== "permission" || permissions.canChangePolicy(doc, actor));
  const draw = doc => {
    shown = doc;
    const refused = noteAccessRefusal(plugin.app, plugin.provider(), path, { action: "edit", actor, doc });
    for (const [field, ctrl] of controls) {
      ctrl.value = doc[field] || (field === "priority" ? "none" : "team");
      ctrl.disabled = !plugin.canWrite() || plugin.provider()?.getActor() !== actor || !allowed(doc, field) || Boolean(refused);
      ctrl.title = refused?.text || (doc.state === "loading" ? t("Access rules are still loading. Wait a moment and try again.") : "");
    }
  };
  for (const [field, entries] of [["priority", PRIORITIES.map(id => [id, titleCase(id)])], ["permission", permEntries()]]) {
    const ctrl = select(property(section, fieldLabel(field)), entries, "");
    controls.set(field, ctrl);
    ctrl.addEventListener("change", () => {
      if (saving) return;
      const next = ctrl.value, baseline = shown;
      void plugin.run("Update document properties", async () => {
        saving = true;
        for (const input of controls.values()) input.disabled = true;
        try {
          const live = await plugin.readyProvider(true), cur = live.get("task", record.id);
          if (!cur || cur.source?.path !== path || live.getActor() !== actor) throw new Error("The task changed since it was displayed. Review it and try again.");
          const doc = policy(cur);
          if (doc.state === "loading") throw new Error("Access rules are still loading. Wait a moment and try again.");
          if (!allowed(doc, field)) throw new Error("You do not have permission to edit this item.");
          await assertNoteAccess(plugin.app, live, path, { action: "edit", actor, doc });
          if (typeof live.workspace.updateDocument !== "function") throw new Error("Update and enable Orbit Identity first.");
          const result = await live.workspace.updateDocument(path, { [field]: next }, hash, { policyRevision: baseline.revision });
          hash = result?.documentHash || hash;
          shown = { ...baseline, [field]: next, revision: result?.policyRevision ?? baseline.revision };
        } catch (error) {
          refresh = true;
          if (error?.code === "CONFLICT") throw new Error("The document properties changed elsewhere. Review the current values before trying again.");
          throw error;
        } finally {
          saving = false;
          draw(refresh ? policy(plugin.provider()?.get("task", record.id) || record) : shown);
          refresh = false;
        }
      }, ctrl);
    });
  }
  draw(policy(record));
  owner?.registerEvent(plugin.app.workspace.on(DOCUMENTS_CHANGED, ({ paths } = {}) => {
    if (paths && !paths.includes(path)) return;
    if (saving) refresh = true;
    else draw(policy(record));
  }));
  return section;
}

const differing = (a = {}, b = {}) => Object.keys(a).filter(k => k !== "values" && k !== "source" && a[k] !== undefined && b[k] !== undefined && stable(a[k]) !== stable(b[k]));

function observedChange(entry, id) {
  const find = list => Array.isArray(list) ? list.find(i => i?.id === id) : undefined;
  const full = [find(entry.before), find(entry.after)], [before, after] = full.map(observedItem);
  if (!before && !after) return null;
  if ((!before || !after) && full.find(Boolean)?.source?.stable === false) return null;
  if (!before) return { text: entry.action === "initial-index" ? "First recorded" : "Appeared in the source" };
  if (!after) return { text: "Removed from the source" };
  const item = differing(before, after), src = differing(before.source, after.source), changed = new Set(differing(before.values, after.values));
  if (!item.length && !src.length && !changed.size) return null;
  if (item.includes("assignees")) changed.add("assignee");
  if (item.includes("parentId")) changed.add("parentId");
  const moved = src.includes("path");
  if (moved && before.values?.note === before.source.path && after.values?.note === after.source.path) changed.delete("note");
  const fields = TASK_FIELDS.filter(f => changed.has(f));
  if (fields.length) return { fields };
  if (moved) return { text: "Source moved to {name}", name: noteName(after.source.path) };
  return { text: src.includes("text") ? "The source text changed" : "The source document changed" };
}

function extraDocRows(app, api, record, since = "") {
  if (!record) return [];
  const links = documentLinks(record), paths = links.map(p => [p, "related"]), note = record.values?.note;
  if (note && note !== record.source?.path && !links.includes(note)) paths.push([note, "source"]);
  const rows = [], seenM = new Set(), seenL = new Set(), moves = api?.moves, lc = documentLifecycle(app);
  const label = (p, o) => noteName(p) !== noteName(o) ? noteName(p) : String(p).replace(/\.md$/i, "");
  for (const [path, kind] of paths) {
    if (typeof path !== "string" || !path) continue;
    const copyMap = DOC_EVENT_TEXT[kind];
    if (typeof moves?.history === "function" && !seenM.has(path)) {
      seenM.add(path);
      let chain = [];
      try { chain = moves.history(path) || []; } catch {}
      for (const m of chain) {
        const at = new Date(m.at).toISOString();
        if (!since || at >= since) rows.push({ at, actor: m.login || "", text: copyMap.moved, from: label(m.from, m.to), to: label(m.to, m.from), moved: true });
      }
    }
    if (lc && !seenL.has(path)) {
      seenL.add(path);
      for (const e of documentEvents(app, path, lc)) {
        if (e.event !== "deleted" && e.event !== "restored") continue;
        const at = new Date(e.at).toISOString();
        if (!since || at >= since) rows.push({ at, actor: e.by || "", text: copyMap[e.event], from: noteName(e.path || path), lifecycle: true });
      }
    }
  }
  return rows;
}

async function activityEntries(plugin, app, id) {
  const api = plugin.provider(), rec = api?.get?.("task", id);
  let audit = [];
  if (typeof api?.workspace?.history === "function") {
    try { audit = await api.workspace.history(id, 200); }
    catch (cause) { throw require("../../orbit-core/runtime/error-text").memberError(t("History could not be read."), cause); }
  }
  const intents = new Map(audit.map(e => [e.id, e])), obs = [], runs = new ChangeRuns();
  for (const e of [...audit].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!OBSERVATIONS.has(e.action)) { runs.end({ taskId: id }); continue; }
    const ch = observedChange(e, id);
    if (!ch || (e.action === "initial-index" && obs.length) || runs.repeats(id, changeIn(e, id), Date.parse(e.at))) continue;
    obs.push({ ...ch, at: e.at, actor: e.observedBy || "", observed: true });
  }
  let entries = [
    ...audit.filter(e => ACTIVITY[e.action]).map(e => ({
      at: e.at, actor: e.actor || e.observedBy || "", text: ACTIVITY[e.action],
      fields: Object.keys(intents.get(e.intent)?.patch || {}), name: typeof e.to === "string" ? noteName(e.to) : "",
    })),
    ...obs.reverse(),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (!entries.length) {
    entries = (rec?.history || []).map((ev, i) => ({
      at: ev.at, actor: ev.by || ev.actor, admin: Boolean(ev.by) || ev.admin === true,
      text: i ? "Updated the task" : "Created the task", fields: i ? Object.keys(ev.patch || {}) : [],
    })).reverse();
  }
  const shown = followTasks(api, [rec].filter(Boolean))[0];
  const since = [...audit.map(e => e.at), ...(rec?.history || []).map(e => e.at)].filter(at => typeof at === "string").sort()[0] || "";
  return [...entries, ...extraDocRows(app, api, shown, since)].sort((a, b) => b.at.localeCompare(a.at));
}

async function renderActivity(plugin, app, id, list, current) {
  const { createLoadState } = require("../../orbit-core/ui/load-state");
  const { loadSurface } = require("../../orbit-core/ui/loading");
  list.replaceChildren();
  const holder = { load: null };
  const surface = loadSurface(list, {
    skeleton: { shape: "rows", count: 3, avatar: true },
    label: t("Loading history…"),
    render: (host, entries) => {
      const api = plugin.provider();
      for (const e of entries.slice(0, 40)) {
        const row = element(host, "div", `orbit-board-activity-row${e.observed ? " is-observed" : ""}`);
        if (e.observed) {
          const mark = element(row, "span", "orbit-board-activity-icon"), label = api?.getMembers?.().find(m => m.id === e.actor)?.label;
          setIcon(mark, "eye");
          mark.setAttribute("role", "img");
          mark.setAttribute("aria-label", t("Recorded by {name}'s device; who made the change is unknown", { name: label && label !== e.actor ? `${label} (@${e.actor})` : `@${e.actor}` }));
        } else if (e.actor) api?.renderPerson?.(row, e.actor);
        if (e.admin) chip(row, "Admin", "purple", { className: "orbit-board-activity-admin" });
        const known = [...new Set((e.fields || []).filter(f => TASK_FIELDS.includes(f) || f === "assignees").map(f => f === "assignees" ? "assignee" : f))];
        element(row, "span", "orbit-board-activity-text").textContent = known.length
          ? t(e.observed ? "{fields} changed" : "Changed {fields}", { fields: known.map(fieldLabel).join(t(", ")) })
          : t(e.text, { name: e.name, from: e.from, to: e.to });
        const time = element(row, "time", "orbit-board-activity-time");
        time.textContent = kit.relativeTime(e.at);
        time.title = dateTime(e.at);
      }
    },
    renderEmpty: host => { element(host, "p", "orbit-board-dialog-empty", "No recorded activity yet."); },
    retry: () => holder.load?.retry(),
  });
  holder.load = createLoadState({
    isEmpty: entries => !entries?.length,
    onChange: snap => { if (current()) surface.update(snap); else { surface.destroy(); queueMicrotask(() => holder.load.destroy()); } },
  });
  return holder.load.request(() => activityEntries(plugin, app, id));
}

class TaskEditorModal extends BoardModal {
  constructor(plugin, record = null, defaults = {}, opts = {}) {
    super(plugin);
    this.record = record ? copy(record) : null;
    this.id = record?.id || newId();
    this.defaults = defaults;
    this.options = opts;
    this.candidate = opts.convert ? copy(opts.convert) : null;
    this.done = opts.done || null;
    this.saving = false;
    this.error = "";
  }

  leaveDescription(wrap) {
    const sel = "input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const focusable = [...this.modalEl.querySelectorAll(sel)].filter(n => !wrap.contains(n) && n.getClientRects().length > 0);
    const following = wrap.ownerDocument.defaultView?.Node?.DOCUMENT_POSITION_FOLLOWING ?? 4;
    (focusable.find(n => wrap.compareDocumentPosition(n) & following) || this.primary || this.modalEl).focus();
  }

  onOpen() {
    this.draftActor = this.plugin.provider()?.getActor();
    this.showError = () => this.updateLive();
    this.render();
    this.watch(() => this.updateLive());
  }

  supports(field) {
    if (this.candidate) return CONVERT_FIELDS.has(field);
    if (this.inline) return INLINE_FIELDS.has(field);
    if (field === "links") return !this.record || !this.record.source || (this.record.source.managed && !this.record.source.documentTask);
    if (field === "children") return !this.record;
    if (field === "related") return !this.record || holdsRelated(this.record);
    return true;
  }

  render() {
    this.contentEl.replaceChildren();
    this.save = this.primary = null;
    if (this.editorOwner) this.renderOwner.removeChild(this.editorOwner);
    this.editorOwner = new Component();
    this.renderOwner.addChild(this.editorOwner);
    const convert = Boolean(this.candidate), record = this.record;
    this.inline = isInlineTask(record);
    this.mount(convert ? "Convert to task" : record ? (conflicted(record) ? "Resolve task conflicts" : "Edit task") : this.defaults.parentId ? "New subtask" : "New task");
    this.contentEl.classList.add("orbit-board-task-editor");
    const snap = this.plugin.snapshot(), known = taskRelations(snap);
    this.base = copy(record?.values || {});
    this.dueSuggested = !record && !Object.hasOwn(this.defaults, "due");
    const initial = {
      ...copy(DEFAULT_TASK),
      ...(record ? this.base : { assignee: snap.actor || "", rank: firstRank(snap.tasks, this.id), ...(this.dueSuggested ? { due: inWeek() } : {}), ...this.defaults }),
    };
    const parentTask = !record && this.defaults.parentId ? known.byId.get(this.defaults.parentId) : null;
    if (parentTask) element(this.hero, "p", "orbit-ui-meta").textContent = t("Subtask of {title}", { title: taskTitle(parentTask) });
    if (convert) this.renderSourceLink();
    Object.assign(this, {
      selectedAssignees: [...(record?.assignees || (!record && initial.assignees) || (initial.assignee ? [initial.assignee] : []))],
      conflictBase: copy(record?.conflicts || {}), fields: {}, wraps: {}, resolutions: {},
      statusValue: initial.status || "todo", archivedValue: Boolean(initial.archived), rankValue: initial.rank,
      links: record ? documentLinks(record) : [], related: [...(record?.values.related || [])],
      children: [], blockedBy: [...(initial.blockedBy || [])], parentValue: initial.parentId || "", decisionValue: initial.decisionId || "",
    });
    this.initialLinks = [...this.links];
    this.initialRelated = [...this.related];
    this.incoming = record ? relatedTasks(snap, record, known.index).filter(id => !this.related.includes(id)) : [];
    this.live = this.statusLine();
    this.latest = element(this.contentEl, "details", "orbit-board-latest");
    element(this.latest, "summary", "", "Latest saved values (your inputs below are not replaced)");
    this.latestBody = element(this.latest, "dl", "orbit-ui-props");
    const reload = this.reload = kitButton(this.contentEl, "Load the latest values", () => {
      void this.attempt("Load the latest values", async () => this.loadLatest(), reload);
    }, { icon: "refresh-cw", mods: ["small"], title: "Fields that changed elsewhere take the saved value. Everything else you entered stays." });
    reload.classList.add("orbit-board-reload");
    if (convert) { this.quote = element(this.contentEl, "section", "orbit-board-convert-quote"); this.renderQuote(); }
    const form = this.form = element(this.contentEl, "form", "orbit-board-form");
    const editable = this.editable = snap.canWrite && (!record || canWriteTask(record, snap.actor, true));
    const main = element(form, "div", "orbit-board-editor-main");
    const titleWrap = element(main, "label", "orbit-board-editor-title");
    titleWrap.dataset.field = "title";
    element(titleWrap, "span", "orbit-ui-sr", "Title");
    const title = input(titleWrap, "text", initial.title);
    title.required = true;
    title.placeholder = t("Task title");
    title.setAttribute("aria-label", title.placeholder);
    title.addEventListener("input", () => this.touch("title"));
    this.field("title", () => title.value, v => { title.value = v ?? ""; }, title);
    if (this.supports("description")) {
      const wrap = this.wraps.description = element(main, "div", "orbit-board-editor-description");
      wrap.dataset.field = "description";
      element(wrap, "span", "orbit-ui-sr", "Description");
      const editor = createLiveEditor(this.app, wrap, {
        owner: this.editorOwner, value: initial.description || "", placeholder: t("Add a description… Markdown and LaTeX are supported."),
        sourcePath: () => record?.source?.path || this.candidate?.source?.path || "", className: "orbit-board-description-editor", maxHeight: "360px", minHeight: "5.5em",
        onChange: () => this.touch("description"), onSubmit: () => this.primary?.click(), onEscape: () => this.leaveDescription(wrap),
      });
      this.field("description", () => editor.getValue(), v => editor.setValue(v ?? ""), editor.el);
      this.descriptionEditor = editor;
    } else this.field("description", () => initial.description || "", () => {});
    const grid = element(form, "div", "orbit-ui-form-grid orbit-board-editor-grid");
    const status = this.statusControl = kitField(
      grid, "Status",
      w => select(w, statusChoices({ inline: this.inline, archivable: !convert && !this.inline }), this.archivedValue ? "archived" : this.statusValue),
      { field: "status" },
    );
    status.classList.add("dropdown");
    status.addEventListener("change", () => {
      this.archivedValue = status.value === "archived";
      if (!this.archivedValue) { this.statusValue = status.value; this.touch("status"); }
      this.touch("archived"); this.updateDestination(); this.dueField?.refresh?.();
    });
    this.wraps.status = status.parentNode;
    const showStatus = () => { status.value = this.archivedValue && this.supports("archived") ? "archived" : this.statusValue; };
    this.field("status", () => this.statusValue, v => { this.statusValue = v || "todo"; showStatus(); }, status);
    this.field("archived", () => this.archivedValue, v => { this.archivedValue = Boolean(v); showStatus(); });
    this.wraps.assignee = kitBlock(grid, "Assigned to", wrap => {
      const avatars = element(element(wrap, "div", "orbit-board-editor-people"), "span", "orbit-board-people");
      const renderPeople = () => {
        avatars.replaceChildren();
        const choose = () => {
          const cur = this.plugin.provider(), pick = record && !record.source ? cur?.pickMember : cur?.pickMembers;
          if (typeof pick !== "function") { void this.attempt("Assigned to", () => this.plugin.readyProvider(true)); return; }
          const chosen = sel => { this.selectedAssignees = sel; renderPeople(); this.updateDestination(); this.touch("assignee"); };
          if (record && !record.source) pick.call(cur, login => chosen(login ? [login] : []), true);
          else pick.call(cur, this.selectedAssignees, chosen);
        };
        for (const id of this.selectedAssignees.length ? this.selectedAssignees : [""]) personChip(this.plugin, avatars, id, editable ? choose : null);
      };
      renderPeople();
      this.renderAssignees = renderPeople;
    }, { field: "assignee" });
    const showAssignees = ids => { this.selectedAssignees = ids; this.renderAssignees?.(); this.updateDestination(); };
    this.field("assignee", () => this.selectedAssignees[0] || "", v => showAssignees(v ? [v] : []));
    this.field("assignees", () => [...this.selectedAssignees], v => showAssignees([...v]));
    if (this.supports("priority")) {
      const priority = kitField(grid, "Priority", w => select(w, priorityEntries(), initial.priority || "none"), { field: "priority" });
      priority.classList.add("dropdown");
      priority.addEventListener("change", () => this.touch("priority"));
      this.field("priority", () => priority.value, v => options(priority, priorityEntries(), v || "none"), priority);
    } else this.field("priority", () => initial.priority || "none", () => {});
    if (this.supports("due")) {
      kitBlock(grid, "Due date", wrap => {
        this.dueField = dateField(wrap, {
          value: initial.due, label: t("Due date"), placeholder: t("Set due date"),
          onChange: () => { this.confirmDue(); this.touch("due"); },
          overdue: d => d < localDay() && this.statusValue !== "done" && this.statusValue !== "canceled",
        });
      }, { field: "due" });
      this.field("due", () => this.dueField.value, v => { this.dueField.value = v ?? ""; }, this.dueField);
      if (this.dueSuggested) {
        this.dueField.dataset.suggested = "true";
        const hint = this.dueHint = element(this.dueField.parentNode, "span", "orbit-board-due-hint");
        element(hint, "span", "orbit-ui-dot");
        element(hint, "span", "", "Due in one week by default; change it if needed.");
        this.dueField.addEventListener("click", () => this.confirmDue());
      }
    } else this.field("due", () => initial.due || "", () => {});
    this.singleDoc = Boolean(record && !record.source?.personal);
    if (this.supports("links")) {
      this.wraps.links = kitBlock(grid, "Related documents", w => { this.docsBox = element(w, "div", "orbit-board-editor-docs"); }, { wide: true, field: "links" });
      this.renderDocs();
    }
    this.field("links", () => [...this.links], v => { this.links = [...v]; this.renderDocs(); });
    this.field("note", () => this.singleDoc && this.supports("links") ? this.links[0] || "" : initial.note || "", v => { if (this.singleDoc) { this.links = v ? [v] : []; this.renderDocs(); } });
    this.destination = element(form, "p", "orbit-board-destination");
    const relSec = element(form, "section", "orbit-ui-section orbit-board-relations");
    relSec.dataset.field = "relations";
    element(element(relSec, "div", "orbit-ui-section-header"), "span", "orbit-ui-section-title", "Relations");
    const relGrid = element(relSec, "div", "orbit-ui-form-grid orbit-board-editor-relations");
    for (const [f, label, wide, prop, draw] of [
      ["parentId", "Parent task", false, "parentBox", "renderParent"], ["children", "Subtasks", true, "childrenBox", "renderChildren"],
      ["related", "Related tasks", true, "relatedBox", "renderRelated"], ["blockedBy", "Blocked by", true, "blockedBox", "renderBlocked"],
    ]) if (this.supports(f)) { this.wraps[f] = kitBlock(relGrid, label, w => { this[prop] = w; }, { wide, field: f }); this[draw](); }
    this.field("parentId", () => this.supports("parentId") ? this.parentValue : initial.parentId || "", v => { this.parentValue = v || ""; this.renderParent(); });
    this.field("blockedBy", () => [...this.blockedBy], v => { this.blockedBy = [...(v || [])]; this.renderBlocked(); });
    this.field("related", () => [...this.related], v => { this.related = [...v]; this.renderRelated(); });
    relSec.hidden = !relGrid.children.length;
    const more = element(form, "details", "orbit-ui-section orbit-board-more");
    more.dataset.field = "more";
    const moreSum = element(more, "summary", "orbit-ui-section-header");
    element(moreSum, "span", "orbit-ui-section-title", "More fields");
    element(moreSum, "span", "orbit-board-more-hint").textContent = ["labels", "project", "cycle", "decisionId"]
      .filter(f => this.supports(f) && [].concat(initial[f] || []).length).map(fieldLabel).join(t(", "));
    const moreGrid = element(more, "div", "orbit-ui-form-grid orbit-board-editor-more");
    const showPerm = this.supports("permission") && (!record || record.values.owner === snap.actor || adminState(this.app || this.plugin.app).admin);
    const hasMore = ["labels", "project", "cycle", "decisionId"].some(f => this.supports(f)) || showPerm;
    more.hidden = !hasMore;
    const moreValues = { labels: [...(initial.labels || [])], project: initial.project || "", cycle: initial.cycle || "" };
    for (const f of ["labels", "project", "cycle"]) this.field(f, () => moreValues[f], v => { moreValues[f] = f === "labels" ? [...(v || [])] : (v ?? ""); });
    this.field("decisionId", () => this.supports("decisionId") ? this.decisionValue : initial.decisionId || "", v => { this.decisionValue = v || ""; this.renderDecision(); });
    let permWrap = null;
    if (showPerm) {
      const perm = kitField(moreGrid, "Permissions", w => { permWrap = w; return select(w, permEntries(), initial.permission || "team"); }, { field: "permission" });
      perm.classList.add("dropdown");
      perm.title = t("Local collaboration rules, not a repository access control.");
      perm.addEventListener("change", () => this.touch("permission"));
      this.field("permission", () => perm.value, v => options(perm, permEntries(), v || "team"), perm);
    } else this.field("permission", () => initial.permission || "team");
    this.field("rank", () => this.rankValue, v => { this.rankValue = v; });
    let moreBuilt = false;
    const buildMore = () => {
      if (moreBuilt || !hasMore) return;
      moreBuilt = true;
      for (const [f, label, wide] of [["labels", "Labels", true], ["project", "Project", false], ["cycle", "Cycle", false]]) {
        if (!this.supports(f)) continue;
        kitBlock(moreGrid, label, wrap => {
          const el = makeRichField(f, this.plugin, wrap, moreValues[f], () => this.touch(f));
          if (this.locked && "disabled" in el) el.disabled = true;
          this.field(f, () => el.value, v => { moreValues[f] = f === "labels" ? [...(v || [])] : (v ?? ""); el.value = f === "labels" ? (v || []) : (v ?? ""); }, el);
        }, { wide, field: f });
      }
      if (this.supports("decisionId")) { this.wraps.decisionId = kitBlock(moreGrid, "Linked decision", w => { this.decisionBox = w; }, { field: "decisionId" }); this.renderDecision(); }
      if (permWrap) moreGrid.appendChild(permWrap);
    };
    this.showMoreFields = () => { more.open = true; buildMore(); };
    more.addEventListener("toggle", () => { if (more.open) buildMore(); });
    const noteHelp = record?.source?.documentTask
      ? "Document tasks edit frontmatter only. Review status and original prose are preserved."
      : this.inline ? "Inline tasks keep their original Markdown: title, completion and people change here; open the source for the rest." : "";
    if (noteHelp) element(form, "p", "orbit-ui-field-help orbit-board-editor-note", noteHelp);
    if (!editable) this.lock();
    this.initialControls = Object.fromEntries(Object.keys(this.fields).map(f => [f, copy(this.rawField(f) ?? null)]));
    const conflictKeys = Object.keys(this.conflictBase);
    this.unsupported = conflictKeys.filter(k => !TASK_FIELDS.includes(k));
    more.open = conflictKeys.some(k => !["title", "description", "status", "assignee", "priority", "due", "archived", "note"].includes(k));
    if (more.open) buildMore();
    if (conflictKeys.length) {
      const region = element(form, "section", "orbit-ui-modal-section orbit-board-resolution");
      element(region, "h3", "orbit-ui-modal-section-title", "Choose every conflicting field explicitly");
      element(region, "p", "orbit-ui-field-help", "Pick a recorded version or confirm your edited value. All versions remain in history.");
      renderConflicts(region, record, snap);
      const choices = element(region, "div", "orbit-ui-form-grid");
      for (const f of conflictKeys.filter(k => TASK_FIELDS.includes(k))) {
        const cands = this.conflictBase[f];
        const pick = kitField(choices, fieldLabel(f), w => select(w, [
          ["", "Choose a resolution…"], ...cands.map((c, i) => [String(i), `@${c.actor} · ${short(fieldValue(f, c.value, snap), 80)}`]),
          ["edited", "Use my edited value above"],
        ], ""), { field: `resolve-${f}` });
        pick.required = true;
        pick.addEventListener("change", () => {
          if (pick.value && pick.value !== "edited") {
            this.resolving = true;
            try { this.setField(f, cands[Number(pick.value)].value); } finally { this.resolving = false; }
          }
        });
        this.resolutions[f] = pick;
      }
    }
    this.updateDestination();
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.discard(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, conflictKeys.length ? "Resolve and save" : record ? "Save" : "Create task", null, { mods: ["primary"] });
    this.save.type = "submit";
    if (convert) this.openExisting = kitButton(end, "Open the created task", () => {
      const id = this.existing.id;
      this.close();
      void this.plugin.run("Open details", () => this.plugin.openTask(id));
    });
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (this.saving) return;
      const project = this.fields.project?.el;
      if (project && !project.acceptKnown()) { more.open = true; project.focus(); return; }
      void this.attempt(convert ? "Convert to task" : "Save task", () => (convert ? this.convert() : this.submit()), this.save);
    });
    this.updateLive();
    title.focus();
  }

  field(name, get, set, el = null) { this.fields[name] = { get, set, el }; }
  rawField(f) { return this.fields[f]?.get(); }
  setField(f, v) { this.fields[f]?.set(v); }
  touch(f) { if (!this.resolving && this.resolutions?.[f]?.value) this.resolutions[f].value = "edited"; }
  lock() {
    for (const { el } of Object.values(this.fields)) if (el && "disabled" in el) el.disabled = true;
    this.locked = true;
    for (const fn of [this.renderDocs, this.renderParent, this.renderDecision, this.renderBlocked, this.renderRelated, this.renderChildren]) fn.call(this);
  }
  clearBox(box) { for (const c of [...box.children]) if (!c.classList.contains("orbit-ui-field-label")) c.remove(); }
  runAttempt = (l, a, c) => this.attempt(l, a, c);
  draftRelations() {
    return draftTasks(this.plugin.snapshot().tasks, {
      id: this.id, values: { parentId: this.parentValue ?? this.base.parentId ?? "", blockedBy: [...(this.blockedBy || [])], related: [...(this.related || [])] },
    }, (this.children || []).filter(c => c.id).map(c => c.id));
  }

  renderDocs() {
    if (!this.docsBox) return;
    this.docsBox.replaceChildren();
    renderDocList(this.plugin, this.app, this.docsBox, {
      links: this.links, single: this.singleDoc, editable: !this.locked, focusKey: "editor-doc",
      exclude: [...this.links, this.record?.source?.path || this.candidate?.source?.path].filter(Boolean),
      run: this.runAttempt,
      openDoc: async target => {
        const file = this.app.vault.getAbstractFileByPath(target);
        if (!file || typeof file.extension !== "string") throw new Error("The linked Markdown note does not exist. No file was created.");
        await this.app.workspace.getLeaf("tab").openFile(file, { active: false });
      },
      onMove: this.locked || this.singleDoc ? null : order => { this.links = order; this.touch("note"); this.renderDocs(); },
      onRemove: this.locked ? null : p => { this.links = this.links.filter(l => l !== p); this.touch("note"); this.renderDocs(); },
      onAdd: (paths, _btn, max) => { this.links = [...this.links, ...paths].slice(0, max); this.touch("note"); this.renderDocs(); },
    });
  }

  renderParent() {
    if (!this.parentBox) return;
    this.clearBox(this.parentBox);
    const val = this.parentValue;
    if (val) {
      const row = taskRow(taskRelations(this.plugin.snapshot()).byId.get(val), val);
      chipList(this.parentBox, {
        items: [{ id: val, label: row.title, title: row.meta, icon: "list-tree" }], disabled: this.locked,
        onRemove: () => { this.parentValue = ""; this.touch("parentId"); this.renderParent(); this.updateDestination(); },
      });
    }
    if (this.locked) { if (!val) element(this.parentBox, "span", "orbit-board-prop-empty", "None"); return; }
    qBtn(this.parentBox, val ? "Change" : "Choose parent task", () => pickRelatedTasks(this.app, this.plugin, {
      kind: "parent", ends: tk => [tk.id, this.id], exclude: [this.id], selected: val ? [val] : [], title: "Choose parent task", tasks: this.draftRelations(),
      onApply: id => { this.parentValue = id; this.touch("parentId"); this.renderParent(); this.updateDestination(); },
    }), { icon: val ? "" : "plus" });
  }

  renderChildren() {
    if (!this.childrenBox) return;
    this.clearBox(this.childrenBox);
    const byId = taskRelations(this.plugin.snapshot()).byId;
    sortableList(this.plugin, this.childrenBox, {
      rows: this.children.map((c, i) => c.id ? taskListRow(byId.get(c.id), c.id, null) : { id: `new:${i}`, icon: "plus-circle", title: c.title, meta: t("New subtask") }),
      focusKey: "editor-child", removeLabel: "Remove subtask", empty: this.locked ? t("None") : "", run: this.runAttempt,
      onRemove: this.locked ? null : id => { this.children = this.children.filter((c, i) => (c.id || `new:${i}`) !== id); this.renderChildren(); },
    });
    if (this.locked) return;
    const line = element(this.childrenBox, "div", "orbit-board-new-child"), title = input(line, "text", "");
    title.placeholder = t("New subtask title");
    title.setAttribute("aria-label", title.placeholder);
    const add = () => {
      const text = title.value.trim();
      if (!text) return;
      this.children = [...this.children, { title: text.slice(0, 300) }];
      this.renderChildren();
      this.childrenBox.querySelector?.(".orbit-board-new-child input")?.focus?.();
    };
    title.addEventListener("keydown", e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); add(); } });
    const adder = qBtn(line, "Add", add);
    const ready = () => { adder.disabled = !title.value.trim(); };
    this.setChildTitle = text => { title.value = text; ready(); };
    title.addEventListener("input", ready);
    ready();
    qBtn(this.childrenBox, "Choose subtasks", () => {
      const chosen = this.children.filter(c => c.id).map(c => c.id);
      pickRelatedTasks(this.app, this.plugin, {
        kind: "parent", ends: tk => [this.id, tk.id], exclude: [this.id], selected: chosen, multiple: true, title: "Choose subtasks", tasks: this.draftRelations(),
        onApply: ids => { this.children = [...this.children.filter(c => !c.id || ids.includes(c.id)), ...ids.filter(id => !chosen.includes(id)).map(id => ({ id }))]; this.renderChildren(); },
      });
    }, { focus: "editor-children-add" });
  }

  renderRelated() {
    if (!this.relatedBox) return;
    this.clearBox(this.relatedBox);
    const snap = this.plugin.snapshot(), byId = taskRelations(snap).byId, api = this.plugin.provider?.() || null;
    const cur = this.id ? byId.get(this.id) : null;
    const draftRec = { ...(cur || { id: this.id }), values: { ...cur?.values, related: this.related } };
    const quarantined = Boolean(cur && isQuarantinedTask(snap, cur));
    const accRef = cur?.source?.path ? noteAccessRefusal(this.app, api, cur.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(cur) }) : null;
    const locked = this.locked || quarantined || Boolean(accRef) || Boolean(cur && !canWriteTask(cur, snap.actor, true, api, this.app));
    const reason = accRef?.text || (quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) }) : "");
    const ownRows = this.related.map(id => {
      const row = taskListRow(byId.get(id), id, null);
      return locked ? { ...row, removeDisabled: true, ...(reason ? { removeHint: reason, hint: row.hint || reason } : {}) } : row;
    });
    const inRows = this.incoming.filter(id => !this.related.includes(id)).map(id => {
      const link = relatedLinkState(snap, this.plugin, draftRec, id), row = taskListRow(byId.get(id), id, null);
      return !link.canRemove
        ? { ...row, removable: true, removeDisabled: true, removeHint: link.reason, hint: link.reason }
        : { ...row, removable: false, hint: t("Stored on the other task: remove it there.") };
    });
    sortableList(this.plugin, this.relatedBox, {
      rows: [...ownRows, ...inRows], focusKey: "editor-related", removeLabel: "Remove related task", empty: locked ? t("None") : "",
      run: this.runAttempt,
      onRemove: locked ? null : id => { this.related = this.related.filter(i => i !== id); this.touch("related"); this.renderRelated(); },
    });
    if (this.locked) return;
    qBtn(this.relatedBox, "Add related tasks", () => pickRelatedTasks(this.app, this.plugin, {
      kind: "related", ends: tk => [this.id, tk.id], exclude: [this.id, ...this.incoming], selected: this.related, multiple: true, title: "Related tasks", tasks: this.draftRelations(),
      onApply: ids => { this.related = mergeOrder(this.related, ids, 100); this.touch("related"); this.renderRelated(); },
    }), { focus: "editor-related-add" });
  }

  renderDecision() {
    if (!this.decisionBox) return;
    this.clearBox(this.decisionBox);
    const snap = this.plugin.snapshot(), val = this.decisionValue, state = this.decisionShown = this.decisionLoadState(snap);
    if (val) {
      const dec = state === "here" ? decisionOf(snap, taskRelations(snap), val) : null;
      const label = dec ? plainTitleOf(dec) : t(state === "error" ? "Could not load this decision" : state === "loading" ? "Loading decision" : "Unavailable decision");
      chipList(this.decisionBox, { items: [{ id: val, label, icon: "vote" }], disabled: this.locked, onRemove: () => { this.decisionValue = ""; this.touch("decisionId"); this.renderDecision(); } });
      if (state === "error" && !this.locked) qBtn(this.decisionBox, "Retry", () => retryCold(this.plugin, "decision", val), { icon: "", focus: "editor-decision-retry" });
    }
    if (this.locked) { if (!val) element(this.decisionBox, "span", "orbit-board-prop-empty", "None"); return; }
    qBtn(this.decisionBox, val ? "Change" : "Link decision", () => pickDecision(this.app, {
      decisions: this.plugin.snapshot().decisions, selected: val, onApply: id => { this.decisionValue = id; this.touch("decisionId"); this.renderDecision(); },
    }), { icon: val ? "" : "vote" });
  }

  decisionLoadState(snap) {
    if (!this.decisionValue) return "";
    if (decisionOf(snap, taskRelations(snap), this.decisionValue)) return "here";
    const cold = coldRecord(this.plugin, "decision", this.decisionValue);
    return cold?.error ? "error" : cold?.loading ? "loading" : "missing";
  }

  renderBlocked() {
    if (!this.blockedBox) return;
    this.clearBox(this.blockedBox);
    const byId = taskRelations(this.plugin.snapshot()).byId;
    sortableList(this.plugin, this.blockedBox, {
      rows: this.blockedBy.map(id => taskListRow(byId.get(id), id, null)), empty: this.locked ? t("None") : "", focusKey: "editor-blocked", removeLabel: "Remove prerequisite",
      run: this.runAttempt,
      onMove: this.locked ? null : order => { this.blockedBy = order; this.touch("blockedBy"); this.renderBlocked(); },
      onRemove: this.locked ? null : id => { this.blockedBy = this.blockedBy.filter(i => i !== id); this.touch("blockedBy"); this.renderBlocked(); },
    });
    if (this.locked) return;
    qBtn(this.blockedBox, "Add prerequisites", () => pickRelatedTasks(this.app, this.plugin, {
      kind: "blocks", ends: tk => [tk.id, this.id], exclude: [this.id], selected: this.blockedBy, multiple: true, title: "Blocked by", tasks: this.draftRelations(),
      onApply: ids => { this.blockedBy = mergeOrder(this.blockedBy, ids); this.touch("blockedBy"); this.renderBlocked(); },
    }), { focus: "editor-blocked-add" });
  }

  confirmDue() {
    if (!this.dueSuggested) return;
    this.dueSuggested = false;
    this.dueHint?.remove();
    this.dueHint = null;
    if (this.dueField) delete this.dueField.dataset.suggested;
  }

  renderSourceLink() {
    const rec = this.candidate, path = rec.source?.path || rec.values.note || "";
    const from = element(this.hero, "p", "orbit-ui-meta orbit-board-convert-from");
    element(from, "span", "", "Source:");
    kit.button(from, {
      label: [friendly(fileName(path)), ...breadcrumb(rec)].filter(Boolean).join(" › "), variant: "link",
      onClick: () => { void this.attempt("Open source", async () => { await openSourceById(this.plugin, rec.id); this.close(); }); },
    }).classList.add("orbit-ui-meta-plain");
  }

  renderQuote() {
    if (!this.quote) return;
    if (this.quoteOwner) this.renderOwner.removeChild(this.quoteOwner);
    this.quoteOwner = new Component();
    this.renderOwner.addChild(this.quoteOwner);
    this.quoteState ||= { expanded: false };
    this.quote.replaceChildren();
    this.quote.setAttribute("aria-label", t("Source text"));
    clampMarkdown(this.plugin, this.quote, sourceMarkdown(this.candidate), this.candidate.source?.path, this.quoteOwner, this.quoteState, "orbit-board-convert-quote-body");
  }

  async convert() {
    if (this.existing) return;
    this.saving = true;
    try {
      const values = {
        title: String(this.rawField("title")).trim(), description: this.rawField("description"), status: this.statusValue,
        assignees: [...this.selectedAssignees], priority: this.rawField("priority"), due: this.rawField("due"),
        project: String(this.rawField("project")).trim(), cycle: String(this.rawField("cycle")).trim(), labels: [...new Set(this.rawField("labels"))],
      };
      if (!values.title) throw new Error("Enter a title.");
      if (!values.description.trim()) delete values.description;
      const notes = [], api = await this.plugin.readyProvider(true), live = api.get("task", this.candidate.id);
      if (!live || conflicted(live)) throw new Error("Source is unavailable.");
      if (typeof api.workspace?.promote !== "function") throw new Error("Update and enable Orbit Identity first.");
      const targetPath = taskCreateTargetPath(this.app, api, this.plugin.snapshot(), values, { candidate: live });
      if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      let reused;
      const task = await api.workspace.promote(this.candidate.id, values, { notes, onReuse: prior => { reused = prior; } });
      if (reused) { this.reused = reused; return; }
      this.created = task;
      this.saved = true;
      this.plugin.notify();
      if (notes.length && !this.disposed) this.showCreated(notes[0]);
      else this.close();
    } finally { this.finishSave(); if (!this.disposed) this.updateLive(); }
  }

  showCreated(reason) {
    for (const n of [...this.contentEl.children]) if (n !== this.hero) n.remove();
    const done = kitControls().banner(this.contentEl, {
      tone: "success",
      live: true,
      text: t("Created task “{title}”", { title: plainTitleOf(this.created) }),
    }).el;
    done.classList.add("orbit-board-dialog-status");
    element(this.contentEl, "p", "orbit-board-convert-note").textContent = t(
      "The source was not pinned ({reason}). If its text changes, the task may lose its link to it.",
      { reason: errorText(new Error(reason)).replace(/[。.]+$/u, "") },
    );
    const { end } = this.footer(), id = this.created.id;
    kitButton(end, "Open details", () => { this.close(); void this.plugin.run("Open details", () => this.plugin.openTask(id)); }, { mods: ["quiet"] });
    this.primary = kitButton(end, "Close", () => this.close(), { mods: ["primary"] });
    this.primary.focus();
  }

  reopenDraft() {
    if (!this.initialControls) return null;
    const { plugin, record, defaults, candidate } = this;
    const values = changedFields(this.initialControls, Object.fromEntries(Object.keys(this.fields).map(f => [f, this.rawField(f) ?? null])));
    const children = copy(this.children), pending = this.childrenBox?.querySelector(".orbit-board-new-child input")?.value;
    const unfinished = {};
    for (const field of ["project", "labels"]) {
      const input = this.fields[field]?.el?.querySelector("input");
      if (input && input.value !== (field === "project" ? this.rawField(field) : "")) unfinished[field] = input.value;
    }
    if (!Object.keys(values).length && !children.length && !pending && !Object.keys(unfinished).length) return null;
    const restore = editor => {
      for (const [field, value] of Object.entries(values)) if (editor.fields[field]?.set) editor.setField(field, value);
      if (children.length) { editor.children = children; editor.renderChildren(); }
      if (pending) editor.setChildTitle?.(pending);
      if (Object.keys(unfinished).length) {
        editor.showMoreFields();
        for (const [field, text] of Object.entries(unfinished)) {
          const input = editor.fields[field]?.el?.querySelector("input");
          if (input) input.value = text;
        }
      }
      editor.updateDestination();
      editor.updateLive();
    };
    return () => {
      if (candidate) { void openConvertTask(plugin, candidate, restore); return; }
      const editor = new TaskEditorModal(plugin, record, defaults);
      editor.open();
      restore(editor);
    };
  }

  onClose() { super.onClose(); const done = this.done; this.done = null; done?.(this.created || this.existing || null, !this.created); }

  updateDestination() {
    if (!this.destination) return;
    let text = "";
    if (this.record) {
      text = this.record.source?.path && !(this.record.source.managed && !this.record.source.personal) ? t("Saved in {path}", { path: friendly(this.record.source.path) }) : "";
    } else {
      const snap = this.plugin.snapshot(), actor = snap.actor || "", status = t(titleCase(this.statusValue || "todo"));
      const login = this.candidate && this.selectedAssignees.includes(actor) ? actor : this.selectedAssignees[0] || actor;
      const parent = !this.selectedAssignees.length && this.parentValue ? taskRelations(snap).byId.get(this.parentValue) : null;
      if (parent?.source?.personal && parent.source.path) text = t("Saved to {path} under “{status}”.", { path: friendly(parent.source.path), status });
      else if (login) text = t("Saved to {path} under “{status}”.", { path: memberTaskNotePath(this.plugin.app, snap, login), status });
    }
    this.destination.textContent = text;
    this.destination.hidden = !text;
    if (this.save) this.updateLive();
  }

  loadLatest() {
    const latest = taskRelations(this.plugin.snapshot()).byId.get(this.id);
    if (!latest) throw new Error("This task is no longer available.");
    if (this.disposed) return;
    const shown = taskFields(this.record), saved = taskFields(latest);
    const own = changedFields(shown, this.inputs());
    if (this.record.source) delete own.assignee;
    this.record = copy(latest);
    this.render();
    for (const [f, v] of Object.entries(own)) if (same(shown[f], saved[f])) this.setField(f, v);
  }

  inputs() {
    const values = {};
    for (const f of TASK_FIELDS) {
      const res = this.resolutions[f]?.value;
      if (res && res !== "edited") { values[f] = copy(this.conflictBase[f][Number(res)].value); continue; }
      const raw = this.rawField(f);
      if (this.record && Object.hasOwn(this.base, f) && same(raw, this.initialControls[f])) { values[f] = copy(this.base[f]); continue; }
      values[f] = f === "archived" ? Boolean(raw) : f === "rank" ? Number(raw) : (f === "labels" || f === "blockedBy") ? [...new Set(raw || [])] : f === "description" ? String(raw ?? "") : String(raw ?? "").trim();
    }
    if ((!this.record || this.record.source) && !same(this.selectedAssignees, this.record?.assignees || [])) values.assignees = [...this.selectedAssignees];
    if (this.supports("links") && (!this.record || this.record.source?.personal) && !same(this.links, this.initialLinks)) values.links = [...this.links];
    if (this.supports("related") && !same(this.related, this.initialRelated)) values.related = [...this.related];
    if (this.supports("children") && this.children.length) values.children = this.children.map(c => c.id ? { id: c.id } : { title: c.title });
    return values;
  }

  draft() {
    const values = this.inputs();
    if (!values.title) throw new Error("Enter a title.");
    if (!Number.isFinite(values.rank)) values.rank = this.record ? this.base.rank : firstRank(this.plugin.snapshot().tasks, this.id);
    if (values.note && !safeNotePath(values.note)) throw new Error("Use a safe vault-relative Markdown path.");
    return values;
  }

  updateLive() {
    const snap = this.plugin.snapshot(), byId = taskRelations(snap).byId, api = this.plugin.provider?.() || null, cur = byId.get(this.id);
    const changed = this.record && (!cur || !same(this.record.heads, cur.heads) || !same(this.base, cur.values) || !same(this.conflictBase, cur.conflicts || {}));
    const live = this.candidate && byId.get(this.candidate.id);
    if (this.candidate) {
      this.existing = this.reused || taskRelations(snap).converted.get(this.candidate.id);
      this.save.hidden = Boolean(this.existing);
      this.openExisting.hidden = !this.existing;
      this.openExisting.disabled = this.saving;
    }
    if (live && !same(live.heads, this.candidate.heads)) { this.candidate = copy(live); this.renderQuote(); }
    const missing = Boolean(this.candidate) && snap.available && !live, assignees = [...(this.selectedAssignees || [])];
    const targetPath = cur?.source?.path || (!this.record && api
      ? taskCreateTargetPath(this.app, api, snap, { assignees, assignee: assignees[0] || "", parentId: String(this.rawField("parentId") || "") }, { candidate: this.candidate })
      : "");
    const accRef = targetPath && api ? noteAccessRefusal(this.app, api, targetPath, { action: "edit", actor: snap.actor, ...(cur ? { doc: docPolicyOf(cur) } : {}) }) : null;
    const quarantined = Boolean(cur && isQuarantinedTask(snap, cur));
    const msg = this.existing ? "This mention is already a task. Your text is still here and was not saved." : this.error
      || (this.unsupported.length ? t("Cannot resolve these fields in this version: {fields}. Update the plugin; no write is allowed.", { fields: this.unsupported.map(fieldLabel).join(", ") })
        : !snap.canWrite ? snap.reason : missing ? "Source is unavailable."
        : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(cur) }) : accRef ? accRef.text
        : changed ? "This task changed elsewhere. Your inputs are kept. Review the latest values before saving."
        : conflicted(this.record) ? "Normal edits are blocked until all conflicts are explicitly resolved." : "");
    this.setStatus(this.live, msg, this.error ? "error" : "warning");
    if (this.decisionBox && this.decisionLoadState(snap) !== this.decisionShown) this.renderDecision();
    this.latest.hidden = !changed;
    const latestKey = changed ? JSON.stringify([cur?.heads, cur?.values]) : "";
    if (latestKey !== this.latestKey) {
      this.latestKey = latestKey;
      this.latestBody.replaceChildren();
      if (changed && cur) {
        for (const f of TASK_FIELDS) { element(this.latestBody, "dt", "", fieldLabel(f)); element(this.latestBody, "dd", "").textContent = fieldValue(f, cur.values[f], snap); }
      } else if (changed) element(this.latestBody, "dd", "", "Task unavailable");
    }
    this.reload.hidden = !changed;
    this.reload.disabled = !snap.available || this.saving;
    this.save.disabled = Boolean(this.existing) || !snap.canWrite || (cur && !canWriteTask(cur, snap.actor, true, api, this.app)) || quarantined || Boolean(accRef) || this.unsupported.length > 0 || this.saving || missing;
  }

  async submit() {
    this.saving = true;
    try {
      const draft = this.draft();
      let api, patch = draft, resolve = false, heads = null;
      if (this.record) {
        const res = await guardTaskWrite(this.plugin, this.app, this.id, { resolve: true, follow: true, missingMsg: "Task unavailable. Your inputs are kept." });
        api = res.api;
        const cur = res.current;
        if (!same(this.conflictBase, cur.conflicts || {})) throw new Error("The conflict state changed. Review and explicitly reload the latest task; your inputs are kept.");
        const cKeys = Object.keys(this.conflictBase);
        if (this.unsupported.length) throw new Error("This version cannot resolve all conflicting fields.");
        for (const k of cKeys) if (!this.resolutions[k]?.value) throw new Error(t("Choose a resolution for {field}.", { field: fieldLabel(k) }));
        patch = changedFields(this.base, draft);
        for (const k of cKeys) patch[k] = draft[k];
        assertUnchanged(taskFields(this.record), taskFields(cur), Object.keys(patch).filter(k => !cKeys.includes(k)));
        heads = cur.heads;
        resolve = cKeys.length > 0;
        if (this.inline) for (const k of Object.keys(patch)) if (!INLINE_FIELDS.has(k) && k !== "assignees") delete patch[k];
        for (const f of ["parentId", "permission", "archived"]) if (!Object.hasOwn(this.base, f) && same(this.rawField(f), this.initialControls[f])) delete patch[f];
      } else {
        api = await this.plugin.readyProvider(true);
        const targetPath = taskCreateTargetPath(this.app, api, this.plugin.snapshot(), patch);
        if (targetPath) await assertNoteAccess(this.app, api, targetPath, { action: "edit" });
      }
      let result = null;
      try { if (Object.keys(patch).length) result = await api.mutate("task", this.id, patch, { resolve, ...(heads ? { expectedHeads: heads } : {}) }); }
      catch (err) {
        if ((patch.related || patch.children) && /Unsupported native task field/.test(String(err?.message || ""))) throw new Error(t("Update Orbit Identity to save related tasks and subtasks."));
        throw err;
      }
      this.plugin.notify();
      const failed = Array.isArray(result?.children) ? result.children.filter(i => i && (i.error || i.ok === false)) : [];
      if (failed.length) {
        const byId = taskRelations(this.plugin.snapshot()).byId;
        announce(this.plugin, t("Created the task. These subtasks could not be attached: {items}", {
          items: failed.map(i => `${i.title || plainTitleOf(byId.get(i.id) || { values: {} })}${i.error ? ` (${errorText(new Error(i.error))})` : ""}`).join(t(", ")),
        }), "error");
      }
      const kept = [];
      for (const id of this.initialRelated.filter(o => !this.related.includes(o) && result?.relatedIds?.includes(o))) {
        await removeRelation(this.plugin, "related", this.id, id).catch(err => { kept.push(errorText(err)); });
      }
      if (kept.length) announce(this.plugin, kept.join(" "), "error");
      this.saved = true;
      this.close();
    } finally { this.finishSave(); if (!this.disposed) this.updateLive(); }
  }
}

class TaskDetailPane {
  constructor(plugin, id, host, opts = {}) {
    Object.assign(this, {
      plugin, app: host.app || plugin.app, id, host, embedded: Boolean(opts.embedded),
      error: "", expanded: false, disposed: false, focusCommentId: typeof opts.commentId === "string" ? opts.commentId : "",
      drawnSections: new Map(), sectionOwners: new Map(), inputs: null, pendingFocus: null,
      pickers: {}, drafts: opts.pickerDrafts || {},
      renderOwner: host.renderOwner || new Component(),
    });
    if (!host.renderOwner) this.renderOwner.load();
  }

  mount() {
    this.contentEl = this.host.contentEl;
    this.hero = this.host.hero;
    this.heading = this.host.heading;
    this.contentEl.classList.add("orbit-board-task-detail");
    this.chips = element(this.hero, "div", "orbit-board-dialog-chips");
    this.meta = element(this.hero, "div", "orbit-ui-meta orbit-board-dialog-meta");
    this.banner = this.host.statusLine(this.contentEl);
    const layout = element(this.contentEl, "div", "orbit-board-detail-layout");
    this.main = element(layout, "div", "orbit-board-detail-main");
    this.side = element(layout, "aside", "orbit-board-detail-side");
    const sideTitle = element(layout, "h3", "orbit-ui-sr", "Properties");
    sideTitle.id = `orbit-board-properties-${++panelSerial}`;
    this.side.setAttribute("aria-labelledby", sideTitle.id);
    this.summary = element(this.main, "section", "orbit-board-detail-body");
    for (const [k, cls] of [["documents", "documents"], ["subtasks", "subtasks"], ["prerequisites", "prerequisites"], ["relatedSection", "related"], ["mentions", "mentions"]]) {
      this[k] = element(this.main, "section", `orbit-ui-modal-section orbit-board-detail-${cls}`);
    }
    const disc = this.discussionSection = element(this.main, "section", "orbit-ui-modal-section orbit-board-detail-thread");
    const hdr = element(disc, "div", "orbit-board-section-header");
    element(hdr, "h3", "orbit-ui-modal-section-title", "Discussion");
    this.threadActions = element(hdr, "div", "orbit-board-section-actions");
    this.thread = element(disc, "div", "orbit-board-task-thread");
    this.history = element(this.main, "details", "orbit-ui-section orbit-board-detail-history");
    const sum = element(this.history, "summary", "orbit-ui-section-header");
    element(sum, "span", "orbit-ui-section-title", "History");
    this.historyBadge = element(sum, "span", "orbit-board-history-badge");
    this.conflictsEl = element(this.history, "div", "orbit-board-detail-conflicts");
    this.activityEl = element(this.history, "div", "orbit-board-activity");
    this.history.addEventListener("toggle", () => { if (this.history.open) void this.loadActivity(); });
    const { start, end } = this.host.footer(this.contentEl);
    this.footerStart = start;
    this.footerEnd = end;
    this.discussion = null;
    this.threadApi = undefined;
    this.mountDiscussion();
    this.host.watch(() => this.update());
    this.update();
    if (this.focusCommentId) this.focusComment(this.focusCommentId);
  }

  pickerDrafts() {
    return { ...this.drafts, ...Object.fromEntries(Object.entries(this.pickers).map(([field, el]) => [field, el.editDraft()])) };
  }

  releasePickers() {
    this.drafts = this.pickerDrafts();
    for (const el of Object.values(this.pickers)) el.destroy();
    this.pickers = {};
  }

  dispose() {
    this.disposed = true;
    this.releasePickers();
    clearTimeout(this.voteTimer);
    this.voteTimer = null;
    clearTimeout(this.copyLinkTimer);
    clearTimeout(this.focusCommentTimer);
    this.copyLinkTimer = this.focusCommentTimer = null;
    this.discussion?.();
    this.discussion = null;
    if (!this.host.renderOwner) this.renderOwner.unload();
  }

  close() { this.host.close?.(); }
  openTask(id) { return this.host.openTask ? this.host.openTask(id) : this.plugin.openTask(id); }
  openDecision(id) { return this.host.openDecision ? this.host.openDecision(id) : this.plugin.openDecision(id); }
  attempt(label, action, ctrl) { return this.host.attempt(label, action, ctrl); }
  runAttempt = (l, a, c) => this.attempt(l, a, c);
  act(l, fn, ctrl) { return () => { void this.attempt(l, fn, typeof ctrl === "function" ? ctrl() : ctrl); }; }
  openTaskOf(id) { return () => this.openThenClose(() => this.openTask(id)); }
  list(box, opts) { return sortableList(this.plugin, box, { run: this.runAttempt, ...opts }); }
  async openThenClose(fn) { await fn(); if (!this.embedded) this.close(); }
  enqueueSave(action) { const run = (this.saveQueue || Promise.resolve()).then(action); this.saveQueue = run.catch(() => {}); return run; }
  guardedSave(id, check, fn) { return this.enqueueSave(async () => fn(await guardTaskWrite(this.plugin, this.app, id, { check }))); }
  setPrimary(btn) { this.primary = btn; this.host.onPrimary?.(btn); return btn; }

  focusComment(commentId) {
    const h = this.discussion;
    if (typeof h?.focus === "function" && h.focus.length >= 1) { h.focus(commentId); return; }
    h?.open?.({ focus: false, scroll: true });
    clearTimeout(this.focusCommentTimer);
    this.focusCommentTimer = setTimeout(() => { if (!this.disposed) flashElement(this.discussionSection, { block: "start" }); }, 60);
  }

  mountDiscussion() {
    const api = commentsApi(this.app);
    if (api === this.threadApi) return;
    this.discussion?.();
    this.discussion = null;
    this.threadApi = api;
    this.thread.replaceChildren();
    this.threadActions.replaceChildren();
    if (!api) { commentsPlaceholder(this.thread); return; }
    const rec = taskRelations(this.plugin.snapshot()).byId.get(this.id);
    this.discussion = api.renderDiscussion(this.thread, {
      app: this.app, owner: this.renderOwner, topicKind: "task", topicId: this.id,
      sourcePath: rec?.source?.path || rec?.values.note || "", drafts: this.plugin.drafts,
      notify: () => this.plugin.notify(), initiallyOpen: true, collapsed: true, peek: 1, foldStyle: "summary",
    });
    if (this.discussion?.toggle) this.threadActions.appendChild(this.discussion.toggle);
  }

  update() {
    if (this.disposed) return;
    const snap = this.plugin.snapshot(), api = this.plugin.provider?.() || null, rel = taskRelations(snap), rec = rel.byId.get(this.id) || null;
    this.mountDiscussion();
    const quarantined = Boolean(rec && isQuarantinedTask(snap, rec));
    const accRef = rec?.source?.path ? noteAccessRefusal(this.app, api, rec.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(rec) }) : null;
    const msg = this.error
      || (!snap.available ? snap.reason : !rec ? "Task unavailable. Your unsent comment is kept."
        : conflicted(rec) ? "This task has concurrent conflicting fields. It is outside board counts and cannot be moved or edited normally."
        : !snap.canWrite ? snap.reason : quarantined ? t("Stored in a quarantined note: {title}", { title: plainTitleOf(rec) }) : accRef ? accRef.text : "");
    this.host.setStatus(this.banner, msg, this.error ? "error" : "warning");
    const decId = rec?.values.decisionId, cold = decId && !decisionOf(snap, rel, decId) ? coldRecord(this.plugin, "decision", decId) : null;
    const inputs = [snap, rec, cold?.loading, cold?.error, conversionPending(this.plugin, this.id), language()];
    const now = Date.now();
    if (this.inputs && now < this.voteUntil && inputs.every((v, i) => v === this.inputs[i])) return;
    const linked = rec ? linkedDecisionStates(this.plugin, snap, rec, now) : [];
    const wake = watchVotes(this.voteTimer, linked.map(e => e.state), now, () => { this.inputs = null; this.update(); });
    this.voteTimer = wake.timer;
    this.voteUntil = wake.until;
    this.inputs = inputs;
    this.discussion?.refresh?.();
    this.drawSections({ snapshot: snap, api, relations: rel, record: rec, quarantined, accessRefusal: accRef, cold, linked });
  }

  sectionOwner(name) {
    const prev = this.sectionOwners.get(name);
    if (prev) this.renderOwner.removeChild(prev);
    const owner = new Component();
    this.renderOwner.addChild(owner);
    this.sectionOwners.set(name, owner);
    return owner;
  }

  drawSections(ctx) {
    const rec = ctx.record, doc = this.contentEl.ownerDocument, active = doc?.activeElement;
    const focusKey = this.contentEl.contains(active) ? active?.dataset?.focusKey : this.pendingFocus || null;
    if (!rec) {
      this.releasePickers();
      this.drawnSections.clear();
      const boxes = [
        this.chips, this.meta, this.summary, this.documents, this.subtasks, this.prerequisites,
        this.relatedSection, this.mentions, this.side, this.conflictsEl, this.footerStart, this.footerEnd,
      ];
      for (const el of boxes) el.replaceChildren();
      for (const name of [...this.sectionOwners.keys()]) this.sectionOwner(name);
      this.activityLoaded = false;
      for (const sec of [this.documents, this.subtasks, this.prerequisites, this.relatedSection, this.mentions, this.history]) sec.hidden = true;
      return;
    }
    let drew = false, failed = false;
    for (const [name, sig, draw] of this.sections(ctx)) {
      if (this.drawnSections.get(name) === sig) continue;
      this.drawnSections.delete(name);
      drew = true;
      try { draw(); this.drawnSections.set(name, sig); }
      catch (error) { failed = true; this.plugin.reportOnce?.("board.details-failed", error, { section: name }); }
    }
    if (failed) {
      this.inputs = null;
      this.host.setStatus(this.banner, this.error || "Part of this task could not be shown; diagnostics hold the reason.", "error");
    }
    if (!drew) return;
    this.pendingFocus = null;
    if (focusKey) [...this.contentEl.querySelectorAll("[data-focus-key]")].find(n => n.dataset.focusKey === focusKey)?.focus?.({ preventScroll: true });
  }

  sections({ snapshot: snap, api, relations: rel, record: rec, quarantined, accessRefusal, cold, linked }) {
    const v = rec.values, native = MENTION_KINDS.includes(rec.nativeKind);
    const writable = snap.canWrite && !conflicted(rec) && !quarantined && canWriteTask(rec, snap.actor, false, api, this.app);
    const base = JSON.stringify([
      rec.heads, v, rec.assignees, rec.conflicts, rec.progress, rec.source, rec.relatedIds, rec.nativeKind,
      writable, native, snap.canWrite, snap.actor, snap.reason, quarantined, accessRefusal?.text || "",
    ]);
    const sig = extra => `${base}\u0000${JSON.stringify(extra)}`;
    const stateOf = tk => tk ? [
      tk.id, tk.heads, tk.values?.title, tk.values?.status, tk.values?.archived, assigneesOf(tk), Object.keys(tk.conflicts || {}),
      tk.source?.path || "", Boolean(tk.source?.managed), Boolean(tk.source?.documentTask), isQuarantinedTask(snap, tk),
      tk.source?.path && api ? noteAccessRefusal(this.app, api, tk.source.path, { action: "edit", actor: snap.actor, doc: docPolicyOf(tk) })?.text || "" : "",
    ] : null;
    const gone = p => Boolean(p && deletedDocument(this.app, p)), states = docState().documentStates(this.app);
    const prog = subtaskProgress(rec, snap.tasks, rel.index), children = rel.children.get(rec.id) || [], blocking = rel.blocking.get(rec.id) || [];
    const related = relatedTasks(snap, rec, rel.index), labels = memberLabelMap(snap);
    const decisions = linked.map(e => [e.id, e.own, e.record?.heads, e.state?.label, e.record?.values?.title, Boolean(e.record?.archived)]);
    const args = [rec, snap, writable, native, rel];
    return [
      ["hero", sig([prog, v.note !== rec.source?.path && gone(v.note), localDay(), language()]), () => {
        this.heading.replaceChildren(); this.chips.replaceChildren(); this.meta.replaceChildren();
        renderMarkdown(this.plugin, this.heading, richText(rec), rec.source?.path || v.note, this.sectionOwner("hero"));
        this.renderHero(...args);
      }],
      ["summary", sig([]), () => { this.summary.replaceChildren(); this.sectionOwner("summary"); this.renderBody(...args); }],
      ["documents", sig(documentLinks(rec).map(p => [p, gone(p), p ? docState().documentStateKey(states.stateOf(p)) : ""])), () => { this.documents.replaceChildren(); this.renderDocuments(...args); }],
      ["subtasks", sig([prog, children.map(stateOf), children.map(tk => [rank(tk), tk.values?.parentId])]), () => { this.subtasks.replaceChildren(); this.sectionOwner("subtasks"); this.renderSubtasks(...args); }],
      ["prerequisites", sig([(Array.isArray(v.blockedBy) ? v.blockedBy : []).map(id => stateOf(rel.byId.get(id)) || id), blocking.map(stateOf)]), () => {
        this.prerequisites.replaceChildren();
        this.renderPrerequisites(...args);
      }],
      ["related", sig(related.map(id => { const o = rel.byId.get(id); return [id, stateOf(o), o?.values?.related || []]; })), () => {
        this.relatedSection.replaceChildren();
        this.renderRelated(...args);
      }],
      ["mentions", sig((Array.isArray(v.mentions) ? v.mentions : []).map(id => stateOf(rel.byId.get(id)) || id)), () => {
        this.mentions.replaceChildren();
        this.renderLinkedMentions(...args);
      }],
      ["properties", sig([
        stateOf(v.parentId ? rel.byId.get(v.parentId) : null), decisions, cold?.loading || false, cold?.error || "",
        adminState(this.app).admin, [v.owner, ...assigneesOf(rec)].filter(Boolean).map(l => labels.get(l) || l), localDay(), language(),
      ]), () => {
        this.releasePickers();
        this.side.replaceChildren();
        this.renderProperties(...args, linked);
      }],
      ["footer", sig([rel.converted.get(rec.id)?.id || "", rel.holders.get(rec.id)?.id || "", conversionPending(this.plugin, rec.id), gone(v.note)]), () => {
        this.footerStart.replaceChildren();
        this.footerEnd.replaceChildren();
        this.renderFooter(...args);
      }],
      ["history", sig([]), () => {
        this.history.hidden = false;
        const n = Object.keys(rec.conflicts || {}).length;
        this.historyBadge.replaceChildren(); this.conflictsEl.replaceChildren();
        if (n) { chip(this.historyBadge, t("{count} conflicts", { count: n }), "red", true); this.history.open = true; }
        renderConflicts(this.conflictsEl, rec, snap);
        this.activityLoaded = false;
        if (this.history.open) void this.loadActivity();
      }],
    ];
  }

  renderHero(rec, snap, _w, _n, rel) {
    const v = rec.values, st = statusChip(rec);
    chip(this.chips, st.text, st.tone, true);
    if (PRIORITY_TONES[v.priority]) chip(this.chips, titleCase(v.priority), PRIORITY_TONES[v.priority]);
    if (v.due) chip(this.chips, t("Due {date}", { date: dueLabel(v.due) }), isOverdue(v) ? "red" : "gray", true);
    const prog = subtaskProgress(rec, snap.tasks, rel.index);
    if (prog.total) chip(this.chips, t("{done} of {total} subtasks done", prog), "gray", true);
    const path = rec.source?.path || v.note, sourceGone = v.note && v.note !== rec.source?.path ? deletedDocument(this.app, v.note) : null;
    if (sourceGone) chip(this.chips, v.sourceId ? "Source deleted" : "Document deleted", "gray");
    if (path && !(sourceGone && path === v.note)) {
      kit.button(this.meta, { label: friendly(path.replace(/\.md$/i, "")), variant: "link", onClick: this.act("Open source", () => this.openThenClose(() => openTaskLocation(this.plugin, rec))) });
    } else if (path) {
      const gone = element(this.meta, "del", "orbit-board-deleted-path");
      gone.textContent = friendly(path.replace(/\.md$/i, ""));
      gone.title = t("{path} was deleted", { path: gone.textContent });
    }
    const people = assigneesOf(rec);
    if (people.length) {
      const span = element(this.meta, "span", "orbit-board-people orbit-ui-meta-plain");
      for (const id of people) this.plugin.provider()?.renderPerson?.(span, id);
    }
  }

  renderBody(rec, _s, writable, native) {
    const v = rec.values;
    if (v.documentReview) kitControls().banner(this.summary, { tone: "info", text: t("Document review is pending; task completion does not clear it.") });
    const body = rec.conflicts?.description ? t("Description has conflicting versions.") : rec.source && !rec.source.managed ? sourceMarkdown(rec) : v.description;
    if (String(body || "").trim()) clampMarkdown(this.plugin, this.summary, body, rec.source?.path || v.note, this.sectionOwners.get("summary") || this.sectionOwner("summary"), this, "orbit-board-detail-description");
    else if (writable && !native && !(rec.source && !rec.source.managed)) {
      qBtn(this.summary, "Add a description", () => new TaskEditorModal(this.plugin, rec).open(), { icon: "pencil", mods: ["quiet", "small", "flush"] });
    }
    if (rec.source && !rec.source.managed) documentControls(this.plugin, this.summary, rec, { owner: this.sectionOwners.get("summary") });
    this.summary.hidden = !this.summary.children.length;
  }

  sectionHeader(section, title, count = "") {
    const hdr = element(section, "div", "orbit-board-section-header");
    element(hdr, "h3", "orbit-ui-modal-section-title", title);
    if (count !== "" && count !== 0) element(hdr, "span", "orbit-ui-count", count);
    element(hdr, "span", "orbit-ui-spacer");
    return hdr;
  }

  renderDocuments(rec, _s, writable, native) {
    const links = documentLinks(rec), personal = Boolean(rec.source?.personal);
    const linkable = !native && (!rec.source || (rec.source.managed && !rec.source.documentTask));
    this.documents.hidden = native || (!links.length && !(writable && linkable));
    if (this.documents.hidden) return;
    const hdr = this.sectionHeader(this.documents, "Related documents", links.length), editable = writable && linkable;
    renderDocList(this.plugin, this.app, this.documents, {
      links, single: !personal, editable, focusKey: "doc", empty: t("No related documents yet."), addParent: hdr, addFocus: "documents-add",
      exclude: [...links, rec.source?.path, rec.values.note].filter(Boolean),
      run: this.runAttempt,
      openDoc: target => this.openThenClose(() => this.plugin.openNote(target)),
      onMove: editable && personal ? order => this.saveField("links", order, null, rec, "Change order") : null,
      onRemove: editable ? p => {
        this.pendingFocus = "documents-add";
        if (personal) this.changeItems("links", [p], []);
        else this.saveField("note", "", null, rec);
      } : null,
      onAdd: (paths, add) => {
        this.pendingFocus = "documents-add";
        if (personal) this.changeItems("links", [], paths, add);
        else this.saveField("note", paths[0] || "", add, rec);
      },
    });
  }

  renderSubtasks(rec, snap, writable, native, rel) {
    const children = (rel.children.get(rec.id) || []).filter(tk => tk.id !== rec.id).sort(compareTasks("rank"));
    this.subtasks.hidden = native || (!children.length && !writable);
    if (this.subtasks.hidden) return;
    const prog = subtaskProgress(rec, snap.tasks, rel.index), hdr = this.sectionHeader(this.subtasks, "Subtasks", prog.total ? `${prog.done}/${prog.total}` : "");
    if (writable) qBtn(hdr, "Add subtask", () => new TaskEditorModal(this.plugin, null, { parentId: rec.id, assignee: assigneesOf(rec)[0] || "", assignees: assigneesOf(rec) }).open());
    if (snap.canWrite && !native && !conflicted(rec)) {
      const adopt = qBtn(hdr, "Add existing tasks", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "parent", ends: tk => [rec.id, tk.id], exclude: [rec.id, ...children.map(tk => tk.id)], multiple: true, title: "Choose subtasks",
        onApply: ids => {
          this.pendingFocus = "subtasks-adopt";
          void this.attempt("Add existing tasks", async () => {
            const failed = [], byId = taskRelations(this.plugin.snapshot()).byId;
            for (const id of ids) { try { await addRelation(this.plugin, "parent", rec.id, id); } catch (err) { failed.push(`${plainTitleOf(byId.get(id) || { values: {} })}: ${errorText(err)}`); } }
            if (failed.length) throw new Error(t("These tasks could not become subtasks: {items}", { items: failed.join(t(", ")) }));
          }, adopt);
        },
      }), { icon: "list-tree", focus: "subtasks-adopt" });
    }
    const api = this.plugin.provider?.() || null, owner = this.sectionOwners.get("subtasks") || this.sectionOwner("subtasks");
    const editable = tk => snap.canWrite && !conflicted(tk) && !isQuarantinedTask(snap, tk) && canWriteTask(tk, snap.actor, false, api, this.app);
    this.list(this.subtasks, {
      rows: children.map(tk => ({
        id: tk.id, title: plainTitleOf(tk), status: tk.values.status,
        render: node => renderMarkdown(this.plugin, node, richText(tk), tk.source?.path || tk.values.note, owner),
        check: {
          checked: tk.values.status === "done", disabled: !editable(tk), label: t("Toggle {title}", { title: taskTitle(tk) }),
          onChange: () => this.guardedSave(tk.id, c => c.values.status === tk.values.status, ({ api: a, current: c }) => (
            c.source ? a.workspace.toggleTask(tk.id, c.heads) : a.mutate("task", tk.id, { status: c.values.status === "done" ? "todo" : "done" }, { expectedHeads: c.heads })
          )),
        },
        onOpen: this.openTaskOf(tk.id), hint: t("Open details"),
        chip: conflicted(tk) ? { text: t("Conflict"), tone: "red" } : statusChip(tk), people: assigneesOf(tk),
        sortable: editable(tk) && !isInlineTask(tk), removable: editable(tk) && !isInlineTask(tk),
      })),
      focusKey: "subtask", empty: t("No subtasks yet."), removeLabel: "Remove from parent",
      onMove: writable || children.some(editable) ? (order, id) => this.rankSubtask(children, order, id) : null,
      onRemove: id => {
        const tk = children.find(i => i.id === id);
        if (tk) return this.guardedSave(tk.id, c => (c.values.parentId || "") === (tk.values.parentId || ""), ({ api: a, current: c }) => a.mutate("task", tk.id, { parentId: "" }, { expectedHeads: c.heads }));
      },
    });
  }

  rankSubtask(children, order, id) {
    const { rankPlan, saveRanks } = require("./task-order");
    const byId = new Map(children.map(tk => [tk.id, tk])), actor = this.plugin.snapshot().actor;
    const plan = rankPlan(order.map(key => byId.get(key)), order.indexOf(id));
    return this.enqueueSave(async () => saveRanks(this.plugin, await this.plugin.readyProvider(true), actor, plan, id));
  }

  renderRelated(rec, snap, writable, native, rel) {
    const ids = relatedTasks(snap, rec, rel.index), editable = writable && !native, links = ids.map(id => [id, relatedLinkState(snap, this.plugin, rec, id)]);
    this.relatedSection.hidden = native || (!ids.length && !(editable && holdsRelated(rec)));
    if (this.relatedSection.hidden) return;
    const hdr = this.sectionHeader(this.relatedSection, "Related tasks", ids.length);
    if (editable) {
      const add = qBtn(hdr, "Add related tasks", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "related", ends: tk => [rec.id, tk.id], exclude: [rec.id, ...ids], multiple: true, title: "Related tasks",
        onApply: chosen => {
          this.pendingFocus = "related-add";
          void this.attempt("Add related tasks", () => this.enqueueSave(async () => { for (const id of chosen) await addRelation(this.plugin, "related", rec.id, id); }), add);
        },
      }), { focus: "related-add" });
    }
    this.list(this.relatedSection, {
      rows: links.map(([id, link]) => {
        const row = { ...taskListRow(rel.byId.get(id), id, rel.byId.get(id) ? this.openTaskOf(id) : null), removable: true };
        return link.canRemove ? row : { ...row, removeDisabled: true, removeHint: link.reason, hint: row.hint ? `${row.hint} · ${link.reason}` : link.reason };
      }),
      focusKey: "related", empty: t("None"), removeLabel: "Remove related task",
      onRemove: !native && links.some(([, l]) => l.canRemove) ? id => {
        this.pendingFocus = editable ? "related-add" : "related";
        return this.enqueueSave(() => removeRelation(this.plugin, "related", rec.id, id));
      } : null,
    });
  }

  renderPrerequisites(rec, _s, writable, native, rel) {
    const blockedBy = rec.values.blockedBy || [], blocking = rel.blocking.get(rec.id) || [];
    const editable = writable && !native && !isInlineTask(rec) && !rec.conflicts?.blockedBy;
    this.prerequisites.hidden = native || (!blockedBy.length && !blocking.length && !editable);
    if (this.prerequisites.hidden) return;
    const hdr = this.sectionHeader(this.prerequisites, "Blocked by", blockedBy.length);
    if (editable) {
      qBtn(hdr, "Add prerequisites", () => pickRelatedTasks(this.app, this.plugin, {
        kind: "blocks", ends: tk => [tk.id, rec.id], exclude: [rec.id], selected: blockedBy, multiple: true, title: "Blocked by",
        onApply: ids => { this.pendingFocus = "blocked-add"; this.changeItems("blockedBy", blockedBy, ids); },
      }), { focus: "blocked-add" });
    }
    this.list(this.prerequisites, {
      rows: blockedBy.map(id => taskListRow(rel.byId.get(id), id, rel.byId.get(id) ? this.openTaskOf(id) : null)),
      focusKey: "blocked", empty: editable ? "" : t("None"), removeLabel: "Remove prerequisite",
      onMove: editable ? order => this.saveField("blockedBy", order, null, rec, "Change order") : null,
      onRemove: editable ? id => { this.pendingFocus = "blocked-add"; this.changeItems("blockedBy", [id], []); } : null,
    });
    if (!blocking.length) return;
    element(this.prerequisites, "h4", "orbit-board-subheading", "Blocking");
    this.list(this.prerequisites, { rows: blocking.map(tk => taskListRow(tk, tk.id, this.openTaskOf(tk.id))), focusKey: "blocking" });
  }

  renderLinkedMentions(rec, _s, writable, native, rel) {
    const ids = Array.isArray(rec.values.mentions) ? rec.values.mentions : [];
    this.mentions.hidden = native || !rec.source?.personal || !ids.length;
    if (this.mentions.hidden) return;
    const editable = writable && !rec.conflicts?.mentions;
    this.sectionHeader(this.mentions, "Linked mentions", ids.length);
    this.list(this.mentions, {
      rows: ids.map(id => {
        const m = rel.byId.get(id);
        if (!m) return { id, icon: "at-sign", title: t("Unavailable mention"), unavailable: true, hint: t("The mention was edited away or its note is gone.") };
        const trail = [fileName(m.source?.path || m.values.note || ""), ...breadcrumb(m)].filter(Boolean).map(friendly).join(" › ");
        return {
          id, icon: "at-sign", title: plainTitleOf(m), meta: trail, people: assigneesOf(m),
          hint: t("Open source"), openLabel: "Open source", onOpen: () => this.openThenClose(() => openSourceById(this.plugin, id)),
        };
      }),
      focusKey: "mention", removeLabel: "Unlink mention",
      onMove: editable ? order => this.saveField("mentions", order, null, rec, "Change order") : null,
      onRemove: editable ? id => this.unlinkMention(rec, id) : null,
    });
  }

  unlinkMention(rec, id) {
    return this.guardedSave(rec.id, c => c.values?.mentions?.includes(id), async ({ api, current }) => {
      await api.workspace.linkMention(id, rec.id, current.heads, false);
      this.plugin.notify();
    });
  }

  renderProperties(rec, snap, writable, native, rel, linked) {
    const v = rec.values, inline = isInlineTask(rec), editable = writable && !native && !inline;
    const list = element(this.side, "dl", "orbit-ui-props orbit-board-props");
    const row = (field, label, fill) => {
      element(list, "dt", "", label).dataset.field = field;
      const cell = element(list, "dd");
      cell.dataset.field = field;
      if (rec.conflicts?.[field]) chip(cell, "Unresolved", "red"); else fill(cell);
      return cell;
    };
    const picker = (field, entries, cur, patch = next => ({ [field]: next })) => cell => {
      const ctrl = select(cell, entries, cur);
      ctrl.className = "dropdown orbit-board-prop-select";
      ctrl.dataset.focusKey = `prop-${field}`;
      ctrl.dataset.value = cur;
      ctrl.setAttribute("aria-label", fieldLabel(field));
      ctrl.addEventListener("change", () => this.saveField(patch(ctrl.value), null, ctrl, rec, SAVE_LABELS[field], ctrl));
    };
    const text = (cell, content, empty = false) => { element(cell, "span", `orbit-board-prop-text${empty ? " orbit-board-prop-empty" : ""}`).textContent = content; };
    const remBtn = (cell, label, onClick, key) => {
      const btn = kit.iconButton(cell, { icon: "x", label: t("Remove {name}", { name: label }), size: "small", onClick });
      btn.classList.add("orbit-board-prop-remove");
      btn.dataset.focusKey = key;
    };
    const statusNow = v.archived && !inline ? "archived" : v.status;
    row("status", "Status", writable && !native && !rec.conflicts?.archived
      ? picker("status", statusChoices({ inline, archivable: !inline, current: statusNow }), statusNow, next => statusPatch(v, next))
      : cell => { const st = statusChip(rec); chip(cell, st.text, st.tone, true); });
    row("assignee", "Assigned to", cell => {
      const choose = writable && !native ? () => pickAssignees(this.plugin, rec, a => this.attempt("Assign members", a)) : null;
      const people = assigneesOf(rec);
      for (const id of people.length ? people : [""]) personChip(this.plugin, cell, id, choose).dataset.focusKey = `prop-assignee-${id}`;
    });
    row("priority", "Priority", editable ? picker("priority", priorityEntries(), v.priority || "none") : cell => text(cell, t(titleCase(v.priority || "none")), !PRIORITY_TONES[v.priority]));
    row("due", "Due date", cell => {
      const field = dateField(cell, {
        value: v.due || "", label: t("Due date"), placeholder: t(editable ? "Set due date" : "None"), disabled: !editable,
        className: "mod-quiet orbit-board-prop-date", overdue: d => isOverdue({ ...v, due: d }),
        onChange: next => { this.pendingFocus = "prop-due"; this.saveField("due", next, field, rec, "", field); },
      });
      field.dataset.focusKey = "prop-due";
    });
    for (const [f, label, cls, drawRO] of [
      ["labels", "Labels", "tokens", c => { for (const l of v.labels) chip(c, friendly(l), "gray", true).title = friendly(l); }],
      ["project", "Project", "combo", c => text(c, friendly(v.project))],
      ["cycle", "Cycle", "frequency", c => text(c, formatFrequency(v.cycle))],
    ]) {
      if (!editable && !(f === "labels" ? (v.labels || []).length : v[f])) continue;
      row(f, label, cell => {
        if (!editable) { drawRO(cell); return; }
        const el = makeRichField(f, this.plugin, cell, v[f], next => this.saveField(f, next, null, rec, "", el));
        if (el.restoreDraft) {
          this.pickers[f] = el;
          el.restoreDraft(this.drafts[f]);
          delete this.drafts[f];
        }
        el.classList.add(`orbit-board-prop-${cls}`);
        const target = el.querySelector?.("input, select");
        if (target) target.dataset.focusKey = `prop-${f}`;
      });
    }
    if (v.parentId || editable) {
      row("parentId", "Parent task", cell => {
        if (v.parentId) {
          const item = rel.byId.get(v.parentId) || { id: v.parentId };
          const link = kit.button(cell, {
            label: item.values ? plainTitleOf(item) : t("Unavailable task"), variant: "quiet", disabled: !item.values,
            onClick: this.act("Task details", this.openTaskOf(item.id)),
          });
          link.classList.add("orbit-board-relation");
          if (item.values) { const st = statusChip(item); chip(link, st.text, st.tone, true); }
          if (editable) remBtn(cell, t("Parent task"), () => { this.pendingFocus = "prop-parent"; this.saveField("parentId", "", null, rec); }, "prop-parent-remove");
        }
        if (!editable) return;
        qBtn(cell, v.parentId ? "Change" : "Choose parent task", () => pickRelatedTasks(this.app, this.plugin, {
          kind: "parent", ends: tk => [tk.id, rec.id], exclude: [rec.id], selected: v.parentId ? [v.parentId] : [], title: "Choose parent task",
          onApply: id => { this.pendingFocus = "prop-parent"; this.saveField("parentId", id, null, rec); },
        }), { icon: v.parentId ? "" : "list-tree", mods: ["quiet", "small", ...(v.parentId ? [] : ["flush"])], focus: "prop-parent" });
      });
    }
    row("decisionId", linked.length > 1 ? "Linked decisions" : "Linked decision", cell => {
      const box = linked.length > 1 ? element(cell, "div", "orbit-board-prop-stack") : cell;
      for (const entry of linked) {
        const line = linked.length > 1 ? element(box, "div", "orbit-board-prop-line") : box;
        const cold = entry.own && !entry.record ? coldRecord(this.plugin, "decision", entry.id) : null;
        if (cold?.loading || cold?.error) {
          const note = element(line, "span", "orbit-board-prop-text orbit-board-prop-empty", cold.error ? "Could not load this decision" : "Loading decision");
          note.setAttribute("role", "status");
          if (cold.error) { note.title = cold.error; qBtn(line, "Retry", () => retryCold(this.plugin, "decision", entry.id), { icon: "", focus: "decision-retry" }); }
        } else {
          const link = kit.button(line, { label: fieldValue("decisionId", entry.id, snap), variant: "quiet", onClick: this.act("Open decision", () => this.openDecision(entry.id)) });
          link.classList.add("orbit-board-relation");
          link.dataset.focusKey = `prop-decision-${entry.id}`;
          if (entry.state) chip(link, entry.state.label, entry.state.tone);
        }
        if (entry.own && editable) remBtn(line, t("Linked decision"), () => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", "", null, rec); }, "prop-decision-remove");
      }
      if (v.decisionId) return;
      if (!editable) { if (!linked.length) element(cell, "span", "orbit-board-prop-empty", "None"); return; }
      qBtn(cell, "Link decision", () => pickDecision(this.app, {
        decisions: this.plugin.snapshot().decisions, onApply: id => { this.pendingFocus = "prop-decision"; this.saveField("decisionId", id, null, rec); },
      }), { icon: "vote", mods: ["quiet", "small", "flush"], focus: "prop-decision" });
      qBtn(cell, "Propose decision", this.act("Propose decision", () => this.plugin.propose(rec.id)));
    });
    if (editable && (v.owner === snap.actor || adminState(this.app).admin)) row("permission", "Permissions", picker("permission", permEntries(), v.permission || "team"));
    else if (v.permission && v.permission !== "team") row("permission", "Permissions", cell => text(cell, fieldValue("permission", v.permission)));
    if (v.owner) row("owner", "Owner", cell => { personChip(this.plugin, cell, v.owner, null); });
  }

  changeItems(field, before, after, ctrl = null) {
    void this.attempt(SAVE_LABELS[field], () => this.writeItems(field, before, after), ctrl);
  }

  writeItems(field, before, after) {
    const removed = before.filter(item => !after.includes(item));
    const added = after.filter(item => !before.includes(item));
    return this.guardedSave(this.id, null, ({ api, current }) => {
      const list = current.values[field] || [];
      const next = [...list.filter(item => !removed.includes(item)), ...added.filter(item => !list.includes(item))];
      if (!same(next, list)) return api.mutate("task", this.id, { [field]: next }, { expectedHeads: current.heads });
    });
  }

  saveField(field, next, ctrl, rec, label = "", input = null) {
    const patch = typeof field === "string" ? { [field]: next } : field, name = typeof field === "string" ? field : Object.keys(field)[0];
    const shown = (tk, k) => k === "archived"
      ? Boolean(tk?.values?.[k])
      : (Array.isArray(tk?.values?.[k]) || ["labels", "blockedBy", "related", "links", "assignees"].includes(k))
        ? (tk?.values?.[k] || [])
        : (tk?.values?.[k] ?? "");
    const save = (_value, previous) => {
      const before = k => k === field && previous !== undefined ? previous : shown(rec, k);
      if (field === "labels") return this.writeItems(field, before(field), next);
      return this.guardedSave(
        this.id, c => Object.keys(patch).every(k => same(shown(c, k), before(k))),
        ({ api, current }) => api.mutate("task", this.id, patch, { expectedHeads: current.heads }),
      );
    };
    const action = input ? savingControl(input, input.dataset.value ?? shown(rec, name), save) : save;
    void this.attempt(label || SAVE_LABELS[name] || "Save task", action, ctrl);
  }

  renderFooter(rec, snap, _w, native, rel) {
    if (taskLocation(rec) && !(taskLocation(rec) === "note" && deletedDocument(this.app, rec.values.note))) {
      kitButton(this.footerStart, "Open source", this.act("Open source", () => this.openThenClose(() => openTaskLocation(this.plugin, rec))), { icon: "file-text" });
    }
    const link = kitButton(this.footerStart, "Copy link", this.act("Copy link", () => this.copyLink(rec, link), () => link), { icon: "link", mods: ["quiet"] });
    if (native) {
      const target = rel.converted.get(rec.id) || rel.holders.get(rec.id);
      if (target) {
        const label = rel.converted.get(rec.id) ? "Open the created task" : "Open the linked task";
        this.setPrimary(kitButton(this.footerEnd, label, this.act("Open task", this.openTaskOf(target.id)), { icon: "circle-check", mods: ["primary"] }));
        return;
      }
      const linkBtn = kitButton(this.footerEnd, "Link to task", this.act("Link to task", () => this.plugin.linkMention(rec), () => linkBtn), { icon: "link" });
      linkBtn.disabled = !snap.canWrite;
      const promote = this.setPrimary(kitButton(this.footerEnd, "Create personal task", this.act("Create personal task", () => this.plugin.promote(rec), () => promote), { icon: "list-plus", mods: ["primary"] }));
      promote.disabled = !snap.canWrite || conversionPending(this.plugin, rec.id);
      return;
    }
    const edit = this.setPrimary(kitButton(this.footerEnd, conflicted(rec) ? "Resolve conflicts" : "Edit", () => new TaskEditorModal(this.plugin, rec).open(), { icon: "pencil", mods: ["primary"] }));
    edit.disabled = !snap.canWrite || !canWriteTask(rec, snap.actor, true);
  }

  async copyLink(rec, ctrl) {
    const notePath = rec.source?.managed ? "" : (rec.source?.path || rec.values.note || "");
    let link = `obsidian://orbit-board?task=${encodeURIComponent(rec.id)}`;
    if (notePath) {
      const file = this.app.vault?.getAbstractFileByPath?.(notePath), sub = rec.source?.blockId ? `#^${rec.source.blockId}` : "";
      const alias = taskTitle(rec).replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
      link = file && typeof this.app.fileManager?.generateMarkdownLink === "function" ? this.app.fileManager.generateMarkdownLink(file, "", sub, alias) : `[[${notePath.replace(/\.md$/i, "")}${sub}|${alias}]]`;
    }
    const clipboard = [this.contentEl?.ownerDocument?.defaultView?.navigator, globalThis.navigator].map(n => n?.clipboard).find(c => typeof c?.writeText === "function");
    if (!clipboard) throw new Error("Clipboard access is unavailable.");
    await clipboard.writeText(link);
    const label = ctrl?.querySelector?.(".orbit-ui-btn-label");
    if (label) {
      label.textContent = t("Copied");
      clearTimeout(this.copyLinkTimer);
      this.copyLinkTimer = setTimeout(() => { this.copyLinkTimer = null; if (!this.disposed && label.isConnected !== false) label.textContent = t("Copy link"); }, 1600);
    }
  }

  async loadActivity() {
    if (this.activityLoaded) return;
    this.activityLoaded = true;
    const { skeleton, runBusy } = require("../../orbit-core/ui/loading");
    const gen = this.activityGeneration = (this.activityGeneration || 0) + 1, list = this.activityEl;
    const current = () => !this.disposed && gen === this.activityGeneration && list === this.activityEl;
    list.replaceChildren();
    skeleton(list, { shape: "text", count: 2 });
    try { await runBusy(null, () => renderActivity(this.plugin, this.app, this.id, list, current), { deadlineMs: ACTIVITY_DEADLINE_MS }); }
    catch {
      if (!current()) return;
      this.activityGeneration += 1;
      this.activityLoaded = false;
      list.replaceChildren();
      element(list, "p", "orbit-ui-field-help", "The history took too long to load.");
      qBtn(list, "Retry", () => { void this.loadActivity(); }, { icon: "rotate-cw" }).dataset.action = "retry-history";
    }
  }
}

class TaskDetailModal extends BoardModal {
  constructor(plugin, id, opts = {}) { super(plugin); this.id = id; this.options = opts; this.pane = null; }
  onOpen() {
    this.mount("Task details", "wide");
    this.onPrimary = btn => { this.primary = btn; };
    this.pane = new TaskDetailPane(this.plugin, this.id, this, this.options);
    this.showError = msg => { if (this.pane) { this.pane.error = msg; this.pane.update(); } };
    this.pane.mount();
    for (const k of DETAIL_ELS) this[k] = this.pane[k];
  }
  get discussion() { return this.pane?.discussion; }
  get copyLinkTimer() { return this.pane?.copyLinkTimer; }
  get pendingFocus() { return this.pane?.pendingFocus ?? null; }
  set pendingFocus(v) { if (this.pane) this.pane.pendingFocus = v; }
  get error() { return this.pane?.error ?? ""; }
  set error(v) { if (this.pane) this.pane.error = v; }
  onClose() { this.pane?.dispose(); this.pane = null; super.onClose(); }
}
for (const m of ["update", "copyLink", "focusComment", "loadActivity", "saveField", "unlinkMention"]) {
  TaskDetailModal.prototype[m] = function(...a) { return this.pane?.[m](...a); };
}

function announce(plugin, text, tone = "success", action = null) {
  const view = (plugin.app.workspace?.getLeavesOfType?.(VIEW_TYPE) || []).map(l => l.view).find(v => typeof v?.showStatus === "function" && canShowStatus(v));
  if (view) view.showStatus(text, tone, action); else new Notice(text);
}

function openConvertTask(plugin, record, restore = null) {
  const tracked = taskRelations(plugin.snapshot()).converted.get(record.id);
  if (tracked && !restore) return Promise.resolve(tracked);
  const open = conversionsOf(plugin), pending = open.get(record.id);
  if (pending) return pending;
  const conv = {};
  conv.promise = new Promise((resolve, reject) => { conv.resolve = resolve; conv.reject = reject; });
  open.set(record.id, conv.promise);
  const finish = () => { if (open.get(record.id) === conv.promise) open.delete(record.id); };
  const defaults = {
    title: record.values.title || "", assignees: [...(record.assignees || [])],
    assignee: record.assignees?.[0] || "", priority: record.values.priority || "none", status: "todo",
  };
  const done = (task, reused) => {
    finish();
    if (task && !reused) {
      const title = plainTitleOf(task);
      announce(plugin, t("Created task “{title}”", { title: title.length > 40 ? `${title.slice(0, 39)}…` : title }), "success", {
        label: t("Open details"), run: () => plugin.openTask(task.id),
      });
    }
    conv.resolve(task || null);
    plugin.notify?.();
  };
  try {
    const editor = new TaskEditorModal(plugin, null, defaults, { convert: record, done });
    editor.open();
    restore?.(editor);
  }
  catch (err) { finish(); conv.reject(err); }
  return conv.promise;
}

module.exports = { TaskEditorModal, TaskDetailModal, TaskDetailPane, openConvertTask, renderActivity, documentControls, ACTIVITY_DEADLINE_MS };
