import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mock, test } from "node:test";
import { runStateMachine } from "../../orbit-testkit/random.mjs";

const require = createRequire(import.meta.url);
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { moveSteps } = require("../src/move-steps");
const { newRecords } = require("../src/new-records");
const { Renames } = require("../src/renames");

const NAMES = ["a.md", "b.md", "c.md", "d.md"], SECOND = 1000, HOUR = 3600 * SECOND;
const shaOf = number => number.toString(16).padStart(40, "0"), blobOf = text => Buffer.from(text).toString("hex").slice(0, 40).padStart(40, "b"), pageOf = text => text?.split(":")[0];
const isRecord = path => path.startsWith("Collaboration/"), entryOf = text => (text === undefined ? null : { mode: "100644", sha: blobOf(text) });
const placeOf = (page, files) => [...files].find(([path, text]) => !isRecord(path) && pageOf(text) === page)?.[0];

function changesOf(tree, next) {
  const left = [...tree.keys()].filter(path => !next.has(path)), changes = [];
  for (const [path, text] of next) if (!tree.has(path)) {
    const from = isRecord(path) ? "" : left.find(old => pageOf(tree.get(old)) === pageOf(text));
    if (from) left.splice(left.indexOf(from), 1);
    changes.push({ status: from ? "R" : "A", path, oldPath: from || "", oldBlob: from ? blobOf(tree.get(from)) : "", newBlob: blobOf(text) });
  }
  return [...changes, ...left.map(path => ({ status: "D", path, oldPath: path, oldBlob: blobOf(tree.get(path)), newBlob: "" }))];
}

async function openDesk() {
  const files = new Map([["a.md", "1:0"], ["b.md", "2:0"]]), inGit = new Map(), commits = [], renames = new Renames(), records = [], indexes = [], texts = new Map();
  const app = { vault: { adapter: {}, getAbstractFileByPath: () => null } }, between = (base, head) => commits.slice(commits.findIndex(({ sha }) => sha === base) + 1, commits.findIndex(({ sha }) => sha === head) + 1);
  const git = {
    available: async () => true, head: async () => commits.at(-1).sha, isAncestor: async () => true, dispose() {},
    changes: async (base, head) => between(base, head).filter(({ changes }) => changes.length), graph: async (base, head) => between(base, head).reverse().map(({ sha, parents }) => [sha, parents]),
  };
  let tree = new Map(), pages = 2, isOver = false;
  const open = async () => { const moves = new PathMoves({ app, git, index: null, actor: () => "alice" }); indexes.push(moves); await moves.start(); return moves; };
  const commitTree = next => {
    const changes = changesOf(tree, next), pagesBefore = new Map(inGit);
    for (const { status, oldPath } of changes) if (status !== "A") inGit.delete(oldPath);
    for (const { status, path, oldPath } of changes) if (status !== "D" && !isRecord(path)) inGit.set(path, status === "R" ? pagesBefore.get(oldPath) : pageOf(next.get(path)));
    commits.push({ sha: shaOf(commits.length + 1), parents: commits.slice(-1).map(({ sha }) => sha), login: "alice", email: "", at: Date.now() - Date.now() % SECOND, changes });
    tree = new Map(next);
    return commits.at(-1).sha;
  };
  commitTree(files);
  const isFree = path => !files.has(path);
  const commands = {
    rename(from, to) { if (!isFree(from) && isFree(to)) { files.set(to, files.get(from)); files.delete(from); renames.note([[from, to]], Date.now()); } },
    create(path) { if (isFree(path)) { files.set(path, `${++pages}:0`); } },
    edit(path) { if (!isFree(path)) files.set(path, `${pageOf(files.get(path))}:${++pages}`); },
    remove(path) { if (!isFree(path)) { files.delete(path); renames.noteDeletion(path, Date.now()); } },
    write(...paths) {
      const known = paths.filter(path => !isFree(path)), at = Date.now(), event = `${String(records.length + 1).padStart(8, "0")}-1111-4111-8111-111111111111`, text = JSON.stringify({ id: event, at: new Date(at).toISOString(), patch: { links: known } });
      if (!known.length) return;
      files.set(`Collaboration/log/events/2026-12/${event}.json`, `${records.length}:${text}`);
      records.push(...known.map(path => ({ event, since: at, path, page: pageOf(files.get(path)), isSent: false })));
    },
    async commit(pause, rest = 0) {
      mock.timers.tick(pause);
      const { turn } = renames, parent = commits.at(-1).sha, tracked = new Set(tree.keys()), names = [...new Set([...tree.keys(), ...files.keys()])].filter(path => tree.get(path) !== files.get(path)), moved = new Map();
      const entries = names.map(path => ({ path, was: entryOf(tree.get(path)), now: entryOf(files.get(path)) })), changed = new Set(names), blobs = new Map(names.filter(isRecord).map(path => [blobOf(files.get(path)), Buffer.from(files.get(path).replace(/^\d+:/, ""))]));
      for (const text of [...tree.values(), ...files.values()]) texts.set(blobOf(text), text);
      const unchanged = new Map([...tree].filter(([path]) => !changed.has(path)).map(([path, text]) => [path, entryOf(text)])), steps = moveSteps(entries, renames.waysSince(turn), { records: await newRecords(entries, async () => blobs), unchanged, mayShow: name => name.length > 0 });
      for (const { pairs, reports } of steps) {
        const next = new Map(tree);
        for (const [path, entry] of pairs) if (entry) next.set(path, texts.get(entry.sha)); else next.delete(path);
        const sha = commitTree(next);
        for (const report of reports) moved.set(report, sha);
      }
      const commit = commitTree(files), sorted = Object.groupBy(names, path => (!tracked.has(path) ? "added" : files.has(path) ? "modified" : "deleted"));
      renames.carriedOut({ commit, moved, ...sorted }, { parent, turn, tracked, waits: () => false });
      for (const record of records) record.isSent = true;
      isOver ||= ![...tree].every(([path, text]) => isRecord(path) || inGit.get(path) === pageOf(text));
      mock.timers.tick(rest);
    },
  };
  return {
    files, commands,
    async check() {
      if (isOver) return;
      const moves = await open();
      for (const { page, path, since, event } of records.filter(({ isSent }) => isSent)) {
        const place = placeOf(page, tree);
        if (place) assert.equal(moves.trail(path, { since, event })[0], place, `what was written about page ${page} at ${path}`);
      }
    },
    close() { indexes.forEach(moves => moves.dispose()); mock.timers.reset(); },
  };
}

test("whatever is renamed, made, changed, deleted and written about before one commit, every record leads a device that starts afterwards to the page that its writer saw", async () => {
  await runStateMachine({
    name: "record-stories", trials: 400, steps: 16,
    setup: () => { mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 14, 9) }); return openDesk(); },
    generateCommand(random, { files }) {
      const pages = [...files.keys()].filter(path => !isRecord(path)), used = random.pick(pages), other = random.pick(pages), free = random.pick(NAMES.filter(path => !files.has(path)));
      return random.weighted([[4, used && free && ["rename", used, free]], [1, free && ["create", free]], [1, used && ["edit", used]], [1, pages.length > 1 && ["remove", used]], [3, used && ["write", used]], [1, used && ["write", used, other]], [1, ["commit", 2 * SECOND]], [1, ["commit", 2 * SECOND, 7 * 24 * HOUR]]]);
    },
    async execute({ commands }, [name, ...values]) { mock.timers.tick(200); await commands[name](...values); },
    checkInvariant: desk => desk.check(),
    cleanup: desk => desk.close(),
  });
});
