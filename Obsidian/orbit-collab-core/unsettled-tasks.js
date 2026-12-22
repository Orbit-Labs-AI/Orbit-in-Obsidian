"use strict";

const ARRIVED_WAIT_MS = 120000, BLOCKED_WAIT_MS = 300000, RETRY_MS = 5000, TRIES_MAX = 8;
const CLASH = "clash", EVERY_NOTE = "";
const done = status => status === "done";
const agrees = ({ source, values }) => done(source.checkStatus) === done(values.status);
const inPlace = ({ source, values }) => !source.personal || source.section === values.status;
const stateOf = ({ source, values }) => ({ checkbox: source.checkbox, status: values.status });

function wantedStatus(record, base) {
  const { source, values } = record;
  if (!base || (agrees(record) && inPlace(record))) return "";
  const box = source.checkbox !== base.checkbox, status = values.status !== base.status;
  if (agrees(record)) return status ? values.status : "";
  if (box && status) return CLASH;
  return box ? source.checkStatus : status ? values.status : "";
}

function settledState(record, before, known) {
  const { source, values } = record;
  const seen = known || (before && (!before.source.personal || agrees(before)) ? stateOf(before) : null);
  if (seen && wantedStatus(record, seen) !== CLASH) return seen;
  return source.personal && inPlace(record) ? { checkbox: done(values.status) ? "x" : " ", status: values.status } : seen;
}

class UnsettledTasks {
  constructor({ now = () => Date.now() } = {}) { Object.assign(this, { now, tasks: new Map(), arrivals: new Map(), pull: null }); }

  pullBegins(paths) {
    if (this.pull) this.pull.over = true;
    this.pull = { over: false };
    for (const p of paths || [EVERY_NOTE]) this.arrivals.set(p, this.pull);
  }
  pullEnds(paths, { failed = false } = {}) {
    const pull = this.pull || { over: false };
    this.pull = null;
    if (failed) { for (const [p, mark] of this.arrivals) if (mark === pull) this.arrivals.delete(p); return; }
    pull.over = true;
    for (const p of paths || []) this.arrivals.set(p, pull);
  }
  arrived(p) { return this.arrivals.has(p) || this.arrivals.has(EVERY_NOTE); }
  landed() { return [...this.arrivals].filter(([, pull]) => pull.over); }
  indexed(landed) { for (const [p, pull] of landed) if (this.arrivals.get(p) === pull) this.arrivals.delete(p); }

  read(record, before, { madeHere }) {
    const known = this.tasks.get(record.id), base = settledState(record, before, known?.base), wanted = wantedStatus(record, base);
    if (!wanted) { this.tasks.delete(record.id); return true; }
    const seen = `${record.source.checkbox}\0${record.values.status}`;
    const task = known && (known.seen === seen || !madeHere) ? known : { madeHere, due: this.now() + (madeHere ? 0 : ARRIVED_WAIT_MS), tries: 0 };
    this.tasks.set(record.id, Object.assign(task, { base, seen }));
    return wanted !== CLASH || !task.madeHere;
  }
  keep(ids) { for (const id of this.tasks.keys()) if (!ids.has(id)) this.tasks.delete(id); }
  open(records) {
    return [...this.tasks].flatMap(([id, task]) => {
      const record = records.get(id), status = record ? wantedStatus(record, task.base) : "";
      return status && status !== CLASH ? [{ record, status, task }] : [];
    });
  }
  waits(task) {
    const now = this.now();
    if (!task.madeHere && !task.tries && now - task.due > ARRIVED_WAIT_MS) task.due = now + ARRIVED_WAIT_MS;
    return Math.max(0, task.due - now);
  }
  tried(task) { task.due = ++task.tries < TRIES_MAX ? this.now() + RETRY_MS * 2 ** (task.tries - 1) : Infinity; }
}

module.exports = { UnsettledTasks, BLOCKED_WAIT_MS };
