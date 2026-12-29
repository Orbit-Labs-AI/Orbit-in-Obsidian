import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { createSandbox } from "./load.cjs";
import { ROUTERS, answeredOperations, declaredFields, delegatedTo } from "./helpers/bridge-reference.mjs";
import { checkDocs, markdown, pairOf, read, repoPath, rowSites, tables } from "./helpers/docs.mjs";

const reference = "docs/archive/legacy-dev23/agent-orbit-collab/agent-bridge-reference.md";

function routerRows() {
  const routers = new Map(ROUTERS.map(router => [router.id, { router, fields: declaredFields(router) }]));
  return [...answeredOperations().values()].map(({ plugin, operation }) => {
    const { router, fields } = routers.get(plugin);
    const delegate = delegatedTo(router, operation);
    assert.ok(delegate || fields.has(operation), `${plugin}: no parameter declaration for ${operation}`);
    return `${operation}: ${delegate || fields.get(operation).join(", ") || "none"}`;
  });
}

const delegates = new Set(ROUTERS.flatMap(router => Object.values(router.delegated)));
const unquote = value => value.replace(/^`([^`]+)`$/, "$1");
function parameters(cell) {
  if (/^(?:none|无|无参数)$/i.test(cell)) return "none";
  for (const delegate of delegates) if (!cell.includes("`") && cell.includes(delegate)) return delegate;
  return cell.split(/\s*[,，、]\s*/).map(unquote).join(", ");
}

function requestSites(file, text, operations, codes) {
  const documented = [], errors = [];
  for (const { header, rows } of tables(markdown(text))) {
    if (/^(?:Operation|操作|请求)/.test(header[0])) {
      for (const { line, cells } of rows) documented.push({ line, key: `${unquote(cells[0])}: ${parameters(cells[1] ?? "?")}` });
    }
    if (/^(?:Code|代码|错误码|错误代码|状态码)/.test(header[0])) {
      for (const { line, cells } of rows) errors.push({ line, key: unquote(cells[0]) });
    }
  }
  return [...rowSites(file, "request", operations, documented), ...rowSites(file, "code", codes, errors)];
}

describe("the bridge reference in both languages", () => {
  it("finds a planted stale parameter, duplicate request and wrong refusal code", () => {
    const sample = [
      "| Operation | Parameters | Answer |", "| --- | --- | --- |",
      "| `demo.get` | `old` | An answer with `id` |",
      "| `demo.set` | none | Done |", "| `demo.set` | none | Done |", "",
      "| Code | Meaning |", "| --- | --- |", "| `OLD` | Not there |",
    ].join("\n");
    assert.deepEqual(requestSites("demo.md", sample, ["demo.get: id", "demo.set: none"], ["NOT_FOUND"]).map(site => site.key), [
      "unexpected request: demo.get: old", "unexpected request: demo.set: none", "missing request: demo.get: id",
      "unexpected code: OLD", "missing code: NOT_FOUND",
    ]);
  });

  it("each request has its router's parameters and the codes are those exported by request-errors", t => {
    const operations = routerRows();
    const codes = Object.keys(createSandbox({}).source("orbit-core/runtime/request-errors.js").REQUEST_CODES);
    assert.ok(operations.length && codes.length && existsSync(repoPath(reference)));
    t.diagnostic(`${operations.length} operations and ${codes.length} refusal codes`);
    const files = [reference, pairOf(reference)].filter(file => existsSync(repoPath(file)));
    checkDocs(t, "requests", files.flatMap(file => requestSites(file, read(file), operations, codes)));
  });
});
