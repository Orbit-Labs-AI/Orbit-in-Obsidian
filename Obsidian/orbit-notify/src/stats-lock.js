"use strict";
const STATS_PREEMPTED_CODE = "ORBIT_STATS_PREEMPTED";
const STATS_STOPPED_CODE = "ORBIT_STATS_STOPPED";
const abortReason = signal => (signal?.reason instanceof Error ? signal.reason : Object.assign(new Error("The statistics read was aborted."), { name: "AbortError" }));
const preemptedError = () => Object.assign(new Error("A statistics read the member waits for took the Git reader."), { code: STATS_PREEMPTED_CODE });
const stoppedError = () => Object.assign(new Error("Orbit Notify is unloading."), { code: STATS_STOPPED_CODE });
const isPreempted = error => error?.code === STATS_PREEMPTED_CODE;

function createStatsLock() {
  const lanes = { foreground: [], background: [] };
  let running = null, disposed = false, reserved = 0;
  const preempt = () => {
    if (running?.lane === "background" && !running.controller.signal.aborted) running.controller.abort(preemptedError());
  };
  const settle = entry => {
    entry.detach();
    if (running === entry) running = null;
    drain();
  };
  function drain() {
    if (running || disposed) return;
    const next = lanes.foreground.shift() || (reserved > 0 ? null : lanes.background.shift());
    if (!next) return;
    running = next;
    let result;
    try { result = next.task(next.controller.signal); } catch (error) { result = Promise.reject(error); }
    Promise.resolve(result).then(
      value => { settle(next); next.resolve(value); },
      error => { settle(next); next.reject(next.controller.signal.aborted ? abortReason(next.controller.signal) : error); },
    );
  }
  function run(task, { priority = "foreground", signal = null } = {}) {
    if (typeof task !== "function") return Promise.reject(new TypeError("A locked task needs a function."));
    if (disposed) return Promise.reject(stoppedError());
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const lane = priority === "background" ? "background" : "foreground";
    return new Promise((resolve, reject) => {
      const entry = { task, lane, controller: new AbortController(), resolve, reject, detach: () => {} };
      if (typeof signal?.addEventListener === "function") {
        const onAbort = () => {
          const queue = lanes[lane], at = queue.indexOf(entry);
          if (at >= 0) { queue.splice(at, 1); entry.detach(); reject(abortReason(signal)); }
          else if (running === entry) entry.controller.abort(abortReason(signal));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        entry.detach = () => { entry.detach = () => {}; signal.removeEventListener?.("abort", onAbort); };
      }
      lanes[lane].push(entry);
      if (lane === "foreground") preempt();
      drain();
    });
  }
  function reserve() {
    if (disposed) return () => {};
    reserved++; preempt();
    let released = false;
    return () => { if (!released) { released = true; reserved--; drain(); } };
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const queue of Object.values(lanes)) for (const entry of queue.splice(0)) { entry.detach(); entry.reject(stoppedError()); }
    if (running && !running.controller.signal.aborted) running.controller.abort(stoppedError());
  }
  return { run, reserve, dispose, get running() { return running?.lane || null; }, get waiting() { return lanes.foreground.length + lanes.background.length; } };
}
module.exports = { STATS_PREEMPTED_CODE, STATS_STOPPED_CODE, createStatsLock, abortReason, stoppedError, isPreempted };
