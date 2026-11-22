"use strict";

const REFRESH_GATHER_MS = 150;
const POLL_INTERVAL_MS = 60000;
const POLL_MAX_INTERVAL_MS = 600000;
const MORE_DELAY_MS = 1500;
const COUNT_DELAY_MS = 250;
const COUNT_SOON_MS = 60;
const FOCUS_REFRESH_AFTER_MS = 30000;
const HELD_RECHECK_MS = 15000;
const SNOOZE_SLACK_MS = 1000;
const SNOOZE_TIMER_MAX_MS = 86400000;
const MAINTAINERS_MAX_AGE_MS = 600000;
const BALLOTS_MAX_AGE_MS = 1000;

const defaultTimers = Object.freeze({
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: id => clearTimeout(id),
});

function leadingEdge(fire, { delayMs = REFRESH_GATHER_MS, timers = defaultTimers } = {}) {
  let timer = null, disposed = false;
  const cancel = () => { if (timer !== null) timers.clearTimer(timer); timer = null; };
  return {
    arm() {
      if (timer !== null || disposed) return false;
      timer = timers.setTimer(() => { timer = null; if (!disposed) fire(); }, delayMs);
      timer?.unref?.();
      return true;
    },
    get armed() { return timer !== null; },
    cancel,
    dispose() { cancel(); disposed = true; },
  };
}

function cycleRunner(runCycle) {
  let started = 0, wanted = false, running = null, disposed = false, waiters = [];
  const settle = (number, outcome) => {
    const due = waiters.filter(waiter => waiter.ticket <= number);
    waiters = waiters.filter(waiter => waiter.ticket > number);
    for (const waiter of due) {
      if (outcome.failed) waiter.reject(outcome.error);
      else waiter.resolve(outcome.value);
    }
  };
  const loop = async () => {
    try {
      while (wanted && !disposed) {
        wanted = false;
        const number = ++started;
        let outcome;
        try { outcome = { value: await Promise.resolve().then(() => runCycle(number)) }; }
        catch (error) { outcome = { failed: true, error }; }
        settle(number, outcome);
      }
    } finally {
      running = null;
    }
    if (disposed) settle(Infinity, { failed: true, error: new Error("Orbit Notify is unloading.") });
  };
  const start = () => { if (!running && !disposed) running = loop(); };
  return {
    request() {
      if (disposed) return Promise.reject(new Error("Orbit Notify is unloading."));
      wanted = true;
      const ticket = started + 1;
      const promise = new Promise((resolve, reject) => waiters.push({ ticket, resolve, reject }));
      start();
      return promise;
    },
    again() { wanted = true; start(); },
    get running() { return running; },
    get started() { return started; },
    dispose() { disposed = true; if (!running) settle(Infinity, { failed: true, error: new Error("Orbit Notify is unloading.") }); },
  };
}

module.exports = {
  leadingEdge,
  cycleRunner,
  defaultTimers,
  REFRESH_GATHER_MS,
  POLL_INTERVAL_MS,
  POLL_MAX_INTERVAL_MS,
  MORE_DELAY_MS,
  COUNT_DELAY_MS,
  COUNT_SOON_MS,
  FOCUS_REFRESH_AFTER_MS,
  HELD_RECHECK_MS,
  SNOOZE_SLACK_MS,
  SNOOZE_TIMER_MAX_MS,
  MAINTAINERS_MAX_AGE_MS,
  BALLOTS_MAX_AGE_MS,
};
