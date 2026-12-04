"use strict";

const SCHEMA = 1;
const ACTIONS = Object.freeze(["registry.update", "operation.resume", "operation.revert", "collect"]);
const KEYS = Object.freeze(["schema", "id", "at", "device", "actor", "action", "target", "cause", "summary", "undo", "changes"]);
const MAX_CHANGES = 200;
const MAX_LINE = 262144;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const DEVICE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const CONTROL = /[\x00-\x1f\x7f]/;
const FILE = /^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\.actions\.jsonl$/;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const short = (value, max) => typeof value === "string" && value.length <= max && !CONTROL.test(value);

function validAction(value) {
  if (!plain(value) || Object.keys(value).sort().join(",") !== [...KEYS].sort().join(",")) throw new Error("unexpected keys in an action");
  if (value.schema !== SCHEMA) throw new Error("unknown schema");
  if (!short(value.id, 64) || !value.id) throw new Error("invalid ID");
  if (typeof value.at !== "string" || !ISO.test(value.at) || !Number.isFinite(Date.parse(value.at))) throw new Error("invalid time");
  if (typeof value.device !== "string" || value.device.length > 64 || !DEVICE.test(value.device)) throw new Error("invalid device");
  if (typeof value.actor !== "string" || !LOGIN.test(value.actor)) throw new Error("invalid actor");
  if (!ACTIONS.includes(value.action)) throw new Error("unknown action");
  for (const key of ["target", "cause"]) if (!short(value[key], 1100)) throw new Error("invalid " + key);
  for (const key of ["summary", "undo"]) if (!short(value[key], 600)) throw new Error("invalid " + key);
  if (!Array.isArray(value.changes) || value.changes.length > MAX_CHANGES || value.changes.some(change => !plain(change))) throw new Error("invalid changes");
  return value;
}

function createAction({ id, at, device, actor, action, target = "", cause = "", summary = "", undo = "", changes = [] }) {
  const list = Array.isArray(changes) ? changes.slice(0, MAX_CHANGES).map(change => JSON.parse(JSON.stringify(change))) : [];
  return validAction({ schema: SCHEMA, id, at, device, actor, action, target: String(target).slice(0, 1100), cause: String(cause).slice(0, 1100),
    summary: String(summary).replace(/[\x00-\x1f\x7f]+/g, " ").slice(0, 600), undo: String(undo).replace(/[\x00-\x1f\x7f]+/g, " ").slice(0, 600), changes: list });
}

function actionLine(action) {
  const text = JSON.stringify(Object.fromEntries(KEYS.map(key => [key, action[key]])));
  if (text.length > MAX_LINE) return JSON.stringify(Object.fromEntries(KEYS.map(key => [key, key === "changes" ? [{ truncated: action.changes.length }] : action[key]]))) + "\n";
  return text + "\n";
}

function parseActions(text) {
  const actions = [], problems = [];
  const lines = typeof text === "string" ? text.split("\n") : [];
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    try { actions.push(validAction(JSON.parse(line))); } catch (error) { problems.push({ line: index + 1, reason: String(error?.message || error) }); }
  });
  return { actions, problems };
}

function actionFile(folder, device, at) {
  if (typeof device !== "string" || !DEVICE.test(device)) throw new Error("invalid device");
  if (typeof at !== "string" || !ISO.test(at)) throw new Error("invalid time");
  return folder + "/" + at.slice(0, 7) + "/" + device + ".actions.jsonl";
}

function deviceOfFile(name) {
  const match = FILE.exec(String(name));
  return match ? match[1] : "";
}

module.exports = { SCHEMA, ACTIONS, KEYS, validAction, createAction, actionLine, parseActions, actionFile, deviceOfFile };
