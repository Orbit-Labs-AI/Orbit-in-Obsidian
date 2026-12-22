"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, memoryStore, inboxPlugin, openView, hex } = require("./views-env.cjs");

const VOTE = {
  id: "d1", kind: "decision", heads: ["e1"], conflicts: {}, history: [],
  values: {
    status: "open", title: "Launch", mode: "multiple", owner: "alice", eligible: ["bob", "carol"], quorum: 1, closesAt: "",
    options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
  },
};
const TASK = {
  id: "t1", kind: "task", heads: ["h1"], conflicts: {}, history: [], assignees: ["bob"], source: { path: "Notes/Report.md", managed: true },
  values: { title: "Check report", status: "todo", due: "", priority: "none", owner: "bob" },
};
const voteRow = { id: hex(1), kind: "decision", category: "vote", targetId: "d1", title: "Launch", reason: "Your vote is requested" };
const taskRow = { id: hex(2), kind: "task", category: "assignment", targetId: "t1", title: "Check report", due: "", reason: "Assigned" };

async function scene({ row, records = {}, api = {}, archived = false, board = { updateTask: async () => {}, openDecision: async () => true } }, run) {
  const env = await viewsEnv(), plugins = env.host.app.plugins.plugins;
  const people = Object.fromEntries(["bob", "carol"].map(login => [login, { api: { ...identityApi({ actor: login, records }), ...api }, store: memoryStore({ "ui:tab": "todo" }) }]));
  const plugin = inboxPlugin(env, { api: people.bob.api });
  delete plugin.store;
  plugin.snapshot = async () => {
    const actor = plugin.actorNow();
    return { actor, api: people[actor].api, rows: actor === "bob" ? [row] : [], signature: actor };
  };
  const signIn = login => { plugins["orbit-identity"] = { api: people[login].api }; plugin.account = { login, store: people[login].store }; };
  signIn("bob");
  Object.assign(plugin, { boardApi: () => board, decisionsApi: () => ({ vote() {} }) });
  if (archived) { people.bob.store.set("a:" + row.id, Date.now()); plugin.device.panes.todo.open.archived = true; }
  const view = openView(env, env.ReminderView, plugin);
  const card = () => view.contentEl.querySelector('.orbit-notify-row[data-id="' + row.id + '"]:not(.is-leaving)');
  const marks = login => JSON.stringify([...people[login].store.values]);
  const button = action => card().querySelector('[data-action="' + action + '"]');
  const choose = action => view.menus.get(row.id).find(item => item.action === action).run();
  const line = () => card().querySelector(".orbit-notify-row-error");
  const banner = () => view.contentEl.querySelector('[data-banner="view-error"]')?.textContent || "";
  const typeDate = value => {
    choose("due");
    const input = env.host.document.querySelector(".orbit-ui-date-picker-input");
    input.value = value;
    env.fire(input, "input");
    return () => env.fire(input, "keydown", { key: "Enter" });
  };
  try {
    await view.onOpen();
    await env.advance(1000);
    assert.ok(card(), "the to-do is on screen");
    await run({ plugin, view, people, plugins, signIn, card, marks, button, choose, line, banner, typeDate }, env);
    await view.onClose();
  } finally { env.done(); }
}

const delayed = {
  "Cast your vote": { row: voteRow, records: { decision: [VOTE] }, start: s => s.button("vote").click() },
  "opening the card": { row: voteRow, records: { decision: [VOTE] }, start: (s, env) => { env.fire(s.card(), "click", { button: 0 }); } },
  "clicking its banner": { row: voteRow, records: { decision: [VOTE] }, start: s => { void s.plugin.openTarget("bob", voteRow.id, s.people.bob.api).catch(() => {}); } },
  "Set due date": { row: taskRow, records: { task: [TASK] }, start: s => { s.typeDate("2026-12-01")(); } },
  "Complete": { row: taskRow, records: { task: [TASK] }, start: s => s.button("complete").click() },
};
for (const [name, { start, ...shown }] of Object.entries(delayed)) {
  test(name + " that ends after the account changed leaves the next member's to-dos as they were", async () => {
    const gate = Promise.withResolvers(), answer = () => gate.promise;
    await scene({ ...shown, board: { openDecision: answer, updateTask: answer } }, async (s, env) => {
      start(s, env);
      await env.drain();
      s.signIn("carol");
      const before = s.marks("carol");
      gate.resolve(true);
      await env.drain();
      assert.equal(s.marks("carol"), before);
    });
  });
  test(name + " marks the to-do of the member who started it", () => scene(shown, async (s, env) => {
    start(s, env);
    await env.drain();
    assert.equal(s.people.bob.store.get("t:" + shown.row.id), 1);
  }));
}

for (const [name, archived, press] of [
  ["Mark as read", false, s => s.choose("read")],
  ["Restore", true, s => s.button("restore").click()],
]) test(name + " on a card that still shows the former member's to-do is refused, and the reason stays when that list goes", () => scene({ row: voteRow, records: { decision: [VOTE] }, archived }, async (s, env) => {
  s.signIn("carol");
  const before = [s.marks("bob"), s.marks("carol")];
  press(s);
  await env.advance(1000);
  assert.deepEqual([s.marks("bob"), s.marks("carol")], before);
  assert.equal(s.card(), null);
  assert.match(s.banner(), /身份已改变/);
}));

test("marks that another plugin or an agent asks for are refused when the account changes before they are written", () => scene({ row: voteRow, records: { decision: [VOTE] } }, async s => {
  const { plugin } = s, live = plugin.snapshot, ids = [voteRow.id], gate = Promise.withResolvers();
  plugin.snapshot = async () => { await gate.promise; return live(); };
  const asked = [plugin.markReadIds(ids, true), plugin.archiveIds(ids), plugin.restoreIds(ids), plugin.snooze(voteRow.id, 3600000)].map(done => assert.rejects(done, /Identity changed/));
  s.signIn("carol");
  const before = s.marks("carol");
  gate.resolve();
  await Promise.all(asked);
  await Promise.all([plugin.markReadIds(ids, true, "bob"), plugin.archiveIds(ids, "bob"), plugin.restoreIds(ids, "bob")].map(done => assert.rejects(done, /Identity changed/)));
  assert.equal(s.marks("carol"), before);
}));

async function onBoard(run) {
  let task = TASK, wait = null, refusal = null;
  const writes = [];
  await scene({ row: taskRow, records: { task: [TASK] } }, async (s, env) => {
    for (const [login, { api }] of Object.entries(s.people)) {
      Object.assign(api, { get: (kind, id) => (kind === "task" && id === task.id ? task : null), access: { can: () => ({ ok: true, owners: [] }) }, currentRefresh: async () => {} });
      api.workspace.version = 1;
      api.mutate = async (kind, id, patch, { expectedHeads, beforeWrite }) => {
        await wait;
        beforeWrite?.();
        if (expectedHeads && JSON.stringify(expectedHeads) !== JSON.stringify(task.heads)) throw new Error("Task changed after display; review before saving.");
        if (refusal) throw refusal;
        writes.push({ by: login, ...patch });
        task = { ...task, heads: ["saved"], values: { ...task.values, ...patch } };
      };
    }
    const Board = env.sandbox.source("orbit-board/src/plugin.js"), board = new Board(env.host.app, { id: "orbit-board" }), loaded = board.onload();
    await env.settle();
    await loaded;
    s.plugin.boardApi = () => board.publicApi();
    s.plugin.changed();
    await env.advance(1000);
    const pull = (heads, values) => { task = { ...task, heads: [heads], values: { ...task.values, ...values } }; };
    await run({ ...s, writes, pull, hold: promise => { wait = promise; }, refuse: error => { refusal = error; }, lose: () => { task = { ...task, id: "gone" }; }, stored: () => task.values, redraw: async () => { s.plugin.epoch++; s.plugin.changed(); await env.advance(1000); } }, env);
  });
}

test("Set due date never replaces a date that came in after the card was drawn, and says so", () => onBoard(async (s, env) => {
  const enter = s.typeDate("2026-12-01");
  s.pull("pulled", { due: "2026-11-25" });
  enter();
  await env.drain();
  assert.equal(s.stored().due, "2026-11-25");
  assert.deepEqual(s.writes, []);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
  assert.notEqual(s.people.bob.store.get("t:" + taskRow.id), 1);
}));

for (const [action, field, value, wanted] of [["complete", "status", "canceled", "done"], ["submit", "status", "done", "in-review"]]) {
  test(action + " never replaces a state that came in after the card was drawn, and works on the card that shows it", () => onBoard(async (s, env) => {
    s.pull("pulled", { [field]: value });
    s.button(action).click();
    await env.drain();
    assert.equal(s.stored()[field], value);
    assert.match(s.line().textContent, /任务在打开后有了变化/);
    assert.equal(s.people.bob.store.entries("a:").size, 0);
    await s.redraw();
    s.button(action).click();
    await env.drain();
    assert.deepEqual(s.writes, [{ by: "bob", [field]: wanted }]);
  }));
}

test("a change of the task that the action does not touch never stands in its way", () => onBoard(async (s, env) => {
  const enter = s.typeDate("2026-12-01");
  s.pull("pulled", { description: "Ask Carol first" });
  enter();
  await env.drain();
  assert.deepEqual(s.writes, [{ by: "bob", due: "2026-12-01" }]);
  assert.equal(s.stored().description, "Ask Carol first");
}));

test("another change of the task's note never stands in the way of an action that waits for the store", () => onBoard(async (s, env) => {
  const gate = Promise.withResolvers();
  s.hold(gate.promise);
  s.button("complete").click();
  await env.drain();
  s.pull("pulled", { description: "Ask Carol first" });
  gate.resolve();
  await env.drain();
  assert.deepEqual(s.writes, [{ by: "bob", status: "done" }]);
  assert.equal(s.people.bob.store.entries("a:").size, 1);
}));

const pickerIn = env => env.host.document.querySelector(".orbit-ui-date-picker");
const resized = env => { for (const observer of [...env.host.observers.live]) if (observer.kind === "resize") observer.callback([...observer.targets].map(target => ({ target })), observer); };

test("a card that is drawn again leaves the date picker open with what was typed, and the date is saved", () => onBoard(async (s, env) => {
  const enter = s.typeDate("2026-12-01"), pressed = s.button("complete");
  s.pull("pulled", { priority: "high" });
  await s.redraw();
  assert.ok(s.button("complete") !== pressed, "the card was drawn again");
  resized(env);
  assert.equal(pickerIn(env)?.querySelector(".orbit-ui-date-picker-input").value, "2026-12-01");
  enter();
  await env.drain();
  assert.equal(pickerIn(env), null);
  assert.deepEqual(s.writes, [{ by: "bob", due: "2026-12-01" }]);
}));

test("Set due date chosen from a menu that was open before its card was drawn again opens the picker, and says so when the to-do has left", () => onBoard(async (s, env) => {
  const { run } = s.view.menus.get(taskRow.id).find(item => item.action === "due");
  s.pull("pulled", { priority: "high" });
  await s.redraw();
  run();
  assert.ok(pickerIn(env));
  env.fire(pickerIn(env).querySelector(".orbit-ui-date-picker-input"), "keydown", { key: "Enter" });
  assert.equal(pickerIn(env), null);
  s.plugin.snapshot = async () => ({ actor: "bob", api: s.people.bob.api, rows: [], signature: "gone" });
  await s.redraw();
  run();
  await env.advance(1000);
  assert.equal(pickerIn(env), null);
  assert.match(s.banner(), /此通知已不在收件箱中/);
}));

test("a date chosen after a colleague set one is refused with the reason, also when the card was drawn again meanwhile", () => onBoard(async (s, env) => {
  const enter = s.typeDate("2026-12-01");
  s.pull("pulled", { due: "2026-11-25" });
  await s.redraw();
  resized(env);
  enter();
  await env.drain();
  assert.deepEqual(s.writes, []);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
}));

test("the date picker closes when its card leaves the inbox", () => onBoard(async (s, env) => {
  s.typeDate("2026-12-01");
  s.plugin.snapshot = async () => ({ actor: "bob", api: s.people.bob.api, rows: [], signature: "gone" });
  await s.redraw();
  resized(env);
  assert.equal(pickerIn(env), null);
  assert.deepEqual(s.writes, []);
}));

test("why the store refuses an action stands on its card in the reader's language, and a task that is gone says so", () => onBoard(async (s, env) => {
  const said = async () => { s.button("complete").click(); await env.drain(); return s.line().textContent; };
  s.refuse(new Error("Task note changed; refresh before writing."));
  assert.equal(await said(), "任务所在的笔记刚刚有变化，这次没有保存。请再试一次。");
  s.refuse(Object.assign(new Error("EACCES: permission denied, open '/Users/bob/Vault/Notes/Report.md'"), { code: "EACCES" }));
  assert.match(await said(), /^无法完成此操作/);
  s.lose();
  assert.equal(await said(), "此任务已不可用。");
  assert.deepEqual(s.writes, []);
  assert.equal(s.people.bob.store.entries("a:").size, 0);
}));

test("a change that waits for the store is refused when the account or the shown value changes meanwhile", async () => {
  for (const [meanwhile, reason] of [[s => s.signIn("carol"), /账户/], [s => s.pull("saved-elsewhere", { status: "canceled" }), /任务在(打开|显示)后/]]) {
    await onBoard(async (s, env) => {
      const gate = Promise.withResolvers();
      s.hold(gate.promise);
      s.button("complete").click();
      await env.drain();
      meanwhile(s);
      gate.resolve();
      await env.advance(1000);
      assert.deepEqual(s.writes, []);
      assert.match(s.banner() || s.line().textContent, reason);
    });
  }
});

const slowBoard = () => {
  const started = [];
  return { started, updateTask: () => new Promise((resolve, reject) => started.push({ resolve, reject })), openTask: () => new Promise((resolve, reject) => started.push({ resolve, reject })) };
};

test("a change that takes longer than fifteen seconds says that it still runs, and its button starts no second one", async () => {
  const board = slowBoard();
  await scene({ row: taskRow, records: { task: [TASK] }, board }, async (s, env) => {
    s.button("complete").click();
    await env.advance(14000);
    assert.equal(s.line().textContent, "");
    await env.advance(1500);
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["仍在处理…", "info"]);
    assert.equal(s.button("complete").getAttribute("aria-disabled"), "true");
    s.button("complete").click();
    env.fire(s.button("complete"), "click");
    await env.advance(60000);
    assert.equal(board.started.length, 1);
    board.started[0].reject(new Error("This task is no longer available."));
    await env.advance(500);
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["此任务已不可用。", "error"]);
    assert.equal(s.button("complete").getAttribute("aria-disabled"), null);
    s.button("complete").click();
    await env.advance(16000);
    assert.equal(board.started.length, 2);
    board.started[1].resolve();
    await env.drain();
    assert.equal(s.people.bob.store.entries("a:").size, 1);
    assert.equal([...s.view.rowErrors.values()].length, 0);
  });
});

test("a card that is drawn again while its change runs stays busy, keeps saying so, and starts no second one", async () => {
  const board = slowBoard(), records = { task: [structuredClone(TASK)] };
  await scene({ row: taskRow, records, board }, async (s, env) => {
    const redraw = async priority => { records.task[0].values.priority = priority; s.plugin.epoch++; s.plugin.changed(); await env.advance(1000); };
    s.button("complete").click();
    const pressed = s.button("complete");
    await redraw("high");
    assert.ok(s.button("complete") !== pressed, "the card was drawn again");
    assert.equal(s.button("complete").getAttribute("aria-disabled"), "true");
    s.button("complete").click();
    s.choose("complete");
    await env.advance(15000);
    assert.equal(s.line().textContent, "仍在处理…");
    await redraw("low");
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["仍在处理…", "info"]);
    assert.equal(board.started.length, 1);
    board.started[0].resolve();
    await env.drain();
    assert.equal(s.people.bob.store.entries("a:").size, 1);
    assert.equal(s.view.running.size, 0);
  });
});

test("an item that does not open within fifteen seconds says so in the reader's language and can be opened again", async () => {
  const board = slowBoard();
  await scene({ row: taskRow, records: { task: [TASK] }, board }, async (s, env) => {
    env.fire(s.card(), "click", { button: 0 });
    await env.advance(5000);
    env.fire(s.card(), "click", { button: 0 });
    await env.advance(11000);
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["加载用时过长。", "error"]);
    assert.equal(board.started.length, 1);
    env.fire(s.card(), "click", { button: 0 });
    await env.drain();
    assert.equal(board.started.length, 2);
    board.started[1].resolve(true);
    await env.drain();
    assert.equal(s.line().textContent, "");
    assert.equal(s.people.bob.store.get("t:" + taskRow.id), 1);
  });
});

test("a button of the inbox's header that works for longer than fifteen seconds is not called failed", () => scene({ row: taskRow, records: { task: [TASK] } }, async (s, env) => {
  let started = 0, finish;
  s.plugin.refresh = () => { started++; return new Promise(resolve => { finish = resolve; }); };
  const refresh = s.view.contentEl.querySelector(".orbit-notify-refresh");
  refresh.click();
  await env.advance(20000);
  refresh.click();
  assert.equal(started, 1);
  assert.equal(s.view.contentEl.querySelector('[data-banner="view-error"]'), null);
  finish();
  await env.advance(1000);
  assert.equal(s.view.contentEl.querySelector('[data-banner="view-error"]'), null);
}));

test("a second date chosen while the first is still being saved is never dropped without a word", () => onBoard(async (s, env) => {
  const gate = Promise.withResolvers();
  s.hold(gate.promise);
  s.typeDate("2026-12-01")();
  await env.drain();
  s.typeDate("2026-12-05")();
  gate.resolve();
  await env.drain();
  assert.deepEqual(s.writes, [{ by: "bob", due: "2026-12-01" }]);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
}));

test("a change that is still running when the member looks at the other tab is busy on return, and its refusal is said on both tabs", () => onBoard(async (s, env) => {
  const gate = Promise.withResolvers(), look = async tab => { s.view.select(tab); await env.advance(1000); };
  s.hold(gate.promise);
  s.button("complete").click();
  await env.advance(16000);
  await look("activity");
  await look("todo");
  assert.deepEqual([s.button("complete").getAttribute("aria-disabled"), s.line().textContent, s.line().dataset.tone], ["true", "仍在处理…", "info"]);
  await look("activity");
  s.pull("pulled", { status: "canceled" });
  gate.resolve();
  await env.advance(1000);
  assert.deepEqual(s.writes, []);
  assert.match(s.view.contentEl.querySelector('[data-banner="view-error"]').textContent, /任务在打开后有了变化/);
  await look("todo");
  assert.deepEqual([s.button("complete").getAttribute("aria-disabled"), s.line().dataset.tone], [null, "error"]);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
}));

for (const [meanwhile, act] of [
  ["the account changes and comes back", s => { s.signIn("carol"); s.signIn("bob"); }],
  ["the inbox is closed", s => s.view.onClose()],
]) test("a change that is saved after " + meanwhile + " puts the to-do away for the member who started it", () => onBoard(async (s, env) => {
  const gate = Promise.withResolvers(), before = s.marks("carol");
  s.hold(gate.promise);
  s.button("complete").click();
  await env.drain();
  await act(s);
  gate.resolve();
  await env.drain();
  assert.deepEqual(s.writes, [{ by: "bob", status: "done" }]);
  assert.equal(s.people.bob.store.entries("a:").size, 1);
  assert.equal(s.marks("carol"), before);
}));

test("a vote with a ballot that cannot be read here still shows its state, its count and its closing time", async () => {
  const closesAt = "2026-11-25T10:00:00.000Z", held = () => ({ records: [{ kind: "ballot", id: "d1--carol", hold: "newer" }] });
  const cardOf = async values => {
    let text = "";
    const vote = { ...VOTE, values: { ...VOTE.values, closesAt, ...values } };
    await scene({ row: { ...voteRow, due: closesAt }, records: { decision: [vote] }, api: { held } }, async s => { text = s.card().textContent; });
    return text;
  };
  const running = await cardOf({});
  for (const part of [/投票中/, /0\/2/, /11月25日/, /无法读取/]) assert.match(running, part);
  assert.doesNotMatch(await cardOf({ mode: "single", status: "closed", outcome: "yes" }), /无法读取/, "its owner has ended it with a result");
});
