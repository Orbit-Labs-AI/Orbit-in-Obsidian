import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { absolutePath, javaScriptOf, rootOf, sourceFiles } from "./source-walk.mjs";
import { REQUEST_TABLE, handledOperations, tableRows } from "./agent-operations.mjs";

const require = createRequire(import.meta.url);

export const REFERENCES = Object.freeze([
  Object.freeze({ file: "../docs/archive/legacy-dev23/agent-orbit-collab/agent-bridge-reference.md", none: "none", comma: ", ", translated: false }),
  Object.freeze({ file: "../docs/archive/legacy-dev23/agent-orbit-collab/agent-bridge-reference.zh-CN.md", none: "无", comma: "、", translated: true }),
]);
export const REGENERATE = "run node Obsidian/orbit-collab-core/test/helpers/bridge-reference.mjs --write after changing the parameters of a request or a code";
const CODE_TABLE = /^\| (?:Code|代码) \|/;

export const ROUTERS = Object.freeze([
  Object.freeze({ id: "orbit-identity", module: "orbit-identity/src/operations.js", name: "OPERATION_FIELDS", delegated: Object.freeze({}) }),
  Object.freeze({ id: "orbit-decisions", module: "orbit-decisions/src/request-fields.js", name: "DECISIONS_REQUEST_FIELDS", delegated: Object.freeze({}) }),
  Object.freeze({ id: "orbit-notify", module: "orbit-notify/src/request-fields.js", name: "NOTIFY_REQUEST_FIELDS", delegated: Object.freeze({}) }),
  Object.freeze({ id: "orbit-sync", module: "orbit-sync/src/request-fields.js", name: "SYNC_REQUEST_FIELDS", delegated: Object.freeze({}) }),
  Object.freeze({ id: "orbit-projects", module: "orbit-projects/src/request-fields.js", name: "PROJECTS_REQUEST_FIELDS", delegated: Object.freeze({}) }),
  Object.freeze({ id: "orbit-tweet-card", module: "tweet-card/src/request-fields.js", name: "CARDS_REQUEST_FIELDS", delegated: Object.freeze({}) }),
]);

const manifestIdOf = rel => JSON.parse(readFileSync(absolutePath(`${rootOf(rel)}/manifest.json`), "utf8")).id;

export function answeredOperations() {
  const answered = new Map();
  for (const rel of sourceFiles()) for (const entry of handledOperations(javaScriptOf(rel))) {
    const plugin = manifestIdOf(rel);
    if (!answered.has(entry.operation)) answered.set(entry.operation, { operation: entry.operation, plugin, file: entry.file, line: entry.line });
  }
  return answered;
}

export function declaredFields(router) {
  const fields = require(absolutePath(router.module))[router.name];
  return new Map(Object.entries(fields).map(([operation, list]) => [operation, list.filter(key => key !== "operation")]));
}

export function declarationProblems(answered, routers = ROUTERS, fieldsOf = declaredFields) {
  const problems = [];
  for (const router of routers) {
    const declared = fieldsOf(router);
    const mine = [...answered.values()].filter(entry => entry.plugin === router.id).map(entry => entry.operation);
    for (const operation of mine) if (!delegatedTo(router, operation) && !declared.has(operation)) problems.push(`${router.id}: ${operation} declares no parameters in ${router.module}`);
    for (const operation of declared.keys()) if (!mine.includes(operation)) problems.push(`${router.id}: ${router.module} declares ${operation}, which no router of ${router.id} answers`);
  }
  return problems;
}

export function delegatedTo(router, operation) {
  const prefix = Object.keys(router.delegated).find(start => operation.startsWith(start));
  return prefix ? router.delegated[prefix] : "";
}

const codesInOrder = () => Object.entries(require(absolutePath("orbit-core/runtime/request-errors.js")).REQUEST_CODES);
const parametersOf = () => new Map(ROUTERS.flatMap(router => [...declaredFields(router)]));
const namesIn = cell => [...cell.matchAll(/`([^`]+)`/g)].map(match => match[1]);

export function referenceProblems(text, { translated }, declared = parametersOf(), codes = codesInOrder()) {
  const problems = [], seen = new Set();
  for (const { line, cells: [name = "", parameters = "", answer = ""] } of tableRows(text, REQUEST_TABLE)) {
    const [operation = name] = namesIn(name), list = declared.get(operation);
    if (seen.has(operation)) problems.push(`line ${line}: ${operation} has a second row`);
    else if (!list) problems.push(`line ${line}: no router declares ${operation}`);
    else if (namesIn(parameters).join() !== list.join()) problems.push(`line ${line}: ${operation} takes ${list.join(", ") || "no parameters"}`);
    if (!answer) problems.push(`line ${line}: ${operation} has no answer`);
    seen.add(operation);
  }
  for (const operation of declared.keys()) if (!seen.has(operation)) problems.push(`${operation} has no row`);
  const rows = tableRows(text, CODE_TABLE).map(({ cells: [code = "", meaning = ""] }) => [namesIn(code).join(), meaning]);
  if (rows.map(([code]) => code).join() !== codes.map(([code]) => code).join()) problems.push(`the codes are ${codes.map(([code]) => code).join(", ")}`);
  else codes.forEach(([code, meaning], index) => { if (translated ? !rows[index][1] : rows[index][1] !== meaning) problems.push(`${code} has another meaning`); });
  return problems;
}

export function rewrite(text, { none, comma, translated }, declared = parametersOf(), codes = codesInOrder()) {
  const lines = text.split("\n");
  for (const { line, cells: [name, , ...answer] } of tableRows(text, REQUEST_TABLE)) {
    const list = declared.get(namesIn(name)[0]);
    if (list) lines[line - 1] = `| ${[name, list.map(item => `\`${item}\``).join(comma) || none, ...answer].join(" | ")} |`;
  }
  const rows = tableRows(text, CODE_TABLE), known = new Map(rows.map(({ cells: [code, meaning] }) => [namesIn(code)[0], meaning]));
  if (rows.length) lines.splice(rows[0].line - 1, rows.length, ...codes.map(([code, meaning]) => `| \`${code}\` | ${translated ? known.get(code) ?? "" : meaning} |`));
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  for (const reference of REFERENCES) {
    const path = absolutePath(reference.file), text = readFileSync(path, "utf8"), next = process.argv.includes("--write") ? rewrite(text, reference) : text;
    if (next !== text) writeFileSync(path, next);
    const problems = referenceProblems(next, reference);
    console.log([`${reference.file}: ${next === text ? "unchanged" : "written"}`, ...problems].join("\n  "));
    if (problems.length) process.exitCode = 1;
  }
}
