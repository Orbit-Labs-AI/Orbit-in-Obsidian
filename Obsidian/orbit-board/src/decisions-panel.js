"use strict";

const { TFile } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { place } = require("../../orbit-collab-core/store-layout");
const { openTrajectory, reviewsByDecision, REVIEW_STATES } = require("../../orbit-collab-core/trajectory");
const { PRIORITIES } = require("../../orbit-core/collab/core-constants");
const { PRIORITY_TONES } = require("../../orbit-collab-core/pickers");
const {
  pluginApi, titleCase, conflicted, friendly, inlineMark, adminState, memberLabelMap, taskLocation,
  openTaskLocation,
} = require("./ui");
const {
  rowAction, threadLast, splitWaiting, waitingSpec, coldTopics, thawTopics, olderRow, appOf, groupSpec,
  openDetailOf, panelRow, runView, syncPanel, wireMenu,
} = require("./rows");
const { indexBallots, decActivity } = require("./read-model");
const {
  decisionRelated, decisionState, heldBallotsFor, outcomeLabel, shortDateTime, teamOf, watchVotes,
} = require("./decision-state");

const DEC_ICONS = { draft: "backlog", open: "in-progress", closed: "done" };

const decByTitle = (a, b) => friendly(a.values.title).localeCompare(friendly(b.values.title));
const decRank = r => PRIORITIES.indexOf(r.values.priority || "none");
const decDeadline = r => r.values.closesAt || "9999";
const DEC_ORDER = {
  priority: (a, b) => decRank(b) - decRank(a) || decActivity(b).localeCompare(decActivity(a)) || decByTitle(a, b),
  deadline: (a, b) => decDeadline(a).localeCompare(decDeadline(b)) || decRank(b) - decRank(a) || decByTitle(a, b),
  updated: (a, b) => decActivity(b).localeCompare(decActivity(a)) || decByTitle(a, b),
};

const readBallots = api => { try { return api?.list?.("ballot") || []; } catch { return []; } };

function countsLine(v, result, limit = 3) {
  const clean = s => friendly(s).replace(/[*_~`>#$[\]]/g, "").replace(/\s+/g, " ").trim();
  const ids = [...(v.options || []).map(o => o.id), ...(v.allowOther ? ["other"] : [])];
  const counts = ids
    .map((id, i) => ({ i, count: result.counts?.[id] || 0, label: id === "other" ? t("Other") : clean(v.options.find(o => o.id === id)?.label || "") }))
    .sort((a, b) => b.count - a.count || a.i - b.i);
  return counts.slice(0, limit).map(c => `${c.label.length > 24 ? `${c.label.slice(0, 24)}…` : c.label} ${c.count}`).join(" · ") + (counts.length > limit ? " …" : "");
}

const decisionsPanel = {
  decisionContext(snap) {
    const now = Date.now(), team = teamOf(this.plugin), ballotKey = this.plugin.journalKindKey?.("ballot") ?? null;
    const held = heldBallotsFor(appOf(this));
    const dataKey = JSON.stringify([ballotKey, this.plugin.serials?.reviews ?? null, team?.decisionFormat || 1, team?.tieBreaker || "", held.key]);
    const cached = this.decisionCache;
    if (cached && cached.decisionsRef === snap.decisions && cached.membersRef === snap.members && cached.dataKey === dataKey && ballotKey !== null && now < cached.validUntil) return cached;
    const ballots = Array.isArray(snap.ballots) ? snap.ballots : readBallots(this.plugin.provider());
    const ballotsByDecision = snap.ballotsByDecision instanceof Map ? snap.ballotsByDecision : indexBallots(ballots);
    const name = l => this.memberLabel?.(l) || `@${l}`;
    const states = new Map(snap.decisions.map(r => [r.id, decisionState(r, ballotsByDecision.get(r.id) || [], { team, now, name, heldBallots: held.of })]));
    const wake = watchVotes(this.decisionTimer, states.values(), now, () => {
      this.decisionCache = null;
      this.refreshSafely();
    });
    this.decisionTimer = wake.timer;
    this.decisionEpoch = (this.decisionEpoch || 0) + 1;
    return this.decisionCache = {
      snapshot: snap, dataKey, decisionsRef: snap.decisions, membersRef: snap.members, ballots, ballotsByDecision,
      team, validUntil: wake.until, states, members: snap.members || [], epoch: this.decisionEpoch,
    };
  },

  decisionMatches(rec, snap, ctx, member = this.state.filters.assignee, query = this.state.filters.query.trim().toLocaleLowerCase()) {
    const todo = member === "@me" ? this.notifyKeys("decisions", snap) : null;
    if (!todo?.has(`decision:${rec.id}`) && (member === "@me" ? !decisionRelated(rec, snap.actor, { ...ctx, state: ctx.states.get(rec.id) }) : !this.memberMatches(rec, snap, member))) return false;
    const priorities = this.filtersOf("decisions").priority || [];
    if (priorities.length && !priorities.includes(rec.values.priority || "none")) return false;
    return !query || [rec.values.title, ...(rec.values.options || []).map(o => o.label)].some(s => String(s || "").toLocaleLowerCase().includes(query));
  },

  renderDecisions(snap) {
    const query = this.state.filters.query.trim().toLocaleLowerCase(), ctx = this.decisionContext(snap), app = appOf(this);
    const records = snap.decisions.filter(r => this.decisionMatches(r, snap, ctx, this.state.filters.assignee, query));
    const sort = DEC_ORDER[this.sortFor?.("decisions")] ? this.sortFor("decisions") : "priority";
    this.reviewIndex = reviewsByDecision(app);
    const live = records.filter(r => !r.archived), archived = records.filter(r => r.archived);
    const older = coldTopics(this.plugin, { kind: "decision" }).length;
    const narrowed = Boolean(this.state.filters.assignee || (this.filtersOf("decisions").priority || []).length || query);
    this.decisionStates = ctx.states;
    const done = r => this.decisionStates.get(r.id)?.key === "closed";
    const waitingKeys = this.state.filters.assignee === "@me" ? this.notifyKeys?.("decisions", snap) || null : null;
    const waits = r => Boolean(waitingKeys?.has(`decision:${r.id}`));
    const joined = waitingKeys ? splitWaiting(this, "decisions", snap, records.filter(waits), r => [`decision:${r.id}`]) : { items: [], entries: [] };
    const lang = language(), decApi = pluginApi(app, "orbit-decisions");
    const canManage = decApi?.version === 1 && typeof decApi.openDecision === "function";
    const canArchive = typeof this.plugin.provider()?.archive === "function", isAdmin = adminState(app).admin;
    const labels = memberLabelMap(snap), olderCount = narrowed ? 0 : older;
    const sortBy = id => id === "archived"
      ? (a, b) => String(b.archived?.at || "").localeCompare(String(a.archived?.at || "")) || decByTitle(a, b)
      : id === "closed" && sort === "priority" ? DEC_ORDER.updated : DEC_ORDER[sort];
    const sortItems = (id, list) => [...list].sort((a, b) => Number(conflicted(b)) - Number(conflicted(a)) || sortBy(id)(a, b));
    const rowKey = r => r.id;
    const rowSig = r => {
      const st = this.decisionStates?.get(r.id), rv = this.reviewIndex?.get(r.id);
      const { rationale: _r, ...shown } = r.values || {};
      const people = shown.eligible?.length ? shown.eligible : shown.owner ? [shown.owner] : [];
      return JSON.stringify([
        r.heads, shown, r.archived, r.conflicts, st?.key, st?.label, st?.note?.text, st?.held,
        st?.vote?.counting, st?.vote?.deadline, st?.vote?.outcome, st?.vote?.waiting, st?.vote?.tally?.voters, st?.vote?.tally?.counts,
        rv?.path, rv?.state, rv?.title, snap.actor, snap.members?.length, canManage, canArchive, isAdmin,
        [...people, r.archived?.actor].filter(Boolean).map(l => labels.get(l) || ""), lang,
      ]);
    };
    const renderRow = (body, r) => this.renderDecisionRow(body, r, snap, ctx.ballotsByDecision?.get(r.id) || ctx.ballots);
    const restGroups = [
      ["active", waitingKeys ? "Open and answered" : "Active decisions", live.filter(r => (!waitingKeys || !waits(r)) && !done(r)), "vote"],
      ["closed", "Closed", live.filter(r => (!waitingKeys || !waits(r)) && done(r)), "circle-check"],
      ["archived", "Archived", archived.filter(r => !waitingKeys || !waits(r)), "archive"],
    ];
    const groupSpecs = waitingKeys ? [waitingSpec(this, {
      section: "decisions", key: "decisions:@waiting", iconKey: "dec:inbox",
      items: sortItems("@waiting", joined.items), entries: joined.entries, rowKey, rowSig, renderRow,
    })] : [];
    if (records.length || older || waitingKeys) {
      for (const [id, label, items, icon] of restGroups) {
        const showOlder = id === "closed" && older;
        if (!items.length && !showOlder) continue;
        groupSpecs.push(groupSpec("decisions", id, t(label), () => sortItems(id, items), {
          icon, iconKey: `dec:${icon}`, count: items.length, folded: id === "archived" || (Boolean(waitingKeys) && id === "closed"),
          rowKey, rowSig, renderRow,
          tail: showOlder ? body => olderRow(this, body, {
            key: "decisions", label: "Show older decisions", countLabel: "Show {count} older decisions",
            count: olderCount, items: ".orbit-board-decision", near: '[data-group="closed"]', narrowed,
            thaw: () => thawTopics(this.plugin, [{ kind: "decision" }]),
          }) : null,
          tailSig: showOlder ? JSON.stringify([olderCount, narrowed, lang]) : "",
        }));
      }
    }
    const emptyText = records.length < snap.decisions.length
      ? "No decisions match the current filters."
      : "No active decisions. Type /decision in a note to start one.";
    syncPanel(this, "decisions", { groups: groupSpecs, empty: !groupSpecs.length ? { icon: "vote", text: t(emptyText) } : null });
  },

  renderDecisionRow(parent, rec, snap, ballots = []) {
    const v = rec.values, archived = Boolean(rec.archived), app = appOf(this);
    const state = this.decisionStates?.get(rec.id) || decisionState(rec, ballots, {
      team: teamOf(this.plugin), name: l => this.memberLabel?.(l) || `@${l}`, heldBallots: heldBallotsFor(app).of,
    });
    const closed = state.key === "closed", review = this.reviewIndex?.get(rec.id) || null, doc = parent.ownerDocument;
    const openDetail = (opts = {}) => runView(this, "Open decision", () => openDetailOf(this, "decision", rec.id, opts));
    const pageGone = archived && rec.archived?.derived === "document-deleted";
    const label = archived ? (pageGone ? "Document deleted" : "Archived") : state.label;
    const kind = archived ? { icon: "archive", label: t(label) }
      : state.key === "conflict" ? { icon: "triangle-alert", label: t(label), tone: "red" }
        : { icon: kit.statusIcon(doc.createElement("span"), DEC_ICONS[state.key]), label: t(label) };
    const result = state.key === "draft" || archived ? null : state.vote?.tally || null;
    const total = v.eligible?.length || (snap.members || []).length;
    const { row, marks, actions } = panelRow(this, parent, {
      focusKey: `${rec.id}-card`, className: "orbit-board-decision", onOpen: () => openDetail(), kind,
      title: friendly(v.title) || t("Untitled decision"), titleTip: friendly(v.title),
      meta: { cls: "is-state", text: this.decisionText(rec, state, result, { archived, pageGone }) },
      metaTip: [state.note, state.held].filter(Boolean).map(note => note.text).join("\n"),
      num: { cls: "is-votes", text: result ? (total ? `${result.voters}/${total}` : String(result.voters)) : "" },
      numLabel: result ? (total ? t("{count}/{total} voted", { count: result.voters, total }) : t("{count} voted", { count: result.voters })) : "",
      people: archived ? [] : (v.eligible?.length ? v.eligible : v.owner ? [v.owner] : []), snapshot: snap,
    });
    row.dataset.status = archived ? "archived" : state.key;
    if (state.vote?.counting && !archived) row.dataset.counting = "true"; else delete row.dataset.counting;
    row.dataset.priority = closed || archived || state.key === "conflict" ? "none" : v.priority || "none";
    row.classList.toggle("is-closed", closed || archived);
    if (!closed && !archived && state.key !== "conflict" && PRIORITY_TONES[v.priority]) {
      kit.priorityIcon(marks, v.priority, { label: t("Priority: {priority}", { priority: t(titleCase(v.priority)) }) });
    }
    if (!closed && result?.result?.tied?.length) inlineMark(marks, { text: t("Tied"), tone: "warning" });
    if (review && !archived) {
      const page = inlineMark(marks, {
        icon: "file-check-2", text: t(REVIEW_STATES[review.state]?.label || "Page review"), action: "open-review-page",
        label: t("{field}: {value}", { field: t("Page review"), value: friendly(review.title) }),
        onClick: () => runView(this, "Open document", () => this.plugin.openNote(review.path), page),
      });
      page.dataset.focusKey = `${rec.id}-page`;
    }
    if (!archived) this.discussion(row, rec, "decision", "", marks);
    const decApi = pluginApi(app, "orbit-decisions"), canManage = decApi?.version === 1 && typeof decApi.openDecision === "function";
    const softBtn = (label, focusKey, action, onClick) => Object.assign(
      kit.button(actions, { label: t(label), icon: "vote", variant: "soft", size: "small", onClick }).dataset,
      { focusKey, action },
    );
    if (state.key === "open" && !state.vote?.counting && snap.actor && (!v.eligible?.length || v.eligible.includes(snap.actor)) && !review) {
      softBtn("Vote", `${rec.id}-vote`, "vote", () => openDetail({ ballot: true }));
    } else if (closed && !archived && state.vote?.waiting === "owner" && state.vote?.result?.other && !review && canManage && snap.actor && (v.owner === snap.actor || adminState(app).admin)) {
      softBtn("Choose the result", `${rec.id}-choose`, "choose-result", () => openDetail());
    }
    if (review) {
      rowAction(actions, `${rec.id}-trajectory`, {
        icon: "git-graph", label: t("Review trajectory"), action: "trajectory",
        onClick: () => runView(this, "Review trajectory", () => openTrajectory(app, review.path)),
      });
    }
    rowAction(actions, `${rec.id}-open`, { icon: "panel-right-open", label: t("Open details"), action: "open", onClick: () => openDetail() });
    const hasMore = Boolean(snap.actor) && (v.owner === snap.actor || adminState(app).admin) && typeof this.plugin.provider()?.archive === "function";
    wireMenu(this, row, actions, rec.id, () => this.decisionMenu(rec, review, snap), { button: hasMore });
    threadLast(row);
    return row;
  },

  decisionText(rec, state, result, { archived, pageGone }) {
    const v = rec.values;
    if (archived) {
      const at = rec.archived.at || "", name = rec.archived.actor ? this.memberLabel?.(rec.archived.actor) || `@${rec.archived.actor}` : "";
      return pageGone
        ? (name ? t("{name} deleted its page {time}", { name, time: kit.relativeTime(at) }) : t("Its page was deleted {time}", { time: kit.relativeTime(at) }))
        : t("{name} archived {time}", { name, time: kit.relativeTime(at) });
    }
    if (state.key === "conflict") return t("Decision needs resolution");
    if (state.key === "closed") {
      const label = outcomeLabel(rec, state.vote ? state.vote.outcome : v.outcome);
      return label ? t("Outcome: {label}", { label })
        : v.mode === "multiple" && result && !state.held ? t("Result: {counts}", { counts: countsLine(v, result) })
          : (state.note || state.held)?.text || t("No recorded outcome");
    }
    if (state.note) return state.note.text;
    if (state.key === "draft") return t("Draft");
    const due = state.vote?.deadline || v.closesAt;
    return due ? t("Closes {date}", { date: shortDateTime(due) }) : t("No deadline");
  },

  decisionMenu(rec, review, snap) {
    const app = appOf(this), api = this.plugin.provider();
    const own = Boolean(snap.actor) && (rec.values.owner === snap.actor || adminState(app).admin)
      && typeof api?.archive === "function" && rec.archived?.derived !== "document-deleted";
    return [
      { title: "Open details", icon: "panel-right-open", action: () => openDetailOf(this, "decision", rec.id) },
      { title: "Open source", icon: "file-text", action: () => this.openDecisionDocument(rec) },
      ...(review ? [{ title: "Review trajectory", icon: "git-graph", action: () => openTrajectory(app, review.path) }] : []),
      ...(own ? ["separator", { title: rec.archived ? "Unarchive" : "Archive", icon: rec.archived ? "archive-restore" : "archive", action: () => this.archiveDecision(rec, !rec.archived) }] : []),
    ];
  },

  async archiveDecision(rec, archive) {
    const api = await this.plugin.readyProvider(true);
    if (typeof api.archive !== "function") throw new Error("Update Orbit Identity to archive decisions.");
    const cur = api.get("decision", rec.id);
    if (!cur) throw new Error("The linked decision is not available in this journal.");
    if (archive) await api.archive("decision", rec.id, { expectedHeads: cur.heads });
    else await api.unarchive("decision", rec.id);
    this.showStatus?.(t(archive ? "Archived. Find it under Archived at the end of Closed." : "Unarchived. The decision is back in its lane."), "success");
  },

  memberLabel(login) {
    if (!login) return t("Unknown");
    try { return memberLabelMap(this.plugin.snapshot()).get(login) || login; } catch { return login; }
  },

  async openDecisionDocument(rec) {
    const app = appOf(this), vault = app.vault, review = this.reviewIndex?.get(rec.id) || reviewsByDecision(app).get(rec.id);
    if (review) return this.plugin.openNote(review.path);
    const api = pluginApi(app, "orbit-decisions");
    let found = typeof api?.locate === "function" ? await api.locate(rec.id) : null;
    if (!found && vault?.getAbstractFileByPath?.(`${place("decisions")}/${rec.id}.md`)) found = { path: `${place("decisions")}/${rec.id}.md`, line: 0 };
    const file = found && vault?.getAbstractFileByPath?.(found.path);
    if (file instanceof TFile) { await app.workspace.getLeaf(false).openFile(file, found.line ? { eState: { line: found.line } } : {}); return; }
    const task = rec.values.taskId ? this.plugin.provider()?.get("task", rec.values.taskId) : null;
    return task && taskLocation(task) ? openTaskLocation(this.plugin, task) : this.plugin.openDecision(rec.id);
  },
};

module.exports = { decisionsPanel };
