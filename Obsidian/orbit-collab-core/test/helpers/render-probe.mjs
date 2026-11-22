#!/usr/bin/env node
import { createRequire } from "node:module";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";

import { OBSIDIAN_ROOT, createBundleHost, drainMicrotasks, freezeDate, installHostGlobals } from "./bundle-host.mjs";
import { DASHBOARD_RANGE_DAYS, FIXTURE_NOW_MS, TEAMHUB_MEMBER_LOGINS, teamhubBoardRecords, teamhubDashboardInput, teamhubInboxRows } from "./teamhub-fixtures.mjs";

const require = createRequire(import.meta.url);

export const RENDER_SURFACES = Object.freeze(["board", "dashboard", "inbox", "kit"]);
export const CLOCK_STEP_LIMIT = 200;
export const BOARD_LAYOUT_PROPERTIES = Object.freeze([
  "offsetWidth", "offsetHeight", "offsetTop", "offsetLeft", "offsetParent",
  "clientWidth", "clientHeight", "clientTop", "clientLeft",
  "scrollWidth", "scrollHeight", "scrollTop", "scrollLeft",
]);

function createCounter() {
  return { elements: 0, layoutReads: 0, threadsMounted: 0, threadRefreshes: 0 };
}

function delta(counter, before) {
  const out = {};
  for (const name of Object.keys(counter)) out[name] = counter[name] - before[name];
  return out;
}

function measureSync(counter, action) {
  const before = { ...counter };
  const outcome = action();
  return { counts: delta(counter, before), outcome };
}

function instrumentBoardPrototype(prototype, counter) {
  const values = new WeakMap();
  const restore = [];
  for (const name of BOARD_LAYOUT_PROPERTIES) {
    restore.push([name, Object.getOwnPropertyDescriptor(prototype, name)]);
    Object.defineProperty(prototype, name, {
      configurable: true,
      get() {
        counter.layoutReads += 1;
        return values.get(this)?.[name] ?? 0;
      },
      set(value) {
        if (!values.has(this)) values.set(this, {});
        values.get(this)[name] = value;
      },
    });
  }
  for (const method of ["getBoundingClientRect", "getClientRects"]) {
    const original = prototype[method];
    restore.push([method, Object.getOwnPropertyDescriptor(prototype, method)]);
    if (typeof original !== "function") continue;
    prototype[method] = function countedLayoutRead(...args) {
      counter.layoutReads += 1;
      return original.apply(this, args);
    };
  }
  return () => {
    for (const [name, descriptor] of restore) {
      if (descriptor) Object.defineProperty(prototype, name, descriptor);
      else delete prototype[name];
    }
  };
}

export async function measureBoard({ obsidianRoot = OBSIDIAN_ROOT } = {}) {
  const boardEnv = require(nodePath.join(obsidianRoot, "orbit-board/test/helpers/board-test-env.cjs"));
  const counter = createCounter();
  const prototype = Object.getPrototypeOf(boardEnv.createDomFixture().doc.body);
  const restorePrototype = instrumentBoardPrototype(prototype, counter);
  const fixture = await boardEnv.createBoardFixture({ snapshot: { tasks: [], decisions: [], comments: [], votes: [], members: [] } });
  try {
    const { doc, win, identityApi } = fixture;
    for (const name of ["createElement", "createElementNS"]) {
      const create = doc[name];
      doc[name] = (...args) => {
        counter.elements += 1;
        return create(...args);
      };
    }
    const computedStyle = win.getComputedStyle;
    win.getComputedStyle = (...args) => {
      counter.layoutReads += 1;
      return computedStyle(...args);
    };
    identityApi.comments.renderDiscussion = () => {
      counter.threadsMounted += 1;
      const cleanup = () => {};
      cleanup.refresh = () => {
        counter.threadRefreshes += 1;
      };
      return cleanup;
    };
    const data = teamhubBoardRecords(fixture.makeRecord);
    Object.assign(fixture.state, { members: data.members, tasks: data.tasks, decisions: data.decisions, ballots: data.ballots, comments: data.comments });
    fixture.bumpRevision();
    const factory = fixture.plugin._views.get(fixture.VIEW_TYPE);
    const second = factory({ app: fixture.app });
    let opening = null;
    const open = measureSync(counter, () => {
      opening = second.onOpen();
    });
    await opening;
    await second.onClose();
    const scopeAll = measureSync(counter, () => fixture.view.setScope(""));
    const rows = fixture.view.board.querySelectorAll(".orbit-board-task-row").length;
    const unchangedRefresh = measureSync(counter, () => fixture.bumpRevision());
    return {
      open: open.counts,
      scopeAll: { ...scopeAll.counts, rows },
      unchangedRefresh: unchangedRefresh.counts,
    };
  } finally {
    await fixture.cleanup();
    restorePrototype();
  }
}

function hostCounters(host) {
  const registry = host.registry;
  return {
    snapshot: () => ({ elements: registry.elementsCreated, layoutReads: registry.layoutReads }),
  };
}

function since(counters, before) {
  const now = counters.snapshot();
  return { elements: now.elements - before.elements, layoutReads: now.layoutReads - before.layoutReads };
}

function installLayoutCountingStyle(host) {
  const getComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (...args) => {
    host.registry.layoutReads += 1;
    return getComputedStyle(...args);
  };
}

export async function measureDashboard({ obsidianRoot = OBSIDIAN_ROOT } = {}) {
  const host = createBundleHost({ folder: "orbit-notify", obsidianRoot });
  installHostGlobals(host);
  installLayoutCountingStyle(host);
  const { loadLocal } = require(nodePath.join(obsidianRoot, "orbit-collab-core/test/load.cjs"));
  const notifySource = nodePath.join(obsidianRoot, "orbit-notify/src");
  const { addDays, pathKey } = loadLocal(nodePath.join(obsidianRoot, "orbit-collab-core/stats.js"), host.obsidian);
  const { buildStats } = loadLocal(nodePath.join(notifySource, "stats-build.js"), host.obsidian);
  const { teamModel } = loadLocal(nodePath.join(notifySource, "stats-team.js"), host.obsidian);
  const { createStatsBoard } = loadLocal(nodePath.join(notifySource, "stats-view.js"), host.obsidian);
  const result = buildStats(teamhubDashboardInput({ addDays, pathKey }));
  const counters = hostCounters(host);
  const surface = host.document.body.createDiv();
  const model = teamModel();
  const openStart = counters.snapshot();
  const board = createStatsBoard({ host: surface, model, load: async () => result, state: { range: DASHBOARD_RANGE_DAYS }, saveState: () => {} });
  const reading = board.read();
  await drainMicrotasks();
  const open = { ...since(counters, openStart), tilesBeforeFirstYield: surface.querySelectorAll(".orbit-ui-widget").length };
  await reading;
  const refreshStart = counters.snapshot();
  const refreshing = board.read({ quiet: true });
  await drainMicrotasks();
  const unchangedRefresh = since(counters, refreshStart);
  await refreshing;
  const tiles = surface.querySelectorAll(".orbit-ui-widget").length;
  board.destroy?.();
  return { open: { ...open, tiles }, unchangedRefresh };
}

async function settleWithClock(host, promise) {
  let done = false;
  Promise.resolve(promise).then(() => {
    done = true;
  }, () => {
    done = true;
  });
  for (let step = 0; step < CLOCK_STEP_LIMIT; step += 1) {
    await drainMicrotasks();
    if (done) return true;
    if (host.io.pending.length) {
      host.io.flush();
      continue;
    }
    if (!host.clock.advanceToNextTimer()) break;
  }
  return done;
}

export async function measureInbox({ obsidianRoot = OBSIDIAN_ROOT } = {}) {
  const host = createBundleHost({ folder: "orbit-notify", obsidianRoot });
  installHostGlobals(host);
  installLayoutCountingStyle(host);
  const { loadLocal, createSandbox } = require(nodePath.join(obsidianRoot, "orbit-collab-core/test/load.cjs"));
  const notifySandbox = createSandbox(host.obsidian);
  const Notify = notifySandbox.require(nodePath.join(obsidianRoot, "orbit-notify/src/plugin.js"));
  const { ReminderView } = notifySandbox.require(nodePath.join(obsidianRoot, "orbit-notify/src/view.js"));
  const { NotificationDelivery, initialState } = loadLocal(nodePath.join(obsidianRoot, "orbit-collab-core/notifications.js"), host.obsidian);
  const reader = TEAMHUB_MEMBER_LOGINS[1];
  const members = TEAMHUB_MEMBER_LOGINS.map(id => ({ id, label: id }));
  const api = {
    version: 1,
    getActor: () => reader,
    errors: () => [],
    getMembers: () => members,
    get: () => null,
    list: () => [],
    workspace: { diagnostics: [], allowedSource: () => true },
  };
  host.app.plugins.plugins["orbit-identity"] = { api };
  const storeValues = new Map([["ui:tab", "activity"]]);
  const store = {
    memory: false,
    get: key => storeValues.get(key),
    has: key => storeValues.has(key),
    stamp: () => FIXTURE_NOW_MS,
    entries: prefix => new Map([...storeValues].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: FIXTURE_NOW_MS }])),
    set: (key, value) => {
      if (value === null) storeValues.delete(key);
      else storeValues.set(key, value);
      return true;
    },
    setMany: values => {
      for (const [key, value] of Object.entries(values)) store.set(key, value);
      return true;
    },
    delete: key => storeValues.delete(key),
    touch: () => false,
  };
  const plugin = new Notify(host.app, host.manifest);
  plugin.active = true;
  plugin.epoch = 1;
  plugin.markRevision = 1;
  plugin.device = { openIn: "reuse", seen: {}, titles: {}, panes: { activity: { open: {}, shares: {} }, todo: { open: {}, shares: {} } } };
  plugin.saveDevice = patch => {
    Object.assign(plugin.device, patch);
  };
  plugin.store = () => store;
  const state = initialState();
  state.actors[reader] = { receipts: {}, folds: {}, cursor: { head: "a".repeat(40), at: FIXTURE_NOW_MS }, inbox: teamhubInboxRows(reader), rebaseline: false, feed: 2, recent: [] };
  plugin.delivery = new NotificationDelivery({ state, save: async () => {}, notify: () => ({ ok: true }), current: () => true });
  plugin.feed = { status: { state: "ok", at: FIXTURE_NOW_MS }, healthy: () => true, held: () => false };
  plugin.snapshot = async () => ({ actor: reader, api, rows: [], signature: "inbox-budget" });
  const view = new ReminderView({ app: host.app }, plugin);
  let rowsBuilt = 0;
  for (const name of ["activityRow", "todoRow"]) {
    const build = view[name].bind(view);
    view[name] = (...args) => {
      rowsBuilt += 1;
      return build(...args);
    };
  }
  host.document.body.appendChild(view.containerEl);
  const counters = hostCounters(host);
  const openStart = counters.snapshot();
  const opening = view.onOpen();
  await drainMicrotasks();
  const open = { ...since(counters, openStart), rowsBuilt };
  const openSettled = await settleWithClock(host, opening);
  const firstRenderSettled = await settleWithClock(host, view.render(true));
  const drawnRows = view.contentEl.querySelectorAll(".orbit-notify-row").length;
  rowsBuilt = 0;
  plugin.epoch += 1;
  const epochStart = counters.snapshot();
  const epochSettled = await settleWithClock(host, view.render(true));
  const unchangedEpoch = { ...since(counters, epochStart), rowsBuilt, settled: epochSettled };
  view.unload();
  return { open: { ...open, drawnRows, settled: openSettled && firstRenderSettled }, unchangedEpoch };
}

export function measureKit({ obsidianRoot = OBSIDIAN_ROOT } = {}) {
  const host = createBundleHost({ folder: "orbit-notify", obsidianRoot });
  installHostGlobals(host);
  installLayoutCountingStyle(host);
  const { loadLocal } = require(nodePath.join(obsidianRoot, "orbit-collab-core/test/load.cjs"));
  const uiFolder = nodePath.join(obsidianRoot, "orbit-core/ui");
  const kit = loadLocal(nodePath.join(uiFolder, "ui-kit.js"), host.obsidian);
  const widgets = loadLocal(nodePath.join(uiFolder, "ui-widgets.js"), host.obsidian);
  const charts = loadLocal(nodePath.join(uiFolder, "ui-charts.js"), host.obsidian);
  const counters = hostCounters(host);
  const days = Array.from({ length: 30 }, (_, index) => `Day ${index + 1}`);
  const constructors = {
    segmented: parent => kit.segmented(parent, { label: "View", value: "list", options: [{ id: "list", label: "List" }, { id: "table", label: "Table" }, { id: "board", label: "Board" }] }),
    toolbar: parent => kit.toolbar(parent),
    dataTable: parent => widgets.dataTable(parent, { columns: [{ id: "name", label: "Name" }, { id: "value", label: "Value" }], rows: days.map((day, index) => ({ id: day, name: day, value: index })) }),
    sparkline: parent => charts.sparkline(parent, { values: days.map((_, index) => index % 7) }),
    lineChart: parent => charts.lineChart(parent, { x: days, series: [{ id: "commits", label: "Commits", values: days.map((_, index) => index % 9) }] }),
    columnChart: parent => charts.columnChart(parent, { x: days, series: [{ id: "edits", label: "Edits", values: days.map((_, index) => index % 5) }] }),
    calendarHeatmap: parent => charts.calendarHeatmap(parent, { days: days.map((_, index) => ({ day: `2026-11-${String(index + 1).padStart(2, "0")}`, value: index % 4 })) }),
    punchCard: parent => charts.punchCard(parent, { matrix: Array.from({ length: 7 }, (_, row) => Array.from({ length: 24 }, (_, hour) => (row + hour) % 3)) }),
  };
  const out = {};
  for (const [name, construct] of Object.entries(constructors)) {
    const parent = host.document.body.createDiv();
    const before = counters.snapshot();
    let error = null;
    try {
      construct(parent);
    } catch (failure) {
      error = String(failure?.message ?? failure).slice(0, 300);
    }
    out[name] = { layoutReads: since(counters, before).layoutReads, error };
  }
  return out;
}

async function main(argv) {
  const surface = argv.find(argument => !argument.startsWith("--"));
  const rootIndex = argv.indexOf("--root");
  const obsidianRoot = rootIndex >= 0 ? nodePath.resolve(argv[rootIndex + 1]) : OBSIDIAN_ROOT;
  const measures = { board: measureBoard, dashboard: measureDashboard, inbox: measureInbox, kit: measureKit };
  if (!Object.hasOwn(measures, surface)) throw new Error(`Usage: render-probe.mjs <${RENDER_SURFACES.join("|")}> [--root <Obsidian folder>]`);
  freezeDate(FIXTURE_NOW_MS);
  const output = await measures[surface]({ obsidianRoot });
  process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exit(0);
}

if (process.argv[1] && nodePath.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exit(1);
  });
}
