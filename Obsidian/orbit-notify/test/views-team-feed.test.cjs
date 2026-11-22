"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

const feed = loadLocal(path.resolve(__dirname, "../src/team-feed.js"), { setIcon() {} });
const MINUTE_MS = 60000;
const sha = n => n.toString(16).padStart(40, "0");

function referencePageRows(commits) {
  const rows = new Map(), key = (login, path) => `${login}\u0000${path}`;
  for (const commit of commits || []) {
    const login = commit.login || "";
    for (const entry of commit.paths || []) {
      const renamed = entry.status === "R" && Boolean(entry.oldPath) && entry.oldPath !== entry.path;
      if (renamed) for (const [id, row] of [...rows]) if (row.path === entry.oldPath) { rows.delete(id); row.path = entry.path; rows.set(key(row.login, row.path), row); }
      const id = key(login, entry.path);
      let row = rows.get(id);
      if (!row) {
        row = { login, path: entry.path, start: renamed ? entry.oldPath : entry.path, created: entry.status === "A", deleted: false, renamed: false, count: 0,
          first: commit.at || 0, at: 0, base: commit.parents?.[0] || "", last: "", lastPath: "", commits: [] };
        rows.set(id, row);
      }
      row.count++; row.at = Math.max(row.at, commit.at || 0); row.last = commit.sha; row.lastPath = entry.path; row.deleted = entry.status === "D"; row.commits.push(commit.sha);
      if (renamed) row.renamed = true;
    }
  }
  return [...rows.values()].filter(row => !(row.created && row.deleted)).map(row => ({ ...row, action: row.deleted ? "deleted" : row.created ? "created" : "edited" }));
}

function history() {
  const logins = ["alice", "bob", "carol"], commits = [];
  let n = 1;
  const commit = paths => commits.push({ sha: sha(n), login: logins[n % 3], at: n * MINUTE_MS, parents: [sha(n - 1)], paths }) && n++;
  for (let i = 0; i < 40; i++) commit([{ status: i % 7 ? "M" : "A", path: `Area/Folder ${i % 5}/Page ${i}.md`, oldPath: "" }]);
  for (let i = 0; i < 40; i += 3) commit([{ status: "R", path: `Moved/Page ${i}.md`, oldPath: `Area/Folder ${i % 5}/Page ${i}.md` }]);
  commit([{ status: "R", path: "Moved/Page 3.md", oldPath: "Moved/Page 0.md" }]);
  for (let i = 0; i < 40; i += 4) commit([{ status: "M", path: `Moved/Page ${i}.md`, oldPath: "" }, { status: i % 8 ? "M" : "D", path: `Area/Folder ${(i + 1) % 5}/Page ${i + 1}.md`, oldPath: "" }]);
  return commits;
}

test("page rows follow renames exactly as before", () => {
  const commits = history();
  assert.deepEqual(feed.pageRows(commits), referencePageRows(commits));
});

test("a rename reads its old path once, however many rows the range holds", () => {
  let reads = 0;
  const rename = (from, to) => ({ status: "R", path: to, get oldPath() { reads++; return from; } });
  const commits = [];
  for (let i = 0; i < 600; i++) commits.push({ sha: sha(i + 1), login: "alice", at: (i + 1) * MINUTE_MS, parents: [], paths: [{ status: "M", path: `A/Page ${i}.md`, oldPath: "" }] });
  for (let i = 0; i < 300; i++) commits.push({ sha: sha(1000 + i), login: "bob", at: (1000 + i) * MINUTE_MS, parents: [], paths: [rename(`A/Page ${i}.md`, `B/Page ${i}.md`)] });
  const rows = feed.pageRows(commits);
  assert.equal(rows.filter(row => row.path.startsWith("B/") && row.login === "alice").length, 300);
  assert.equal(rows.filter(row => row.path.startsWith("B/") && row.login === "bob").length, 300);
  assert.ok(reads <= 300, `old paths read ${reads} times`);
});

test("bulk rows find their cluster by commit, reading each row's commits a bounded number of times", () => {
  let reads = 0;
  const events = Array.from({ length: 400 }, (_, i) => {
    const commits = [sha(i + 1)];
    return { type: "edited", login: "alice", path: `Notes/Folder ${i % 3}/Page ${i}.md`, at: i * 20 * MINUTE_MS, first: i * 20 * MINUTE_MS, get commits() { reads++; return commits; } };
  });
  const rows = feed.aggregate(events);
  assert.equal(rows.length, 400);
  assert.ok(reads <= 4 * events.length, `commits read ${reads} times`);
});

test("bulk rows group as before when commits are shared across clusters", () => {
  const events = [];
  for (let i = 0; i < 12; i++) events.push({ type: "created", login: "alice", path: `Docs/Batch/Page ${i}.md`, at: (i < 6 ? i : 600 + i) * MINUTE_MS, first: (i < 6 ? i : 600 + i) * MINUTE_MS, commits: [sha(i < 6 ? 1 : 2), ...(i === 11 ? [sha(1)] : [])] });
  const pages = row => row.members.map(member => Number(/Page (\d+)/.exec(member.path)[1]));
  assert.deepEqual(feed.aggregate(events).map(row => [row.type, row.members ? pages(row) : []]), [["files", [11, 5, 4, 3, 2, 1, 0]], ["files", [10, 9, 8, 7, 6]]]);
});

test("review requests look up the owner's ballot by its ID instead of scanning every ballot", () => {
  let reads = 0;
  const ballot = (id, choices) => ({ get id() { reads++; return id; }, values: { decisionId: id.split("--")[0], choices }, history: [{ at: new Date(5 * MINUTE_MS).toISOString(), patch: { choices } }] });
  const decisions = [], ballots = [];
  for (let i = 0; i < 200; i++) {
    decisions.push({ id: `d${i}`, values: { title: `Review ${i}`, owner: "alice", document: `Pages/P${i}.md` }, history: [{ at: new Date(MINUTE_MS).toISOString(), actor: "alice", patch: {} }] });
    ballots.push(ballot(`d${i}--bob`, ["approve"]));
  }
  const events = feed.recordEvents({ decisions, ballots }, { since: 0, until: 10 * MINUTE_MS, reviewPath: values => values.document, review: () => ({ reviewers: ["bob"] }) });
  assert.equal(events.filter(event => event.type === "review").length, 200);
  assert.equal(events.filter(event => event.type === "approved").length, 200);
  assert.ok(reads <= 5 * ballots.length, `ballot IDs read ${reads} times`);
});
