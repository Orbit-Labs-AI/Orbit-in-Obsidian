import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { hostImports, hostSkip } from "./host.mjs";

const theme = {
  fg(color, text) { return `\x1b[${{ accent: 36, text: 37, muted: 90, dim: 90, warning: 33, error: 31 }[color] ?? 32}m${text}\x1b[39m`; },
  bold(text) { return `\x1b[1m${text}\x1b[22m`; },
};
const base = () => ({
  cwd: "/tmp/project", branch: "feature/demo", model: "provider/model", thinking: "high",
  context: { tokens: 48000, contextWindow: 200000, percent: 24 },
  totals: { input: 12000, output: 2100, cacheRead: 8200, cacheWrite: 0, cost: .012 },
  statuses: new Map([["lsp", "\x1b[90mLSP: idle\x1b[39m"]]),
});
async function harness(t) {
  const hooks = hostImports(); t.after(() => hooks.deregister());
  return { ...await import("../footer.ts"), ...await import("@earendil-works/pi-tui") };
}
const plain = lines => stripVTControlCharacters(lines.join("\n"));

test("footer keeps symbols, highlights the location, and caps expanded/collapsed height at every width", { skip: hostSkip }, async t => {
  const { layoutFooter, visibleWidth } = await harness(t);
  const state = { ...base(), cwd: "/tmp/很长的目录/👩‍💻/Cafe\u0301/Orbit-Tools", name: "session title" };
  for (const collapsed of [false, true]) for (const width of [0, 1, 2, 3, 4, 8, 12, 20, 40, 60, 80, 100, 140, 180, 240]) {
    const result = layoutFooter({ ...state, collapsed }, theme, width);
    assert.equal(result.lines.length, width === 0 ? 0 : collapsed ? 1 : 3, `${width}/${collapsed}`);
    assert.ok(result.lines.every(line => visibleWidth(line) <= width), `overflow at ${width}/${collapsed}`);
    assert.ok(result.toggle.start >= 0 && result.toggle.end <= width);
    assert.ok(result.lines.every(line => !/[\r\n]/.test(line)));
  }
  const full = layoutFooter(base(), theme, 180);
  for (const symbol of ["◷", "↯", "↗", "↙", "◫", "◈", "◇"]) assert.ok(plain(full.lines).includes(symbol));
  assert.match(full.lines[0], /\x1b\[36m\x1b\[1m\/tmp\/project/);
  assert.match(plain(full.lines), /\[▾ Collapse\]/);
  const small = plain(layoutFooter(state, theme, 24).lines).split("\n")[0];
  assert.match(small, /Orbit-Tools/);
  const compact = layoutFooter({ ...base(), collapsed: true }, theme, 180);
  assert.match(plain(compact.lines), /\[▸ Expand\]/);
  assert.match(plain(compact.lines), /CTX 24%/);
  assert.match(plain(compact.lines), /TTFT —.*TPS —/);
  assert.doesNotMatch(plain(compact.lines), /CACHE|LSP: idle/);
});

test("only exact known idle states are hidden; active/unknown/warning statuses survive collapse and details", { skip: hostSkip }, async t => {
  const { layoutFooter, footerDetails } = await harness(t);
  const state = base();
  state.statuses.set("pi-background-task", "0 bg tasks");
  for (const collapsed of [false, true]) assert.doesNotMatch(plain(layoutFooter({ ...state, collapsed }, theme, 180).lines), /idle|bg tasks/);
  assert.match(footerDetails(state, theme), /LSP: idle \(hidden when idle\)/);
  assert.match(footerDetails(state, theme), /0 bg tasks \(hidden when idle\)/);
  state.statuses.set("lsp", "LSP: restart failed");
  state.statuses.set("unknown", "Indexer idle: warning");
  state.statuses.set("pi-background-task", "2 bg tasks");
  const before = [...state.statuses];
  for (const collapsed of [false, true]) {
    const view = plain(layoutFooter({ ...state, collapsed }, theme, 180).lines);
    assert.match(view, /LSP: restart failed/);
    assert.match(view, /Indexer idle: warning/);
    assert.match(view, /2 bg tasks/);
  }
  assert.deepEqual([...state.statuses], before, "filtering must not mutate other extensions' statuses");
  state.statuses = new Map([["other-key", "LSP: idle"], ["lsp", "LSP: idle (server failed)"]]);
  assert.match(plain(layoutFooter(state, theme, 200).lines), /LSP: idle \(server failed\)/);
  assert.match(footerDetails(state, theme), /LSP: idle/);
  assert.doesNotMatch(footerDetails(state, theme), /hidden when idle/);
});

test("overflow is explicit and recoverable without growing a fourth row; warnings retain priority", { skip: hostSkip }, async t => {
  const { layoutFooter, footerDetails, visibleWidth } = await harness(t);
  const state = { ...base(), recordingError: true, model: "provider/" + "long-model".repeat(30), statuses: new Map() };
  for (let i = 0; i < 20; i++) state.statuses.set(`worker-${i}`, `Worker ${i}: running`);
  for (const width of [40, 60, 100, 180]) {
    const result = layoutFooter(state, theme, width);
    assert.equal(result.lines.length, 3);
    assert.ok(result.lines.every(line => visibleWidth(line) <= width));
    assert.match(plain(result.lines), /… \+\d+/);
  }
  for (const collapsed of [false, true]) {
    assert.match(plain(layoutFooter({ ...state, collapsed }, theme, 180).lines), /Metrics could not be saved/);
  }
  const details = footerDetails(state, theme);
  for (const text of ["CACHE R 8.2k", "Worker 19: running", state.model, "Metrics could not be saved"]) assert.ok(details.includes(text));
});

test("collapsed high-context warnings outlive long model names and ordinary activity statuses", { skip: hostSkip }, async t => {
  const { layoutFooter } = await harness(t);
  for (const width of [60, 80]) for (const percent of [75, 95]) for (const active of [false, true]) {
    const state = { ...base(), collapsed: true, model: "anthropic/claude-sonnet-4-6",
      context: { tokens: percent * 2000, contextWindow: 200000, percent },
      statuses: new Map(active ? [["lsp", "LSP: indexing"]] : []) };
    const result = layoutFooter(state, theme, width);
    assert.equal(result.lines.length, 1);
    assert.match(plain(result.lines), new RegExp(`CTX ${percent}%`));
    assert.ok(result.lines[0].includes(`\x1b[${percent >= 90 ? 31 : 33}m◫ CTX`));
    if (active) assert.match(plain(result.lines), /LSP: indexing/);
  }
});

test("control sequences in path, model, branch, session and statuses never become terminal commands", { skip: hostSkip }, async t => {
  const { layoutFooter, footerDetails } = await harness(t);
  const injection = "\n\x1b]2;private-title\x07\x1b[2Jcontent";
  const state = { ...base(), cwd: "/tmp/" + injection, model: injection, branch: injection, name: injection,
    statuses: new Map([["lsp", "LSP: idle\nwarning"], ["other", injection]]) };
  for (const collapsed of [false, true]) {
    const view = layoutFooter({ ...state, collapsed }, theme, 180).lines;
    assert.ok(view.every(line => !/[\r\n]/.test(line)));
    assert.ok(view.every(line => !line.includes("\x1b]") && !line.includes("\x1b[2J")));
  }
  assert.doesNotMatch(footerDetails(state, theme), /\x1b|hidden when idle/);
});

test("collapsed performance wins over long paths/models while qualifiers, context and active status fit progressively", { skip: hostSkip }, async t => {
  const { layoutFooter, footerDetails, visibleWidth } = await harness(t);
  const state = { ...base(), collapsed: true, cwd: "/tmp/" + "long-path/".repeat(30), model: "provider/" + "model-".repeat(30),
    run: { runId: "r", state: "running", ttftMs: 840, elapsedMs: 30000, effectiveTps: null }, retainedEffectiveTps: 38.4,
    context: { tokens: 190000, contextWindow: 200000, percent: 95 }, statuses: new Map([["worker", "2 tasks active"]]) };
  for (const width of [40, 60, 80, 100, 180]) {
    const result = layoutFooter(state, theme, width), text = plain(result.lines);
    assert.equal(result.lines.length, 1); assert.ok(visibleWidth(result.lines[0]) <= width);
    assert.match(text, /TTFT 840ms.*TPS 38.4 · last/);
    if (width >= 60) assert.match(text, /CTX 95%/);
    if (width >= 80) assert.match(text, /2 tasks active/);
    assert.doesNotMatch(text, /EFF TPS —/);
  }
  const details = footerDetails(state, theme);
  for (const value of [state.cwd, state.model, "2 tasks active", "EFF TPS 38.4 tok/s · last", "CACHE"]) assert.ok(details.includes(value));
  const ordinary = { ...base(), collapsed: true, run: { state: "settled", ttftMs: 700, effectiveTps: 40 } };
  assert.match(plain(layoutFooter(ordinary, theme, 100).lines), /TTFT 700ms.*TPS 40.0.*CTX 24%.*provider\/model/);
});

test("footer retains explicit branch cacheHit across zero-usage parked toolUse records", { skip: hostSkip }, async t => {
  const { layoutFooter } = await harness(t);
  const zeroLatest = { usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 150000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
  const retained = plain(layoutFooter({ ...base(), latest: zeroLatest, cacheHit: 94.6 }, theme, 180).lines);
  assert.match(retained, /CACHE R 8\.2k · W 0 · HIT 95%/);
  const unavailable = plain(layoutFooter({ ...base(), latest: zeroLatest, cacheHit: null }, theme, 180).lines);
  assert.match(unavailable, /CACHE R 8\.2k · W 0 · HIT —/);
});
