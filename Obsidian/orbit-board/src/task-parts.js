"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const permissions = require("../../orbit-collab-core/permissions");
const { t } = require("../../orbit-core/runtime/i18n");
const {
  pickTasks, pickNotes, taskItem, statusChip, tokenField, comboField, frequencyField,
} = require("../../orbit-collab-core/pickers");
const { STATUSES, PRIORITIES } = require("../../orbit-core/collab/core-constants");
const {
  PERMISSION_LABELS, element, input, select, property, titleCase, conflicted, friendly, renderMarkdown,
  fieldLabel, canWriteTask, assigneesOf, collator, followTasks, memberLabelMap, MENTION_KINDS, noteName,
  plainTitleOf, taskIndexOf, projectRootOf, docPolicyOf, noteAccessRefusal, assertNoteAccess,
  isQuarantinedTask,
} = require("./ui");
const { kitButton, sortableList, relationRefuser } = require("./modals");
const { canEdit, PERMISSIONS } = permissions;

const docState = () => require("../../orbit-core/collab/document-state");

const MAX_LINKS = 20;
const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];

const relationsBySnap = new WeakMap();

let panelSerial = 0;
const nextPanelSerial = () => ++panelSerial;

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

const realTasks = snap => snap.tasks.filter(tk => !MENTION_KINDS.includes(tk.nativeKind));
const usedLabels = snap => [...new Set(snap.tasks.filter(tk => !conflicted(tk)).flatMap(tk => tk.values.labels || []))].sort();
const isInlineTask = rec => Boolean(rec?.source && !rec.source.managed && !rec.source.documentTask);

const priorityEntries = () => PRIORITY_ORDER.map(id => [id, titleCase(id)]);
const permEntries = () => PERMISSIONS.map(id => [id, PERMISSION_LABELS[id]]);

const qBtn = (p, label, onClick, { icon = "plus", mods = ["quiet", "small"], focus = "", ...rest } = {}) => {
  const b = kitButton(p, label, onClick, { icon, mods, ...rest });
  if (focus) b.dataset.focusKey = focus;
  return b;
};

function usedProjects(plugin, snap) {
  const root = plugin.prefs?.projectRoot || projectRootOf();
  const folders = (plugin.app.vault?.getAbstractFileByPath?.(root)?.children || []).filter(c => Array.isArray(c.children)).map(c => c.name);
  return [...new Set([...snap.tasks.filter(tk => !conflicted(tk)).map(tk => tk.values.project), ...folders].filter(Boolean))].sort(collator().compare);
}

function statusChoices({ inline = false, archivable = true, current = "" } = {}) {
  const ids = inline ? ["todo", "done"] : [...STATUSES, ...(archivable ? ["archived"] : [])];
  if (current && !ids.includes(current)) ids.push(current);
  return ids.map(id => [id, titleCase(id)]);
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

module.exports = {
  clampMarkdown, decisionOf, docState, documentControls, guardTaskWrite, isInlineTask, makeRichField,
  nextPanelSerial, openSourceById, permEntries, personChip, pickRelatedTasks, priorityEntries, qBtn,
  renderDocList, statusChoices, taskListRow, taskRelations, taskRow,
};
