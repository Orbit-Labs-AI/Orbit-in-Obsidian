import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, isMemberName, isName, isPunct, javaScriptOf, sourceFiles } from "./helpers/source-walk.mjs";

const LOGGER_DISPOSE_RULE = "Every logger that code creates with createLogger() is disposed on the way out (dispose() of the same member), so its heartbeat and its sink attachment end with the plugin.";
const DIAGNOSTICS_VERSION_RULE = "Code that writes to app.orbitDiagnostics accepts every sink version from the one it was written for (Number(sink.version) >= 1), never one exact version: the sink grows by versions and keeps the older calls.";
const ASSIGNMENTS = new Set(["=", "||=", "??="]);
const EXACT_COMPARISONS = new Set(["===", "!==", "==", "!="]);

export function loggerDisposeSites(model) {
  const { tokens } = model;
  const disposed = new Set();
  tokens.forEach((token, index) => {
    const member = isPunct(tokens[index + 1], ".") || isPunct(tokens[index + 1], "?.");
    if (isName(token) && member && isName(tokens[index + 2], "dispose")) disposed.add(token.value);
  });
  const sites = [];
  tokens.forEach((token, index) => {
    if (!isName(token, "createLogger") || isMemberName(model, index) || !isPunct(tokens[index + 1], "(")) return;
    const assignment = tokens[index - 1];
    const holder = tokens[index - 2];
    if (!(assignment?.type === "punct" && ASSIGNMENTS.has(assignment.value)) || !isName(holder)) return;
    if (!disposed.has(holder.value)) sites.push({ file: model.rel, line: model.lineOf(index), key: `${isMemberName(model, index - 2) ? "this." : ""}${holder.value}` });
  });
  return sites;
}

export function diagnosticsVersionSites(model) {
  const { tokens } = model;
  const sites = [];
  for (const fn of model.functions) {
    const body = tokens.slice(fn.bodyStart, fn.bodyEnd + 1);
    if (!body.some(token => isName(token, "orbitDiagnostics"))) continue;
    for (let index = fn.bodyStart; index <= fn.bodyEnd; index += 1) {
      if (!isName(tokens[index], "version") || !isMemberName(model, index) || model.functionOf(index) !== fn) continue;
      const after = tokens[index + 1];
      const before = tokens[index - 3];
      const exactAfter = after?.type === "punct" && EXACT_COMPARISONS.has(after.value) && tokens[index + 2]?.type === "number";
      const exactBefore = before?.type === "punct" && EXACT_COMPARISONS.has(before.value) && tokens[index - 4]?.type === "number";
      if (exactAfter || exactBefore) sites.push({ file: model.rel, line: model.lineOf(index), key: `version ${exactAfter ? after.value : before.value}` });
    }
  }
  return sites;
}

describe("diagnostics loggers and the sink", () => {
  it("the logger check finds a created logger that is never disposed and passes one that is", () => {
    const leaked = javaScriptOf("orbit-board/src/planted.js", [
      "class Service { start() { this.logger = createLogger(this.app, {}); } stop() { this.timer = null; } }",
      "class Lazy { log() { return (this.log2 ||= createLogger(this.app, {})); } }",
    ].join("\n"));
    assert.deepEqual(loggerDisposeSites(leaked).map(site => `${site.line} ${site.key}`), ["1 this.logger", "2 this.log2"]);
    const disposed = javaScriptOf("orbit-board/src/planted.js", [
      "class Plugin { onload() { this.logger = createLogger(this.app, {}); } onunload() { void this.logger?.dispose().catch(() => {}); } }",
      "class Host { start() { this.log = createLogger(this.app, {}); } stop() { const log = this.log; log.dispose(); } }",
      "const label = \"createLogger(\";",
    ].join("\n"));
    assert.deepEqual(loggerDisposeSites(disposed), []);
  });

  it("the version check finds an exact sink version and passes a lower bound and other API versions", () => {
    const planted = javaScriptOf("tweet-card/src/planted.js", [
      "function diagnose(plugin) {",
      "  const sink = plugin?.app?.orbitDiagnostics;",
      "  if (!sink || sink.version !== 1) return;",
      "  if (2 === sink.version) return;",
      "}",
      "function tolerant(plugin) {",
      "  const sink = plugin?.app?.orbitDiagnostics;",
      "  if (!sink || !(Number(sink.version) >= 1)) return;",
      "}",
      "function api(app) { const api = app.plugins.plugins.x?.api; return api?.version === 1 ? api : null; }",
    ].join("\n"));
    assert.deepEqual(diagnosticsVersionSites(planted).map(site => `${site.line} ${site.key}`), ["3 version !==", "4 version ==="]);
  });

  it("every Markdown post-processor isolates failures so later processors and embeds still run", () => {
    const unguarded = [];
    for (const rel of sourceFiles()) {
      const { tokens, partner, lineOf } = javaScriptOf(rel);
      tokens.forEach((token, index) => {
        if (!isName(token, "registerMarkdownPostProcessor") || !isPunct(tokens[index + 1], "(")) return;
        const end = partner[index + 1], start = partner[end - 1];
        if (!isPunct(tokens[end - 1], ")") || !isName(tokens[start - 1], "guardedPostProcessor")) unguarded.push(`${rel}:${lineOf(index)}`);
      });
    }
    assert.deepEqual(unguarded, []);
  });

  it(LOGGER_DISPOSE_RULE, t => {
    const result = checkSites(t, { check: "logger-dispose", rule: LOGGER_DISPOSE_RULE, sites: sourceFiles().flatMap(rel => loggerDisposeSites(javaScriptOf(rel))) });
    assert.ok(result.ok, result.message);
  });

  it(DIAGNOSTICS_VERSION_RULE, t => {
    const result = checkSites(t, { check: "diagnostics-version", rule: DIAGNOSTICS_VERSION_RULE, sites: sourceFiles().flatMap(rel => diagnosticsVersionSites(javaScriptOf(rel))) });
    assert.ok(result.ok, result.message);
  });
});
