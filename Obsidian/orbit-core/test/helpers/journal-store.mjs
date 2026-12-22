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

export function openStore({ files = {}, folder = "", now, login = "alice", admins = [], random = null } = {}) {
  const clock = createClock(now === undefined ? {} : { now });
  const globals = random ? { crypto: { randomUUID: () => random.uuid(1) } } : {};
  const program = createProgram({ clock, files, disk: folder ? openFolderDisk(folder, { clock }) : undefined, globals });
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

const PACKS = `${STORE}log/packs/events/`;
export const PAGES = Object.freeze({ externalDocument: () => ({ values: { owner: "alice", permission: "team" }, conflicts: {} }) });
const anchor = { kind: "document", path: "Notes/plan.md", documentKey: "", documentHash: "0".repeat(64), textHash: "0".repeat(64), from: 0, to: 0, quote: "", prefix: "", suffix: "" };

export async function busyStore() {
  const store = openStore(), ids = {}, journal = await store.open(PAGES);
  const make = async (name, kind, values) => { ids[name] = store.newId(); await journal.mutate(kind, ids[name], values); };
  const headsOf = (kind, name) => ({ expectedHeads: journal.get(kind, ids[name]).heads });
  const close = name => journal.mutate("decision", ids[name], { status: "closed", outcome: "a" });
  const early = ["asleep", "answeredLate", "editedLate", "restoredByAnOlderBuild", "cut"];
  for (const name of early) await make(name, "decision", decision({ title: name }));
  await make("edited", "comment", comment(ids.editedLate));
  for (const name of early) await close(name);
  await journal.purge("decision", ids.restoredByAnOlderBuild, headsOf("decision", "restoredByAnOlderBuild"));
  store.later(10);
  const before = store.disk.tree(), now = store.clock.now();
  assert.equal((await journal.compact({ force: true })).topics, early.length);
  const away = openStore({ files: before, now, login: "bob" }), other = await away.open();
  ids.late = store.newId();
  await other.mutate("comment", ids.late, comment(ids.answeredLate, { text: "Late" }));
  away.login = "alice";
  await other.mutate("comment", ids.edited, { text: "Edited" });
  for (const [path, text] of Object.entries(away.files())) if (!(path in before)) store.disk.outside.write(path, text);
  store.disk.outside.remove(`${STORE}log/purged/${receiptOf(journal, ids.restoredByAnOlderBuild)}.json`);
  const [cut] = Object.entries(before).filter(([path, text]) => path.includes("/log/events/") && text.includes(ids.cut));
  store.disk.outside.write(cut[0], cut[1].slice(0, 60));
  for (const path of [`${PACKS}${store.newId()}.json.tmp`, `${STAGING}event-${store.newId()}.json.tmp`]) store.disk.outside.write(path, "{");
  for (const name of ["discussed", "deleted", "open"]) await make(name, "decision", decision({ title: name }));
  for (const [login, name] of [["alice", "discussed"], ["bob", "discussed"], ["bob", "open"]]) {
    store.login = login;
    await journal.mutate("ballot", `${ids[name]}--${login}`, ballot(ids[name], "a"));
  }
  store.login = "alice";
  await make("remark", "comment", comment(ids.discussed));
  await make("reply", "comment", comment(ids.discussed, { parentId: ids.remark }));
  ids.thread = store.newId();
  await journal.mutate("comment", ids.thread, comment("", { documentId: ids.thread, anchor }));
  for (const name of ["reply", "thread"]) await journal.mutate("reaction", `${ids[name]}--alice`, { commentId: ids[name], value: "like" }, { expectedHeads: [] });
  await close("discussed");
  await journal.mutate("comment", ids.thread, { resolved: true });
  await journal.purge("decision", ids.deleted, headsOf("decision", "deleted"));
  await make("task", "task", task());
  await journal.mutate("member", "alice", { label: "Alice" });
  store.later(10);
  return { ids, files: store.disk.tree(), now: store.clock.now() };
}

export async function everything(journal) {
  for (const spec of [{ kind: "decision" }, { kind: "thread" }, { hidden: true }]) await journal.thaw(spec);
  const picture = record => [`${record.kind}/${record.id}`, { values: record.values, history: record.history.map(event => event.id) }];
  const gone = journal.receiptList().flatMap(receipt => receipt.entities).map(({ kind, id }) => journal.hiddenRecord(kind, id)).filter(Boolean);
  const listed = ["task", "decision", "ballot", "comment", "reaction", "member"].flatMap(kind => journal.list(kind));
  return { listed: Object.fromEntries(listed.map(picture)), deleted: Object.fromEntries(gone.map(picture)) };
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
