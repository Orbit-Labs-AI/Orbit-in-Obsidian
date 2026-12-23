import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import loader from "../../orbit-testkit/loader.cjs";

const { source } = loader.createSandbox({}, { globals: {} });

describe("re-sending a page's mentions", () => {
  it("resend.js loads without the activity analysis, so Orbit Sync can judge a re-send without bundling activity.js", () => {
    const alone = loader.createSandbox({}, { globals: {} });
    assert.equal(typeof alone.source("orbit-core/collab/resend.js").mayResend, "function");
    const loaded = alone.loaded().map(file => path.relative(path.join(loader.OBSIDIAN_ROOT, "orbit-core"), file).split(path.sep).join("/"));
    assert.deepEqual(loaded.sort(), ["collab/document-metadata.js", "collab/permissions.js", "collab/resend.js", "runtime/login.js"]);
  });

  const { mayResend, notifyRound, notifySenders } = source("orbit-core/collab/resend.js");
  const table = [
    ["the team's maintainers may re-send any page", "maint", {}, ["maint"], true],
    ["the page's owner may re-send it", "alice", { orbit_owner: "alice" }, [], true],
    ["the page's contributors (Author) may re-send it", "carol", { Author: ["carol", "dave"] }, [], true],
    ["the logins of orbit_notify_senders may re-send it", "erin", { orbit_notify_senders: ["@Erin"] }, [], true],
    ["orbit_notify_senders: all lets every member re-send it", "frank", { orbit_notify_senders: "all" }, [], true],
    ["anyone else may not", "mallory", { orbit_owner: "alice", Author: ["carol"] }, ["maint"], false],
    ["an invalid login never may", "Not A Login", { orbit_notify_senders: "all" }, [], false],
  ];
  for (const [title, login, properties, maintainers, expected] of table) {
    it(title, () => { assert.equal(mayResend(login, properties, maintainers), expected); });
  }

  it("a round is a positive whole number, anything else is round 0", () => {
    assert.deepEqual([3, "2", 0, -1, 1.5, "x", null].map(value => notifyRound({ orbit_notify_round: value })), [3, 2, 0, 0, 0, 0, 0]);
    assert.deepEqual(notifySenders({ orbit_notify_senders: [" @Bob ", 7, "", "carol"] }), ["bob", "carol"]);
  });

  it("activity.js keeps answering mayResend and notifyRound for its importers", () => {
    const activity = source("orbit-core/collab/activity.js");
    assert.equal(activity.mayResend, mayResend);
    assert.equal(activity.notifyRound, notifyRound);
  });
});

const BASE = "1".repeat(40), HEAD = "2".repeat(40);
const { recordPath } = source("orbit-core/collab/store-layout.js");
const { newId } = source("orbit-core/runtime/ids.js");
const { analyzeBatch } = source("orbit-core/collab/activity.js");

function eventBatch(events, { journal = {} } = {}) {
  const files = new Map(events.map(({ event, path: file }) => [file, event]));
  const git = {
    log: async () => [{ sha: HEAD, at: 1000, login: "alice", email: "", message: "sync", paths: [...files.keys()].map(file => ({ path: file, status: "A" })) }],
    diff: async () => [...files.keys()].map(file => ({ path: file, status: "A", newMode: "100644" })),
    blobs: async specs => new Map(specs.map(spec => {
      const at = spec.indexOf(":"), commit = spec.slice(0, at), file = spec.slice(at + 1);
      return [spec, commit === HEAD && files.has(file) ? { text: JSON.stringify(files.get(file)) } : { missing: true }];
    })),
    blame: async () => new Map(),
  };
  const counted = { get: new Map() };
  const base = { get: (kind, id) => { counted.get.set(`${kind}/${id}`, (counted.get.get(`${kind}/${id}`) || 0) + 1); return null; }, packedEvent: async () => null, thaw: async () => {}, list: () => [], hidden: () => false, ...journal };
  return { git, journal: base, counted };
}

const analyze = ({ git, journal }, batch = analyzeBatch) => batch({ git, actor: "bob", base: BASE, head: HEAD, allowed: () => true, parseYaml: () => ({}), journal, members: [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }] });

function commentEvent({ at = "2026-10-15T08:00:00.000Z", text = "Please look @bob" } = {}) {
  return { schema: 1, id: newId(), entity: "comment", entityId: newId(), actor: "alice", at, parents: [], patch: { owner: "alice", taskId: newId(), text, deleted: false } };
}

function pageBatch(file, before, after) {
  const git = {
    log: async () => [{ sha: HEAD, at: 1000, login: "alice", email: "", message: "edit", paths: [{ path: file, status: "M" }] }],
    diff: async () => [{ path: file, status: "M", newMode: "100644", oldMode: "100644" }],
    blobs: async specs => new Map(specs.map(spec => {
      const at = spec.indexOf(":"), commit = spec.slice(0, at);
      return [spec, { text: commit === HEAD ? after : before }];
    })),
    blame: async (_commit, _path, lines) => new Map(lines.map(line => [line, { login: "alice", email: "" }])),
  };
  const journal = { get: () => null, packedEvent: async () => null, thaw: async () => {}, list: () => [], hidden: () => false };
  return { git, journal };
}

describe("page mentions in the Git feed", () => {
  it("a scoped change chooses its first line and row ID before grouping writers with no known login", async () => {
    const file = "Notes/plan.md", prefix = "---\nOwner: bob\n---\n\n";
    const input = pageBatch(file, prefix, prefix + "@bob sign the contract. #decision\n@bob check the total.\n");
    const emails = ["first@example.org", "second@example.org"];
    input.git.log = async () => emails.map((email, i) => ({ sha: i ? HEAD : "3".repeat(40), at: 1000 + i, email, paths: [{ path: file, status: "M" }] }));
    input.git.blame = async (_commit, _path, lines) => new Map(lines.map(line => [line, { email: emails[line - 5] }]));
    const { rows } = await analyzeBatch({
      ...input, actor: "bob", base: BASE, head: HEAD, allowed: () => true, parseYaml: () => ({ Owner: "bob" }), members: [{ id: "bob" }],
      scope: { paths: [file], key: "s:costs", sender: `email:${emails[1]}` },
    });
    const mention = rows.find(r => r.kind === "mention"), edit = rows.find(r => r.kind === "edit");
    assert.equal(mention?.line, 6);
    assert.equal(mention.reason, "mention");
    assert.equal(mention.id, source("orbit-core/collab/activity.js").rowId("bob", "mention", file, "@bob check the total.", 0));
    assert.deepEqual([edit?.line, edit?.added], [6, 1]);
  });

  it("a vote's own @ line is no mention row: the vote is the reader's to-do; another mention in the same change is", async () => {
    const before = "# 对照\n\n第一段。\n";
    const after = "# 对照\n\n第一段。\n\n@bob\n```orbit-decision\n{\"id\":\"d1\"}\n```\n\n第二段 @bob 请看。\n";
    const batch = await analyze(pageBatch("Notes/对照.md", before, after));
    const mentions = batch.rows.filter(row => row.kind === "mention");
    assert.equal(mentions.length, 1, JSON.stringify(batch.rows));
    assert.equal(mentions[0].line, 10);
  });
});

describe("activity rows from journal events", () => {
  it("an event file filed under another month folder is announced like the journal loads it, not reported unreadable", async () => {
    const event = commentEvent();
    const misfiled = recordPath(2, "events", event.id, "2026-11-02T00:00:00.000Z");
    assert.notEqual(misfiled, recordPath(2, "events", event.id, event.at));
    const batch = await analyze(eventBatch([{ event, path: misfiled }]));
    assert.deepEqual(batch.notices.map(notice => notice.reason), []);
    assert.deepEqual(batch.rows.map(row => row.reason), ["comment-mention"]);
  });

  it("a file whose name is not its event's ID stays unreadable", async () => {
    const event = commentEvent(), other = newId();
    const batch = await analyze(eventBatch([{ event, path: recordPath(2, "events", other, event.at) }]));
    assert.deepEqual(batch.notices.map(notice => notice.reason), ["event-unreadable"]);
    assert.deepEqual(batch.rows, []);
  });

  it("recognizing event paths compiles the path patterns once, whatever the number of paths", async () => {
    let built = 0;
    const CountedRegExp = new Proxy(RegExp, { construct(target, args) { built += 1; return new target(...args); }, apply(target, self, args) { built += 1; return target(...args); } });
    const counted = loader.createSandbox({}, { globals: { RegExp: CountedRegExp } }).source("orbit-core/collab/activity.js");
    const events = Array.from({ length: 25 }, () => commentEvent());
    const input = eventBatch(events.map(event => ({ event, path: recordPath(2, "events", event.id, event.at) })));
    await analyze(input, counted.analyzeBatch);
    assert.ok(built > 0);
    built = 0;
    await analyze(input, counted.analyzeBatch);
    assert.equal(built, 0);
  });

  it("a batch asks the journal for each record once, however often its analysis reads that record's history", async () => {
    const decision = newId(), at = "2026-10-15T08:00:00.000Z";
    const values = { owner: "alice", title: "Ship it?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], mode: "single", status: "open", eligible: [] };
    const root = { schema: 1, id: newId(), entity: "decision", entityId: decision, actor: "alice", at, parents: [], patch: values };
    const close = { schema: 1, id: newId(), entity: "decision", entityId: decision, actor: "alice", at: "2026-10-15T09:00:00.000Z", parents: [root.id], patch: { status: "closed", outcome: "yes" } };
    const input = eventBatch([{ event: close, path: recordPath(2, "events", close.id, close.at) }]);
    const record = { values, history: [root] }, get = input.journal.get;
    input.journal.get = (kind, id) => { get(kind, id); return kind === "decision" && id === decision ? record : null; };
    const batch = await analyze(input);
    assert.ok(batch.rows.some(row => row.reason === "decision-result"), JSON.stringify(batch));
    assert.equal(input.counted.get.get(`decision/${decision}`), 1);
  });
});

describe("a comment on a to-do", () => {
  it("is announced to its assignees and to a member who waits for the page's new owner, and to nobody else", async () => {
    for (const [people, reasons] of [[{ assignees: ["bob"] }, ["commented-your-task"]], [{ assignees: [], waiting: ["bob"] }, ["commented-your-task"]], [{ assignees: ["carol"], waiting: ["dave"] }, []]]) {
      const event = commentEvent({ text: "Done?" }), record = { values: { title: "Check", owner: "alice" }, history: [], source: { path: "Notes/plan.md" }, ...people };
      const batch = await analyze(eventBatch([{ event, path: recordPath(2, "events", event.id, event.at) }], { journal: { get: (kind, id) => (kind === "task" && id === event.patch.taskId ? record : null) } }));
      assert.deepEqual(batch.rows.map(row => row.reason), reasons, JSON.stringify(people));
    }
  });
});

describe("what an analysis could not read", () => {
  const timeout = () => Object.assign(new Error("git blame timed out."), { code: null, signal: "SIGTERM", timedOut: true });
  const file = event => recordPath(2, "events", event.id, event.at);
  const batchOf = events => eventBatch(events.map(event => ({ event, path: file(event) })));
  const reasons = batch => batch.rows.map(row => row.reason).sort();
  const failures = batch => batch.failed.map(({ path: where, commentId }) => [where, commentId]);
  const run = (input, more) => analyzeBatch({ ...input, actor: "bob", base: BASE, head: HEAD, allowed: () => true, parseYaml: () => ({}), members: [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }], ...more });

  it("a page whose authors Git cannot name is reported with its path instead of counting as read", async () => {
    const input = pageBatch("Notes/plan.md", "# Plan\n", "# Plan\n\n@bob please look.\n");
    const log = input.git.log;
    input.git.log = async () => [...await log(), { sha: BASE, at: 900, login: "carol", email: "", message: "edit", paths: [{ path: "Notes/plan.md", status: "M" }] }];
    input.git.blame = async () => { throw timeout(); };
    const batch = await run(input);
    assert.deepEqual([batch.rows, batch.notices, failures(batch)], [[], [], [["Notes/plan.md", undefined]]]);
    assert.equal(batch.failed[0].error.timedOut, true);
    assert.ok(batch.failed.every(entry => entry.error instanceof Error));
  });

  it("a comment that needs a pack nobody can read is set aside alone; the last try takes it as it stands", async () => {
    const parent = newId();
    const reply = commentEvent({ text: "Yes." });
    reply.patch.parentId = parent;
    const other = commentEvent();
    const input = batchOf([reply, other]);
    const asked = [];
    input.journal.isCold = (kind, id) => id === parent;
    input.journal.thaw = async ({ keys }) => { asked.push(keys.length); if (keys.includes("comment/" + parent)) throw Object.assign(new Error("EBUSY"), { code: "ORBIT_PACK" }); };
    const first = await run(input);
    assert.deepEqual([reasons(first), failures(first)], [["comment-mention"], [[file(reply), reply.entityId]]]);
    assert.deepEqual(asked.slice(1), [1], "only the record that is still cold is asked for by itself");
    const last = await run(input, { final: true });
    assert.deepEqual([reasons(last), failures(last)], [["comment-mention"], [[file(reply), reply.entityId]]]);
  });

  it("a comment that may have been written back from a pack is not announced before the pack was read", async () => {
    const event = commentEvent();
    const input = batchOf([event]);
    input.journal.packedEvent = async () => { throw Object.assign(new Error("EBUSY"), { code: "ORBIT_PACK" }); };
    assert.deepEqual([reasons(await run(input)), failures(await run(input))], [[], [[file(event), event.entityId]]]);
    const last = await run(input, { final: true });
    assert.deepEqual([reasons(last), failures(last)], [["comment-mention"], [[file(event), event.entityId]]]);
  });

  it("an admin's change is not credited to its owner because its receipt could not be read once", async () => {
    const decision = newId(), at = "2026-10-15T08:00:00.000Z";
    const values = { owner: "carol", title: "Ship it?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], mode: "single", status: "open", eligible: [] };
    const root = { schema: 1, id: newId(), entity: "decision", entityId: decision, actor: "carol", at, parents: [], patch: values };
    const close = { schema: 1, id: newId(), entity: "decision", entityId: decision, actor: "carol", at: "2026-10-15T09:00:00.000Z", parents: [root.id], patch: { status: "closed", outcome: "yes" } };
    const receipt = { schema: 1, event: close.id, entity: "decision", entityId: decision, admin: "alice", owner: "carol", at: close.at };
    const input = batchOf([close]);
    const { blobs } = input.git;
    let broken = true;
    input.git.blobs = async (specs, options) => {
      const receipts = specs.filter(spec => spec.includes("/admin/"));
      if (receipts.length && broken) throw timeout();
      return receipts.length ? new Map(receipts.map(spec => [spec, { text: JSON.stringify(receipt) }])) : blobs(specs, options);
    };
    input.journal.get = (kind, id) => (kind === "decision" && id === decision ? { values, history: [root] } : null);
    assert.deepEqual([(await run(input)).rows, failures(await run(input))], [[], [[file(close), ""]]]);
    broken = false;
    assert.deepEqual((await run(input)).rows.map(row => [row.reason, row.sender]), [["decision-result", "alice"]]);
  });
});

describe("editing trailers", () => {
  const { trailerBlock, parseTrailers, formatTrailer } = source("orbit-core/collab/editing.js");

  it("trailers escape only %, #, white space and controls, and read back as written", () => {
    const sessions = [
      { session: "3f9a0c4e2b1d", path: "项目/Orbit/主页 设计#2.md", section: "第三镜头 转场 100%" },
      { session: "0123456789ab", path: "Notes/a\tb.md", section: "" },
    ];
    const block = trailerBlock([...sessions, sessions[0]]);
    assert.equal(block.split("\n").length, 2);
    assert.match(block.split("\n")[0], /^Orbit-Editing: 3f9a0c4e2b1d 项目\/Orbit\/主页%20设计%232\.md#第三镜头%20转场%20100%25$/);
    assert.deepEqual(parseTrailers(`docs(sync): note\n\n${block}`), sessions);
  });

  it("an unusable session or path gives no trailer, and lines that do not parse are ignored", () => {
    assert.equal(formatTrailer({ session: "xyz", path: "a.md" }), "");
    assert.equal(formatTrailer({ session: "3f9a0c4e2b1d", path: "" }), "");
    assert.deepEqual(parseTrailers("Orbit-Editing: 3f9a0c4e2b1d %E0%A4%A.md\nOrbit-Editing: nope a.md"), []);
  });
});
