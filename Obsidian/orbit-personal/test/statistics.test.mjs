import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { KIT_STYLES_PATH, KIT_BLOCK_MARKER, kitRulesInStylesheet, readKitStyleRules } from "../../orbit-core/build/bundler.mjs";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const PERSONAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OBSIDIAN_ROOT = path.dirname(PERSONAL_ROOT);
const PLUGINS = ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-pdf"];
const BUSY_DELAY_MS = 400;
const QUIET_TRIGGERS = 10;
const LOADS_PER_BURST_MAX = 2;

const require = requireWithObsidian(import.meta.url);
const { ActivityView } = require("../plugins/orbit-notify/src/activity-view.js");
const { buildStats, Stats } = require("../plugins/orbit-notify/src/stats-data.js");
const { dayKey, addDays } = require("../../orbit-core/stats/stats.js");

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function statsResult(days = 7) {
  const now = Date.parse("2026-11-22T12:00:00.000Z"), to = dayKey(now);
  const records = Array.from({ length: days }, (_, index) => ({ day: addDays(to, -index), local: { changes: 2 }, outside: { changes: 1 }, pages: { "Notes/a.md": [120, 10, 0, 0, 4] }, terms: [["orbit", 3, 1, "k1 k2 k3"]], hours: new Array(24).fill(0) }));
  return buildStats({ records, range: { days, to }, now, known: { from: addDays(to, -days), wordsFrom: addDays(to, -days), ready: true } });
}

function activityView(env, plugin) {
  const leaf = { app: { workspace: { activeLeaf: null, on: () => ({}), rootSplit: {} } } };
  const view = new ActivityView(leaf, plugin);
  view.contentEl = env.doc.createElement("div");
  env.doc.body.appendChild(view.contentEl);
  view.contentEl.isShown = () => true;
  return view;
}

function notifyPlugin(statsData) {
  let listener = null;
  const state = { view: "stats", stats: { range: 7 }, grouping: "day", sources: [], hidden: ["moved"], folds: {} };
  return {
    active: true, logger: { warn() {} }, statsData,
    activityState: () => state, saveActivityState: patch => Object.assign(state, patch),
    changeStats: { onChange: next => { listener = next; return () => { listener = null; }; } },
    trigger: () => listener?.(),
  };
}

describe("Personal stylesheets and the kit", () => {
  it("no Personal stylesheet carries a rule of the kit or a core block, so no plugin order can show or hide the kit's spinners", async () => {
    const kitRules = await readKitStyleRules(path.join(OBSIDIAN_ROOT, ...KIT_STYLES_PATH.split("/")));
    for (const plugin of PLUGINS) {
      const css = await readFile(path.join(PERSONAL_ROOT, "plugins", plugin, "styles.css"), "utf8");
      assert.deepEqual(kitRulesInStylesheet(css, kitRules), [], `plugins/${plugin}/styles.css holds kit rules`);
      assert.equal(css.includes(KIT_BLOCK_MARKER), false, `plugins/${plugin}/styles.css holds a core block`);
    }
  });
});

describe("My activity's statistics", () => {
  it("draws no spinner in any tile once the first read has settled", async () => {
    const env = renderEnv(), view = activityView(env, notifyPlugin(async () => statsResult()));
    view.mode = "stats"; view.build(); view.showStats();
    await env.drain();
    const tiles = view.contentEl.querySelectorAll(".orbit-ui-widget");
    assert.ok(tiles.length > 0, "the board drew its tiles");
    assert.deepEqual(tiles.filter(tile => tile.querySelector(".orbit-ui-spinner")), []);
    assert.equal(view.board.busy, false);
    view.board.destroy();
  });

  it("hands the board's signal and progress to the statistics and joins quiet reads, so a burst of new numbers reads at most twice and never shows busy", async () => {
    const env = renderEnv(), calls = [], loads = [];
    const plugin = notifyPlugin(options => { calls.push(options); const load = deferred(); loads.push(load); return load.promise; });
    const view = activityView(env, plugin);
    view.mode = "stats"; view.build(); view.showStats();
    await env.settle();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].signal && typeof calls[0].signal.aborted === "boolean", "the read carries the board's signal");
    assert.equal(typeof calls[0].onProgress, "function");
    loads[0].resolve(statsResult());
    await env.drain();
    for (let trigger = 0; trigger < QUIET_TRIGGERS; trigger++) { plugin.trigger(); await env.settle(); }
    env.advance(BUSY_DELAY_MS * 2);
    assert.equal(view.statsRefresh.getAttribute("aria-busy"), null, "a quiet read never marks the refresh button");
    for (const load of loads.slice(1)) load.resolve(statsResult());
    await env.drain();
    for (const load of loads.slice(1)) load.resolve(statsResult());
    await env.drain();
    assert.ok(calls.length - 1 >= 1, "the new numbers were read");
    assert.ok(calls.length - 1 <= LOADS_PER_BURST_MAX, `${calls.length - 1} loads for ${QUIET_TRIGGERS} quiet triggers`);
    assert.equal(view.board.busy, false);
    view.board.destroy();
  });

  it("releases a button whose task ends after the button left the toolbar", async () => {
    const env = renderEnv(), view = activityView(env, notifyPlugin(async () => statsResult()));
    view.mode = "feed"; view.build();
    const button = view.seen, task = deferred();
    const running = view.act(() => task.promise, button);
    env.advance(BUSY_DELAY_MS * 2);
    assert.equal(button.getAttribute("aria-busy"), "true", "the button shows that its task runs");
    button.remove();
    task.resolve();
    await running;
    assert.equal(button.disabled, false);
    assert.equal(button.getAttribute("aria-busy"), null);
    assert.equal(button.getAttribute("aria-disabled"), null);
    assert.equal(button.classList.contains("is-loading"), false);
    assert.equal(button.querySelector(".orbit-ui-spinner"), null);
  });

  it("shows the list's skeleton while the change log is read and replaces it with the rows", async () => {
    const env = renderEnv(), read = deferred();
    const plugin = { ...notifyPlugin(async () => statsResult()), activityData: () => read.promise };
    plugin.activityState = () => ({ view: "feed", stats: { range: 7 }, grouping: "day", sources: [], hidden: ["moved"], folds: {} });
    const view = activityView(env, plugin);
    view.mode = "feed"; view.build();
    const reading = view.read();
    assert.ok(view.body.querySelector(".orbit-ui-skeleton"), "a skeleton while the change log is read");
    assert.equal(view.body.querySelector(".orbit-ui-spinner"), null);
    read.resolve({ at: 1000, events: [] });
    await reading;
    await env.drain();
    assert.equal(view.body.querySelector(".orbit-ui-skeleton"), null);
    assert.equal(view.refreshButton.getAttribute("aria-busy"), null);
  });

  it("stops reading the statistics when the board aborts the read", async () => {
    const controller = new AbortController(), reached = [];
    const host = Object.assign(Object.create(Stats.prototype), {
      startedLog: async () => ({ opened: async () => { reached.push("opened"); } }),
      changeStats: { revision: 1, start: async () => { reached.push("started"); }, settle: async () => {}, coverage: () => ({}), totals: () => ({ notes: 0, words: 0 }), readView: () => [] },
      provider: () => null, current: () => false, manifest: { version: "0.0.7" },
    });
    controller.abort(new Error("superseded"));
    await assert.rejects(() => host.statsData({ days: 7, signal: controller.signal, onProgress: () => {} }), /superseded/);
    assert.deepEqual(reached, [], "nothing was read after the abort");
  });
});
