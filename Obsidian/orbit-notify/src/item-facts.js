"use strict";
const { quote, plainTitle } = require("../../orbit-core/collab/notifications");
const { mentionIds, namesOfPage, whenNamed } = require("../../orbit-core/collab/activity-parts");
const { inStore, recordFile } = require("../../orbit-core/collab/store-layout");
const { t } = require("../../orbit-core/runtime/i18n");
const {
  CANDIDATES, BoundedMap, basename, dayIso, dueText, fileOf, hasMentionFor, isAcceptance, isObj, memberList, outcomeText, record, safely,
} = require("./common");

const mdMod = () => require("../../orbit-core/collab/markdown");
const ptMod = () => require("../../orbit-core/collab/task-note-format");
const actMod = () => require("../../orbit-core/collab/activity");
const docState = () => require("../../orbit-core/collab/document-state");
const excerpts = () => require("./excerpts");

const BALLOTS_MAX_AGE_MS = 1000;
const isArr = Array.isArray, hasOwn = Object.hasOwn;
const PRIORITY = { urgent: ["Urgent", "red"], high: ["High", "orange"], medium: ["Medium", "yellow"], low: ["Low", "gray"] };
const TASK_STATUS = {
  backlog: ["Backlog", "gray"], todo: ["To do", "gray"], "in-progress": ["In progress", "yellow"],
  "in-review": ["In review", "purple"], done: ["Done", "green"], canceled: ["Canceled", "gray"],
};
const VOTE_PHASE = { draft: ["Draft", "gray"], voting: ["Voting", "purple"], ended: ["Ended", "gray"], closed: ["Closed", "gray"] };
const chipOf = (table, key, add, extra = {}) => { if (hasOwn(table, key)) add({ text: t(table[key][0]), tone: table[key][1], ...extra }); };

function dueTone(v) {
  const day = String(v || "").slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return "gray";
  const today = new Date(), soon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3);
  return day < dayIso(today) ? "red" : day <= dayIso(soon) ? "orange" : "gray";
}

class ItemFacts {
  constructor({ app, provider, epoch, noticeOf, releaseOf, deletedSubject, pageTarget, thawed, conflicts, readBlobs }) {
    Object.assign(this, {
      app, provider, epoch, noticeOf, releaseOf, deletedSubject, pageTarget, thawed, conflicts, readBlobs,
      documentStatesMemo: null, ballotCache: null, excerptMemo: new BoundedMap(300), bases: new BoundedMap(200),
    });
  }
  allowed(path, api = this.provider()) {
    return safely(() => {
      const M = mdMod();
      if (typeof path !== "string" || !M.safePath(path) || M.protectedPath(path) || M.archivedPath(path, this.app)) return false;
      return api ? Boolean(api?.workspace?.allowedSource?.(path)) : (!inStore(path) && !M.hiddenPath(path) && !ptMod().isPersonalTaskPath(path));
    }, false);
  }
  heldHold(api, kind, id) { return id && typeof api?.held === "function" ? safely(() => { const e = api.held(kind, id); return e ? (e.hold === "newer" ? "newer" : "held") : ""; }, "") : ""; }
  documentStatesNow() {
    const now = Date.now(), key = String(this.epoch()), m = this.documentStatesMemo;
    if (m?.key === key && now - m.at < 60000) return m.states;
    return (this.documentStatesMemo = { key, at: now, states: safely(() => docState().documentStates(this.app, { now })) }).states;
  }
  documentStateOf(p) {
    return typeof p === "string" && p
      ? safely(() => { const info = this.documentStatesNow()?.stateOf(p) || null; return info && docState().DOCUMENT_STATE_LOOKS[info.state] ? info : null; }) : null;
  }
  gone(api, kind, id, missing, eventId) {
    if (this.heldHold(api, kind, id)) return false;
    if (id && safely(() => typeof api?.hidden === "function" && api.hidden(kind, id), false)) return true;
    if (missing && id && safely(() => api?.isCold?.(kind, id) === true, false)) return false;
    return Boolean(missing && eventId && safely(() => !(typeof eventId === "string" && eventId && recordFile(this.app, "events", eventId)), true));
  }
  target(row, api) {
    const page = (p, line = 0) => ({
      kind: "page", path: p, line, title: basename(p || row.origin),
      unavailable: !p || !this.allowed(p, api) || !fileOf(this.app, p), state: this.documentStateOf(p),
    });
    const item = (k, id) => {
      const f = record(api, k, id), held = f ? "" : this.heldHold(api, k, id);
      return { kind: k, id, title: f?.values?.title || "", ...(k === "task" ? { path: f?.source?.path || "" } : {}), unavailable: !f && !held, held };
    };
    if (row.kind === "notice") return { kind: "none" };
    if (row.kind === "message") {
      const m = this.noticeOf(row);
      return { kind: "notice", id: m?.record.id || "", path: row.path, title: m ? m.record.title || plainTitle(m.record.body, 120) : "", unavailable: !m };
    }
    if (row.kind === "release") { const r = this.releaseOf(row.path); return { kind: "release", path: row.path, title: r?.title || "", unavailable: !r }; }
    if (row.kind === "agent") return row.paths?.length ? page(row.paths[0]) : row.decisions?.length ? item("decision", row.decisions[0]) : row.tasks?.length ? item("task", row.tasks[0]) : { kind: "none" };
    if (["assignment", "task"].includes(row.kind) && row.topicKind === "task") return item("task", row.topicId);
    if (row.kind === "decision") { const d = item("decision", row.decisionId || row.topicId); return { ...d, gone: this.gone(api, "decision", d.id, d.unavailable, row.eventId) }; }
    if (row.kind === "comment") {
      const c = record(api, "comment", row.commentId);
      const topic = row.topicKind === "task" || row.topicKind === "decision" ? item(row.topicKind, row.topicId) : page(this.topicPath(row, api), row.line);
      return {
        ...topic,
        gone: c?.values?.deleted === true || this.gone(api, "comment", row.commentId, !c, row.eventId) || (row.topicKind === "decision" && this.gone(api, "decision", row.topicId, false, "")),
      };
    }
    return page(row.path, row.line);
  }
  section(path, line) {
    return safely(() => {
      const f = fileOf(this.app, path), heads = (f && this.app.metadataCache.getFileCache(f)?.headings) || [];
      let found = "";
      for (const h of heads) { if (h.position.start.line > line - 1) break; found = h.heading; }
      const text = plainTitle(found, 60);
      return text.toLocaleLowerCase() === basename(path).toLocaleLowerCase() ? "" : text;
    }, "");
  }
  located(p, line) { const s = line > 0 ? this.section(p, line) : ""; return s ? `${basename(p)} › ${s}` : basename(p); }
  trail(tk) {
    const p = tk.source.path, name = basename(p).toLocaleLowerCase();
    const h = (isArr(tk.source.headings) ? tk.source.headings : [])
      .map(i => plainTitle(typeof i === "string" ? i : i?.text || "", 60))
      .filter(i => i && i.toLocaleLowerCase() !== name);
    return h.length ? `${basename(p)} › ${h.at(-1)}` : basename(p);
  }
  review(api, p) { return safely(() => { const r = this.pageTarget(p, api); return r ? api?.reviews?.get?.(r) || null : null; }); }
  requester(api, rev, actor) {
    if (!rev) return "";
    const others = (rev.reviewers || []).filter(l => l !== actor);
    return (rev.decisionId && others.find(l => record(api, "ballot", `${rev.decisionId}--${l}`)?.values?.choices?.[0] === "revise")) || (others.length === 1 ? others[0] : "");
  }
  voteOf(api, dec) {
    return safely(() => {
      const now = Date.now(), revision = api?.journalRevision?.();
      if (this.ballotCache?.api !== api || this.ballotCache.revision !== revision || now - this.ballotCache.at > BALLOTS_MAX_AGE_MS) {
        const { notificationVotes, voteInputs } = require("../../orbit-collab-core/notification-votes");
        this.ballotCache = { api, revision, at: now, ...notificationVotes(api?.list?.("ballot") || [], voteInputs(api)) };
      }
      const st = this.ballotCache.of(dec, now);
      const el = dec.values?.eligible || [];
      return { ...st, total: el.length ? new Set(el).size : memberList(api).filter(m => m?.agent !== true).length };
    });
  }
  taskContext(v, add) { if (!v) return; if (v.due) add({ text: t("Due {date}", { date: dueText(v.due) }), tone: dueTone(v.due) }); chipOf(PRIORITY, v.priority, add); }
  facts(row, activity, api) {
    const facts = { target: null, item: "", note: "", section: "", title: "", sender: "", outcome: "", archived: false, review: null, context: [] };
    const add = p => facts.context.push(p);
    if (activity) {
      const target = facts.target = this.target(row, api);
      if (target.kind === "none") return facts;
      if (target.kind === "notice") { facts.item = facts.title = target.title; return facts; }
      if (target.kind === "release") {
        const rec = this.releaseOf(row.path);
        facts.item = facts.title = rec?.title || "";
        if (rec?.summary) add({ text: plainTitle(rec.summary, 80), fluid: true });
        return facts;
      }
      facts.item = target.kind === "page" && !target.unavailable && (row.kind === "mention" || row.kind === "comment") ? this.located(target.path, row.line) : target.title;
      facts.note = target.title;
      if (target.kind === "page" && !target.unavailable && ["mention", "comment", "edit"].includes(row.kind) && row.line > 0) facts.section = this.section(target.path, row.line);
      if (row.added || row.removed) add({ size: [row.added || 0, row.removed || 0] });
      if (row.reason === "assigned-task") this.taskContext(record(api, "task", row.topicId)?.values, add);
      if (target.kind === "decision" && !target.gone) {
        const f = record(api, "decision", target.id);
        if (row.kind === "decision" && typeof f?.values?.outcome === "string" && f.values.outcome) {
          facts.outcome = outcomeText(f.values.outcome, f.values.options, t("Unavailable outcome"));
        }
        if (f?.archived) { facts.archived = true; add({ text: t("Archived"), tone: "gray" }); }
      }
      if (row.kind === "agent") {
        const more = (row.paths?.length || 0) + (row.decisions?.length || 0) + (row.tasks?.length || 0) - 1;
        if (more > 0) add({ text: t("+{count} more", { count: more }) });
      }
      const gone = this.deletedSubject(row, api);
      if (gone) {
        facts.archived = true;
        const name = safely(() => api?.getMembers?.().find(m => m.id === gone.by)?.label || gone.by, gone.by);
        add({ text: name ? t("Document deleted by {name}", { name }) : t("Document deleted"), tone: "gray" });
      }
      return facts;
    }
    const actor = api?.getActor?.(), tk = row.kind === "task" ? record(api, "task", row.targetId) : null, dec = row.kind === "decision" ? record(api, "decision", row.targetId) : null;
    facts.task = tk;
    facts.item = CANDIDATES.has(row.category) && tk?.source?.path ? this.trail(tk) : row.title;
    if (row.kind === "page") {
      const rev = facts.review = this.review(api, row.targetId), round = row.round || rev?.round || 1;
      facts.sender = row.category === "page-revise" ? this.requester(api, rev, actor) : (rev?.authors || []).find(l => l !== actor) || "";
      if (round > 1) add({ text: t("Round {n}", { n: round }), round: true });
    }
    if (tk && (row.category === "assignment" || row.category === "document-review") && tk.values?.owner && tk.values.owner !== actor) facts.sender = tk.values.owner;
    const live = !row.ended && !row.archivedAt;
    if (tk && (row.category === "assignment" || row.category === "deadline")) {
      if (live) chipOf(TASK_STATUS, tk.values?.status, add, { status: true });
      if (row.category === "assignment") {
        if (row.due) add({ text: t("Due {date}", { date: dueText(row.due) }), tone: dueTone(row.due) });
        else if (!isAcceptance(row)) add({ text: t("Deadline needs confirmation") });
      }
      chipOf(PRIORITY, tk.values?.priority, add);
    }
    if (live && dec && (row.category === "vote" || row.category === "decision-edited")) {
      facts.voteShown = dec.values;
      facts.item = dec.values.title;
    }
    const vote = facts.vote = live && dec ? this.voteOf(api, dec) : null;
    if (vote?.result?.incomplete) facts.voteRequested = this.ballotCache.todos(dec, vote, actor).some(todo => todo.category === row.category);
    if (vote && hasOwn(VOTE_PHASE, vote.phase)) {
      chipOf(VOTE_PHASE, vote.phase, add, { status: true });
      if (vote.phase === "voting") add({ text: t("{count}/{total} voted", { count: vote.tally?.voters || 0, total: vote.total }) });
      if (vote.deadline && (vote.phase === "voting" || vote.phase === "ended")) {
        add({ text: t(vote.phase === "ended" ? "Ended {date}" : "Closes {date}", { date: dueText(vote.deadline) }) });
      }
    } else if (row.category === "vote" && row.due) add({ text: t("Due {date}", { date: dueText(row.due) }) });
    const unread = vote && require("../../orbit-core/collab/vote-status").heldNote(vote);
    if (unread) add(unread);
    if (dec?.archived) { facts.archived = true; add({ text: t("Archived"), tone: "gray" }); }
    return facts;
  }
  async bannerFacts(row, activity, api) {
    const f = this.facts(row, activity, api);
    if (activity && f.target?.kind === "task" && !f.item) {
      const file = row.path && this.allowed(row.path, api) ? fileOf(this.app, row.path) : null;
      const data = file?.extension === "md"
        ? await this.app.vault.cachedRead(file).then(s => ptMod().parsePersonalTasks(s)?.tasks.find(tk => tk.data.id === f.target.id)?.data || null).catch(() => null)
        : null;
      if (data) f.item = data.title;
      if (row.reason === "assigned-task") this.taskContext(data, p => f.context.push(p));
    }
    return {
      item: f.item, title: f.title, sender: f.sender, outcome: f.outcome,
      context: row.kind === "edit" && f.section ? [{ text: t("Section {title}", { title: quote(f.section) }) }, ...f.context] : f.context,
    };
  }
  topicPath(row, api) {
    return safely(() => (
      row.topicKind === "task" ? record(api, "task", row.topicId)?.source?.path || row.path || ""
        : row.topicKind === "decision" ? ""
          : api?.comments?.location?.(row.topicId)?.path || row.path || ""
    ), row.path || "");
  }
  async excerptOf(row, api, cache = null, { todo = false } = {}) {
    if (todo) {
      if (CANDIDATES.has(row.category)) {
        const src = record(api, "task", row.targetId)?.source, text = typeof src?.text === "string" ? excerpts().blockExcerpt(src.text) : null;
        return text?.trim() ? { text, sourcePath: src.path || "" } : null;
      }
      if (row.kind === "sync") {
        const item = (await this.conflicts()).find(e => e.id === row.targetId);
        const file = item && this.allowed(item.path, api) ? fileOf(this.app, item.path) : null;
        if (file?.extension !== "md") return null;
        const text = excerpts().lineExcerpt(await this.fileText(file, cache), {
          path: item.path, line: Number.isSafeInteger(item.line) ? item.line : undefined, from: item.from, to: item.to, quote: item.quote,
        });
        return text?.trim() ? { text, sourcePath: item.path } : null;
      }
      const c = row.commentId ? record(api, "comment", row.commentId) : null;
      return c && !c.values.deleted && typeof c.values.text === "string"
        ? { text: c.values.text, sourcePath: this.topicPath({ topicKind: row.kind === "document" ? "document" : row.kind, topicId: row.targetId, path: row.sourcePath }, api) }
        : null;
    }
    if (row.kind === "message") { const m = this.noticeOf(row); return m ? { text: m.record.body, sourcePath: "" } : null; }
    if (row.kind === "agent") return row.summary ? { text: row.summary, sourcePath: row.paths?.[0] || "" } : null;
    if (row.kind === "comment") await this.thawed(api, "comment", row.commentId);
    if (row.kind === "decision") await this.thawed(api, "decision", row.decisionId || row.topicId);
    if ((row.kind === "comment" || row.kind === "decision") && this.target(row, api).gone) return null;
    if (row.kind === "comment") {
      const c = record(api, "comment", row.commentId), v = c ? c.values : await this.eventPatch(row, "comment", row.commentId);
      return v && v.deleted !== true && typeof v.text === "string" ? { text: v.text, sourcePath: this.topicPath(row, api) } : null;
    }
    if (row.kind === "decision") {
      const id = row.decisionId || row.topicId, v = record(api, "decision", id)?.values;
      if (v) { const text = require("../../orbit-core/collab/review-replay").shownRationale(v); return text.trim() ? { text, sourcePath: "" } : null; }
      const patch = await this.eventPatch(row, "decision", id), o = patch?.outcome;
      if (!o || typeof o !== "string") return null;
      return {
        text: [t("Outcome: {option}", { option: outcomeText(o, null, o) }), typeof patch.rationale === "string" ? patch.rationale : ""].filter(Boolean).join("\n\n"),
        sourcePath: "",
      };
    }
    if ((row.kind !== "mention" && row.kind !== "edit") || !row.line || !this.allowed(row.path, api)) return null;
    const file = fileOf(this.app, row.path);
    if (file?.extension !== "md") return null;
    const memo = this.excerptMemo;
    const key = `${row.id}\0${row.path}\0${file.stat?.mtime}:${file.stat?.size}\0${row.base || ""}\0${row.lineKey || ""}`;
    if (!memo.has(key)) memo.set(key, this.lineExcerptOf(row, file, api, cache).catch(() => null));
    const res = await memo.get(key);
    if (res?.retry) memo.delete(key);
    return res?.value || null;
  }
  async lineExcerptOf(row, file, api, cache) {
    const text = await this.fileText(file, cache), target = await this.lineTarget(row, text, api);
    if (!target) return { value: null };
    if (row.kind === "mention") { const md = excerpts().lineExcerpt(text, target); return { value: md?.trim() ? { text: md, sourcePath: row.path } : null }; }
    const base = await this.baseText(row), res = excerpts().editExcerpt(text, base, target);
    return {
      value: res?.markdown?.trim() ? { text: res.markdown, removed: res.removed || "", sourcePath: row.path } : null,
      retry: Boolean(row.base) && base === null && !this.bases.has(`${row.base}:${row.origin || row.path}`),
    };
  }
  async lineTarget(row, text, api) {
    const line = row.line > 0 ? row.line - 1 : undefined, endLine = row.endLine > row.line ? row.endLine - 1 : undefined;
    const target = { path: row.path, line, endLine, lineKey: row.lineKey || "", blockKey: row.blockKey || "" };
    if (row.kind !== "mention") return target;
    const lines = text.replace(/\r\n?/g, "\n").split("\n"), actor = api?.getActor?.(), members = memberList(api);
    if (row.lineKey || row.blockKey) {
      const found = require("../../orbit-core/collab/reveal").resolveTarget(text, target);
      if (found.found === "key") {
        const slice = lines.slice(Math.max(0, found.line), Math.max(found.line, found.endLine) + 1);
        if (!actor || slice.some(s => hasMentionFor(s, actor, members))) return { ...target, line: found.line, endLine: found.endLine };
      }
    }
    const idx = this.mentionIndex(row, lines, api);
    return idx >= 0 ? { path: row.path, line: idx } : null;
  }
  baseText(row) {
    const origin = row.origin || row.path;
    if (!row.base || !origin) return Promise.resolve(null);
    const spec = `${row.base}:${origin}`, { bases } = this;
    if (!bases.has(spec)) {
      const hist = safely(() => this.provider()?.moves?.history?.(row.path));
      const specs = (isArr(hist) ? [...new Set([origin, ...hist.map(m => m.from).reverse()])].slice(0, 8) : [origin]).map(n => `${row.base}:${n}`);
      bases.set(spec, this.readBlobs(specs).then(blobs => {
        for (const s of specs) { const b = blobs.get(s); if (typeof b?.text === "string") return b.text; }
        return null;
      }).catch(() => { bases.delete(spec); return null; }));
    }
    return bases.get(spec);
  }
  async eventPatch(row, entity, id) {
    const f = typeof row.eventId === "string" && row.eventId ? recordFile(this.app, "events", row.eventId) : null;
    if (f?.extension !== "json") return null;
    try { const ev = JSON.parse(await this.app.vault.cachedRead(f)); return ev?.entity === entity && ev.entityId === id && isObj(ev.patch) ? ev.patch : null; }
    catch { return null; }
  }
  async fileText(file, cache) {
    const hit = cache?.get(file.path), stamp = `${file.stat?.mtime}:${file.stat?.size}`;
    if (hit?.stamp === stamp) return hit.text;
    const text = await this.app.vault.cachedRead(file);
    cache?.set(file.path, { stamp, text });
    return text;
  }
  mentionIndex(row, lines, api) {
    const actor = api?.getActor?.(), members = memberList(api);
    const hasMention = s => hasMentionFor(s, actor, members);
    const hist = safely(() => api?.moves?.history?.(row.path));
    const paths = [...new Set([row.origin, row.path, ...(isArr(hist) ? hist.map(m => m?.from).reverse() : [])].filter(Boolean))];
    const taken = new Map(namesOfPage(api?.moves, row.origin || row.path, whenNamed(row)).map(({ path, took }) => [path, took]));
    const match = i => {
      const key = actMod().mentionText(lines[i]);
      return paths.some(p => [...new Set([0, row.round || 0])].some(round => mentionIds(actor, p, key, { took: taken.get(p), round }).includes(row.id)));
    };
    const hinted = row.line - 1;
    if (hinted >= 0 && hinted < lines.length && hasMention(lines[hinted]) && match(hinted)) return hinted;
    for (let i = 0; i < lines.length; i++) if (i !== hinted && lines[i].includes("@") && (!members.length || hasMention(lines[i])) && match(i)) return i;
    return hinted >= 0 && hasMention(lines[hinted]) ? hinted : -1;
  }
  async previewText(row, activity, api) { return (await this.excerptOf(row, api, null, { todo: !activity }))?.text || ""; }
}

module.exports = { ItemFacts };
