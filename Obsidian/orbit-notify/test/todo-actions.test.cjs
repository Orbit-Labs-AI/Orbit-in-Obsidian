"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, accountStore, inboxPlugin, openView, hex } = require("./views-env.cjs");
const { digest } = require("../../orbit-core/collab/markdown");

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

async function scene(t, { row, records = {}, api = {}, archived = false, board = { updateTask: async () => {}, openDecision: async () => true } }, run) {
  const env = await viewsEnv(t), plugins = env.host.app.plugins.plugins;
  const people = Object.fromEntries(["bob", "carol"].map(login => [login, { api: { ...identityApi({ actor: login, records }), ...api }, store: accountStore(env, { "ui:tab": "todo" }, login) }]));
  const plugin = inboxPlugin(env, people.bob);
  plugin.snapshot = async () => {
    const actor = plugin.actorNow();
    return { actor, api: people[actor].api, rows: actor === "bob" ? [row] : [], signature: actor };
  };
  const signIn = login => { plugins["orbit-identity"] = { api: people[login].api }; plugin.account = { login, store: people[login].store }; };
  signIn("bob");
  Object.assign(plugin, { boardApi: () => board, decisionsApi: () => ({ vote() {} }) });
  if (archived) { people.bob.store.set("a:" + row.id, env.clock.now()); plugin.device.panes.todo.open.archived = true; }
  const view = openView(env, env.ReminderView, plugin);
  const card = () => view.contentEl.querySelector('.orbit-notify-row[data-id="' + row.id + '"]:not(.is-leaving)');
  const marks = login => JSON.stringify([...people[login].store.entries()]);
  const button = action => card().querySelector('[data-action="' + action + '"]');
  const choose = action => view.menus.get(row.id).find(item => item.action === action).run();
  const line = () => card().querySelector(".orbit-notify-row-error");
  const banner = () => view.contentEl.querySelector('[data-banner="view-error"]')?.textContent || "";
  const typeDate = value => {
    choose("due");
    const input = env.dom.document.querySelector(".orbit-ui-date-picker-input");
    input.value = value;
    env.fire(input, "input");
    return () => env.fire(input, "keydown", { key: "Enter" });
  };
  await view.onOpen();
  await env.clock.advance(1000);
  assert.ok(card(), "the to-do is on screen");
  await run({ plugin, view, people, plugins, signIn, card, marks, button, choose, line, banner, typeDate }, env);
  await view.onClose();
}

const delayed = {
  "Cast your vote": { row: voteRow, records: { decision: [VOTE] }, start: s => s.button("vote").click() },
  "opening the card": { row: voteRow, records: { decision: [VOTE] }, start: (s, env) => { env.fire(s.card(), "click", { button: 0 }); } },
  "clicking its banner": { row: voteRow, records: { decision: [VOTE] }, start: s => { void s.plugin.openTarget("bob", voteRow.id, s.people.bob.api).catch(() => {}); } },
  "Set due date": { row: taskRow, records: { task: [TASK] }, start: s => { s.typeDate("2026-12-01")(); } },
  "Complete": { row: taskRow, records: { task: [TASK] }, start: s => s.button("complete").click() },
};
for (const [name, { start, ...shown }] of Object.entries(delayed)) {
  test(name + " that ends after the account changed leaves the next member's to-dos as they were", async t => {
    const gate = Promise.withResolvers(), answer = () => gate.promise;
    await scene(t, { ...shown, board: { openDecision: answer, updateTask: answer } }, async (s, env) => {
      start(s, env);
      await env.clock.settle();
      s.signIn("carol");
      const before = s.marks("carol");
      gate.resolve(true);
      await env.clock.settle();
      assert.equal(s.marks("carol"), before);
    });
  });
  test(name + " marks the to-do of the member who started it", t => scene(t, shown, async (s, env) => {
    start(s, env);
    await env.clock.settle();
    assert.equal(s.people.bob.store.get("t:" + shown.row.id), 1);
  }));
}

for (const [where, category, values] of [["its button", "vote", {}], ["its menu, beside the options,", "vote", { mode: "single" }], ["the card of a vote that was edited", "decision-edited", {}]]) {
  test("Cast your vote from " + where + " leaves the to-do open until the vote is cast; it then ends as completed", t => {
    const row = { ...voteRow, category }, records = { decision: [{ ...VOTE, values: { ...VOTE.values, ...values } }] };
    return scene(t, { row, records }, async (s, env) => {
      const open = () => s.plugin.snapshot().then(({ rows, api, actor }) => s.plugin.todoList(rows, api, actor));
      s.choose("vote");
      await env.clock.advance(1000);
      assert.ok(s.card(), "the member may have closed the vote without choosing");
      assert.deepEqual([s.people.bob.store.get("t:" + row.id), s.people.bob.store.entries("a:").size], [1, 0]);
      records.ballot = [{ id: "d1--bob", kind: "ballot", values: { decisionId: "d1", choices: ["yes"] } }];
      s.plugin.snapshot = async () => ({ actor: "bob", api: s.people.bob.api, rows: [], signature: "voted" });
      s.plugin.epoch++;
      s.plugin.changed();
      await env.clock.advance(1000);
      const { archived } = await open();
      assert.deepEqual(archived.map(item => [item.id, item.ended]), [[row.id, "completed"]]);
    });
  });
}

for (const [kind, source, offered] of [
  ["a checkbox in a page", { line: 3 }, false], ["a member's task note", { managed: true, personal: true }, true], ["a whole page", { documentTask: true }, true],
]) test("the card of a task that is " + kind + (offered ? " offers" : " does not offer") + " Set due date", t => {
  const task = { ...TASK, source: { path: "Notes/Week.md", ...source } };
  return scene(t, { row: taskRow, records: { task: [task] } }, async s => {
    const actions = s.view.menus.get(taskRow.id).map(item => item.action);
    assert.deepEqual(["complete", "submit", "due"].filter(action => actions.includes(action)), ["complete", "submit", ...(offered ? ["due"] : [])]);
  });
});

for (const [name, archived, press] of [
  ["Mark as read", false, s => s.choose("read")],
  ["Restore", true, s => s.button("restore").click()],
]) test(name + " on a card that still shows the former member's to-do is refused, and the reason stays when that list goes", t => scene(t, { row: voteRow, records: { decision: [VOTE] }, archived }, async (s, env) => {
  s.signIn("carol");
  const before = [s.marks("bob"), s.marks("carol")];
  press(s);
  await env.clock.advance(1000);
  assert.deepEqual([s.marks("bob"), s.marks("carol")], before);
  assert.ok(!s.card());
  assert.match(s.banner(), /身份已改变/);
}));

test("Restore on the card of a later round of a review brings it back when it was archived under an earlier name of its page", t => {
  const named = path => digest(JSON.stringify(["bob", "page-revised", path, 2]));
  const row = { id: named("Plan.md"), kind: "page", category: "page-rereview", targetId: "Plan.md", sourcePath: "Plan.md", title: "Plan", reason: "Revised page waits for your re-review", round: 2, review: "revised" };
  const names = () => [{ path: "Plan.md", took: { sha: "a".repeat(40), at: 2 }, next: null }, { path: "Draft.md", took: null, next: null }];
  return scene(t, { row, archived: true, api: { moves: { names, resolve: path => path, ready: () => true } } }, async (s, env) => {
    const { store, api } = s.people.bob, listed = () => { const { open, archived } = s.plugin.todoList([row], api, "bob"); return [open.length, archived.length]; };
    store.set("a:" + named("Draft.md"), env.clock.now());
    assert.deepEqual(listed(), [0, 1]);
    s.button("restore").click();
    await env.clock.advance(1000);
    assert.deepEqual(listed(), [1, 0]);
  });
});

test("marks that another plugin or an agent asks for are refused when the account changes before they are written", t => scene(t, { row: voteRow, records: { decision: [VOTE] } }, async s => {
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

async function onBoard(t, run) {
  let task = TASK, wait = null, refusal = null;
  const writes = [];
  await scene(t, { row: taskRow, records: { task: [TASK] } }, async (s, env) => {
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
    await env.clock.until(env.host.load("orbit-board"));
    delete s.plugin.boardApi;
    s.plugin.changed();
    await env.clock.advance(1000);
    const pull = (heads, values) => { task = { ...task, heads: [heads], values: { ...task.values, ...values } }; };
    await run({ ...s, writes, pull, hold: promise => { wait = promise; }, refuse: error => { refusal = error; }, lose: () => { task = { ...task, id: "gone" }; }, stored: () => task.values, redraw: async () => { s.plugin.epoch++; s.plugin.changed(); await env.clock.advance(1000); } }, env);
  });
}

test("Set due date never replaces a date that came in after the card was drawn, and says so", t => onBoard(t, async (s, env) => {
  const enter = s.typeDate("2026-12-01");
  s.pull("pulled", { due: "2026-11-25" });
  enter();
  await env.clock.settle();
  assert.equal(s.stored().due, "2026-11-25");
  assert.deepEqual(s.writes, []);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
  assert.notEqual(s.people.bob.store.get("t:" + taskRow.id), 1);
}));

for (const [action, field, value, wanted] of [["complete", "status", "canceled", "done"], ["submit", "status", "done", "in-review"]]) {
  test(action + " never replaces a state that came in after the card was drawn, and works on the card that shows it", t => onBoard(t, async (s, env) => {
    s.pull("pulled", { [field]: value });
    s.button(action).click();
    await env.clock.settle();
    assert.equal(s.stored()[field], value);
    assert.match(s.line().textContent, /任务在打开后有了变化/);
    assert.equal(s.people.bob.store.entries("a:").size, 0);
    await s.redraw();
    s.button(action).click();
    await env.clock.settle();
    assert.deepEqual(s.writes, [{ by: "bob", [field]: wanted }]);
  }));
}

test("a change of the task that the action does not touch never stands in its way", t => onBoard(t, async (s, env) => {
  const enter = s.typeDate("2026-12-01");
  s.pull("pulled", { description: "Ask Carol first" });
  enter();
  await env.clock.settle();
  assert.deepEqual(s.writes, [{ by: "bob", due: "2026-12-01" }]);
  assert.equal(s.stored().description, "Ask Carol first");
}));

test("another change of the task's note never stands in the way of an action that waits for the store", t => onBoard(t, async (s, env) => {
  const gate = Promise.withResolvers();
  s.hold(gate.promise);
  s.button("complete").click();
  await env.clock.settle();
  s.pull("pulled", { description: "Ask Carol first" });
  gate.resolve();
  await env.clock.settle();
  assert.deepEqual(s.writes, [{ by: "bob", status: "done" }]);
  assert.equal(s.people.bob.store.entries("a:").size, 1);
}));

const pickerIn = env => env.dom.document.querySelector(".orbit-ui-date-picker");

test("a card that is drawn again leaves the date picker open with what was typed, and the date is saved", t => onBoard(t, async (s, env) => {
  const enter = s.typeDate("2026-12-01"), pressed = s.button("complete");
  s.pull("pulled", { priority: "high" });
  await s.redraw();
  assert.ok(s.button("complete") !== pressed, "the card was drawn again");
  assert.equal(pickerIn(env)?.querySelector(".orbit-ui-date-picker-input").value, "2026-12-01");
  enter();
  await env.clock.settle();
  assert.ok(!pickerIn(env));
  assert.deepEqual(s.writes, [{ by: "bob", due: "2026-12-01" }]);
}));

test("a press on the card beside its button closes the date picker and saves the date that was typed, as any press outside the picker does", t => onBoard(t, async (s, env) => {
  s.typeDate("2026-12-01");
  env.fire(s.button("complete"), "pointerdown", { button: 0 });
  assert.ok(pickerIn(env), "the picker stands at this button");
  env.fire(s.card().querySelector(".orbit-notify-card-title"), "pointerdown", { button: 0 });
  await env.clock.settle();
  assert.ok(!pickerIn(env));
  assert.deepEqual(s.writes, [{ by: "bob", due: "2026-12-01" }]);
}));

test("Set due date chosen from a menu that was open before its card was drawn again opens the picker, and says so when the to-do has left", t => onBoard(t, async (s, env) => {
  const { run } = s.view.menus.get(taskRow.id).find(item => item.action === "due");
  s.pull("pulled", { priority: "high" });
  await s.redraw();
  run();
  assert.ok(pickerIn(env));
  env.fire(pickerIn(env).querySelector(".orbit-ui-date-picker-input"), "keydown", { key: "Enter" });
  assert.ok(!pickerIn(env));
  s.plugin.snapshot = async () => ({ actor: "bob", api: s.people.bob.api, rows: [], signature: "gone" });
  await s.redraw();
  run();
  await env.clock.advance(1000);
  assert.ok(!pickerIn(env));
  assert.match(s.banner(), /此通知已不在收件箱中/);
}));

test("a date chosen after a colleague set one is refused with the reason, also when the card was drawn again meanwhile", t => onBoard(t, async (s, env) => {
  const enter = s.typeDate("2026-12-01");
  s.pull("pulled", { due: "2026-11-25" });
  await s.redraw();
  enter();
  await env.clock.settle();
  assert.deepEqual(s.writes, []);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
}));

test("the date picker closes when its card leaves the inbox", t => onBoard(t, async (s, env) => {
  s.typeDate("2026-12-01");
  s.plugin.snapshot = async () => ({ actor: "bob", api: s.people.bob.api, rows: [], signature: "gone" });
  await s.redraw();
  assert.ok(!pickerIn(env));
  assert.deepEqual(s.writes, []);
}));

test("why the store refuses an action stands on its card in the reader's language, and a task that is gone says so", t => onBoard(t, async (s, env) => {
  const said = async () => { s.button("complete").click(); await env.clock.settle(); return s.line().textContent; };
  s.refuse(new Error("Task note changed; refresh before writing."));
  assert.equal(await said(), "任务所在的笔记刚刚有变化，这次没有保存。请再试一次。");
  s.refuse(Object.assign(new Error("EACCES: permission denied, open '/Users/bob/Vault/Notes/Report.md'"), { code: "EACCES" }));
  assert.match(await said(), /^无法完成此操作/);
  s.lose();
  assert.equal(await said(), "此任务已不可用。");
  assert.deepEqual(s.writes, []);
  assert.equal(s.people.bob.store.entries("a:").size, 0);
}));

test("a change that waits for the store is refused when the account or the shown value changes meanwhile", async t => {
  for (const [meanwhile, reason] of [[s => s.signIn("carol"), /账户/], [s => s.pull("saved-elsewhere", { status: "canceled" }), /任务在(打开|显示)后/]]) {
    await onBoard(t, async (s, env) => {
      const gate = Promise.withResolvers();
      s.hold(gate.promise);
      s.button("complete").click();
      await env.clock.settle();
      meanwhile(s);
      gate.resolve();
      await env.clock.advance(1000);
      assert.deepEqual(s.writes, []);
      assert.match(s.banner() || s.line().textContent, reason);
    });
  }
});

const slowBoard = () => {
  const started = [];
  return { started, updateTask: () => new Promise((resolve, reject) => started.push({ resolve, reject })), openTask: () => new Promise((resolve, reject) => started.push({ resolve, reject })) };
};

test("a change that takes longer than fifteen seconds says that it still runs, and its button starts no second one", async t => {
  const board = slowBoard();
  await scene(t, { row: taskRow, records: { task: [TASK] }, board }, async (s, env) => {
    s.button("complete").click();
    await env.clock.advance(14000);
    assert.equal(s.line().textContent, "");
    await env.clock.advance(1500);
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["仍在处理…", "info"]);
    assert.equal(s.button("complete").getAttribute("aria-disabled"), "true");
    s.button("complete").click();
    env.fire(s.button("complete"), "click");
    await env.clock.advance(60000);
    assert.equal(board.started.length, 1);
    board.started[0].reject(new Error("This task is no longer available."));
    await env.clock.advance(500);
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["此任务已不可用。", "error"]);
    assert.equal(s.button("complete").getAttribute("aria-disabled"), null);
    s.button("complete").click();
    await env.clock.advance(16000);
    assert.equal(board.started.length, 2);
    board.started[1].resolve();
    await env.clock.settle();
    assert.equal(s.people.bob.store.entries("a:").size, 1);
    assert.equal([...s.view.rowErrors.values()].length, 0);
  });
});

test("a card that is drawn again while its change runs stays busy, keeps saying so, and starts no second one", async t => {
  const board = slowBoard(), records = { task: [structuredClone(TASK)] };
  await scene(t, { row: taskRow, records, board }, async (s, env) => {
    const redraw = async priority => { records.task[0].values.priority = priority; s.plugin.epoch++; s.plugin.changed(); await env.clock.advance(1000); };
    s.button("complete").click();
    const pressed = s.button("complete");
    await redraw("high");
    assert.ok(s.button("complete") !== pressed, "the card was drawn again");
    assert.equal(s.button("complete").getAttribute("aria-disabled"), "true");
    s.button("complete").click();
    s.choose("complete");
    await env.clock.advance(15000);
    assert.equal(s.line().textContent, "仍在处理…");
    await redraw("low");
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["仍在处理…", "info"]);
    assert.equal(board.started.length, 1);
    board.started[0].resolve();
    await env.clock.settle();
    assert.equal(s.people.bob.store.entries("a:").size, 1);
    assert.equal(s.view.running.size, 0);
  });
});

test("an item that does not open within fifteen seconds says so in the reader's language and can be opened again", async t => {
  const board = slowBoard();
  await scene(t, { row: taskRow, records: { task: [TASK] }, board }, async (s, env) => {
    env.fire(s.card(), "click", { button: 0 });
    await env.clock.advance(5000);
    env.fire(s.card(), "click", { button: 0 });
    await env.clock.advance(11000);
    assert.deepEqual([s.line().textContent, s.line().dataset.tone], ["加载用时过长。", "error"]);
    assert.equal(board.started.length, 1);
    env.fire(s.card(), "click", { button: 0 });
    await env.clock.settle();
    assert.equal(board.started.length, 2);
    board.started[1].resolve(true);
    await env.clock.settle();
    assert.equal(s.line().textContent, "");
    assert.equal(s.people.bob.store.get("t:" + taskRow.id), 1);
  });
});

test("a button of the inbox's header that works for longer than fifteen seconds is not called failed", t => scene(t, { row: taskRow, records: { task: [TASK] } }, async (s, env) => {
  let started = 0, finish;
  s.plugin.refresh = () => { started++; return new Promise(resolve => { finish = resolve; }); };
  const refresh = s.view.contentEl.querySelector(".orbit-notify-refresh");
  refresh.click();
  await env.clock.advance(20000);
  refresh.click();
  assert.equal(started, 1);
  assert.ok(!s.view.contentEl.querySelector('[data-banner="view-error"]'));
  finish();
  await env.clock.advance(1000);
  assert.ok(!s.view.contentEl.querySelector('[data-banner="view-error"]'));
}));

test("a second date chosen while the first is still being saved is never dropped without a word", t => onBoard(t, async (s, env) => {
  const gate = Promise.withResolvers();
  s.hold(gate.promise);
  s.typeDate("2026-12-01")();
  await env.clock.settle();
  s.typeDate("2026-12-05")();
  gate.resolve();
  await env.clock.settle();
  assert.deepEqual(s.writes, [{ by: "bob", due: "2026-12-01" }]);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
}));

test("a change that is still running when the member looks at the other tab is busy on return, and its refusal is said on both tabs", t => onBoard(t, async (s, env) => {
  const gate = Promise.withResolvers(), look = async tab => { s.view.select(tab); await env.clock.advance(1000); };
  s.hold(gate.promise);
  s.button("complete").click();
  await env.clock.advance(16000);
  await look("activity");
  await look("todo");
  assert.deepEqual([s.button("complete").getAttribute("aria-disabled"), s.line().textContent, s.line().dataset.tone], ["true", "仍在处理…", "info"]);
  await look("activity");
  s.pull("pulled", { status: "canceled" });
  gate.resolve();
  await env.clock.advance(1000);
  assert.deepEqual(s.writes, []);
  assert.match(s.view.contentEl.querySelector('[data-banner="view-error"]').textContent, /任务在打开后有了变化/);
  await look("todo");
  assert.deepEqual([s.button("complete").getAttribute("aria-disabled"), s.line().dataset.tone], [null, "error"]);
  assert.match(s.line().textContent, /任务在打开后有了变化/);
}));

for (const [meanwhile, act] of [
  ["the account changes and comes back", s => { s.signIn("carol"); s.signIn("bob"); }],
  ["the inbox is closed", s => s.view.onClose()],
]) test("a change that is saved after " + meanwhile + " puts the to-do away for the member who started it", t => onBoard(t, async (s, env) => {
  const gate = Promise.withResolvers(), before = s.marks("carol");
  s.hold(gate.promise);
  s.button("complete").click();
  await env.clock.settle();
  await act(s);
  gate.resolve();
  await env.clock.settle();
  assert.deepEqual(s.writes, [{ by: "bob", status: "done" }]);
  assert.equal(s.people.bob.store.entries("a:").size, 1);
  assert.equal(s.marks("carol"), before);
}));

test("a vote with a ballot that cannot be read here still shows its state, its count and its closing time", async t => {
  const closesAt = "2026-11-25T10:00:00.000Z", held = () => ({ records: [{ kind: "ballot", id: "d1--carol", hold: "newer" }] });
  const cardOf = async values => {
    let text = "";
    const vote = { ...VOTE, values: { ...VOTE.values, closesAt, ...values } };
    await scene(t, { row: { ...voteRow, due: closesAt }, records: { decision: [vote] }, api: { held } }, async s => { text = s.card().textContent; });
    return text;
  };
  const running = await cardOf({});
  for (const part of [/投票中/, /0\/2/, /11月25日/, /无法读取/]) assert.match(running, part);
  assert.doesNotMatch(await cardOf({ mode: "single", status: "closed", outcome: "yes" }), /无法读取/, "its owner has ended it with a result");
});
