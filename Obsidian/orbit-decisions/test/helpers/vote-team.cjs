"use strict";

const path = require("node:path");
const { dialogHost, identity, memoryStore, decisionValues } = require("./dialogs-host.cjs");

const CORE = path.resolve(__dirname, "../../../orbit-core/collab");
const { decisionState, heldBallotsOf } = require(path.join(CORE, "decisions-tally.js"));
const { newId } = require(path.join(CORE, "../runtime/ids.js"));

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

function voteTeam(t, { start = "2026-12-01T08:00:00.000Z", format = 1, tieBreaker = "", admins = [], members = ["alice", "bob", "carol", "dave"] } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(start) });
  const devices = [], settings = { format, tieBreaker, admins, members };
  const pass = ms => t.mock.timers.setTime(Date.now() + ms);

  function copyFiles(from, to) {
    for (const [file, text] of from.store.files) if (!to.store.files.has(file)) to.store.files.set(file, text);
  }

  async function sync(...group) {
    const list = group.length ? group : devices;
    for (const from of list) for (const to of list) if (from !== to) copyFiles(from, to);
    for (const one of list) await one.journal.refresh();
  }

  async function device(login) {
    const own = identity(memoryStore(), { actor: login, ...settings });
    const one = Object.assign(own, {
      login,
      get: id => own.journal.get("decision", id),
      heads: id => own.journal.get("decision", id)?.heads,
      state: (id, now = Date.now()) => decisionState(own.journal.get("decision", id), own.journal.list("ballot"), {
        team: own.api.team(), now, heldBallots: key => heldBallotsOf(own.journal.held(), key),
      }),
      vote: (id, choices, extra = {}) => own.api.mutate("ballot", `${id}--${login}`, { decisionId: id, choices, otherText: "", withdrawn: false, ...extra }),
      async decide(values = {}, id = newId()) { await own.api.mutate("decision", id, decisionValues({ allowOther: false, ...values })); return id; },
      async screen() {
        const host = await dialogHost({ device: own });
        return { host, plugin: host.plugin, app: host.app, request: message => host.plugin.request(message) };
      },
    });
    copyFiles(devices[0] || one, one);
    await one.journal.refresh();
    devices.push(one);
    return one;
  }

  return { device, sync, pass, copyFiles, devices };
}

const GONE = "Notes/Gone.md";
function deletePageOf(screen, ...ids) {
  screen.host.api.documentLifecycle = { version: 1, status: file => ({ state: file === GONE ? "deleted" : "unknown", path: file, at: Date.now(), by: "bob", commit: "c1" }), history: () => [], deletedPaths: () => [GONE] };
  screen.app.plugins.plugins["orbit-decisions"] = { api: { version: 1, documentBound: key => (ids.includes(key) ? { path: GONE, at: Date.now(), by: "bob", commit: "c1" } : null) } };
}

async function holdWrites(screen) {
  let release;
  screen.plugin.enqueue(() => new Promise(done => { release = done; }));
  await screen.host.settle();
  return release;
}

async function refusalOf(run) {
  try { await run(); } catch (error) { return error.detail || error.code || error.message; }
  return "accepted";
}

module.exports = { voteTeam, refusalOf, deletePageOf, holdWrites, MINUTE, HOUR, DAY };
