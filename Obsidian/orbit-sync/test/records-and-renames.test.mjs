import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mock, test } from "node:test";
import { runStateMachine } from "../../orbit-testkit/random.mjs";

const require = createRequire(import.meta.url);
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { moveSteps } = require("../src/move-steps");
const { Renames } = require("../src/renames");

const NAMES = ["a.md", "b.md", "c.md", "d.md"], SECOND = 1000, HOUR = 3600 * SECOND;
const shaOf = number => number.toString(16).padStart(40, "0"), blobOf = text => Buffer.from(text).toString("hex").padStart(40, "b"), pageOf = text => text?.split(":")[0];
const placeOf = (page, files) => [...files].find(([, text]) => pageOf(text) === page)?.[0], fileOf = text => (text === undefined ? null : { mode: "100644", sha: blobOf(text) });

function changesOf(tree, next) {
  const left = [...tree.keys()].filter(path => !next.has(path)), changes = [];
  for (const [path, text] of next) if (!tree.has(path)) {
    const from = left.find(old => pageOf(tree.get(old)) === pageOf(text));
    if (from) left.splice(left.indexOf(from), 1);
    changes.push({ status: from ? "R" : "A", path, oldPath: from || "", oldBlob: from ? blobOf(tree.get(from)) : "", newBlob: blobOf(text) });
  }
  return [...changes, ...left.map(path => ({ status: "D", path, oldPath: path, oldBlob: blobOf(tree.get(path)), newBlob: "" }))];
}

async function openDesk() {
  const files = new Map([["a.md", "1:0"], ["b.md", "2:0"]]), inGit = new Map(), commits = [], renames = new Renames(), records = [], indexes = [];
  const app = { vault: { adapter: {}, getAbstractFileByPath: path => (files.has(path) ? { path } : null) } }, between = (base, head) => commits.slice(commits.findIndex(({ sha }) => sha === base) + 1, commits.findIndex(({ sha }) => sha === head) + 1);
  const git = {
    available: async () => true, head: async () => commits.at(-1).sha, isAncestor: async () => true, dispose() {},
    changes: async (base, head) => between(base, head).filter(({ changes }) => changes.length), graph: async (base, head) => between(base, head).reverse().map(({ sha, parents }) => [sha, parents]),
  };
  let tree = new Map(), pages = 2;
  const open = async () => { const moves = new PathMoves({ app, git, index: null, actor: () => "alice" }); indexes.push(moves); await moves.start(); return moves; };
  const commitTree = next => {
    const changes = changesOf(tree, next), pagesBefore = new Map(inGit);
    for (const { status, oldPath } of changes) if (status !== "A") inGit.delete(oldPath);
    for (const { status, path, oldPath } of changes) if (status !== "D") inGit.set(path, status === "R" ? pagesBefore.get(oldPath) : pageOf(next.get(path)));
    commits.push({ sha: shaOf(commits.length + 1), parents: commits.slice(-1).map(({ sha }) => sha), login: "alice", email: "", at: Date.now() - Date.now() % SECOND, changes });
    tree = new Map(next);
    return commits.at(-1).sha;
  };
  commitTree(files);
  const running = await open(), free = path => !files.has(path), deleted = new Set(), replaces = new Set(), arrive = path => { if (deleted.has(path)) replaces.add(path); };
  const commands = {
    rename(from, to) { if (!free(from) && free(to) && !replaces.has(from)) { arrive(to); files.set(to, files.get(from)); files.delete(from); running.noteRename(from, to); renames.note([[from, to]], Date.now()); } },
    create(path) { if (free(path)) { arrive(path); files.set(path, `${++pages}:0`); running.noteCreation(path); } },
    edit(path) { if (!free(path)) files.set(path, `${pageOf(files.get(path))}:${++pages}`); },
    remove(path) { if (files.size > 1 && pageOf(files.get(path)) === inGit.get(path)) { deleted.add(path); files.delete(path); renames.noteDeletion(path, Date.now()); } },
    write(path) { if (!free(path)) records.push({ page: pageOf(files.get(path)), path, isSent: false, known: { since: Date.now(), ...running.leftFrom(path) } }); },
    async commit(pause, rest = 0) {
      mock.timers.tick(pause);
      const { turn } = renames, parent = commits.at(-1).sha, before = tree, tracked = new Set(tree.keys()), names = [...new Set([...tree.keys(), ...files.keys()])].filter(path => tree.get(path) !== files.get(path));
      const texts = new Map([...tree.values(), ...files.values()].map(text => [blobOf(text), text])), moved = new Map(), kind = path => (!before.has(path) ? "added" : files.has(path) ? "modified" : "deleted");
      for (const step of moveSteps(names.map(path => ({ path, was: fileOf(tree.get(path)), now: fileOf(files.get(path)) })), renames.pagesSince(turn))) {
        const next = new Map(tree), old = tree;
        for (const [path, entry] of step) if (entry) next.set(path, texts.get(entry.sha)); else next.delete(path);
        const sha = commitTree(next);
        for (const path of next.keys()) if (!old.has(path)) moved.set(path, sha);
      }
      const commit = commitTree(files), sorted = Object.groupBy(names, kind);
      renames.carriedOut({ commit, moved, ...sorted }, { parent, turn, tracked, waits: () => false });
      for (const record of records.filter(({ isSent }) => !isSent)) Object.assign(record, { isSent: true, wasSeen: [files, before].some(place => placeOf(record.page, place) === record.path) });
      for (const names of [deleted, replaces]) names.clear();
      await running.refresh();
      mock.timers.tick(rest);
    },
  };
  return {
    files, commands,
    get canTell() { return [...files].every(([path, text]) => tree.get(path) !== text || inGit.get(path) === pageOf(text)); },
    async check() {
      const newcomer = await open(), leadsTo = (moves, { path, known }) => moves.trail(path, known)[0];
      for (const record of records) {
        const here = placeOf(record.page, files), there = placeOf(record.page, tree), what = `what was written about page ${record.page} at ${record.path}`;
        if (record.isSent && !record.wasSeen) continue;
        if (here) assert.equal(leadsTo(running, record), here, `${what}, on the device that renamed`);
        if (there && record.isSent) assert.equal(leadsTo(newcomer, record), there, `${what}, on a device that starts now`);
      }
    },
    close() { indexes.forEach(moves => moves.dispose()); mock.timers.reset(); },
  };
}

test("what is written about a page belongs to that page on every device, whatever is renamed, made, deleted and written before each commit, as long as Git can tell the pages apart", async () => {
  await runStateMachine({
    name: "records-and-renames", trials: 400, steps: 16,
    setup: () => { mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 14, 9) }); return openDesk(); },
    generateCommand(random, { files }) {
      const used = random.pick([...files.keys()]), free = random.pick(NAMES.filter(path => !files.has(path)));
      return random.weighted([[3, free && ["rename", used, free]], [1, free && ["create", free]], [1, ["edit", used]], [1, ["remove", used]], [3, ["write", used]], [1, ["commit", random.pick([2 * SECOND, HOUR, 72 * HOUR])]], [1, ["commit", 2 * SECOND, 7 * 24 * HOUR]]]);
    },
    async execute({ commands }, [name, ...values]) { mock.timers.tick(200); await commands[name](...values); },
    async checkInvariant(desk) { desk.isOver ||= !desk.canTell; if (!desk.isOver) await desk.check(); },
    cleanup: desk => desk.close(),
  });
});
