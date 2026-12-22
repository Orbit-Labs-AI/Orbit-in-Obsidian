import assert from "node:assert/strict";

const version = {
  "publishes a frozen first-version API"(api) {
    assert.equal(api.version, 1);
    assert.ok(Object.isFrozen(api));
  },
};

function comments(events) {
  const service = {
    version: 1,
    start() { events.push("start"); },
    dispose() { events.push("dispose"); },
  };
  for (const method of [
    "sourceFor", "location", "documents", "refresh", "query", "capture", "revision", "add", "edit",
    "resolve", "reattach", "react", "reactions", "open", "canWrite", "archived", "mutate", "sourcesReady",
  ]) service[method] = () => { throw new Error("Unexpected call to " + method); };
  return service;
}

export const identityCases = {
  ...version,
  "never infers an actor or admin while the account is unknown"(api) {
    assert.equal(api.getActor(), null);
    assert.equal(api.isAdmin(), false);
    assert.equal(api.isAdmin("alice"), false);
    assert.equal(api.membersReady(), false);
    assert.deepEqual(api.list("member"), []);
    assert.equal(api.get("member", "alice"), null);
  },
  "refuses an incomplete comments provider without replacing the active one"(api) {
    const events = [];
    const off = api.registerCommentsProvider(() => comments(events));
    const incomplete = comments(events);
    delete incomplete.sourcesReady;
    assert.throws(() => api.registerCommentsProvider(() => incomplete));
    assert.deepEqual(events, ["start"]);
    const next = api.registerCommentsProvider(() => comments(events));
    off();
    assert.deepEqual(events, ["start", "dispose", "start"]);
    next();
    next();
    assert.deepEqual(events, ["start", "dispose", "start", "dispose"]);
  },
};

export const syncCases = {
  ...version,
  "before startup no device claims a conflict, presence or team-managed settings"(api) {
    assert.deepEqual(api.conflicts(), []);
    assert.deepEqual(api.presence("a.md"), []);
    assert.deepEqual(api.teamSettings("orbit-board"), { managed: false, editable: true, maintainers: [], local: [] });
    assert.equal(api.status().conflicts, 0);
  },
  async "a missing engine rejects control requests rather than pretending to sync"(api) {
    for (const method of ["pause", "resume", "syncNow"]) await assert.rejects(api[method]());
    await assert.rejects(api.request({ operation: "invalid" }), { code: "UNKNOWN_OPERATION" });
  },
};

export const notifyCases = {
  ...version,
  "provider replacement unsubscribes once and a stale release cannot remove its successor"(api) {
    const releases = [];
    const add = name => api.provide("projects", { list: () => [], onChange: () => () => releases.push(name) });
    const old = add("old");
    const next = add("new");
    old();
    assert.deepEqual(releases, ["old"]);
    assert.equal(api.withdraw("projects"), true);
    next();
    assert.equal(api.withdraw("projects"), false);
    assert.deepEqual(releases, ["old", "new"]);
  },
  "invalid providers are rejected and no path is held before login"(api) {
    assert.throws(() => api.provide("bad name", { list: () => [] }), TypeError);
    assert.throws(() => api.provide("missing", {}), TypeError);
    assert.deepEqual(api.heldPaths(), []);
  },
};
