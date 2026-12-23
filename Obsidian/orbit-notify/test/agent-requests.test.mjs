import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";

const ID = digit => digit.repeat(64);
const [NEWS, SEEN, TODO, OLD] = ["a", "b", "c", "d"].map(ID);
const AGENT = { harness: "Pi", model: "claude-opus-5-6" };

function requestsOf(plugin = {}) {
  const sandbox = loader.createSandbox({ Notice: class {}, TFile: class {} });
  const { AgentRequests } = sandbox.source("orbit-notify/src/agent-requests.js");
  const { NOTIFY_REQUEST_FIELDS } = sandbox.source("orbit-notify/src/request-fields.js");
  const only = new Proxy(plugin, { get: (given, name) => { if (!(name in given)) throw new Error("asked the plugin for " + String(name)); return given[name]; } });
  const requests = new AgentRequests(only);
  const refusal = input => requests.request(input).then(() => assert.fail("answered"), error => [error.code, error.message]);
  return { sandbox, requests, refusal, operations: Object.keys(NOTIFY_REQUEST_FIELDS) };
}

describe("what Notify answers", () => {
  it("a request with an unknown operation, field or value is refused before anything is read or written", async () => {
    const { sandbox, refusal } = requestsOf({ actorNow: () => "bob" });
    const cases = [
      [null, "INVALID_ARGUMENT", /JSON request object/], [{}, "INVALID_ARGUMENT", /operation/],
      [{ operation: "notify.nothing" }, "UNKNOWN_OPERATION", /notify\.nothing/], [{ operation: "toString" }, "UNKNOWN_OPERATION", /toString/],
      [{ operation: "notify.list", limit: 3, page: 1 }, "INVALID_ARGUMENT", /notify\.list fields: limit, page/],
      [{ operation: "notify.read", ids: [NEWS], read: "yes" }, "INVALID_ARGUMENT", /read must be/],
      ...[undefined, [], ["short"], Array(501).fill(NEWS)].map(ids => [{ operation: "notify.archive", ids }, "INVALID_ARGUMENT", /Invalid notification IDs/]),
    ];
    for (const [input, code, message] of cases) {
      const [given, text] = await refusal(input);
      assert.equal(given, code);
      assert.match(text, message);
    }
    assert.ok(!sandbox.loaded().some(file => file.endsWith("orbit-notify/src/plugin.js")));
  });

  it("every operation has somebody who answers it, and what another part answers gets the request as it came", async () => {
    const asked = [];
    const parts = ["boardRequest", "getRequest", "ackRequest", "identitiesRequest", "statsRequest", "withdrawNotice"];
    const { requests, refusal, operations } = requestsOf({ actorNow: () => "bob", ...Object.fromEntries(parts.map(name => [name, async input => { asked.push([name, input]); return name; }])) });
    for (const operation of operations.filter(name => !/board|get|ack|identities|stats|withdraw/.test(name))) assert.notEqual((await refusal({ operation }))[0], "UNKNOWN_OPERATION");
    const others = { "notify.board": "boardRequest", "notify.get": "getRequest", "notify.ack": "ackRequest", "notify.identities": "identitiesRequest", "notify.stats": "statsRequest" };
    for (const [operation, name] of Object.entries(others)) assert.equal(await requests.request({ operation }), name);
    assert.deepEqual(asked, Object.entries(others).map(([operation, name]) => [name, { operation }]));
    assert.equal(await requests.request({ operation: "notify.withdraw", notice: "n1" }), "withdrawNotice");
    assert.deepEqual(asked.at(-1), ["withdrawNotice", "n1"]);
  });

  it("a failure of the part that answers reaches the caller with a code of the bridge and its own message", async () => {
    const failing = (message, code) => async () => { throw Object.assign(new Error(message), code ? { code } : {}); };
    const { refusal } = requestsOf({ statsRequest: failing("Git is gone."), getRequest: failing("This item is gone.", "deleted") });
    assert.deepEqual(await refusal({ operation: "notify.stats" }), ["FAILED", "Git is gone."]);
    assert.deepEqual(await refusal({ operation: "notify.get" }), ["NOT_FOUND", "This item is gone."]);
  });
});

describe("marks by ID", () => {
  function marks({ now = "bob" } = {}) {
    const done = [], read = { [NEWS]: false, [SEEN]: true }, todo = { id: TODO }, old = { id: OLD };
    const note = name => (...given) => { done.push([name, ...given]); };
    const { requests } = requestsOf({
      actorNow: () => "bob", todoRead: () => false, noticeBoard: () => ({ items: [] }),
      snapshotOf: async member => { if (member !== now) throw Object.assign(new Error("Identity changed."), { code: "CONFLICT" }); return { actor: member, api: {}, rows: [todo] }; },
      activityEntries: () => [{ rows: Object.entries(read).map(([id, seen]) => ({ id, read: seen })) }],
      todoList: () => ({ open: [todo], archived: [old] }),
      markActivity: note("activity"), markTodos: note("todos"), archiveTodos: note("archive"), restoreTodo: note("restore"),
    });
    return { requests, done };
  }

  it("reading, archiving and restoring touch only what they change, each ID once, for the account that was meant", async () => {
    const ids = [NEWS, NEWS, SEEN, TODO, OLD];
    const { requests, done } = marks();
    assert.deepEqual(await requests.markReadIds(ids), { updated: 3 });
    assert.deepEqual(done.splice(0), [["activity", [NEWS], true, "bob"], ["todos", [TODO, OLD], true, { actor: "bob" }]]);
    assert.deepEqual(await requests.request({ operation: "notify.read", ids, read: false }), { updated: 1 });
    assert.deepEqual(done.splice(0), [["activity", [SEEN], false, "bob"]]);
    assert.deepEqual(await requests.request({ operation: "notify.archive", ids }), { updated: 2 });
    assert.deepEqual(done.splice(0), [["archive", [TODO], [{ id: TODO }], "bob"], ["activity", [NEWS], true, "bob"]]);
    assert.deepEqual(await requests.request({ operation: "notify.restore", ids }), { updated: 2 });
    assert.deepEqual(done.splice(0), [["restore", OLD, { id: OLD }, "bob"], ["activity", [SEEN], false, "bob"]]);
  });

  it("after a change of account nothing is marked for the new one, whether the caller names the account or not", async () => {
    const calls = { markReadIds: [true], archiveIds: [], restoreIds: [] };
    for (const [now, named] of [["carol", []], ["bob", ["carol"]]]) {
      const { requests, done } = marks({ now });
      for (const [act, given] of Object.entries(calls)) await assert.rejects(requests[act]([NEWS], ...(named.length ? [...given, ...named] : [])), { code: "CONFLICT" });
      assert.deepEqual(done, []);
    }
  });
});

describe("sending a notice", () => {
  const notice = { operation: "notify.notice", agent: AGENT, body: "The build is ready." };

  function sender({ row = { id: NEWS }, ingest = async () => ({ status: "ingested" }), receipt = null, enabled = true, duplicate = false } = {}) {
    const posts = [];
    const api = { getActor: () => "bob", getMembers: () => [{ id: "alice" }, { id: "bob" }] };
    let shown = null;
    const delivery = { ingest, receipt: () => shown, state: { enabled } };
    const plugin = {
      delivery, provider: () => api, current: () => true, logger: null, refresh: async () => { shown = receipt; },
      postNotice: async given => { posts.push(given); return { notice: { id: "n1" }, path: "n1.json", duplicate }; }, noticeRowOf: () => row,
    };
    return { posts, ...requestsOf(plugin) };
  }

  it("a notice without its agent, to somebody who is no member, or under a key that is Orbit's own is refused and not written", async () => {
    const { posts, refusal } = sender();
    const cases = [
      [{ agent: undefined }, /agent is required/], [{ agent: "Pi" }, /harness/], [{ key: "orbit:update" }, /belong to Orbit/], [{ key: "two words" }, /key must be/],
      [{ to: "alice" }, /to must be/], [{ to: ["dave"] }, /Not a member of the team: dave/], [{ to: [] }, /./], [{ paths: ["a.md", "a.md"] }, /paths must be a list/],
    ];
    for (const [change, message] of cases) {
      const [code, text] = await refusal({ ...notice, ...change });
      assert.equal(code, "INVALID_ARGUMENT");
      assert.match(text, message);
    }
    const [code, text] = await refusal({ operation: "notify.review", summary: " " });
    assert.deepEqual([code, posts], ["INVALID_ARGUMENT", []]);
    assert.match(text, /summary must be/);
  });

  it("the answer says what became of the notice on this device, after its banner had its turn", async () => {
    const lost = async () => { throw new Error("disk full"); }, receipt = { status: "submitted" };
    const answers = [
      [{ row: null }, "posted"], [{ row: null, duplicate: true }, "duplicate"], [{ ingest: lost, receipt }, "pending"], [{ ingest: async () => ({ status: "unavailable" }), receipt }, "pending"],
      [{ ingest: async () => ({ status: "ingested", duplicates: 1 }), receipt }, "duplicate"], [{ duplicate: true, receipt }, "duplicate"],
      ...["submitted", "folded", "failed"].map(status => [{ receipt: { status } }, status]), [{ receipt: { status: "baseline" } }, "pending"], [{ enabled: false }, "disabled"],
    ];
    for (const [given, status] of answers) {
      const { posts, requests } = sender(given);
      const answer = await requests.request(notice);
      assert.deepEqual([answer.notice, answer.status, posts.length, posts[0].to[0], posts[0].byAgent], ["n1", status, 1, "bob", true]);
    }
  });
});
