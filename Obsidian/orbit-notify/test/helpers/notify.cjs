"use strict";
const assert = require("node:assert/strict");
const { createClock, createObsidian, createIdentityFake } = require("../../../orbit-testkit/index.mjs");

const FIXTURE_NOW_MS = Date.UTC(2026, 10, 20, 9);
const READER = "bob";
const MEMBERS = Object.freeze([{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }, { id: "carol", label: "Carol" }]);

function notifyHost(t, { now = FIXTURE_NOW_MS, ...options } = {}) {
  const clock = createClock({ now });
  const host = createObsidian({ ...options, clock });
  const sandbox = host.sandbox();
  t.after(async () => {
    await host.dispose();
    await clock.settle();
    clock.assertIdle();
    host.disk.faults.assertUsed();
    clock.dispose();
  });
  return { host, app: host.app, clock, sandbox, source: sandbox.source };
}

function identityApi({ actor = READER, records = {}, members = MEMBERS, errors = () => [] } = {}) {
  return {
    ...createIdentityFake({ actor }),
    errors,
    getMembers: () => members,
    get: (kind, id) => records[kind]?.find(item => item.id === id) ?? null,
    list: kind => [...(records[kind] ?? [])],
    workspace: { diagnostics: [], allowedSource: () => true },
  };
}

function captureDelivery(t, { source }, options = {}) {
  const { NotificationDelivery } = source("orbit-collab-core/notifications.js");
  const notices = [], reports = [], opens = [];
  let disk, saves = 0;
  const delivery = new NotificationDelivery({
    save: async state => { saves++; disk = state; },
    notify: message => { notices.push(message); return { ok: true }; },
    report: message => reports.push(message), open: (...args) => opens.push(args),
    ...options,
  });
  t.after(() => {
    delivery.dispose();
    for (const { title, body, tag, onClick } of notices) {
      assert.equal(typeof title, "string");
      assert.equal(typeof body, "string");
      assert.match(tag, /^orbit-/);
      assert.equal(typeof onClick, "function");
    }
  });
  return { delivery, notices, reports, opens, get disk() { return disk; }, get saves() { return saves; } };
}

module.exports = { notifyHost, identityApi, captureDelivery, FIXTURE_NOW_MS, READER, MEMBERS };
