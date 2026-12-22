import assert from "node:assert/strict";

import { createAdapter } from "../../../orbit-testkit/adapter.mjs";
import { createClock } from "../../../orbit-testkit/clock.mjs";
import { openFolderDisk } from "../../../orbit-testkit/disk.mjs";
import { printsAs } from "../../../orbit-testkit/print.mjs";
import { createProgram } from "../../../orbit-testkit/program.mjs";

export const DAY_MS = 86_400_000;
const STORE = "Collaboration/";
const STAGING = `${STORE}log/staging/`;
const CALLS = Object.freeze(["exists", "stat", "list", "read", "write", "mkdir", "rename", "remove"]);
const isShared = path => typeof path === "string" && path.startsWith(STORE) && !path.startsWith(STAGING);
const TEAM = Object.freeze({ schema: 1, tieBreaker: "", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-09-01T00:00:00.000Z" });

export const task = (extra = {}) => ({ title: "Review", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false, ...extra });
export const decision = (extra = {}) => ({ title: "Which?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...extra });
export const comment = (decisionId, extra = {}) => ({ taskId: "", decisionId, parentId: "", text: "A thought", deleted: false, ...extra });
export const ballot = (decisionId, ...choices) => ({ decisionId, choices, otherText: "", withdrawn: false });

export function openStore({ files = {}, folder = "", now, login = "alice", admins = [] } = {}) {
  const clock = createClock(now === undefined ? {} : { now });
  const program = createProgram({ clock, files, disk: folder ? openFolderDisk(folder, { clock }) : undefined });
  const { disk } = program;
  const store = {
    program,
    clock,
    disk,
    gate: disk.gate,
    faults: disk.faults,
    login,
    admins,
    team: TEAM,
    onCall: null,
    async open(options = {}) {
      const layout = program.source("orbit-core/collab/store-layout.js");
      layout.setStoreRoot("Collaboration");
      layout.setLayout(2);
      const { Journal } = program.source("orbit-core/collab/journal.js");
      const adapter = createAdapter(disk, { clock: program.time });
      for (const name of CALLS) {
        const call = adapter[name];
        adapter[name] = (...args) => (store.onCall ? store.onCall({ name, paths: args.filter(arg => typeof arg === "string").slice(0, name === "rename" ? 2 : 1) }, () => call(...args)) : call(...args));
      }
      const journal = new Journal({
        adapter, actor: () => store.login, isAdmin: who => store.admins.includes(who),
        team: () => store.team, checkIgnore: async () => false, ...options,
      });
      await journal.refresh();
      return journal;
    },
    newId: () => program.source("orbit-core/runtime/ids.js").newId(),
    later: days => clock.shiftWallClock(days * DAY_MS),
    files: () => Object.fromEntries(Object.entries(disk.tree()).filter(([path]) => isShared(path))),
    staged: () => disk.paths().filter(path => path.startsWith(STAGING)),
    restart: () => { program.restart(); return store; },
    dispose: () => program.end(),
  };
  return printsAs(store, () => `store of ${store.login} with ${disk.paths().length} files`);
}

export async function settledStore() {
  const store = openStore(), ids = {}, journal = await store.open();
  for (const name of ["voted", "discussed", "deleted"]) {
    ids[name] = store.newId();
    await journal.mutate("decision", ids[name], decision({ title: name }));
  }
  await journal.mutate("ballot", `${ids.voted}--alice`, ballot(ids.voted, "a"));
  ids.comment = store.newId();
  await journal.mutate("comment", ids.comment, comment(ids.discussed));
  for (const name of ["voted", "discussed"]) await journal.mutate("decision", ids[name], { status: "closed", outcome: "a" });
  await journal.purge("decision", ids.deleted, { expectedHeads: journal.get("decision", ids.deleted).heads });
  store.later(10);
  return { ids, files: store.disk.tree(), now: store.clock.now() };
}

export async function furnishedStore() {
  const store = openStore(), ids = {}, journal = await store.open();
  const make = async (name, kind, values) => { ids[name] = store.newId(); await journal.mutate(kind, ids[name], values); };
  const headsOf = name => journal.get("decision", ids[name]).heads;
  for (const name of ["packed", "deletedAndPacked"]) await make(name, "decision", decision({ title: name }));
  await journal.mutate("decision", ids.packed, { status: "closed", outcome: "a" });
  await journal.purge("decision", ids.deletedAndPacked, { expectedHeads: headsOf("deletedAndPacked") });
  store.later(10);
  assert.equal((await journal.compact({ force: true })).topics, 2);
  await make("task", "task", task());
  for (const name of ["open", "archived", "deleted"]) await make(name, "decision", decision({ title: name }));
  await journal.archive("decision", ids.archived, { expectedHeads: headsOf("archived") });
  await journal.purge("decision", ids.deleted, { expectedHeads: headsOf("deleted") });
  const closesAt = new Date(store.clock.now() + DAY_MS).toISOString();
  for (const name of ["tied", "unanswered"]) await make(name, "decision", decision({ title: name, eligible: ["alice", "bob"], closesAt }));
  for (const [login, choice] of [["alice", "a"], ["bob", "b"]]) {
    store.login = login;
    await journal.mutate("ballot", `${ids.tied}--${login}`, ballot(ids.tied, choice));
  }
  store.later(2);
  return { ids, files: store.disk.tree(), now: store.clock.now() };
}

export const receiptOf = (journal, id) => journal.receiptList().find(item => item.entities.some(entity => entity.id === id))?.id;
export const headsIn = (journal, id) => ({ expectedHeads: journal.get("decision", id).heads });
export async function awake(journal, id) {
  await journal.thaw({ keys: [`decision/${id}`] });
  return headsIn(journal, id);
}

export const changesSharedFiles = ({ name, paths }) => ["write", "rename", "remove"].includes(name) && paths.some(isShared);

export async function readable(journal, where = "") {
  assert.deepEqual(journal.errors(), [], `${where} the journal reads its files`);
  assert.deepEqual(journal.held().files, [], `${where} every file of the shared log can be read`);
}
