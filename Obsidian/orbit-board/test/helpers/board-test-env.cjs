"use strict";

const { createClock } = require("../../../orbit-testkit/clock.mjs");
const { compose } = require("../../../orbit-testkit/compose.mjs");
const { createObsidian } = require("../../../orbit-testkit/obsidian.mjs");
const { createIdentityFake } = require("../../../orbit-testkit/fakes/providers.mjs");
const { describeHost, printsAs } = require("../../../orbit-testkit/print.mjs");

const VIEW_TYPE = "orbit-board";
const DATA_FILE = ".obsidian/plugins/orbit-board/data.json";
const NOW = Date.parse("2026-12-21T09:00:00.000Z");
const FRAMES_PER_FLUSH = 16;
const SETTLED_AFTER_MS = 250;
const WRITE_TAKES_MS = 1;
const PANE_HEIGHT = "600px";
const ENDS_AFTER_UNLOAD_MS = 20_000;
const EVENT_CLASSES = [["pointer", "PointerEvent"], ["drag", "DragEvent"], ["drop", "DragEvent"], ["key", "KeyboardEvent"], ["wheel", "WheelEvent"]];
const STAYS_ON_ITS_ELEMENT = new Set(["blur", "focus", "scroll", "toggle"]);

function fire(node, type, init = {}) {
  const win = node.ownerDocument?.defaultView ?? node.defaultView ?? node;
  const name = EVENT_CLASSES.find(([prefix]) => type.startsWith(prefix))?.[1] ?? "Event";
  return node.dispatchEvent(new win[name](type, { bubbles: !STAYS_ON_ITS_ELEMENT.has(type), cancelable: true, ...init }));
}

function loadedAlone(t) {
  const kit = createObsidian();
  t.after(() => kit.dispose());
  return Object.assign(kit.sandbox(), { kit });
}

async function createBoardFixture({
  notes = {},
  now = NOW,
  withIdentity = true,
  withDecisions = true,
  withComments = true,
  actor = "alice",
  canWrite = true,
  language = "en",
  snapshot: initialSnapshot = {},
  initialData = null,
  renderHook = null,
  isAdmin = () => false,
  refresh = null,
  overrides = {},
} = {}) {
  const clock = createClock({ now });
  const kit = await compose({
    clock,
    overrides,
    files: { ...notes, ...(initialData ? { [DATA_FILE]: JSON.stringify(initialData) } : {}) },
    obsidian: {
      getLanguage: () => language,
      MarkdownRenderer: {
        async render(app, text, el, sourcePath) {
          if (renderHook) return renderHook(app, text, el, sourcePath);
          if (/<[a-z!/]/i.test(text)) el.innerHTML = text;
          else el.textContent = text;
        },
      },
    },
  });
  const { app, dom, disk, obsidian: host } = kit;
  disk.faults.after("writes", { times: Infinity }, () => clock.spend(WRITE_TAKES_MS));
  dom.css(".orbit-board-columns, .orbit-board-lane-body", { height: PANE_HEIGHT, overflow: "auto" });
  const { document: doc, window: win } = dom;
  const notices = [];
  host.Notice = class extends host.Notice {
    constructor(message, duration) {
      super(message, duration);
      notices.push(message);
    }
  };
  const { source: moduleOf } = kit.sandbox();
  const board = name => moduleOf(`orbit-board/src/${name}`);
  let revision = initialSnapshot.revision ?? 1;
  const calls = { refresh: 0, list: {}, get: 0 };

  const state = {
    actor,
    members: initialSnapshot.members || [
      { id: "alice", values: { label: "Alice" } },
      { id: "bob", values: { label: "Bob" } },
    ],
    tasks: initialSnapshot.tasks || [],
    decisions: initialSnapshot.decisions || [],
    comments: initialSnapshot.comments || [],
    ballots: initialSnapshot.ballots || initialSnapshot.votes || [],
    boardLayout: initialSnapshot.boardLayout || [],
    scope: initialSnapshot.scope || { include: [], exclude: [] },
    available: initialSnapshot.available ?? true,
    canWrite: initialSnapshot.canWrite ?? canWrite,
    teamPrefs: initialSnapshot.teamPrefs || null,
    team: initialSnapshot.team || null,
    conflicts: initialSnapshot.conflicts || [],
    stale: initialSnapshot.stale || [],
    archived: initialSnapshot.archived || [],
  };

  const makeRecord = (kind, id, values = {}, extra = {}) => ({
    id,
    kind,
    heads: extra.heads || [`h-${id}`],
    conflicts: extra.conflicts || {},
    archived: extra.archived || null,
    history: extra.history || [{ id: "e1", at: extra.at || "2026-11-10T00:00:00.000Z", actor: extra.actor || values.owner || actor, parents: [], patch: {}, ops: [] }],
    source: extra.source || null,
    ...(extra.nativeKind ? { nativeKind: extra.nativeKind } : {}),
    values,
  });

  const buildSnapshot = () => ({
    available: state.available,
    canWrite: state.canWrite,
    actor: state.actor,
    revision,
    members: state.members,
    tasks: state.tasks,
    decisions: state.decisions,
    comments: state.comments,
    ballots: state.ballots,
    boardLayout: state.boardLayout,
    scope: state.scope,
    teamPrefs: state.teamPrefs,
    conflicts: state.conflicts,
    stale: state.stale,
    archived: state.archived,
    staleFiles: [],
    quarantined: [],
    readOnlyReasons: state.canWrite ? [] : ["Read-only in test"],
    warnings: [],
    diagnostics: { counts: { records: state.tasks.length + state.decisions.length, comments: state.comments.length } },
  });

  const getRecord = (kind, id) => {
    const list = kind === "task" ? state.tasks
      : kind === "decision" ? state.decisions
      : kind === "comment" ? state.comments
      : kind === "ballot" || kind === "vote" ? state.ballots
      : kind === "boardLayout" ? state.boardLayout
      : [];
    return list.find(r => r.id === id) || null;
  };

  const workspace = {
    version: 1,
    get revision() { return revision; },
    has: id => state.tasks.some(record => record.id === id),
    getAll: kind => kind === "task" ? state.tasks
      : kind === "decision" ? state.decisions
      : kind === "comment" ? state.comments
      : kind === "ballot" || kind === "vote" ? state.ballots
      : kind === "boardLayout" ? state.boardLayout
      : [],
    get: (kind, id) => getRecord(kind, id),
    snapshot: () => buildSnapshot(),
    changedBy: (since) => (revision > since ? ["tasks", "decisions", "comments", "ballots", "boardLayout"] : []),
    createTask: async (values, opts) => {
      const id = `task-${state.tasks.length + 1}`;
      const rec = makeRecord("task", id, { owner: state.actor, status: "open", priority: "none", ...values });
      state.tasks.push(rec);
      revision++;
      return { id, record: rec, opts };
    },
    updateTask: async (id, patch) => {
      const rec = getRecord("task", id);
      if (rec) rec.values = { ...rec.values, ...patch };
      revision++;
      return rec;
    },
    archive: async () => { revision++; },
    unarchive: async () => { revision++; },
    setLayout: async (cardId, pos) => {
      const existing = state.boardLayout.find(item => item.id === cardId);
      if (existing) existing.values = { ...existing.values, ...pos };
      else state.boardLayout.push(makeRecord("boardLayout", cardId, { cardId, ...pos }));
      revision++;
      return { ok: true };
    },
    history: async () => [],
    listCold: async () => [],
    updateScope: async scope => { state.scope = scope; revision++; },
    scanScope: async () => ({ added: 0 }),
  };

  const identityApi = {
    ...createIdentityFake({ actor }),
    membersReady: () => Boolean(state.actor),
    actor: () => state.actor,
    getActor: () => state.actor,
    getMembers: () => state.members.map(m => ({ id: m.id, label: m.values?.label || m.id, aliases: m.values?.aliases || [] })),
    errors: () => state.canWrite ? [] : ["Read-only in test"],
    list: kind => { calls.list[kind] = (calls.list[kind] || 0) + 1; return workspace.getAll(kind); },
    refresh: (...args) => { calls.refresh += 1; return refresh ? refresh(...args) : Promise.resolve(); },
    team: () => state.team || { decisionFormat: 2, members: state.members.map(m => m.id) },
    journalRevision: () => revision,
    isAdmin: login => isAdmin(login),
    subscribe: fn => { const ref = app.workspace.on("orbit-identity:changed", fn); return () => app.workspace.offref(ref); },
    ready: async () => ({ workspace }),
    snapshot: () => buildSnapshot(),
    get: (kind, id) => { calls.get += 1; return getRecord(kind, id); },
    setLayout: workspace.setLayout,
    archive: workspace.archive,
    unarchive: workspace.unarchive,
    mutate: async (kind, id, patch) => kind === "task" ? workspace.updateTask(id, patch) : null,
    resolveConflict: async () => { revision++; },
    request: async ({ operation, nodes } = {}) => {
      if (operation === "board.layout.get") {
        return {
          nodes: (state.boardLayout || []).map(item => ({
            id: item.id || item.values?.cardId || item.cardId,
            x: item.values?.x ?? item.x,
            y: item.values?.y ?? item.y,
            at: item.values?.at ?? item.at ?? "",
          })),
        };
      }
      if (operation === "board.layout.set") {
        for (const node of nodes || []) {
          const idx = state.boardLayout.findIndex(item => (item.id || item.values?.cardId || item.cardId) === node.id);
          const rec = makeRecord("boardLayout", node.id, { cardId: node.id, x: node.x, y: node.y, at: node.at });
          if (idx >= 0) state.boardLayout[idx] = rec;
          else state.boardLayout.push(rec);
        }
        revision++;
        return { ok: true };
      }
      throw new Error(`Unknown Identity request operation: ${operation}`);
    },
    workspace,
    comments: withComments ? {
      version: 1,
      topics: () => [],
      forTarget: () => [],
      topicFor: () => null,
      renderDiscussion: () => {
        const cleanup = () => {};
        cleanup.refresh = () => {};
        return cleanup;
      },
    } : null,
  };

  const decisionCalls = [];
  const decisionsApi = {
    version: 1,
    openDecision: async (id, opts) => { decisionCalls.push({ id, opts }); },
    locate: async () => null,
  };

  const { plugins } = app.plugins;
  if (withIdentity) plugins["orbit-identity"] = { settings: { language, memberRoot: "团队" }, api: identityApi };
  if (withDecisions) plugins["orbit-decisions"] = { api: decisionsApi };
  if (withComments) plugins["orbit-comments"] = { api: identityApi.comments };

  const flushRaf = () => {
    for (let frame = 0; frame < FRAMES_PER_FLUSH && clock.pending().some(entry => entry.kind === "frame"); frame++) clock.frameSync();
    dom.assertNoErrors();
  };
  const cleanup = async () => {
    try {
      for (const id of [...app.plugins.enabledPlugins].reverse()) await kit.unload(id);
      await clock.drain({ maxMs: ENDS_AFTER_UNLOAD_MS });
      await kit.dispose();
    } finally { clock.dispose(); }
  };
  const openBoard = async kind => {
    const leaf = app.workspace.getLeaf(kind);
    await leaf.setViewState({ type: VIEW_TYPE });
    return leaf.view;
  };
  const loadPlugin = () => kit.load({ ...moduleOf("orbit-board/manifest.json"), Plugin: board("plugin.js") });
  let view, plugin;
  try {
    plugin = await loadPlugin();
    view = await openBoard(false);
  } catch (error) {
    await cleanup();
    throw error;
  }

  const bumpRevision = fn => {
    fn?.(state, makeRecord);
    revision++;
    app.workspace.trigger("orbit-identity:changed");
    view.renderData(false);
  };

  const bumpBoardLayout = fn => {
    fn?.(state, makeRecord);
    app.workspace.trigger("orbit-board-layout:changed");
    view.renderData(false);
  };

  return printsAs({
    kit, app, dom, clock, disk, host, doc, win, notices, moduleOf, plugin, view, VIEW_TYPE,
    state, workspace, identityApi, calls, decisionCalls, makeRecord, bumpRevision, bumpBoardLayout, flushRaf, cleanup,
    settle: () => clock.advance(SETTLED_AFTER_MS),
    menuItem: title => [...kit.menus].at(-1)?.items.find(item => item.title === title),
    openTab: () => openBoard("tab"),
    closeBoard: () => view.leaf.detach(),
    async reloadPlugin() { await kit.unload(VIEW_TYPE); return loadPlugin(); },
    newView: () => app.viewRegistry.getViewCreatorByType(VIEW_TYPE)(app.workspace.getLeaf("tab")),
    uiModule: board("ui.js"),
    decisionsModule: { ...board("decision-state.js"), ...board("decision-summary.js") },
    rowsModule: board("rows.js"),
    whiteboardModule: board("whiteboard-panel.js"),
    taskModalsModule: { ...board("task-editor.js"), ...board("task-detail.js") },
    modalsModule: board("modals.js"),
    activityModule: board("task-detail.js"),
  }, describeHost);
}

module.exports = { createBoardFixture, loadedAlone, fire, DATA_FILE, NOW };
