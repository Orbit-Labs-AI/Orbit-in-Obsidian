"use strict";
const { Notice, MarkdownRenderChild } = require("obsidian");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { readRecord } = require("../../../../orbit-core/runtime/record-file");
const { atomicWriteFile } = require("../../../../orbit-core/storage/vault-paths");
const { ensureKitStyles } = require("../../../../orbit-core/ui/kit-styles-runtime");
const { onQuit } = require("../../../../orbit-core/runtime/quit");
const { place, ensureFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { CHOICE_STATES } = require("../../../core/choice-state");
const { validDueDate } = require("../../../core/personal-tasks");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUSES = Object.freeze(["open", "settled", "archived"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
const LINK_KINDS = Object.freeze(["tasks", "notes", "choices"]);
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?(.+)$/;
const EVENT = "orbit-choices:changed";
const sharedRouter = app => app?.[Symbol.for("orbit.shared.v1")]?.router || null;
const MAX_OPTIONS = 20;
const fitting = (text, max) => {
  if (text.length > max) throw new Error(t("“{text}” holds more than {max} characters. Shorten it; nothing was saved.", { text: `${text.slice(0, 40)}…`, max }));
  return text;
};
const line = (v, max = 300) => fitting(String(v ?? "").replace(/[\r\n\0]+/g, " ").trim(), max);
const longText = (v, max = 10000) => fitting(String(v || ""), max);
const wording = label => String(label ?? "").replace(/\s+/g, " ").trim();
const optionShape = o => typeof o?.id === "string" && typeof o.label === "string";
const choiceOf = data => data?.schema === 1 && UUID.test(data.id || "") && typeof data.title === "string" && Array.isArray(data.options) && data.options.every(optionShape) ? Object.freeze(data) : null;
const stampAfter = record => new Date(Math.max(Date.now(), (Date.parse(record.updatedAt) || 0) + 1)).toISOString();
const headOf = record => `${record.rev || 1}@${record.updatedAt}`;
const isNewer = (a, b) => ((Date.parse(a.updatedAt) || 0) - (Date.parse(b.updatedAt) || 0) || (a.rev || 1) - (b.rev || 1) || JSON.stringify(a).localeCompare(JSON.stringify(b))) > 0;

function normalizeOptions(raw, known = []) {
  const list = (Array.isArray(raw) ? raw : []).map(item => (typeof item === "string" ? { label: item } : item || {}));
  if (list.length > MAX_OPTIONS) throw new Error(t("A choice holds at most {max} options; nothing was saved.", { max: MAX_OPTIONS }));
  const out = [], ids = new Set(), taken = new Set(known.map(o => o.id));
  const freeId = () => { let n = out.length + 1; while (ids.has(`option-${n}`) || taken.has(`option-${n}`)) n++; return `option-${n}`; };
  for (const item of list) {
    const given = line(item.id || "", 40).toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    const before = given ? known.find(o => o.id === given) : known.find(o => !ids.has(o.id) && wording(o.label) === wording(item.label));
    const label = line(item.label ?? before?.label, 200);
    if (!label) continue;
    let id = given || before?.id || freeId();
    while (ids.has(id)) id = `${id}-${out.length + 1}`;
    ids.add(id);
    out.push(Object.freeze({ id, label, pros: longText(item.pros ?? before?.pros, 1000).trim(), cons: longText(item.cons ?? before?.cons, 1000).trim() }));
  }
  return Object.freeze(out);
}

function normalizeLinks(raw, prev = null) {
  const src = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const k of LINK_KINDS) {
    const arr = Array.isArray(src[k]) ? src[k] : (prev?.[k] || []);
    out[k] = Object.freeze([...new Set(arr.filter(x => typeof x === "string" && x.trim()).map(x => x.trim()))].slice(0, 50));
  }
  return Object.freeze(out);
}

function parseListSelection(text) {
  const lines = String(text || "").split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim());
  if (lines.length < 2) return null;
  let title = "", start = 0;
  if (!LIST_ITEM.test(lines[0])) { title = lines[0].replace(/^#+\s*/, "").replace(/[:：]\s*$/, "").trim(); start = 1; }
  const opts = [];
  for (let i = start; i < lines.length; i++) {
    const m = LIST_ITEM.exec(lines[i]);
    if (!m) return null;
    opts.push({ label: m[1].trim() });
  }
  return opts.length >= 2 ? { title: title || opts[0].label, options: opts } : null;
}

class ChoiceService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, records: new Map(), unreadable: new Set(), listeners: new Set(), rev: 0, loaded: false, queue: Promise.resolve(), disposed: false });
    this.read = new Promise(resolve => { this.markRead = resolve; });
  }
  get adapter() { return this.app.vault.adapter; }
  pathOf(id) { return `${place("choices")}/${id}.json`; }
  revision() { return this.rev; }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  notify(id = "") {
    this.rev++;
    if (this.disposed) return;
    for (const fn of [...this.listeners]) { try { fn({ id, revision: this.rev }); } catch {} }
    this.app.workspace?.trigger?.(EVENT, { id, revision: this.rev });
  }
  enqueue(op) { const run = this.queue.then(op); this.queue = run.catch(() => {}); return run; }
  async start() {
    this.offQuit ??= onQuit(this.app, () => this.queue);
    await this.reload();
  }
  async readFiles(id = "") {
    const root = place("choices"), { adapter } = this, found = new Map(), unreadable = new Set();
    const paths = await adapter.exists(root) ? ((await adapter.list(root)).files || []).filter(p => p.endsWith(".json") && p.startsWith(`${root}/${id}`)) : [];
    const files = { read: async p => (await adapter.exists(p) ? adapter.read(p) : null) };
    await Promise.all(paths.map(async p => {
      const { value, unreadable: broken } = await readRecord(files, p, choiceOf);
      if (broken) unreadable.add(p);
      else if (value && (!found.has(value.id) || isNewer(value, found.get(value.id)))) found.set(value.id, value);
    }));
    return { found, unreadable };
  }
  reload() {
    return this.enqueue(async () => {
      const { found, unreadable } = await this.readFiles();
      for (const [id, record] of this.records) if (!found.has(id) && unreadable.has(this.pathOf(id))) found.set(id, record);
      this.records = found;
      this.unreadable = unreadable;
      this.loaded = true;
      this.plugin.setIssue?.("choices", unreadable.size ? new Error(t("{count} choice file(s) cannot be read and are left as they are: {files}", {
        count: unreadable.size, files: [...unreadable].slice(0, 3).join(", ") })) : null);
      this.markRead();
      this.notify();
    });
  }
  unreadableText(id) { return this.unreadable.has(this.pathOf(id)) ? t("The file of this choice cannot be read. It is left as it is, and nothing was changed.") : ""; }
  async latest(id, wanted = r => !r.deleted) {
    if (!UUID.test(id || "")) throw new Error(t("Choice record no longer exists."));
    const { found, unreadable } = await this.readFiles(id), path = this.pathOf(id), stored = found.get(id), known = this.records.get(id);
    unreadable.has(path) ? this.unreadable.add(path) : this.unreadable.delete(path);
    if (unreadable.has(path)) throw new Error(this.unreadableText(id));
    if (stored ? !known || headOf(known) !== headOf(stored) : known) {
      stored ? this.records.set(id, stored) : this.records.delete(id);
      this.notify(id);
    }
    return stored && wanted(stored) ? stored : null;
  }
  async existing(id) {
    const cur = await this.latest(id);
    if (!cur) throw new Error(t("Choice record no longer exists."));
    return cur;
  }
  list(filter = {}) {
    let out = [...this.records.values()].filter(r => !r.deleted || filter.includeDeleted);
    if (filter.status) out = out.filter(r => r.status === filter.status);
    if (filter.note) out = out.filter(r => (r.links?.notes || []).includes(filter.note));
    if (filter.task) out = out.filter(r => (r.links?.tasks || []).includes(filter.task));
    return out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }
  get(id) { const r = this.records.get(id); return r && !r.deleted ? r : null; }
  revisitDue(now = new Date()) {
    const soon = new Date(now); soon.setDate(soon.getDate() + 3);
    const limit = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
    return this.list().filter(r => r.status !== "archived" && r.revisitAt && r.revisitAt <= limit);
  }
  async persist(record) {
    await ensureFolder(this.app.vault, place("choices"));
    try { await atomicWriteFile(this.adapter, this.pathOf(record.id), `${JSON.stringify(record, null, 2)}\n`); }
    catch (error) {
      this.plugin.logger?.warn?.("choices.write-failed", { error: error?.code || error?.name || "Error" });
      throw new Error(t("The choice was not saved, because its file could not be written. Try again."), { cause: error });
    }
    this.records.set(record.id, Object.freeze(record));
    this.notify(record.id);
    return record;
  }
  create(values = {}) {
    return this.enqueue(async () => {
      const title = line(values.title || "");
      if (!title) throw new Error(t("Choice title is required."));
      const options = normalizeOptions(values.options?.length ? values.options : [{ label: t("Option A") }, { label: t("Option B") }]);
      if (options.length < 2) throw new Error(t("Provide at least two options."));
      const priority = PRIORITIES.includes(values.priority) ? values.priority : "none";
      const revisitAt = values.revisitAt ? String(values.revisitAt).trim() : "";
      if (!validDueDate(revisitAt)) throw new Error(t("Invalid revisit date."));
      const chosenId = values.chosenId && options.some(o => o.id === values.chosenId) ? values.chosenId : "";
      const now = new Date().toISOString();
      const id = values.id && UUID.test(values.id) ? values.id : newId();
      if (this.records.has(id) || await this.adapter.exists(this.pathOf(id))) throw new Error(t("Choice record already exists."));
      const record = {
        schema: 1, id, title, context: longText(values.context), options,
        chosenId, rationale: longText(values.rationale),
        status: chosenId ? "settled" : "open", priority, revisitAt,
        links: normalizeLinks(values.links), createdAt: now, updatedAt: now,
        history: [{ at: now, type: "created", summary: title }], deleted: false, rev: 1,
      };
      return this.persist(record);
    });
  }
  updateInternal(cur, patch = {}) {
    const options = patch.options !== undefined ? normalizeOptions(patch.options, cur.options) : cur.options;
    if (options.length < 2) throw new Error(t("Provide at least two options."));
    const revisitAt = patch.revisitAt !== undefined ? String(patch.revisitAt || "").trim() : cur.revisitAt;
    if (revisitAt !== cur.revisitAt && !validDueDate(revisitAt)) throw new Error(t("Invalid revisit date."));
    let chosenId;
    if (patch.chosenId !== undefined) {
      if (patch.chosenId && !options.some(o => o.id === patch.chosenId)) throw new Error(t("Selected option does not exist."));
      chosenId = patch.chosenId || "";
    } else {
      chosenId = cur.chosenId && options.some(o => o.id === cur.chosenId) ? cur.chosenId : "";
    }
    let status;
    if (patch.status && STATUSES.includes(patch.status)) {
      status = patch.status === "settled" && !chosenId ? "open" : patch.status;
    } else if (chosenId && cur.status === "open") {
      status = "settled";
    } else if (!chosenId && cur.status === "settled") {
      status = "open";
    } else {
      status = cur.status;
    }
    const now = stampAfter(cur);
    const next = {
      ...cur,
      title: patch.title !== undefined ? (line(patch.title) || cur.title) : cur.title,
      context: patch.context !== undefined ? longText(patch.context) : cur.context,
      options, chosenId,
      rationale: patch.rationale !== undefined ? longText(patch.rationale) : cur.rationale,
      status,
      priority: patch.priority && PRIORITIES.includes(patch.priority) ? patch.priority : cur.priority,
      revisitAt,
      links: patch.links !== undefined ? normalizeLinks(patch.links, cur.links) : cur.links,
      updatedAt: now,
      history: [...(cur.history || []).slice(-49), { at: now, type: "updated", summary: patch.summary || Object.keys(patch).join(", ") }],
      rev: (cur.rev || 1) + 1,
    };
    return this.persist(next);
  }
  update(id, patch = {}, { expected = null } = {}) {
    return this.enqueue(async () => {
      const cur = await this.existing(id);
      if (expected && headOf(expected) !== headOf(cur)) throw Object.assign(new Error(t("This choice was changed elsewhere meanwhile. Look at it, then try again.")), { code: "CONFLICT" });
      return this.updateInternal(cur, patch);
    });
  }
  conclude(id, optionId, rationale = undefined) {
    return this.enqueue(async () => {
      const cur = await this.existing(id);
      if (!optionId || !cur.options.some(o => o.id === optionId)) throw new Error(t("Selected option does not exist."));
      return this.updateInternal(cur, {
        chosenId: optionId,
        status: "settled",
        ...(rationale !== undefined ? { rationale } : {}),
        summary: `settled:${optionId}`,
      });
    });
  }
  archive(id, archived = true) {
    return this.enqueue(async () => {
      const cur = await this.existing(id);
      return this.updateInternal(cur, { status: archived ? "archived" : (cur.chosenId ? "settled" : "open"), summary: archived ? "archived" : "unarchived" });
    });
  }
  setDeleted(id, deleted) {
    return this.enqueue(async () => {
      const cur = await this.latest(id, r => Boolean(r.deleted) !== deleted);
      if (!cur) return null;
      const now = stampAfter(cur), summary = deleted ? "deleted" : "restored";
      return this.persist({ ...cur, deleted, updatedAt: now, history: [...(cur.history || []).slice(-49), { at: now, type: summary, summary }], rev: (cur.rev || 1) + 1 });
    });
  }
  async remove(id) { return Boolean(await this.setDeleted(id, true)); }
  restore(id) { return this.setDeleted(id, false); }
  async renameNote(oldPath, nextPath) {
    await this.read;
    for (const { id } of this.list({ note: oldPath })) {
      try {
        await this.enqueue(async () => {
          const cur = await this.existing(id), notes = (cur.links?.notes || []).map(p => p === oldPath ? nextPath : p);
          return this.updateInternal(cur, { links: { notes }, summary: `note-moved:${nextPath}` });
        });
      } catch (error) { this.plugin.logger?.warn?.("choices.note-not-followed", { id, error: error?.name || "Error" }); }
    }
  }
  missingText(id, record) {
    if (!id) return t("Choice record is unavailable.");
    if (record) return record.deleted ? t("This choice was deleted.") : "";
    if (!this.loaded) return t("Loading…");
    return this.unreadable.has(this.pathOf(id)) ? t("The file of this choice cannot be read.") : t("Choice record is unavailable.");
  }
  async openCard(id) {
    const router = sharedRouter(this.app), api = this.app.plugins?.plugins?.["orbit-board"]?.api;
    try {
      if (router?.has?.("board.openChoice")) await router.open("board.openChoice", { id });
      else if (typeof api?.openChoice === "function") await api.openChoice(id);
      else new Notice(t("Enable Orbit Board to open this choice."));
    } catch (error) {
      this.plugin.logger?.warn?.("choices.open-failed", { error: error?.name || "Error" });
      new Notice(t("This choice could not be opened. Try again from Orbit Board."));
    }
  }
  renderCodeBlock(source, el, ctx) {
    let id = "";
    try {
      const parsed = JSON.parse(String(source || "").trim());
      if (UUID.test(parsed?.id || "")) id = parsed.id;
    } catch {}
    if (el.ownerDocument) ensureKitStyles(el.ownerDocument, "base");
    const draw = () => {
      el.empty();
      const card = el.createDiv({ cls: "orbit-choice-card" });
      const record = id ? this.records.get(id) : null;
      const missing = this.missingText(id, record);
      if (missing) {
        card.createDiv({ cls: "orbit-ui-meta", text: missing });
        return;
      }
      const head = card.createDiv({ cls: "orbit-choice-card-head" });
      head.createSpan({ cls: "orbit-ui-chip", text: t(CHOICE_STATES[record.status] || CHOICE_STATES.open) });
      head.createSpan({ cls: "orbit-choice-card-title", text: record.title });
      const chosen = record.options.find(o => o.id === record.chosenId);
      const meta = [
        chosen ? `${t("Selected")}: ${chosen.label}` : t("{count} options", { count: record.options.length }),
        record.revisitAt ? `${t("Revisit")}: ${record.revisitAt}` : "",
      ].filter(Boolean).join(" · ");
      card.createDiv({ cls: "orbit-ui-meta", text: meta });
      card.addEventListener("click", () => void this.openCard(record.id));
    };
    draw();
    if (ctx && typeof ctx.addChild === "function" && typeof MarkdownRenderChild === "function") {
      const child = new MarkdownRenderChild(el);
      child.register(this.subscribe(ev => {
        if (!id || !ev?.id || ev.id === id) draw();
      }));
      ctx.addChild(child);
    }
  }
  async insertFromEditor(editor, file) {
    const sel = editor.getSelection?.() || "";
    const parsed = parseListSelection(sel);
    const created = await this.create({
      title: parsed?.title || (file?.basename ? `${file.basename}` : t("New choice")),
      options: parsed?.options || [{ label: t("Option A") }, { label: t("Option B") }],
      links: file?.path ? { notes: [file.path] } : {},
    });
    const fence = `\`\`\`orbit-choice\n{"id":"${created.id}"}\n\`\`\`\n`;
    if (parsed && editor.getSelection() === sel) {
      const from = editor.getCursor("from");
      editor.replaceSelection((editor.getLine(from.line) || "").slice(0, from.ch).trim() ? `\n${fence}` : fence);
    } else {
      const pos = editor.getCursor?.("to") || { line: 0, ch: 0 };
      const text = editor.getLine?.(pos.line) || "";
      editor.replaceRange(text.trim() ? `\n${fence}` : fence, { line: pos.line, ch: text.length });
    }
    new Notice(t("Choice record created."));
    return created;
  }
  async request(op, args = {}) {
    switch (op) {
      case "choice.list": return { items: this.list(args), revision: this.rev };
      case "choice.get": {
        const item = this.get(args.id);
        if (!item && this.unreadableText(args.id)) throw new Error(this.unreadableText(args.id));
        return { item };
      }
      case "choice.create": return this.create(args);
      case "choice.update": return this.update(args.id, args.patch || args);
      case "choice.conclude": return this.conclude(args.id, args.optionId, args.rationale);
      case "choice.archive": return this.archive(args.id, args.archived !== false);
      case "choice.delete": return { deleted: await this.remove(args.id) };
      case "choice.restore": return { item: await this.restore(args.id) };
      default: throw new Error(t("Unknown request operation."));
    }
  }
  dispose() { this.disposed = true; this.offQuit?.(); this.listeners.clear(); }
}
module.exports = { ChoiceService, parseListSelection, STATUSES, PRIORITIES };
