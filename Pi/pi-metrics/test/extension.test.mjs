import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { hostImports, hostSkip } from "./host.mjs";
import { ENTRY_TYPE, RUN_ENTRY_TYPE, TRACE_ENTRY_TYPE, SAMPLE_CHUNK_SIZE, sessionTotals } from "../metrics.ts";
import { AGENT_EVENT, DELEGATION_ENTRY } from "../agents.ts";
import { observation, subagentDetails } from "./agent-fixture.mjs";
import { translatorEntry, translatorReceipt } from "./translator-fixture.mjs";

const usage = { input: 120, output: 40, cacheRead: 80, cacheWrite: 5, totalTokens: 245,
  cost: { input: .001, output: .002, cacheRead: .001, cacheWrite: .001, total: .005 } };
const message = (stopReason = "stop") => ({ role: "assistant", content: [], provider: "fixture", model: "model",
  api: "openai-completions", usage: structuredClone(usage), stopReason, timestamp: 1 });

async function harness(t, options = {}) {
  const hooks = hostImports(); t.after(() => hooks.deregister());
  const { default: extension } = await import("../index.ts");
  const { visibleWidth } = await import("@earendil-works/pi-tui");
  let now = 0, nextId = 0, branch, footer;
  let failSaving = false;
  const entries = [], notifications = [], editors = [], intervals = new Set(), listeners = new Set(), commands = new Map(), shortcuts = new Map(), handlers = new Map();
  const statuses = options.statuses ?? new Map([["translator", "Translator on\nready"]]);
  let renders = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setInterval", (callback) => {
    const timer = { callback, unref() {} }; intervals.add(timer); return timer;
  });
  t.mock.method(globalThis, "clearInterval", timer => { intervals.delete(timer); });
  const bus = new Map();
  const pi = {
    events: { on(name, fn) { bus.set(name, fn); return () => bus.delete(name); } },
    on(name, fn) { assert.ok(!handlers.has(name)); handlers.set(name, fn); },
    registerFlag() {}, getFlag() { return options.noFooter ?? false; },
    registerCommand(name, command) { commands.set(name, command); },
    registerShortcut(key, shortcut) { shortcuts.set(key, shortcut); },
    appendEntry(customType, data) {
      if (typeof failSaving === "function" ? failSaving(customType) : failSaving) throw new Error("synthetic storage failure");
      entries.push({ type: "custom", customType, data, id: `custom-${++nextId}` });
    },
  };
  const theme = {
    fg(color, text) { return `\x1b[${color === "error" ? 31 : color === "warning" ? 33 : 36}m${text}\x1b[0m`; },
    bold(text) { return `\x1b[1m${text}\x1b[22m`; },
  };
  const ctx = {
    mode: options.mode ?? "tui", hasUI: !["json", "print"].includes(options.mode), cwd: "/tmp/工作 space", signal: options.signal,
    model: options.model ?? { provider: "fixture", id: "model", contextWindow: 1000 }, thinkingLevel: "high",
    ...(options.models ? { modelRegistry: { getAll: () => options.models } } : {}),
    getContextUsage: () => options.unknownContext ? { tokens: null, percent: null, contextWindow: 1000 } : { tokens: 500, percent: 50, contextWindow: 1000 },
    sessionManager: {
      getSessionId: () => "synthetic-session", getLeafId: () => (branch ?? entries).at(-1)?.id ?? null,
      getEntries: () => entries, getBranch: () => branch ?? entries,
      getSessionName: () => "session\nname\x1b]2;hostile title\x07",
    },
    ui: {
      theme,
      notify(text, level) { notifications.push({ text, level }); },
      async editor(title, text) { editors.push({ title, text }); return "discard this synthetic edit"; },
      setFooter(factory) {
        footer?.dispose?.();
        footer = factory?.({ mode: options.tuiMode ?? "fullscreen", requestRender() { renders++; } }, theme, {
          onBranchChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
          getGitBranch: () => "feature/test", getExtensionStatuses: () => statuses,
        });
      },
    },
  };
  extension(pi);
  assert.equal(intervals.size, 0, "extension factory must not start timers");
  assert.equal(footer, undefined);
  const emit = async (name, data = {}) => {
    const result = await handlers.get(name)?.({ type: name, ...data }, ctx);
    assert.equal(result, undefined, `observer ${name} must not transform the host event`);
  };
  const tick = time => { now = time; for (const timer of intervals) timer.callback(); };
  t.after(async () => { failSaving = false; await emit("session_shutdown"); footer?.dispose?.(); });
  const records = () => entries.filter(e => e.customType === ENTRY_TYPE);
  return { ctx, entries, notifications, editors, statuses, intervals, listeners, visibleWidth, handlers, emit, tick,
    agent(data) { bus.get(AGENT_EVENT)?.(data); }, get busListeners() { return bus.size; },
    shortcut(key = "alt+m") { return shortcuts.get(key).handler(ctx); },
    get records() { return records(); }, get lastRecord() { return records().at(-1)?.data; },
    get footer() { return footer; }, get renders() { return renders; },
    get view() { return stripVTControlCharacters(footer.render(180).join("\n")); },
    branch(value) { branch = value; }, failSaving(value) { failSaving = value; },
    command(args = "") { return commands.get("metrics").handler(args, ctx); },
    async response(id = "a", stopReason = "stop") {
      const start = now;
      await emit("agent_start");
      await emit("context_with_system", { messages: [{ role: "user", content: "not copied" }] });
      tick(start + 700);
      await emit("message_start", { message: message() });
      await emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "abcd" } });
      tick(start + 1000);
      await emit("message_update", { assistantMessageEvent: { type: "toolcall_delta", delta: '{"x":1}' } });
      tick(start + 1400);
      const final = typeof stopReason === "object" && stopReason !== null ? stopReason : message(stopReason);
      const reason = final.stopReason;
      await emit("message_end", { message: final });
      entries.push({ type: "message", id, message: final });
      tick(start + 30000); // Tools run after message_end.
      await emit("turn_end", { message: final, messageEntryId: id });
      if (reason !== "toolUse") {
        await emit("agent_end");
        await emit("agent_settled", { aborted: reason === "aborted" });
      }
      return records().at(-1).data;
    },
  };
}

test("HTTP error attempts are branch-local, numeric only and never counted as requests", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  for (const status of [429, 429, 503, 200]) {
    await h.emit("after_provider_response", { status, headers: { "x-private": "never-persist" } });
  }
  const errors = h.entries.filter(e => e.data?.kind === "provider_http_error");
  assert.deepEqual(errors.map(e => e.data), [429, 429, 503].map(status => ({ schemaVersion: 2, kind: "provider_http_error", status })));
  await h.command();
  assert.match(h.notifications.at(-1).text, /0 recorded requests[\s\S]*429 × 2, 503 × 1/);
  h.branch([]); await h.command();
  assert.doesNotMatch(h.notifications.at(-1).text, /provider HTTP errors/);
});

test("adapter tracks each assistant request once; raw hooks and tools cannot contaminate latency", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  assert.ok(h.footer);
  assert.equal(h.listeners.size, 1);
  assert.equal(h.handlers.has("provider_stream_event"), false, "warming streams are deliberately not used");
  assert.equal(h.handlers.has("before_provider_request"), false);
  const a = await h.response();
  assert.equal(a.ttftMs, 700);
  assert.equal(a.responseMs, 1400);
  assert.equal(a.streamMs, 700);
  assert.equal(a.messageEntryId, "a");
  assert.equal(a.outputTps, 40 / .7);
  assert.equal(a.sessionTotals.input, 120);
  assert.equal(a.context.tokens, 500);
  assert.ok(a.sampleCount > 0);
  assert.equal(a.sampleChunks, 1);
  assert.ok(a.samplesComplete);
  const samples = h.entries.filter(e => e.customType === TRACE_ENTRY_TYPE && e.data.kind === "samples").flatMap(e => e.data.samples);
  assert.equal(samples.length, a.sampleCount);
  assert.equal(h.intervals.size, 0);
  assert.ok(!JSON.stringify(a).includes("not copied"));
  await h.emit("turn_end", { message: message(), messageEntryId: "a" });
  assert.equal(h.entries.filter(e => e.customType === ENTRY_TYPE).length, 1);
  await h.response("b");
  assert.equal(h.entries.filter(e => e.customType === ENTRY_TYPE).length, 2);
  assert.equal(h.lastRecord.sessionTotals.output, 80);
});

test("later message_end transformations supply authoritative final usage at turn_end", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  await h.emit("context_with_system");
  h.tick(500); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "abcd" } });
  h.tick(800); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "efgh" } });
  h.tick(1000); await h.emit("message_end", { message: message() });
  const authoritative = message(); authoritative.usage.output = 80;
  h.entries.push({ type: "message", id: "changed", message: authoritative });
  await h.emit("turn_end", { message: authoritative, messageEntryId: "changed" });
  assert.equal(h.lastRecord.usage.output, 80);
  assert.equal(h.lastRecord.outputTps, 160);
});

test("authoritative invalidation discards provisional EFF TPS without overwriting the retained valid estimate", { skip: hostSkip }, async t => {
  for (const prior of [false, true]) for (const invalid of ["zero-output", "error"]) {
    await t.test(`${prior ? "with" : "without"} previous estimate: ${invalid}`, async t => {
      const h = await harness(t);
      await h.emit("session_start");
      if (prior) await h.response("earlier");
      h.tick(40000); await h.emit("agent_start"); await h.emit("context_with_system");
      h.tick(50000); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "abcd" } });
      h.tick(50500); await h.emit("message_end", { message: message() });
      assert.match(h.view, /EFF TPS 80.0 tok\/s · so far/);
      const final = message(invalid === "error" ? "error" : "stop");
      if (invalid === "zero-output") final.usage.output = 0;
      h.entries.push({ type: "message", id: "invalidated", message: final });
      await h.emit("turn_end", { message: final, messageEntryId: "invalidated" });
      await h.emit("agent_settled", { aborted: false });
      assert.equal(h.lastRecord.outputTps, null);
      assert.equal(h.lastRecord.run.effectiveTps, null);
      const expected = prior ? /EFF TPS 57.1 tok\/s · last/ : /EFF TPS —/;
      assert.match(h.view, expected);
      assert.doesNotMatch(h.view, /80.0 tok\/s/);
      await h.emit("session_start");
      assert.match(h.view, expected, "live and restored display agree after authoritative invalidation");
      await h.command();
      assert.match(h.notifications.at(-1).text, prior ? /coverage 1\/2 requests/ : /coverage 0\/1 requests/);
    });
  }
});

test("theme-aware footer preserves status text, sanitizes controls and fits narrow/Unicode widths", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  await h.response();
  for (const width of [1, 2, 8, 20, 40, 60, 80, 100, 180]) {
    const lines = h.footer.render(width);
    assert.ok(lines.length > 0);
    assert.ok(lines.every(line => h.visibleWidth(line) <= width), `overflow at ${width}`);
    assert.ok(lines.every(line => !line.includes("\n") && !line.includes("\x1b]")));
  }
  const view = h.footer.render(180).join("\n");
  for (const label of ["◷", "TTFT", "↯", "TPS", "↗", "IN", "↙", "OUT", "◫", "CTX", "◈", "CACHE", "◇", "COST", "Translator on ready"]) {
    assert.ok(view.includes(label), label);
  }
  h.lastRecord.responseModel = "resolved-model";
  assert.ok(h.footer.render(180).join("\n").includes("last: fixture/resolved-model"));
  delete h.lastRecord.responseModel;
  h.ctx.model = { provider: "other", id: "new" };
  await h.emit("model_select");
  assert.ok(h.footer.render(180).join("\n").includes("last: fixture/model"));
  h.ctx.getContextUsage = () => ({ tokens: 950, percent: 95, contextWindow: 1000 });
  await h.emit("session_compact");
  assert.ok(h.footer.render(180).some(line => line.includes("\x1b[31m◫")));
  h.ctx.ui.theme = { fg(_color, text) { return `<${text}>`; }, bold(text) { return text; } };
  assert.ok(h.footer.render(180).some(line => line.includes("<TTFT>")), "uses current theme, not cached ANSI");
});

test("OBS TPS hides while unavailable or zero, returns when output resumes, and resets between requests", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  await h.emit("agent_start");
  await h.emit("context_with_system");
  h.tick(500);
  assert.ok(h.footer.render(180).join("\n").includes("… 500ms"));
  assert.doesNotMatch(h.view, /OBS TPS/);
  await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "abcd" } });
  assert.doesNotMatch(h.view, /OBS TPS/, "one delta does not provide a live estimate");
  h.tick(900);
  await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "efgh" } });
  assert.ok(h.footer.render(180).join("\n").includes("≈2.2 tok/s"));
  h.tick(4000);
  assert.doesNotMatch(h.view, /OBS TPS|≈0.0 tok\/s/);
  assert.equal(h.intervals.size, 1, "hiding the display must not stop observation sampling");
  await h.emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "abcdefgh" } });
  h.tick(4250);
  assert.match(h.view, /OBS TPS ≈1.0 tok\/s/);
  await h.emit("message_end", { message: message("aborted") });
  assert.equal(h.intervals.size, 0);
  assert.match(h.view, /aborted/);
  assert.doesNotMatch(h.view, /OBS TPS/);
  const samples = h.entries.filter(e => e.customType === TRACE_ENTRY_TYPE && e.data.kind === "samples").flatMap(e => e.data.samples);
  assert.ok(samples.some(sample => sample.tps === 0), "zero samples are still recorded");
  await h.emit("context_with_system");
  assert.doesNotMatch(h.view, /OBS TPS/, "a new request must not inherit the previous live rate");
});

test("resume/tree/new-session state is branch-correct and historical native usage still counts", { skip: hostSkip }, async t => {
  const h = await harness(t, { unknownContext: true });
  await h.emit("session_start");
  assert.ok(h.footer.render(180).join("\n").includes("?% · ?/1k"));
  await h.response("a");
  const branchA = [...h.entries];
  await h.response("b");
  h.branch(branchA);
  await h.emit("session_tree");
  await h.command();
  assert.ok(h.notifications.at(-1).text.includes("1 recorded requests"));
  assert.ok(h.footer.render(180).join("\n").includes("240"), "tokens still cover the whole session");
  h.branch([h.entries.find(e => e.type === "message")]); // The assistant alone excludes later metric entries.
  await h.emit("session_tree");
  await h.command();
  assert.ok(h.notifications.at(-1).text.includes("0 recorded requests"));
  h.branch([]);
  await h.emit("session_start", { reason: "new" });
  await h.command();
  assert.ok(h.notifications.at(-1).text.includes("0 recorded requests"));
  assert.ok(!h.footer.render(180).join("\n").includes("700ms"));
});

test("print/JSON/RPC paths record without a custom terminal component", { skip: hostSkip }, async t => {
  for (const mode of ["print", "json", "rpc"]) await t.test(mode, async t => {
    const h = await harness(t, { mode });
    await h.emit("session_start");
    assert.equal(h.footer, undefined);
    await h.response();
    assert.equal(h.records.at(-1).customType, ENTRY_TYPE);
    assert.equal(h.entries.at(-1).customType, RUN_ENTRY_TYPE);
    await h.command();
    assert.equal(h.notifications.length, mode === "rpc" ? 1 : 0);
  });
});

test("footer opt-out, command toggles, replacement disposal, and shutdown clean up resources", { skip: hostSkip }, async t => {
  const h = await harness(t, { noFooter: true });
  await h.emit("session_start");
  assert.equal(h.footer, undefined);
  await h.command("footer on");
  assert.ok(h.footer);
  await h.command("footer off");
  assert.equal(h.footer, undefined);
  assert.equal(h.listeners.size, 0);
  await h.emit("context_with_system");
  assert.equal(h.intervals.size, 1);
  await h.command("footer on");
  // Another extension replaces our component; disabling ours must not clear theirs.
  h.ctx.ui.setFooter(() => ({ render: () => ["other footer"] }));
  await h.command("footer on");
  assert.ok(h.footer.render(180).join("\n").includes("TTFT"), "explicit on reclaims a displaced footer");
  h.ctx.ui.setFooter(() => ({ render: () => ["other footer"] }));
  await h.command("footer off");
  assert.deepEqual(h.footer.render(80), ["other footer"]);
  await h.emit("session_shutdown");
  await h.emit("session_shutdown");
  assert.equal(h.intervals.size, 0);
  assert.equal(h.listeners.size, 0);
});

test("collapse button, commands and shortcut share state without changing recording or taking editor focus", { skip: hostSkip }, async t => {
  const h = await harness(t, { statuses: new Map([["lsp", "LSP: idle"]]) });
  await h.emit("session_start");
  const click = (type, x = 178, other = {}) => h.footer.handleMouse({ type, button: "left", x, y: 0, width: 180, height: 3,
    screenX: x, screenY: 30, ctrl: false, alt: false, shift: false, ...other });
  assert.equal(h.footer.render(180).length, 3);
  const before = JSON.stringify(h.entries);
  const press = click("press");
  assert.deepEqual(press, { handled: true, render: false });
  assert.equal(h.footer.render(180).length, 3, "press must not toggle before click");
  const result = click("click");
  assert.equal(result.handled, true);
  assert.ok(!result.focus, "footer must not steal input/IME focus from the editor");
  assert.equal(h.footer.render(180).length, 1);
  for (const [type, x, other] of [["click", 0, {}], ["click", 178, { button: "right" }], ["click", 178, { ctrl: true }],
    ["click", 178, { y: 1 }], ["click", 178, { width: 100 }], ["wheel", 178, {}]]) {
    assert.equal(click(type, x, other), undefined);
    assert.equal(h.footer.render(180).length, 1);
  }
  await h.command("footer collapse"); assert.equal(h.footer.render(180).length, 1, "collapse is idempotent");
  await h.shortcut(); assert.equal(h.footer.render(180).length, 3);
  await h.command("footer toggle"); assert.equal(h.footer.render(180).length, 1);
  await h.command("footer expand"); assert.equal(h.footer.render(180).length, 3);
  await h.command("footer expand"); assert.equal(h.footer.render(180).length, 3);
  assert.equal(JSON.stringify(h.entries), before, "layout changes must not write session/model data");
  await h.command("footer collapse");
  await h.response();
  assert.equal(h.records.length, 1, "recording continues with a collapsed footer");
  await h.command("details");
  assert.match(h.editors.at(-1).text, /LSP: idle \(hidden when idle\)/);
  assert.match(h.editors.at(-1).text, /CACHE/);
  assert.match(h.editors.at(-1).text, /EFF TPS 57.1 tok\/s/);
  assert.ok(!JSON.stringify(h.entries).includes("discard this synthetic edit"));
  h.statuses.set("lsp", "LSP: restart failed");
  assert.match(h.view, /LSP: restart failed/);
  await h.emit("session_start"); assert.equal(h.footer.render(180).length, 3, "new runtime resets to expanded");
});

test("collapse shortcut respects footer ownership, disposal, opt-out and regular-mode keyboard fallback", { skip: hostSkip }, async t => {
  const h = await harness(t, { noFooter: true, tuiMode: "regular" });
  await h.emit("session_start");
  await h.shortcut(); assert.equal(h.footer, undefined);
  await h.command("footer collapse"); assert.equal(h.footer, undefined);
  await h.command("footer on");
  const old = h.footer;
  old.render(180);
  assert.equal(old.handleMouse({ type: "click", button: "left", x: 178, y: 0, width: 180 }), undefined);
  await h.shortcut(); assert.equal(h.footer.render(180).length, 1, "regular terminals use the shortcut or command");
  await h.command("footer off");
  await h.command("footer on"); assert.equal(h.footer.render(180).length, 1, "off/on preserves layout within the runtime");
  h.ctx.ui.setFooter(() => ({ render: () => ["Other footer"] }));
  await h.shortcut(); await h.command("footer expand");
  assert.deepEqual(h.footer.render(180), ["Other footer"]);
  assert.equal(old.handleMouse({ type: "click", button: "left", x: 178, y: 0, width: 180 }), undefined);
  await h.command("details"); assert.match(h.editors.at(-1).text, /statuses are unavailable/);
  assert.equal(h.listeners.size, 0);
});

test("active abort signal stops sampling even without lifecycle shutdown events", { skip: hostSkip }, async t => {
  const controller = new AbortController();
  const h = await harness(t, { signal: controller.signal });
  await h.emit("session_start");
  await h.emit("context_with_system");
  h.tick(600); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "abcd" } });
  assert.equal(h.intervals.size, 1);
  controller.abort();
  assert.equal(h.intervals.size, 0);
  await h.emit("message_end", { message: message("aborted") });
  await h.emit("context_with_system");
  assert.equal(h.intervals.size, 0, "an already-aborted request must not start a timer");
});

test("setup failure without a context event is recorded with unknown timing", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  const error = message("error");
  await h.emit("message_end", { message: error });
  h.entries.push({ type: "message", id: "failed", message: error });
  await h.emit("turn_end", { message: error, messageEntryId: "failed" });
  assert.equal(h.lastRecord.ttftMs, null);
  assert.equal(h.lastRecord.timingBasis, "unavailable");
});

test("activity TTFT is fixed through tools and continuation loops while request latency stays separate", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  const a = await h.response("a", "toolUse");
  h.tick(40000); await h.emit("agent_end"); await h.emit("agent_start");
  await h.emit("context_with_system");
  assert.match(h.footer.render(180).join("\n"), /TTFT.*700ms obs/);
  assert.match(h.view, /EFF TPS 57.1 tok\/s · last/);
  h.tick(45000); await h.emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "more thinking" } });
  h.tick(47000); const final = message(); await h.emit("message_end", { message: final });
  h.entries.push({ type: "message", id: "b", message: final });
  await h.emit("turn_end", { message: final, messageEntryId: "b" });
  await h.emit("agent_end"); await h.emit("agent_settled", { aborted: false });
  const b = h.lastRecord, activity = h.entries.at(-1).data;
  assert.equal(a.runId, b.runId); assert.equal(b.requestIndex, 2);
  assert.equal(b.ttftMs, 5000); assert.equal(activity.ttftMs, 700);
  assert.equal(activity.effectiveTps, 80 / 2.7);
  assert.equal(activity.coveredStreamMs, 2700);
  assert.equal(activity.measuredRequestMs, 8400); assert.equal(activity.elapsedMs, 47000);
  assert.equal(activity.loops, 2); assert.equal(activity.state, "settled");
  assert.match(h.footer.render(180).join("\n"), /TTFT.*700ms obs/);
});

test("long TTFT is excluded from the completed footer and summary but OBS remains a live rolling estimate", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.emit("agent_start"); await h.emit("context_with_system");
  h.tick(20000); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "abcd" } });
  h.tick(20500); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "efgh" } });
  assert.match(h.footer.render(180).join("\n"), /OBS TPS.*≈1.0 tok\/s/);
  assert.match(h.footer.render(180).join("\n"), /EFF TPS.*pending/);
  h.tick(23000);
  assert.doesNotMatch(h.view, /OBS TPS/);
  h.tick(25000); const final = message(); await h.emit("message_end", { message: final });
  h.entries.push({ type: "message", id: "slow-start", message: final });
  await h.emit("turn_end", { message: final, messageEntryId: "slow-start" });
  await h.emit("agent_settled", { aborted: false });
  assert.equal(h.lastRecord.outputTps, 8); // 40 output tokens / 5 seconds, not / 25 seconds.
  assert.match(h.footer.render(180).join("\n"), /EFF TPS.*8.0 tok\/s/);
  assert.doesNotMatch(h.footer.render(180).join("\n"), /OBS TPS/);
  await h.command();
  assert.match(h.notifications.at(-1).text, /Effective TPS 8.0 tok\/s/);
  assert.match(h.notifications.at(-1).text, /TTFT and tool time are excluded/);
  await h.emit("session_start");
  assert.match(h.footer.render(180).join("\n"), /EFF TPS.*8.0 tok\/s/);
});

test("EFF TPS holds each estimate through tools, continuations and content until the next estimate", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  await h.emit("context_with_system");
  assert.match(h.view, /EFF TPS — · pending/, "no number is invented before the first estimate");
  // Start afresh so this preliminary pending request is not part of the measured activity.
  await h.emit("session_start");
  await h.response("first", "toolUse");
  assert.match(h.view, /EFF TPS 57.1 tok\/s · so far/);
  await h.emit("tool_execution_start", { toolCallId: "tool", toolName: "read" });
  h.tick(35000);
  await h.emit("tool_execution_end", { toolCallId: "tool", isError: false });
  assert.match(h.view, /EFF TPS 57.1 tok\/s · so far/);
  await h.emit("agent_end"); await h.emit("agent_start");
  await h.emit("context_with_system");
  assert.match(h.view, /EFF TPS 57.1 tok\/s · last/);
  for (const [index, type] of ["thinking_delta", "text_delta", "toolcall_delta"].entries()) {
    h.tick(40000 + index * 500);
    await h.emit("message_update", { assistantMessageEvent: { type, delta: "abcd" } });
    assert.match(h.view, /EFF TPS 57.1 tok\/s · last/);
    assert.doesNotMatch(h.view, /EFF TPS —/);
  }
  h.tick(42000);
  const final = message();
  await h.emit("message_end", { message: final });
  assert.match(h.view, /EFF TPS 29.6 tok\/s · so far/, "the next completed aggregate replaces the held rate");
  final.usage.output = 200;
  h.entries.push({ type: "message", id: "second", message: final });
  await h.emit("turn_end", { message: final, messageEntryId: "second" });
  assert.match(h.view, /EFF TPS 88.9 tok\/s · so far/, "authoritative usage replaces the provisional estimate");
  await h.emit("agent_settled", { aborted: false });
  assert.match(h.view, /EFF TPS 88.9 tok\/s/);
  assert.doesNotMatch(h.view, /last|so far|pending/);
  await h.emit("agent_start");
  assert.match(h.view, /EFF TPS 88.9 tok\/s · last/, "a new activity keeps the previous estimate too");
  await h.emit("context_with_system");
  h.tick(45000); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "next" } });
  assert.match(h.view, /EFF TPS 88.9 tok\/s · last/);
  h.tick(46000); await h.emit("message_end", { message: message() });
  assert.match(h.view, /EFF TPS 40.0 tok\/s · so far/);
});

test("held EFF TPS survives unavailable estimates and footer toggles, restores only its branch, and never changes coverage", { skip: hostSkip }, async t => {
  const h = await harness(t, { noFooter: true });
  await h.emit("session_start");
  await h.response("first", "toolUse");
  const branchA = [...h.entries];
  await h.response("failed", "error");
  const before = JSON.stringify(h.entries);
  assert.equal(h.lastRecord.run.effectiveTps, null);
  assert.equal(h.lastRecord.run.eligibleRequests, 1);
  assert.equal(h.lastRecord.run.requestCount, 2);
  await h.command("footer on");
  assert.match(h.view, /EFF TPS 57.1 tok\/s · last/, "retention is independent of rendering or footer ownership");
  assert.match(h.view, /error/);
  await h.command("footer off"); await h.command("footer on");
  assert.match(h.view, /EFF TPS 57.1 tok\/s · last/);
  await h.emit("session_start"); await h.command("footer on");
  assert.match(h.view, /EFF TPS 57.1 tok\/s · last/, "restore the eligible prefix, not the failed activity's final rate");
  assert.equal(JSON.stringify(h.entries), before, "display retention never rewrites measurements");
  await h.command();
  assert.match(h.notifications.at(-1).text, /coverage 1\/2 requests/);
  h.branch(branchA); await h.emit("session_tree");
  assert.match(h.view, /EFF TPS 57.1 tok\/s · last/);
  h.branch([h.entries.find(e => e.type === "message")]); await h.emit("session_tree");
  assert.match(h.view, /EFF TPS —/);
  assert.doesNotMatch(h.view, /57.1 tok\/s/);
  h.branch([]); await h.emit("session_start"); await h.command("footer on");
  assert.match(h.view, /EFF TPS —/);
  assert.doesNotMatch(h.view, /57.1 tok\/s|last|OBS TPS/);
});

test("all numeric samples are persisted in ordered chunks and a response checkpoint exists before tools finish", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.emit("agent_start"); await h.emit("context_with_system");
  for (let i = 1; i <= 1500; i++) {
    h.tick(i * 250);
    if (i > 80) await h.emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "abcd" } });
  }
  const final = message("toolUse"); await h.emit("message_end", { message: final });
  assert.equal(h.records.length, 0, "assistant ID is not yet durable");
  const checkpoint = h.entries.find(e => e.customType === TRACE_ENTRY_TYPE && e.data.kind === "response_checkpoint").data.record;
  assert.equal(checkpoint.messageEntryId, ""); assert.equal(checkpoint.responseMs, 375000);
  const chunks = h.entries.filter(e => e.customType === TRACE_ENTRY_TYPE && e.data.kind === "samples").map(e => e.data);
  const samples = chunks.flatMap(c => c.samples);
  assert.equal(samples.length, 1501); assert.equal(checkpoint.sampleCount, 1501);
  assert.ok(chunks.every((c, i) => c.chunkIndex === i && c.firstSampleIndex === i * SAMPLE_CHUNK_SIZE));
  assert.ok(samples.every((s, i) => s.elapsedMs === i * 250));
  assert.ok(samples.slice(0, 81).every(s => s.tps === null));
  h.tick(900000); h.entries.push({ type: "message", id: "long", message: final });
  await h.emit("turn_end", { message: final, messageEntryId: "long" });
  assert.equal(h.lastRecord.sampleChunks, chunks.length); assert.ok(h.lastRecord.samplesComplete);
  assert.equal(h.lastRecord.responseMs, 375000, "slow tools do not inflate request time");
  assert.equal(h.lastRecord.samples.length, 0, "no duplication of samples already in trace entries");
});

test("sample storage failure is visible, does not crash a timer, and marks incomplete capture", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.emit("agent_start"); await h.emit("context_with_system");
  h.failSaving(true);
  for (let i = 1; i <= SAMPLE_CHUNK_SIZE; i++) h.tick(i * 250);
  assert.equal(h.intervals.size, 0); assert.equal(h.notifications.length, 1);
  h.failSaving(false);
  const final = message(); await h.emit("message_end", { message: final });
  h.entries.push({ type: "message", id: "partial", message: final });
  await h.emit("turn_end", { message: final, messageEntryId: "partial" });
  assert.equal(h.lastRecord.samplesComplete, false); assert.equal(h.lastRecord.run.recordingComplete, false);
  assert.match(h.footer.render(180).join("\n"), /could not be saved/);
});

test("superseded requests keep their partial timing/samples and make activity coverage incomplete", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.emit("agent_start"); await h.emit("context_with_system");
  h.tick(500); await h.emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "thinking" } });
  h.tick(1000); await h.emit("context_with_system");
  const partial = h.entries.find(e => e.customType === TRACE_ENTRY_TYPE && e.data.kind === "request_interrupted").data;
  assert.equal(partial.reason, "superseded-context"); assert.equal(partial.measurement.ttftMs, 500);
  assert.equal(partial.measurement.responseMs, 1000);
  h.tick(2000); const final = message(); await h.emit("message_end", { message: final });
  h.entries.push({ type: "message", id: "next", message: final });
  await h.emit("turn_end", { message: final, messageEntryId: "next" });
  await h.emit("agent_settled", { aborted: false });
  const activity = h.entries.at(-1).data;
  assert.equal(activity.pendingRequests, 1); assert.equal(activity.effectiveTps, null);
  assert.equal(activity.recordingComplete, false); assert.equal(activity.ttftMs, 500);
});

test("early timing checkpoint restores as incomplete history rather than a live clock", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.emit("agent_start"); await h.emit("context_with_system");
  h.tick(500); await h.emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "not stored" } });
  const checkpoint = h.entries.find(e => e.customType === TRACE_ENTRY_TYPE && e.data.kind === "first_observation").data;
  assert.equal(checkpoint.measurement.ttftMs, 500); assert.equal(checkpoint.run.ttftMs, 500);
  assert.ok(!JSON.stringify(checkpoint).includes("not stored"));
  await h.emit("session_start"); h.tick(90000);
  assert.equal(h.intervals.size, 0);
  assert.match(h.footer.render(180).join("\n"), /TTFT.*500ms obs.*incomplete/);
});

test("shutdown during tools restores incomplete timing without a provisional final EFF TPS", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.emit("agent_start"); await h.emit("context_with_system");
  h.tick(500); await h.emit("message_update", { assistantMessageEvent: { type: "toolcall_delta", delta: '{"path":"fixture"}' } });
  h.tick(1000); const final = message("toolUse"); await h.emit("message_end", { message: final });
  h.entries.push({ type: "message", id: "unfinished", message: final });
  await h.emit("tool_execution_start", { toolCallId: "pending-tool", toolName: "read" });
  assert.match(h.footer.render(180).join("\n"), /EFF TPS.*80.0 tok\/s.*so far/);
  h.tick(2000); await h.emit("session_shutdown");
  const interrupted = h.entries.at(-1).data;
  assert.equal(interrupted.state, "interrupted"); assert.equal(interrupted.recordingComplete, false);
  assert.equal(interrupted.effectiveTps, null);
  assert.equal(h.records.length, 0, "no authoritative turn_end record was captured");
  const before = JSON.stringify(h.entries);
  await h.emit("session_start");
  const restored = h.footer.render(180).join("\n");
  assert.match(restored, /TTFT.*500ms obs.*incomplete/);
  assert.match(restored, /EFF TPS.*—/);
  assert.doesNotMatch(restored, /80.0 tok\/s|OBS TPS|so far|pending/);
  assert.equal(JSON.stringify(h.entries), before);
  await h.command(); assert.match(h.notifications.at(-1).text, /Effective TPS —/);
});

test("setup failure after an earlier request does not inherit its sample counters", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.response("first");
  await h.emit("agent_start"); const final = message("error");
  await h.emit("message_end", { message: final }); h.entries.push({ type: "message", id: "error", message: final });
  await h.emit("turn_end", { message: final, messageEntryId: "error" });
  assert.equal(h.lastRecord.sampleCount, 0); assert.equal(h.lastRecord.sampleChunks, 0);
  assert.equal(h.lastRecord.samplesComplete, true); assert.equal(h.lastRecord.responseMs, null);
});

test("recording failure is visible instead of pretending the measurement was saved", { skip: hostSkip }, async t => {
  const h = await harness(t);
  await h.emit("session_start");
  h.failSaving(true);
  await assert.rejects(h.response(), /could not save/);
  assert.ok(h.notifications.at(-1).text.includes("could not save"));
  assert.ok(h.footer.render(180).join("\n").includes("could not be saved"));
  assert.equal(h.entries.filter(e => e.customType === ENTRY_TYPE).length, 0);
});

test("agent bus and tool-details ingestion deduplicate without changing parent measurements or native usage", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.response("anchor");
  const parent = JSON.stringify(h.lastRecord), totals = sessionTotals(h.entries);
  const d = observation();
  h.agent(d);
  await h.emit("tool_execution_update", { toolCallId: d.toolCallId, partialResult: { details: { piMetrics: [d] } } });
  await h.emit("tool_execution_end", { toolCallId: d.toolCallId, result: { details: { piMetrics: [d] } } });
  assert.equal(h.entries.filter(e => e.customType === AGENT_EVENT).length, 1);
  assert.equal(JSON.stringify(h.lastRecord), parent); assert.deepEqual(sessionTotals(h.entries), totals);
  assert.match(h.view, /AGENT fixture\/worker-1.*TTFT 20.00s.*TPS 40.0/);
  await h.command("details"); assert.match(h.editors.at(-1).text, /fixture\/worker-1:.*coverage 1\/1/);
  const branch = [...h.entries];
  await h.emit("session_start"); h.agent(d);
  assert.equal(h.busListeners, 1); assert.equal(h.entries.filter(e => e.customType === AGENT_EVENT).length, 1);
  h.branch(branch.filter(e => e.customType !== AGENT_EVENT)); await h.emit("session_tree");
  h.agent(d); assert.doesNotMatch(h.view, /AGENT fixture\/worker-1/);
  h.branch(branch); await h.emit("session_tree"); assert.match(h.view, /AGENT fixture\/worker-1/);
  h.agent({ ...d, sessionId: "wrong", requestId: "new" });
  h.agent({ ...d, requestId: "new", content: "PRIVATE" });
  await h.emit("tool_execution_update", { toolCallId: "wrong", partialResult: { details: { piMetrics: [d] } } });
  assert.match(h.view, /3 agent events rejected/);
  assert.doesNotMatch(JSON.stringify(h.entries), /PRIVATE/);
  await h.emit("session_shutdown"); assert.equal(h.busListeners, 0);
});

test("subagent final details store usage only and stay branch-local; updates and native usage cannot double count", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.response("anchor");
  const details = subagentDetails("parallel"); details.results.push({ ...details.results[0], agent: "worker-2" });
  const result = { role: "toolResult", toolCallId: "call-1", toolName: "subagent", content: [], details, usage };
  await h.emit("tool_execution_update", { toolCallId: "call-1", toolName: "subagent", partialResult: result });
  assert.equal(h.entries.filter(e => e.customType === DELEGATION_ENTRY).length, 0, "partial aggregate usage is not additive");
  h.entries.push({ type: "message", id: "child-result", message: result });
  const final = { message: message(), messageEntryId: "anchor", toolResults: [result], toolResultEntryIds: ["child-result"] };
  await h.emit("turn_end", final); await h.emit("turn_end", final);
  const records = h.entries.filter(e => e.customType === DELEGATION_ENTRY);
  assert.equal(records.length, 1); assert.equal(records[0].data.results.length, 2);
  assert.equal(sessionTotals(h.entries).output, 80, "only native parent and tool usage contribute");
  assert.doesNotMatch(JSON.stringify(records), /PRIVATE|ttftMs|responseMs/);
  await h.command("details"); assert.match(h.editors.at(-1).text, /breakdown only · usage only, no observed TTFT\/TPS/);
  assert.match(h.editors.at(-1).text, /Native totals already include child usage reported through top-level tool usage/);
  assert.doesNotMatch(h.editors.at(-1).text, /not added to session totals|excluded from (?:native|session) totals/);
  assert.match(h.editors.at(-1).text, /call-1\[2\].*worker-2.*OUT 200/);
  await h.emit("session_start"); await h.emit("turn_end", final);
  assert.equal(h.entries.filter(e => e.customType === DELEGATION_ENTRY).length, 1);
  h.branch([]); await h.emit("session_tree"); await h.command("details");
  assert.doesNotMatch(h.editors.at(-1).text, /worker-2/);
});

test("agent ingestion works without a footer, reports save failure and retries without losing the record", { skip: hostSkip }, async t => {
  const h = await harness(t, { mode: "json" }); await h.emit("session_start"); await h.response("anchor");
  h.failSaving(true); h.agent(observation());
  assert.equal(h.entries.filter(e => e.customType === AGENT_EVENT).length, 0);
  h.failSaving(false); h.agent(observation());
  assert.equal(h.entries.filter(e => e.customType === AGENT_EVENT).length, 1);
  assert.equal(h.footer, undefined);
});

test("failure to save subagent details does not prevent finalizing the parent's own request", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.emit("agent_start"); await h.emit("context_with_system");
  h.tick(100); await h.emit("message_update", { assistantMessageEvent: { type: "text_delta", delta: "fixture" } });
  h.tick(1100); const final = message("toolUse"); await h.emit("message_end", { message: final });
  h.entries.push({ type: "message", id: "parent-final", message: final });
  const result = { role: "toolResult", toolCallId: "child", toolName: "subagent", content: [], details: subagentDetails() };
  h.entries.push({ type: "message", id: "child-final", message: result });
  const event = { message: final, messageEntryId: "parent-final", toolResults: [result], toolResultEntryIds: ["child-final"] };
  h.failSaving(type => type === DELEGATION_ENTRY);
  await h.emit("turn_end", event);
  assert.equal(h.records.length, 1); assert.equal(h.lastRecord.outputTps, 40); assert.equal(h.lastRecord.ttftMs, 100);
  assert.equal(h.entries.filter(e => e.customType === DELEGATION_ENTRY).length, 0);
  h.failSaving(false); await h.emit("turn_end", event);
  assert.equal(h.records.length, 1); assert.equal(h.entries.filter(e => e.customType === DELEGATION_ENTRY).length, 1);
});

test("Translator receipts stay separate in commands/details across append, branch navigation and reload without changing performance", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.response("anchor");
  const parent = JSON.stringify(h.lastRecord), footer = h.view, branch = [...h.entries];
  await h.command(); assert.match(h.notifications.at(-1).text, /Translator reported usage[\s\S]*Unavailable — no valid receipts/);
  const receipt = translatorEntry(translatorReceipt());
  h.entries.push({ ...receipt, id: "receipt-1" }, { ...receipt, id: "duplicate" },
    { ...translatorEntry(translatorReceipt({ requestId: "unknown", direction: "subagent", usage: null, status: "error" })), id: "receipt-2" },
    { type: "custom", customType: "translator-outcome", data: { usage }, id: "legacy" });
  const check = text => {
    assert.match(text, /Native usage · whole session \(all branches\)/);
    assert.match(text, /Workbench child usage is already included/);
    assert.match(text, /Translator reported usage · whole session \(all branches\) · separate from native totals/);
    assert.match(text, /Recorded attempts: 2 · reported 1 · unreported 1/);
    assert.match(text, /Reported subtotal only: IN 100 · OUT 40 · CACHE R 10 W 5 · COST \$0.004/);
    assert.match(text, /subagent · error .*Usage unreported — not free/);
    assert.match(text, /1 duplicate/);
    assert.match(text, /child translation may not reach the parent/);
  };
  await h.command(); check(h.notifications.at(-1).text);
  await h.command("details"); check(h.editors.at(-1).text);
  assert.equal(h.view, footer, "native footer is unchanged by Translator receipts");
  assert.equal(JSON.stringify(h.lastRecord), parent, "latencies, rate, coverage and recorded parent usage remain unchanged");
  const before = JSON.stringify(h.entries);
  h.branch(branch); await h.emit("session_tree"); await h.command(); check(h.notifications.at(-1).text);
  await h.emit("session_start"); await h.command("details"); check(h.editors.at(-1).text);
  assert.equal(JSON.stringify(h.entries), before, "display/restore only reads receipts, including abandoned branches");
  assert.deepEqual(sessionTotals(h.entries), { input: 120, output: 40, cacheRead: 80, cacheWrite: 5, cost: .005 });
  h.ctx.mode = "rpc"; await h.command("details"); check(h.notifications.at(-1).text);
});

test("Translator unavailable/unreported/malformed/zero states stay honest without a footer", { skip: hostSkip }, async t => {
  const h = await harness(t, { noFooter: true }); await h.emit("session_start");
  await h.command("details");
  assert.match(h.editors.at(-1).text, /Reporting starts after a receipt-capable Translator upgrade/);
  h.entries.push(translatorEntry(translatorReceipt({ usage: null })), translatorEntry(translatorReceipt({ requestId: "bad", usage: {} })),
    translatorEntry(translatorReceipt({ requestId: "injection", provider: "PRIVATE\x1b[2J" })));
  await h.command();
  let section = h.notifications.at(-1).text.split("Translator reported usage")[1].split("Other agents")[0];
  assert.match(section, /reported 0 · unreported 1/); assert.match(section, /Usage unreported — not free/);
  assert.match(section, /2 malformed/); assert.doesNotMatch(section, /COST \$0|PRIVATE|\x1b/);
  const zero = translatorReceipt({ requestId: "zero" }); zero.usage.cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  h.entries.push(translatorEntry(zero)); await h.command("details");
  section = h.editors.at(-1).text.split("Translator reported usage")[1].split("Other agents")[0];
  assert.match(section, /reported 1 · unreported 1/); assert.match(section, /COST \$0/);
  assert.match(section, /reported zero costs are not proof of free requests/);
  assert.equal(h.footer, undefined); assert.equal(h.records.length, 0);
});

test("native detail totals refresh independently of the active branch and exclude Translator and detail breakdowns", { skip: hostSkip }, async t => {
  const h = await harness(t); await h.emit("session_start"); await h.response("anchor");
  h.branch([...h.entries]); await h.emit("session_tree");
  await h.command("details"); assert.match(h.editors.at(-1).text, /↙ OUT 40/);
  h.entries.push({ type: "message", id: "native-child", message: { role: "toolResult", toolName: "subagent", usage } },
    translatorEntry(translatorReceipt()));
  await h.command("details");
  assert.match(h.editors.at(-1).text, /↗ IN 240[\s\S]*↙ OUT 80/);
  assert.match(h.editors.at(-1).text, /Native totals update as usage is recorded/);
  assert.doesNotMatch(h.editors.at(-1).text.split("Native usage")[0], /↗ IN|↙ OUT/, "whole-session tokens do not appear as current-activity performance");
  await h.command(); assert.match(h.notifications.at(-1).text, /IN 240 · OUT 80 · CACHE R 160 W 10 · COST \$0.01/);
  assert.equal(h.records.length, 1);
});

test("Antigravity ACP and -p turns compute catalog cost and preserve cache HIT across parked toolUse turns", { skip: hostSkip }, async t => {
  const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const models = [
    { provider: "antigravity", id: "gemini-4-neon", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
    { provider: "google", id: "gemini-4-neon", cost: { input: 3, output: 15, cacheRead: .15, cacheWrite: 0 } },
    { provider: "google", id: "gemini-4-hydrogen", cost: { input: 1.5, output: 7.5, cacheRead: .075, cacheWrite: 0 } },
  ];
  const h = await harness(t, { model: { provider: "antigravity", id: "gemini-4-neon", contextWindow: 1_000_000 }, models });
  await h.emit("session_start");

  // 1. ACP synthetic Gate-B toolUse before PromptResponse.usage arrives: not billed, HIT stays —.
  const synth = { role: "assistant", content: [], provider: "antigravity", api: "agy-bridge", model: "gemini-4-neon", stopReason: "toolUse", timestamp: 1,
    usage: { input: 2896, output: 413, cacheRead: 0, cacheWrite: 0, totalTokens: 65115, cost: { ...zeroCost } } };
  await h.response("a1", synth);
  assert.match(h.view, /COST \$0\.000/);
  assert.match(h.view, /CACHE R 0 · W 0 · HIT —/);
  assert.equal(h.lastRecord.usage.cost.total, 0);

  // 2. ACP real PromptResponse.usage on stop: billed with google/gemini-4-neon rates, HIT 91%.
  const realAcp = { role: "assistant", content: [], provider: "antigravity", api: "agy-bridge", model: "gemini-4-neon", stopReason: "stop", timestamp: 2,
    usage: { input: 10000, output: 2000, cacheRead: 100000, cacheWrite: 0, totalTokens: 112000, cost: { ...zeroCost } } };
  await h.response("a2", realAcp);
  const acpCost = (3 * 10000 + 15 * 2000 + .15 * 100000) / 1_000_000; // $0.075
  assert.ok(Math.abs(h.lastRecord.usage.cost.total - acpCost) < 1e-10);
  assert.match(h.view, /COST \$0\.075/);
  assert.match(h.view, /CACHE R 100k · W 0 · HIT 91%/);

  // 3. Subsequent ACP parked zero-usage toolUse: retains COST $0.075 and HIT 91% (never drops to —).
  const parked = { role: "assistant", content: [], provider: "antigravity", api: "agy-bridge", model: "gemini-4-neon", stopReason: "toolUse", timestamp: 3,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 130000, cost: { ...zeroCost } } };
  await h.response("a3", parked);
  assert.match(h.view, /COST \$0\.075/);
  assert.match(h.view, /CACHE R 100k · W 0 · HIT 91%/);

  // 4. agy -p (stream-json) turn on gemini-4-hydrogen: totalTokens === input + output, cacheRead > 0.
  const streamJson = { role: "assistant", content: [], provider: "antigravity", api: "agy-bridge", model: "gemini-4-hydrogen", stopReason: "stop", timestamp: 4,
    usage: { input: 2000, output: 1000, cacheRead: 8000, cacheWrite: 0, totalTokens: 3000, cost: { ...zeroCost } } };
  await h.response("a4", streamJson);
  const streamCost = (1.5 * 2000 + 7.5 * 1000 + .075 * 8000) / 1_000_000; // $0.0111
  assert.ok(Math.abs(h.lastRecord.usage.cost.total - streamCost) < 1e-10);
  assert.match(h.view, /COST \$0\.086/);
  assert.match(h.view, /CACHE R 108k · W 0 · HIT 80%/);
  await h.command();
  assert.match(h.notifications.at(-1).text, /IN 12000 · OUT 3000 · CACHE R 108000 W 0 · COST \$0\.0861 · HIT 80%/);
});
