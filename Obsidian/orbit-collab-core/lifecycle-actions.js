"use strict";

const { _ } = require("./lifecycle-ops");

const SCHEMA = 1, MAX_C = 200, MAX_L = 262144;
const ACTIONS = Object.freeze(["registry.update", "operation.resume", "operation.revert", "collect"]);
const KEYS = Object.freeze(["schema", "id", "at", "device", "actor", "action", "target", "cause", "summary", "undo", "changes"]);
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, FILE = /^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)\.actions\.jsonl$/;

function validAction(v) {
  _.keys(v, KEYS);
  _.chk(v.schema === SCHEMA && _.st(v.id, 64) && v.id && _.ISO.test(_.T(v.at)) && Number.isFinite(Date.parse(v.at))
    && _.st(v.device, 64) && _.DEV.test(v.device) && LOGIN.test(_.T(v.actor)) && ACTIONS.includes(v.action)
    && _.st(v.target, 1100) && _.st(v.cause, 1100) && _.st(v.summary, 600) && _.st(v.undo, 600)
    && Array.isArray(v.changes) && v.changes.length <= MAX_C && v.changes.every(_.O));
  return v;
}

const createAction = ({ id, at, device, actor, action, target = "", cause = "", summary = "", undo = "", changes = [] }) => {
  const c = s => String(s).replace(_.CTLS, " ").slice(0, 600);
  return validAction({
    schema: SCHEMA, id, at, device, actor, action,
    target: String(target).slice(0, 1100), cause: String(cause).slice(0, 1100), summary: c(summary), undo: c(undo),
    changes: _.A(changes).slice(0, MAX_C).map(x => JSON.parse(JSON.stringify(x))),
  });
};

const actionLine = a => {
  const f = fn => JSON.stringify(Object.fromEntries(KEYS.map(k => [k, fn(k)]))) + "\n", l = f(k => a[k]);
  return l.length > MAX_L ? f(k => (k === "changes" ? [{ truncated: a.changes.length }] : a[k])) : l;
};

const parseActions = s => {
  const actions = [], problems = [];
  (typeof s === "string" ? s.split("\n") : []).forEach((l, i) => {
    if (!l.trim()) return;
    try { actions.push(validAction(JSON.parse(l))); } catch (e) { problems.push({ line: i + 1, reason: _.err(e) }); }
  });
  return { actions, problems };
};

const actionFile = (d, dev, at) => {
  _.chk(_.DEV.test(_.T(dev)) && _.ISO.test(_.T(at)));
  return `${d}/${at.slice(0, 7)}/${dev}.actions.jsonl`;
};
const deviceOfFile = n => FILE.exec(String(n))?.[1] || "";

module.exports = { SCHEMA, ACTIONS, KEYS, validAction, createAction, actionLine, parseActions, actionFile, deviceOfFile };
