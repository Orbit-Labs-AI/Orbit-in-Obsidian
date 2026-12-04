"use strict";
const { Notice, MarkdownRenderChild } = require("obsidian");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { place, ensureFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { validDueDate } = require("../../../core/personal-tasks");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUSES = Object.freeze(["open", "settled", "archived"]);
const PRIORITIES = Object.freeze(["none", "low", "medium", "high", "urgent"]);
const LINK_KINDS = Object.freeze(["tasks", "notes", "choices"]);
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?(.+)$/;
const EVENT = "orbit-choices:changed";
const sharedRouter = app => app?.[Symbol.for("orbit.shared.v1")]?.router || null;
const clean = (v, max = 300) => String(v ?? "").replace(/[\r\n\0]+/g, " ").trim().slice(0, max);

function normalizeOptions(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [], ids = new Set();
  for (let i = 0; i < Math.min(list.length, 20); i++) {
    const item = typeof list[i] === "string" ? { label: list[i] } : list[i];
    const label = clean(item?.label || "", 200);
    if (!label) continue;
    let id = clean(item?.id || `option-${out.length + 1}`, 40).toLowerCase().replace(/[^a-z0-9-]+/g, "-") || `option-${out.length + 1}`;
    while (ids.has(id)) id = `${id}-${out.length + 1}`;
    ids.add(id);
    out.push(Object.freeze({ id, label, pros: String(item?.pros || "").trim().slice(0, 1000), cons: String(item?.cons || "").trim().slice(0, 1000) }));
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
    Object.assign(this, { plugin, app: plugin.app, records: new Map(), listeners: new Set(), rev: 0, loaded: false, queue: Promise.resolve(), disposed: false });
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
  async start() { await this.reload(); }
  reload() {
    return this.enqueue(async () => {
      const root = place("choices");
      this.records.clear();
      if (await this.adapter.exists(root)) {
        const files = ((await this.adapter.list(root)).files || []).filter(f => f.endsWith(".json"));
        await Promise.all(files.map(async f => {
          try {
            const data = JSON.parse(await this.adapter.read(f));
            if (data && data.schema === 1 && UUID.test(data.id || "")) this.records.set(data.id, Object.freeze(data));
          } catch {}
        }));
      }
      this.loaded = true;
      this.notify();
    });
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
    await this.adapter.write(this.pathOf(record.id), `${JSON.stringify(record, null, 2)}\n`);
    this.records.set(record.id, Object.freeze(record));
    this.notify(record.id);
    return record;
  }
  create(values = {}) {
    return this.enqueue(async () => {
      const title = clean(values.title || "");
      if (!title) throw new Error(t("Choice title is required."));
      const options = normalizeOptions(values.options?.length ? values.options : [{ label: t("Option A") }, { label: t("Option B") }]);
      if (options.length < 2) throw new Error(t("Provide at least two options."));
      const priority = PRIORITIES.includes(values.priority) ? values.priority : "none";
      const revisitAt = values.revisitAt ? String(values.revisitAt).trim() : "";
      if (!validDueDate(revisitAt)) throw new Error(t("Invalid revisit date."));
      const chosenId = values.chosenId && options.some(o => o.id === values.chosenId) ? values.chosenId : "";
      const now = new Date().toISOString();
      const id = values.id && UUID.test(values.id) ? values.id : newId();
      if (this.records.has(id)) throw new Error(t("Choice record already exists."));
      const record = {
        schema: 1, id, title, context: String(values.context || "").slice(0, 10000), options,
        chosenId, rationale: String(values.rationale || "").slice(0, 10000),
        status: chosenId ? "settled" : "open", priority, revisitAt,
        links: normalizeLinks(values.links), createdAt: now, updatedAt: now,
        history: [{ at: now, type: "created", summary: title }], deleted: false, rev: 1,
      };
      return this.persist(record);
    });
  }
  updateInternal(cur, patch = {}) {
    const options = patch.options !== undefined ? normalizeOptions(patch.options) : cur.options;
    if (options.length < 2) throw new Error(t("Provide at least two options."));
    const revisitAt = patch.revisitAt !== undefined ? String(patch.revisitAt || "").trim() : cur.revisitAt;
    if (!validDueDate(revisitAt)) throw new Error(t("Invalid revisit date."));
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
    const now = new Date().toISOString();
    const next = {
      ...cur,
      title: patch.title !== undefined ? (clean(patch.title) || cur.title) : cur.title,
      context: patch.context !== undefined ? String(patch.context || "").slice(0, 10000) : cur.context,
      options, chosenId,
      rationale: patch.rationale !== undefined ? String(patch.rationale || "").slice(0, 10000) : cur.rationale,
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
  update(id, patch = {}) {
    return this.enqueue(async () => {
      const cur = this.records.get(id);
      if (!cur || cur.deleted) throw new Error(t("Choice record no longer exists."));
      return this.updateInternal(cur, patch);
    });
  }
  conclude(id, optionId, rationale = undefined) {
    return this.enqueue(async () => {
      const cur = this.records.get(id);
      if (!cur || cur.deleted) throw new Error(t("Choice record no longer exists."));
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
    const cur = this.get(id);
    if (!cur) throw new Error(t("Choice record no longer exists."));
    return this.update(id, { status: archived ? "archived" : (cur.chosenId ? "settled" : "open"), summary: archived ? "archived" : "unarchived" });
  }
  remove(id) {
    return this.enqueue(async () => {
      const cur = this.records.get(id);
      if (!cur || cur.deleted) return false;
      const now = new Date().toISOString();
      await this.persist({ ...cur, deleted: true, updatedAt: now, history: [...(cur.history || []).slice(-49), { at: now, type: "deleted",
        summary: "deleted" }], rev: (cur.rev || 1) + 1 });
      return true;
    });
  }
  restore(id) {
    return this.enqueue(async () => {
      const cur = this.records.get(id);
      if (!cur || !cur.deleted) return null;
      const now = new Date().toISOString();
      return this.persist({ ...cur, deleted: false, updatedAt: now, history: [...(cur.history || []).slice(-49), { at: now, type: "restored",
        summary: "restored" }], rev: (cur.rev || 1) + 1 });
    });
  }
  async renameNote(oldPath, nextPath) {
    for (const r of this.list()) {
      if (!(r.links?.notes || []).includes(oldPath)) continue;
      const notes = r.links.notes.map(p => p === oldPath ? nextPath : p);
      await this.update(r.id, { links: { ...r.links, notes }, summary: `note-moved:${nextPath}` });
    }
  }
  renderCodeBlock(source, el, ctx) {
    let id = "";
    try {
      const parsed = JSON.parse(String(source || "").trim());
      if (UUID.test(parsed?.id || "")) id = parsed.id;
    } catch {}
    const draw = () => {
      el.empty();
      const card = el.createDiv({ cls: "orbit-choice-card" });
      const record = id ? this.records.get(id) : null;
      if (!record || record.deleted) {
        card.createDiv({ cls: "orbit-ui-meta", text: t("Choice record is unavailable.") });
        return;
      }
      const head = card.createDiv({ cls: "orbit-choice-card-head" });
      head.createSpan({ cls: "orbit-ui-chip", text: t(record.status === "settled" ? "Settled" : record.status === "archived" ? "Archived" : "Open") });
      head.createSpan({ cls: "orbit-choice-card-title", text: record.title });
      const chosen = record.options.find(o => o.id === record.chosenId);
      const meta = [
        chosen ? `${t("Selected")}: ${chosen.label}` : t("{count} options", { count: record.options.length }),
        record.revisitAt ? `${t("Revisit")}: ${record.revisitAt}` : "",
      ].filter(Boolean).join(" · ");
      card.createDiv({ cls: "orbit-ui-meta", text: meta });
      card.addEventListener("click", () => {
        const router = sharedRouter(this.app);
        if (router?.has?.("board.openChoice")) void router.open("board.openChoice", { id: record.id });
        else void this.app.plugins?.plugins?.["orbit-board"]?.api?.openChoice?.(record.id);
      });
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
    if (parsed && sel) editor.replaceSelection(fence);
    else {
      const pos = editor.getCursor?.() || { line: 0, ch: 0 };
      const line = editor.getLine?.(pos.line) || "";
      editor.replaceRange(line.trim() ? `\n${fence}` : fence, { line: pos.line, ch: line.length });
    }
    new Notice(t("Choice record created."));
    return created;
  }
  async request(op, args = {}) {
    switch (op) {
      case "choice.list": return { items: this.list(args), revision: this.rev };
      case "choice.get": return { item: this.get(args.id) };
      case "choice.create": return this.create(args);
      case "choice.update": return this.update(args.id, args.patch || args);
      case "choice.conclude": return this.conclude(args.id, args.optionId, args.rationale);
      case "choice.archive": return this.archive(args.id, args.archived !== false);
      case "choice.delete": return { deleted: await this.remove(args.id) };
      case "choice.restore": return { item: await this.restore(args.id) };
      default: throw new Error(t("Unknown request operation."));
    }
  }
  dispose() { this.disposed = true; this.listeners.clear(); }
}
module.exports = { ChoiceService, parseListSelection, STATUSES, PRIORITIES };
