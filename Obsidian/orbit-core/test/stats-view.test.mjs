import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderEnv } from "./helpers/render-dom.mjs";

const CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QUIET = { frames: 0, timers: 0, idles: 0, tasks: 0, ports: 0 };

function loadBoardModules({ notices = [] } = {}) {
  const cache = new Map();
  const obsidian = { Notice: class { constructor(message) { notices.push(message); } }, setIcon(element, icon) { element.setAttribute?.("data-icon", icon); } };
  const load = absolute => {
    if (cache.has(absolute)) return cache.get(absolute).exports;
    if (absolute.endsWith(".css")) return fs.readFileSync(absolute, "utf8");
    const module = { exports: {} };
    cache.set(absolute, module);
    const localRequire = specifier => {
      if (specifier === "obsidian") return obsidian;
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", "__ORBIT_SUITE_BUILD__", fs.readFileSync(absolute, "utf8"))(
      localRequire, module, module.exports, absolute, path.dirname(absolute), "0.0.0+0",
    );
    return module.exports;
  };
  const view = load(path.join(CORE_ROOT, "stats/stats-view.js"));
  const stats = load(path.join(CORE_ROOT, "stats/stats.js"));
  return { view, stats, notices };
}

const dayKeyOf = offset => {
  const date = new Date(2026, 10, 22 - offset, 12);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function result({ days = 7, words = 10, coverage = {}, label = "r" } = {}) {
  const list = Array.from({ length: days }, (_, index) => ({ day: dayKeyOf(days - 1 - index), total: { words }, series: {} }));
  return {
    label, range: { days, from: list[0].day, to: list.at(-1).day }, days: list, totals: { total: { words: words * days }, series: {} },
    previous: { total: { words: 0 }, series: {} }, coverage, keywords: { total: [], series: {}, days: {} }, scores: {}, heat: [],
  };
}

function countingKind(counter, { fluid = false, history = false, caption } = {}) {
  return {
    sizes: ["2x2"], fluid, history, caption,
    draw(ctx) {
      counter.draws += 1;
      counter.widths.push(ctx.width());
      const doc = ctx.body.ownerDocument;
      const value = doc.createElement("span");
      value.className = "count-value";
      value.textContent = `${ctx.stats.label}:${ctx.metrics().words}`;
      ctx.body.appendChild(value);
      ctx.onUpdate(next => {
        if (next.width() !== ctx.width() && fluid) return false;
        counter.updates += 1;
        value.textContent = `${next.stats.label}:${next.metrics().words}`;
        return true;
      });
    },
  };
}

function model({ tiles = 2, counter = { draws: 0, updates: 0, widths: [] }, fluid = false, history = false, extra = [], texts = {} } = {}) {
  const widgets = Array.from({ length: tiles }, (_, index) => ({ id: `tile${index}`, title: `Tile ${index}`, ...countingKind(counter, { fluid, history: history && index === 0 }) }));
  return {
    counter,
    widgets: [...widgets, ...extra],
    layout: [...widgets, ...extra].map(widget => ({ id: widget.id, size: widget.sizes[0] })),
    metrics: { words: { label: "Words" } },
    texts,
    series: () => [],
    scopes: () => [],
    version: 1,
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function setup({ load, tiles = 2, fluid = false, history = false, extra = [], texts = {}, backfill, snapshot, logger, onState, saveState, deadlineMs, envOptions = {} } = {}) {
  const env = renderEnv(envOptions);
  const modules = loadBoardModules();
  const boardModel = model({ tiles, fluid, history, extra, texts });
  const host = env.doc.createElement("div");
  env.doc.body.appendChild(host);
  const states = [];
  const warnings = [];
  const board = modules.view.createStatsBoard({
    host, model: boardModel, load, backfill, snapshot,
    state: { range: 7 },
    logger: logger || { warn: (event, data) => warnings.push({ event, data }) },
    onState: onState || (current => states.push({ busy: current.busy, range: current.range })),
    saveState: saveState || (() => {}),
    ...(deadlineMs ? { deadlineMs } : {}),
  });
  return { env, modules, board, host, model: boardModel, counter: boardModel.counter, states, warnings };
}

const tilesIn = host => host.querySelectorAll(".orbit-ui-widget");
const drawnTiles = host => tilesIn(host).filter(tile => tile.dataset.state === "ready");

describe("statistics board: reads end in a state the member can act on", () => {
  it("a read that never settles ends in an error with Retry at the deadline, and the host's busy state falls", async () => {
    let calls = 0;
    const { env, board, host, states, warnings } = setup({ load: () => { calls += 1; return new Promise(() => {}); }, deadlineMs: 2000 });
    const reading = board.read();
    await env.settle();
    assert.equal(board.busy, true);
    assert.equal(states.at(-1).busy, true);
    assert.ok(host.querySelector(".orbit-ui-skeleton"), "a first read shows the board's skeleton");
    env.advance(2000);
    assert.equal(await reading, null);
    assert.equal(board.phase, "error");
    assert.equal(board.busy, false);
    assert.equal(states.at(-1).busy, false);
    const retry = host.querySelector("button[data-action='retry']");
    assert.ok(retry, "the error offers Retry");
    assert.equal(host.querySelector(".orbit-ui-skeleton"), null);
    assert.equal(warnings.filter(item => item.event === "notify.stats-timeout").length, 1);
    retry.dispatchEvent(env.event("click", { bubbles: true }));
    await env.settle();
    assert.equal(calls, 2, "Retry reads again");
    board.destroy();
  });

  it("each progress report restarts the deadline, and a load that stops reporting ends in an error", async () => {
    let report = null;
    const { env, board } = setup({ load: ({ onProgress }) => { report = onProgress; return new Promise(() => {}); }, deadlineMs: 1000 });
    void board.read();
    await env.settle();
    for (let step = 1; step <= 5; step += 1) {
      env.advance(900);
      report({ done: step, total: 10 });
    }
    assert.equal(board.phase, "loading");
    env.advance(999);
    assert.equal(board.phase, "loading");
    env.advance(1);
    assert.equal(board.phase, "error");
    board.destroy();
  });

  it("a render that throws ends in an error with Retry, and the host's busy state falls", async () => {
    const coverage = { counted: { days: 1, from: dayKeyOf(1) } };
    const { env, board, host, states } = setup({ load: async () => result({ coverage }), texts: { counted: () => { throw new Error("broken model"); } } });
    await board.read();
    await env.settle();
    assert.equal(board.phase, "error");
    assert.equal(board.busy, false);
    assert.equal(states.at(-1).busy, false);
    assert.ok(host.querySelector("button[data-action='retry']"));
    board.destroy();
  });

  it("a null or malformed result shows an error with Retry instead of a blank board", async () => {
    for (const bad of [null, { days: null }, { days: [null] }, 42]) {
      const { env, board, host } = setup({ load: async () => bad });
      assert.equal(await board.read(), null);
      await env.settle();
      assert.equal(board.phase, "error");
      assert.ok(host.querySelector("button[data-action='retry']"), `Retry for ${JSON.stringify(bad)}`);
      board.destroy();
    }
  });

  it("a progress report after the read settled changes nothing", async () => {
    let report = null;
    const { env, board } = setup({ load: ({ onProgress }) => { report = onProgress; return Promise.reject(new Error("gone")); } });
    await board.read();
    await env.settle();
    assert.equal(board.phase, "error");
    report({ done: 1, total: 2, partial: result() });
    await env.settle();
    assert.equal(board.phase, "error");
    assert.equal(board.stats, null);
    board.destroy();
  });

  it("a failed read of another range keeps the board on the range it shows and offers Retry for the range asked for", async () => {
    const seen = [];
    const { env, board, host } = setup({ load: async ({ days }) => { seen.push(days); if (days === 30) throw new Error("Could not load."); return result({ days }); } });
    await board.read();
    board.setRange(30);
    await env.settle();
    await env.settle();
    assert.equal(board.range, 7, "the board's range returns to the range it shows");
    assert.equal(board.stats.range.days, 7);
    const retry = host.querySelector("button[data-action='retry']");
    assert.ok(retry, "the kept board offers Retry");
    retry.dispatchEvent(env.event("click", { bubbles: true }));
    await env.settle();
    assert.deepEqual(seen, [7, 30, 30]);
    board.destroy();
  });
});

describe("statistics board: requests", () => {
  it("quiet reads coalesce: a burst of triggers gives at most two loads and never raises the host's busy state", async () => {
    const pending = [];
    const { env, board, states } = setup({ load: () => { const job = deferred(); pending.push(job); return job.promise; } });
    const first = board.read();
    await env.settle();
    pending.shift().resolve(result({ label: "first" }));
    await first;
    const before = states.length;
    for (let trigger = 0; trigger < 6; trigger += 1) void board.read({ quiet: true });
    await env.settle();
    assert.equal(pending.length, 1, "one quiet load runs");
    assert.equal(board.busy, false, "quiet reads are not the host's busy state");
    pending.shift().resolve(result({ label: "second" }));
    await env.settle();
    assert.equal(pending.length, 1, "the burst leaves exactly one trailing load");
    assert.equal(board.stats.label, "second", "a completed quiet result lands while a trailing read runs");
    pending.shift().resolve(result({ label: "third" }));
    await env.settle();
    assert.equal(pending.length, 0);
    assert.equal(board.stats.label, "third");
    assert.equal(states.slice(before).some(state => state.busy), false);
    board.destroy();
  });

  it("a quiet read that fails keeps the board as it is and leaves one diagnostics record", async () => {
    let calls = 0;
    const { env, board, host, warnings } = setup({ load: async () => { calls += 1; if (calls > 1) throw new Error("gone"); return result(); } });
    await board.read();
    await board.read({ quiet: true });
    await env.settle();
    assert.equal(board.phase, "error");
    assert.ok(host.querySelector(".count-value"), "the numbers stay");
    assert.equal(host.querySelector("button[data-action='retry']"), null, "a quiet failure shows nothing");
    assert.equal(env.errors.length + warnings.length, 1);
    board.destroy();
  });

  it("a read of the range in flight joins it instead of loading again", async () => {
    let calls = 0;
    const job = deferred();
    const { env, board } = setup({ load: () => { calls += 1; return job.promise; } });
    const one = board.read();
    const two = board.read();
    await env.settle();
    assert.equal(calls, 1);
    job.resolve(result());
    assert.equal(await one, await two);
    board.destroy();
  });

  it("a read of another range aborts the superseded read through its signal", async () => {
    const signals = [];
    const { env, board } = setup({ load: ({ signal }) => { signals.push(signal); return new Promise(() => {}); } });
    void board.read();
    await env.settle();
    board.setRange(30);
    await env.settle();
    assert.equal(signals.length, 2);
    assert.equal(signals[0].aborted, true);
    assert.equal(signals[1].aborted, false);
    board.destroy();
    assert.equal(signals[1].aborted, true, "destroy() aborts the read in flight");
  });

  it("partial results draw in place before the load completes, and the final result updates the same tiles", async () => {
    let report = null;
    const job = deferred();
    const { env, board, host, counter } = setup({ load: ({ onProgress }) => { report = onProgress; return job.promise; } });
    void board.read();
    await env.settle();
    report({ phase: "days", done: 1, total: 7, partial: result({ label: "partial", words: 1 }) });
    await env.settle();
    assert.equal(board.stats.label, "partial");
    const value = host.querySelector(".count-value");
    assert.equal(value.textContent, "partial:7");
    assert.equal(board.busy, true, "the read goes on after a partial result");
    job.resolve(result({ label: "final", words: 2 }));
    await env.settle();
    assert.equal(host.querySelector(".count-value"), value, "the final result updates the tile in place");
    assert.equal(value.textContent, "final:14");
    assert.equal(counter.draws, 2, "each tile is drawn once and then updated");
    board.destroy();
  });

  it("the heatmap's active days, runs and busiest day are those of the result on screen, also after a partial result and a quiet read", async () => {
    const withHeat = (label, heatDays, activeDays) => {
      const base = result({ label }), active = new Set(Array.from({ length: activeDays }, (_, back) => dayKeyOf(back)));
      const inHeat = Array.from({ length: heatDays }, (_, index) => dayKeyOf(heatDays - 1 - index));
      return { ...base, heat: inHeat.map(day => ({ day, total: active.has(day) ? 40 : 0, series: {}, active: { total: active.has(day), series: {} } })) };
    };
    const job = deferred();
    let report = null, next = () => job.promise;
    const extra = [{ id: "heatmap", title: "Heatmap", sizes: ["6x2"], metrics: ["score", "words"] }];
    const { env, board, host } = setup({ load: ({ onProgress }) => { report = onProgress; return next(); }, extra, tiles: 0, texts: { score: "Score" } });
    const facts = () => ["active", "longest", "current"].map(id => host.querySelector(`[data-metric="${id}"]`).textContent.replace(/^\D+/, ""));
    void board.read();
    await env.settle();
    report({ phase: "days", done: 1, total: 7, partial: withHeat("partial", 7, 0) });
    await env.settle();
    assert.deepEqual(facts(), ["0 / 7", "0 days", "0 days"]);
    const chart = host.querySelector(".orbit-ui-chart");
    job.resolve(withHeat("final", 14, 3));
    await env.settle();
    assert.deepEqual(facts(), ["3 / 7", "3 days", "3 days"]);
    next = async () => withHeat("filled in", 60, 40);
    await board.read({ quiet: true });
    await env.settle();
    assert.deepEqual(facts(), ["7 / 7", "40 days", "40 days"]);
    assert.ok(host.querySelector(".orbit-ui-chart") === chart, "the tile is updated in place");
    board.destroy();
  });

  it("a refresh keeps the numbers on screen with a progress line and asks the host to count again", async () => {
    const calls = [];
    const job = deferred();
    const { env, board, host } = setup({ load: ({ refresh }) => { calls.push(refresh); return calls.length === 1 ? Promise.resolve(result()) : job.promise; } });
    await board.read();
    const reading = board.read({ refresh: true });
    await env.settle();
    env.advance(120);
    assert.deepEqual(calls, [false, true]);
    assert.ok(host.querySelector(".count-value"), "the numbers stay on screen");
    assert.equal(host.querySelector(".orbit-ui-skeleton"), null, "no skeleton over content");
    assert.ok(host.querySelector(".orbit-ui-progress-line"), "one progress line for the surface");
    job.resolve(result({ label: "recounted" }));
    await reading;
    assert.equal(board.stats.label, "recounted");
    board.destroy();
  });
});

describe("statistics board: first paint and drawing", () => {
  it("paints the device snapshot of the range at once, then writes the settled result back without its lazy day keywords", async () => {
    const written = [];
    const stored = result({ label: "stored" });
    const snapshot = days => (days === 7 ? { read: () => ({ model: stored, at: 1 }), write: model => written.push(model) } : null);
    const job = deferred();
    const { env, board, host, counter } = setup({ load: () => job.promise, snapshot });
    assert.equal(board.stats?.label, "stored", "the snapshot is on screen before any read");
    assert.equal(host.querySelector(".orbit-ui-skeleton"), null);
    assert.ok(counter.draws > 0);
    void board.read();
    await env.settle();
    const fresh = result({ label: "fresh" });
    let evaluated = 0;
    Object.defineProperty(fresh.keywords, "days", { enumerable: true, get() { evaluated += 1; return {}; } });
    job.resolve(fresh);
    await env.settle();
    assert.equal(board.stats.label, "fresh");
    assert.equal(written.length, 1);
    assert.equal(written[0].label, "fresh");
    assert.equal("days" in written[0].keywords, false);
    assert.equal(evaluated, 0, "writing the snapshot reads no lazy day keywords");
    await board.read({ quiet: true });
    assert.equal(written.length, 1, "the same result is not written again");
    board.destroy();
  });

  it("shows the snapshot of the range the member switches to while that range loads", async () => {
    const snapshots = { 30: result({ days: 30, label: "stored30" }) };
    const snapshot = days => ({ read: () => (snapshots[days] ? { model: snapshots[days], at: 1 } : null), write() {} });
    const jobs = [];
    const { env, board } = setup({ load: () => { const job = deferred(); jobs.push(job); return job.promise; }, snapshot });
    void board.read();
    await env.settle();
    jobs[0].resolve(result({ label: "fresh7" }));
    await env.settle();
    board.setRange(30);
    await env.settle();
    assert.equal(board.stats.label, "stored30");
    assert.equal(board.busy, true);
    board.destroy();
  });

  it("draws at most STATS_FIRST_PAINT_TILES tiles before its first yield and the rest in the next frame", async () => {
    const { env, board, host, modules } = setup({ load: async () => result(), tiles: 14 });
    await board.read();
    const limit = modules.view.STATS_FIRST_PAINT_TILES;
    assert.equal(tilesIn(host).length, 14, "every tile's frame is on the board at once");
    assert.equal(drawnTiles(host).length, limit);
    env.frame();
    await env.settle();
    assert.equal(drawnTiles(host).length, 14);
    board.destroy();
  });

  it("a size report during the first paint keeps the tiles that wait for the next frame", async () => {
    const extra = [{ id: "fluid", title: "Fluid", sizes: ["6x2"], fluid: true, draw(ctx) { ctx.body.appendChild(ctx.body.ownerDocument.createElement("i")); } }];
    const { env, board, host } = setup({ load: async () => result(), tiles: 12, extra });
    await board.read();
    const fluidBody = tilesIn(host).find(tile => tile.dataset.widget === "fluid").querySelector(".orbit-ui-widget-body");
    fluidBody.layoutWidth = 1000;
    fluidBody.layoutHeight = 260;
    env.resize(fluidBody, 260);
    await env.drain();
    assert.equal(drawnTiles(host).length, 13);
    board.destroy();
  });

  it("hiding the board and showing it at the same size draws nothing again", async () => {
    const { env, board, host, counter } = setup({ load: async () => result(), tiles: 1, fluid: true });
    await board.read();
    const body = host.querySelector(".orbit-ui-widget-body");
    body.layoutWidth = 700;
    body.layoutHeight = 250;
    env.resize(body, 250);
    await env.drain();
    const drawn = counter.draws;
    body.layoutWidth = 0;
    body.layoutHeight = 0;
    env.resize(body, 0);
    await env.drain();
    body.layoutWidth = 700;
    body.layoutHeight = 250;
    env.resize(body, 250);
    await env.drain();
    assert.equal(counter.draws, drawn);
    board.destroy();
  });

  it("draws the board without reading layout before its first frame, and never reads layout after a write in a frame", async () => {
    const { env, board } = setup({ load: async () => result(), tiles: 12, fluid: true });
    env.resetCounts();
    await board.read();
    assert.equal(env.counts.layoutReads, 0);
    await env.drain();
    assert.equal(env.counts.thrash, 0);
    board.destroy();
  });

  it("a read that returns the shown result again creates and changes nothing", async () => {
    const same = result();
    const { env, board, counter } = setup({ load: async () => same, tiles: 4 });
    await board.read();
    await env.drain();
    const drawn = counter.draws, updated = counter.updates;
    env.resetCounts();
    await board.read({ quiet: true });
    await env.drain();
    assert.equal(env.counts.created, 0);
    assert.equal(env.counts.layoutReads, 0);
    assert.equal(counter.draws, drawn);
    assert.equal(counter.updates, updated);
    board.destroy();
  });

  it("a size-dependent tile drawn while the board is hidden is drawn again at its real width when it shows", async () => {
    const { env, board, host, counter } = setup({ load: async () => result(), tiles: 1, fluid: true });
    await board.read();
    await env.drain();
    assert.equal(counter.draws, 1);
    const body = host.querySelector(".orbit-ui-widget-body");
    body.layoutWidth = 0;
    env.resize(body, 0);
    env.frame();
    assert.equal(counter.draws, 1, "a zero size draws nothing");
    body.layoutWidth = 900;
    body.layoutHeight = 300;
    env.resize(body, 300);
    env.frame();
    await env.settle();
    assert.equal(counter.draws, 2);
    assert.equal(counter.widths.at(-1), 900);
    board.destroy();
  });
});

describe("statistics board: the year's backfill", () => {
  it("fills in older days only when a tile reads the year, clears its caption when it ends and reads again quietly", async () => {
    const captions = [];
    let backfills = 0, loads = 0;
    const job = deferred();
    const extra = [{ id: "year", title: "Year", sizes: ["6x2"], history: true, draw() {}, caption: ctx => { const filling = ctx.filling(); captions.push(filling ? `Filling ${filling.done}/${filling.total}` : "done"); return filling ? "Filling" : ""; } }];
    const { env, board, host } = setup({ load: async () => { loads += 1; return result(); }, extra, tiles: 0,
      backfill: ({ onProgress, signal }) => { backfills += 1; assert.equal(signal.aborted, false); onProgress({ done: 1, total: 3 }); return job.promise; } });
    await board.read();
    await env.drain();
    assert.equal(backfills, 1);
    assert.ok(captions.includes("Filling 1/3"));
    job.resolve(true);
    await env.drain();
    assert.equal(captions.at(-1), "done");
    assert.equal(host.querySelector(".orbit-ui-widget-caption").textContent, "");
    assert.equal(loads, 2, "new days read the board again");
    assert.equal(board.busy, false);
    board.destroy();
  });

  it("starts no backfill without a tile that reads the year, or when the result says the history is complete", async () => {
    let backfills = 0;
    const backfill = async () => { backfills += 1; return false; };
    const plain = setup({ load: async () => result(), backfill });
    await plain.board.read();
    await plain.env.drain();
    plain.board.destroy();
    const complete = setup({ load: async () => result({ coverage: { complete: true } }), history: true, backfill });
    await complete.board.read();
    await complete.env.drain();
    complete.board.destroy();
    assert.equal(backfills, 0);
  });

  it("a failed backfill is logged once and tried again at the next read the member asks for", async () => {
    let backfills = 0;
    const { env, board, warnings } = setup({ load: async () => result(), history: true, backfill: async () => { backfills += 1; throw new Error("git"); } });
    await board.read();
    await env.drain();
    assert.equal(backfills, 1);
    assert.equal(warnings.filter(item => item.event === "notify.stats-backfill").length, 1);
    await board.read({ quiet: true });
    await env.drain();
    assert.equal(backfills, 1, "a quiet read does not retry it");
    await board.read({ refresh: true });
    await env.drain();
    assert.equal(backfills, 2);
    board.destroy();
  });
});

describe("statistics board: rules of the shared board", () => {
  it("once destroy() ran no listener, observer, frame or timer of the board is left, and the read and the backfill are aborted", async () => {
    const signals = [];
    const { env, board, host } = setup({ load: async () => result(), tiles: 12, history: true,
      backfill: ({ signal }) => { signals.push(signal); return new Promise(() => {}); } });
    await board.read();
    await env.settle();
    void board.read({ refresh: true });
    board.destroy();
    await env.drain();
    assert.equal(signals.length <= 1, true);
    for (const signal of signals) assert.equal(signal.aborted, true);
    assert.deepEqual(env.pending(), QUIET);
    assert.equal(env.observers(), 0);
    assert.equal(host.childNodes.length, 0);
  });

  it("charts that a tile destroys itself leave the board's registry, and destroy() destroys each remaining chart once", async () => {
    const destroyed = { kept: 0, dropped: 0 };
    const extra = [{ id: "charts", title: "Charts", sizes: ["2x2"], draw(ctx) {
      const dropped = ctx.chart({ destroy() { destroyed.dropped += 1; } });
      ctx.chart({ destroy() { destroyed.kept += 1; } });
      dropped.destroy();
    } }];
    const { env, board } = setup({ load: async () => result(), tiles: 0, extra });
    await board.read();
    await env.drain();
    board.destroy();
    assert.deepEqual(destroyed, { kept: 1, dropped: 1 });
  });

  it("host callbacks that throw never break the board, and each failure is logged", async () => {
    const { env, board, host, warnings } = setup({ load: async () => result(), onState: () => { throw new Error("toolbar"); }, saveState: () => { throw new Error("storage"); } });
    await board.read();
    board.setRange(30);
    await env.drain();
    assert.ok(host.querySelector(".count-value"));
    assert.ok(warnings.some(item => item.event === "notify.stats-host"));
    board.destroy();
  });

  it("the board asks for the kit's stats layer, which brings the dashboard's rules into its document", () => {
    const { env, board } = setup({ load: async () => result() });
    const layers = env.doc.head.children.filter(node => node.getAttribute?.("data-orbit-kit"));
    const sheet = layers.find(node => node.getAttribute("data-orbit-kit") === "stats");
    assert.ok(sheet, layers.map(node => node.getAttribute("data-orbit-kit")).join(", "));
    assert.ok(sheet.textContent.includes(".orbit-notify-stats"));
    board.destroy();
  });

  it("tiles say their state for tests and tools: pending until drawn, then ready, empty or error", async () => {
    const extra = [
      { id: "empty", title: "Empty", sizes: ["2x2"], draw(ctx) { ctx.tile.setEmpty("No data"); } },
      { id: "broken", title: "Broken", sizes: ["2x2"], draw() { throw new Error("draw"); } },
    ];
    const job = deferred();
    const { env, board, host } = setup({ load: () => job.promise, tiles: 1, extra });
    void board.read();
    await env.settle();
    job.resolve(result());
    await env.drain();
    const states = Object.fromEntries(tilesIn(host).map(tile => [tile.dataset.widget, tile.dataset.state]));
    assert.deepEqual(states, { tile0: "ready", empty: "empty", broken: "error" });
    assert.equal(host.dataset.loadPhase || host.firstChild.dataset.loadPhase, "ready");
    board.destroy();
  });
});
