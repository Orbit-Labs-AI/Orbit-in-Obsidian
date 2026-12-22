"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");

async function memberFolderRules(t) {
  const { realServiceFixture } = require("./helpers/real-service.cjs");
  const f = await realServiceFixture({ notes: { "Notes/Plan.md": "Plan" } });
  t.after(() => f.cleanup());
  const { AccessHost } = f.moduleOf("orbit-identity/src/access.js");
  const path = f.memberNote("bob");
  await f.as("bob", () => f.service.ensurePersonalTasks("bob"));
  await f.service.scan();
  f.app.plugins.plugins["orbit-identity"].settings.memberRoot = f.identity.settings.memberRoot = "Team";
  f.identity.notifyError = err => { throw err; };
  const host = f.identity.access = new AccessHost(f.identity);
  t.after(() => host.dispose());
  host.loaded = true;
  Object.assign(host.state, { enforce: true, rules: { "Team/Bob B (@bob)/": { owners: ["bob"], editors: [] } } });
  f.identityApi.access = { can: (a, p, { actor, to } = {}) => host.can(a, p, { actor, to }) };
  const Identity = f.moduleOf("orbit-identity/src/plugin.js");
  f.identity.assertActive = Identity.prototype.assertActive;
  f.identity.api = f.identityApi;
  f.identityApi.mutate = Identity.prototype.mutate.bind(f.identity);
  return { ...f, access: host, path };
}

test("Folder rules allow assigning, editing and asking to edit through another member's managed task page, not bypassing task permissions", async t => {
  const f = await memberFolderRules(t), { access: host, path } = f;
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, null, { assignees: ["bob"] });
  editor.open();
  assert.equal(editor.save.disabled, false, editor.live.textContent);
  editor.close();
  const task = await f.plugin.api.createTask({ title: "Review the draft", assignees: ["bob"] });
  await f.settle();
  const shown = f.shown(task.id);
  assert.equal(shown.source.path, path);
  assert.equal(shown.values.owner, "alice");
  assert.ok(!f.view.taskLock(shown, f.plugin.snapshot()));
  await f.view.editTask(shown, { status: "in-progress" }, null, "Change status");
  await f.settle();
  assert.equal(f.stored(task.id).values.status, "in-progress");
  await host.askToEdit("Notes/Plan.md", "bob");
  assert.ok(f.service.list().some(r => r.source.path === path && r.values.links?.includes("Notes/Plan.md")));
  const denied = await f.as("bob", () => f.service.createTask({ title: "Private task", assignees: ["bob"], permission: "owner" }));
  await f.settle();
  assert.ok(f.view.taskLock(f.shown(denied.id), f.plugin.snapshot()));
  await assert.rejects(f.service.updateTask(denied.id, { status: "done" }, { expectedHeads: f.stored(denied.id).heads }));
});

test("A pull in another member's task note does not lock the Board or lose the new lines before the next scan", async t => {
  const f = await memberFolderRules(t);
  const { id } = await f.createTask({ title: "Review", assignees: ["bob"] });
  const { path } = f;
  f.memory.put(path, f.memory.texts.get(path) + "\n手写一行\n");
  assert.equal(f.access.can("edit", path).reason, "folder", "an arbitrary note edit still needs a current marker");
  assert.ok(!f.view.taskLock(f.shown(id), f.plugin.snapshot()), "a task edit will verify the actual note");
  const recheck = t.mock.method(f.service, "recheck");
  await f.view.editTask(f.shown(id), { status: "in-progress" }, null, "Change status");
  await f.settle();
  assert.equal(f.stored(id).values.status, "in-progress");
  assert.match(f.memory.texts.get(path), /手写一行/);
  assert.equal(recheck.mock.callCount(), 0, "the Board delegates to the live write check without a separate scan");
});

test("An agent can update a permitted task after a pull, but not after the managed notice disappears", async t => {
  const f = await memberFolderRules(t);
  const { dispatchRequest } = f.moduleOf("orbit-identity/src/request-router.js");
  const { MANAGED_NOTICE } = f.moduleOf("orbit-core/collab/board-page.js");
  const { id } = await f.createTask({ title: "Review", assignees: ["bob"] });
  const update = status => dispatchRequest(f.identity, { operation: "task.update", id, patch: { status }, expectedHeads: f.stored(id).heads }, {});
  f.memory.put(f.path, f.memory.texts.get(f.path) + "\n手写一行\n");
  await update("in-progress");
  assert.equal(f.stored(id).values.status, "in-progress");
  assert.match(f.memory.texts.get(f.path), /手写一行/);
  const changed = f.memory.texts.get(f.path).replace(MANAGED_NOTICE, "手写内容");
  f.memory.put(f.path, changed);
  assert.ok(f.access.can("edit", f.path).pendingBoardPage);
  await assert.rejects(update("done"), /Access rules|@bob/);
  await assert.rejects(f.plugin.api.updateTask(id, { status: "done" }), /Access rules|@bob/);
  assert.ok(f.memory.texts.get(f.path) === changed, "neither caller may edit an ordinary note");
});

test("A new task and a converted mention reach a teammate's managed note immediately after a pull", async t => {
  const f = await memberFolderRules(t);
  f.memory.put("Notes/Ask.md", "@alice @bob prepare slides ^orbit-11111111-1111-4111-8111-111111111111\n");
  await f.service.scan();
  await f.settle();
  const mention = f.plugin.snapshot().tasks.find(r => r.nativeKind === "mention");
  for (const [title, open] of [["For Bob", () => f.plugin.openNewTask()], ["Slides", () => { void f.taskModalsModule.openConvertTask(f.plugin, mention); }]]) {
    open();
    const editor = [...f.plugin.modals].at(-1);
    editor.setField("title", title);
    editor.setField("assignees", ["bob"]);
    f.memory.put(f.path, f.memory.texts.get(f.path) + `\n手写一行：${title}\n`);
    editor.updateDestination();
    assert.ok(!editor.save.disabled, editor.live.textContent);
    editor.form.emit("submit");
    await f.settle();
    assert.ok(editor.disposed, editor.live.textContent);
    assert.equal(f.service.list().find(r => r.values.title === title)?.source.path, f.path);
    assert.ok(f.memory.texts.get(f.path).includes(`手写一行：${title}`));
  }
});

test("A drop between tied tasks can reorder a teammate's managed note immediately after a pull", async t => {
  const f = await memberFolderRules(t);
  for (const [title, rank, login] of [["B", 100, "bob"], ["C", 100, "bob"], ["D", 300, "alice"]]) {
    await f.createTask({ title, rank, assignees: [login] });
  }
  f.view.setOpt("sort", "rank", "tasks");
  f.view.setOpt("groupBy", "status", "tasks");
  const visible = () => f.view.visibleTasks(f.plugin.snapshot());
  const [first, second, moved] = visible();
  f.memory.put(f.path, f.memory.texts.get(f.path) + "\n手写一行\n");
  await f.view.dropTask(moved.id, "todo", second.id, moved.heads);
  await f.settle();
  assert.deepEqual(visible().map(r => r.id), [first.id, moved.id, second.id]);
  assert.match(f.memory.texts.get(f.path), /手写一行/);
});

test("Removing two related tasks from one colleague's note clears both older reciprocal links", async t => {
  const f = await memberFolderRules(t);
  const { updatePersonalTask } = f.moduleOf("orbit-core/collab/personal-tasks.js");
  const mine = await f.createTask({ title: "Mine", assignees: ["alice"] });
  const theirs = [];
  for (const title of ["One", "Two"]) theirs.push(await f.createTask({ title, assignees: ["bob"] }));
  const link = (task, related) => {
    const path = task.source.path;
    f.memory.put(path, updatePersonalTask(f.memory.texts.get(path), task.id, { related }, { path }));
  };
  link(mine, theirs.map(r => r.id));
  for (const task of theirs) link(task, [mine.id]);
  await f.service.scan();
  assert.deepEqual(theirs.map(({ id }) => [...f.stored(id).values.related]), [[mine.id], [mine.id]]);
  await f.service.updateTask(mine.id, { related: [] }, { expectedHeads: f.stored(mine.id).heads });
  await f.service.scan();
  assert.deepEqual(theirs.map(({ id }) => [...(f.stored(id).values.related || [])]), [[], []]);
  assert.deepEqual([...(f.stored(mine.id).relatedIds || [])], []);
});

test("A stale marker never authorizes adding a task after the managed notice was removed", async t => {
  const f = await memberFolderRules(t);
  const { MANAGED_NOTICE } = f.moduleOf("orbit-core/collab/personal-tasks.js");
  const changed = f.memory.texts.get(f.path).replace(MANAGED_NOTICE, "手写内容");
  f.memory.texts.set(f.path, changed);
  await assert.rejects(f.service.createTask({ title: "Must not land here", assignees: ["bob"] }), /Access rules|@bob/);
  assert.ok(f.memory.texts.get(f.path) === changed, "the ordinary note stays untouched even if the file stamp did not change");
});

function flushMicrotasks() {
  return new Promise(resolve => setTimeout(resolve, 15));
}

test("V3-06: Board access guards block denied writes across API, documentControls, linkMention, mentions, tasks panel, and modals while preserving CONTRACT.md:507", async t => {
  const deniedPaths = new Set([
    "docs/locked.md",
    "公司/公告.md",
    "团队/成员与分工/Bob (@bob)/任务与待办.md",
  ]);
  const f = await createBoardFixture({
    snapshot: {
      actor: "alice",
      available: true,
      canWrite: true,
      tasks: [],
      members: [
        { id: "alice", kind: "member", values: { login: "alice", label: "Alice" } },
        { id: "bob", kind: "member", values: { login: "bob", label: "Bob" } },
      ],
      documentProps: [
        { path: "docs/locked.md", values: { reviewStatus: "pending", owner: "bob" }, heads: ["dp1"] },
        { path: "docs/open.md", values: { reviewStatus: "pending", owner: "alice" }, heads: ["dp2"] },
      ],
    },
  });
  t.after(() => f.cleanup());

  const mutateCalls = [];
  const promoteCalls = [];
  const linkMentionCalls = [];
  const toggleCalls = [];
  const docWriteCalls = [];
  const baseMutate = f.identityApi.mutate.bind(f.identityApi);
  f.identityApi.refresh = async () => {};
  f.identityApi.mutate = async (kind, id, patch, opts) => {
    mutateCalls.push({ kind, id, patch, opts });
    return baseMutate(kind, id, patch, opts);
  };
  f.identityApi.workspace = {
    ...f.identityApi.workspace,
    quarantined: [],
    updateDocument: async (docPath, patch, hash) => {
      docWriteCalls.push({ docPath, patch, hash });
      return { ok: true };
    },
    promote: async (id, values, opts) => {
      promoteCalls.push({ id, values, opts });
      return { id: "t-promoted" };
    },
    linkMention: async (mentionId, taskId, heads, link) => {
      linkMentionCalls.push({ mentionId, taskId, heads, link });
      return { ok: true };
    },
    toggleTask: async (taskId, heads) => {
      toggleCalls.push({ taskId, heads });
      return { ok: true };
    },
  };

  let readyCount = 0;
  let accessRule = (_action, notePath) => {
    if (deniedPaths.has(notePath)) {
      return { ok: false, reason: "protected", enforced: true, owners: ["bob"] };
    }
    return { ok: true };
  };
  f.identityApi.access = {
    can: (action, notePath, opts) => accessRule(action, notePath, opts),
    ready: async () => {
      readyCount += 1;
    },
    refusalText: verdict => {
      if (verdict?.reason === "loading") return "Access rules are still loading.";
      if (verdict?.reason === "unknown") return "Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.";
      return `Protected by ${(verdict?.owners || []).map(o => `@${o}`).join(", ") || "owner"}`;
    },
  };

  const alicePersonalTask = f.makeRecord("task", "t-alice", {
    title: "Alice writable task",
    status: "todo",
    owner: "alice",
    assignee: "alice",
    mentions: ["m-linked"],
  }, {
    heads: ["ha1"],
    source: { path: "团队/成员与分工/Alice (@alice)/任务与待办.md", managed: true, personal: true, line: 5 },
  });
  const bobLockedTask = f.makeRecord("task", "t-bob", {
    title: "Bob protected task",
    status: "todo",
    owner: "alice",
    assignee: "bob",
  }, {
    heads: ["hb1"],
    source: { path: "团队/成员与分工/Bob (@bob)/任务与待办.md", managed: true, personal: true, line: 6 },
  });
  const readonlyMention = f.makeRecord("task", "m-readonly", {
    title: "Please handle release notes",
    status: "open",
    owner: "bob",
    assignee: "alice",
  }, {
    heads: ["hm1"],
    nativeKind: "mention",
    source: { path: "公司/公告.md", line: 12, blockId: "b-ro", structure: "paragraph", headings: [], text: "@alice Please handle release notes" },
  });
  const docLockedTask = f.makeRecord("task", "doc-locked", {
    title: "Locked doc item",
    status: "todo",
    owner: "alice",
    assignee: "alice",
  }, {
    heads: ["dl1"],
    nativeKind: "mention",
    source: { path: "docs/locked.md", line: 3, managed: false, documentHash: "e".repeat(64) },
  });
  const docOpenTask = f.makeRecord("task", "doc-open", {
    title: "Open doc item",
    status: "todo",
    owner: "alice",
    assignee: "alice",
  }, {
    heads: ["do1"],
    nativeKind: "mention",
    source: { path: "docs/open.md", line: 3, managed: false, documentHash: "f".repeat(64) },
  });
  const aliceChildSubtask = f.makeRecord("task", "t-sub", {
    title: "Protected child subtask",
    status: "todo",
    owner: "alice",
    assignee: "alice",
    parentId: "t-alice",
  }, {
    heads: ["hs1"],
    source: { path: "docs/locked.md", managed: true, line: 20 },
  });
  f.state.tasks = [alicePersonalTask, bobLockedTask, readonlyMention, docLockedTask, docOpenTask, aliceChildSubtask];
  f.view.state.filters.assignee = "";
  f.bumpRevision();

  await assert.rejects(() => Promise.resolve(f.plugin.api.createTask({ title: "For Bob", assignee: "bob" })), /Protected by @bob/);
  await assert.rejects(() => Promise.resolve(f.plugin.api.updateTask("t-bob", { title: "Edit Bob" })), /Protected by @bob/);
  assert.equal(mutateCalls.length, 0);

  const lockedHost = f.doc.createElement("div");
  f.plugin.documentControls(lockedHost, docLockedTask);
  const lockedSelects = lockedHost.querySelectorAll("select");
  assert.ok(lockedSelects.length > 0, "documentControls should render select controls when updateDocument exists");
  for (const sel of lockedSelects) {
    assert.equal(sel.disabled, true, "Denied document control select must be disabled");
    assert.match(sel.title || lockedHost.textContent || "", /Protected by @bob/);
  }
  const openHost = f.doc.createElement("div");
  f.plugin.documentControls(openHost, docOpenTask);
  const openSelects = openHost.querySelectorAll("select");
  assert.ok(openSelects.length > 0, "Open documentControls renders select controls");
  for (const sel of openSelects) {
    assert.equal(sel.disabled, false, "Writable document control select stays enabled");
  }
  deniedPaths.add("docs/open.md");
  openSelects[0].value = "urgent";
  openSelects[0].emit("change");
  await flushMicrotasks();
  assert.equal(docWriteCalls.length, 0, "Post-render denied documentControls change must not call updateDocument");
  deniedPaths.delete("docs/open.md");

  await f.plugin.linkMention(readonlyMention);
  const pickerModal = f.doc.body.querySelector(".orbit-picker");
  assert.ok(pickerModal, "linkMention opens task picker");
  const pickerItems = pickerModal.querySelectorAll(".orbit-ui-picker-item, button, [data-id]");
  const bobItem = pickerItems.find(el => el.textContent.includes("Bob protected task"));
  const aliceItem = pickerItems.find(el => el.textContent.includes("Alice writable task"));
  assert.ok(aliceItem && !aliceItem.disabled && aliceItem.getAttribute("aria-disabled") !== "true",
    "Read-only mention source allows linking to writable personal task");
  assert.ok(bobItem && (bobItem.disabled || bobItem.getAttribute("aria-disabled") === "true" || bobItem.classList.contains("is-disabled") || bobItem.textContent.includes("Protected by @bob")),
    "Picker disables or explains denied target task");
  pickerModal.querySelector(".modal-close-button, button[aria-label='Close']")?.click();
  pickerModal.remove?.();

  f.view.selectTab("mentions", "");
  f.view.renderData();
  const mentionGroupBtn = f.view.board.querySelectorAll("button").find(b => b.dataset.focusKey === "group:mentions:公司/公告.md");
  if (mentionGroupBtn?.getAttribute("aria-expanded") === "false") mentionGroupBtn.click();
  const mentionRows = f.view.board.querySelectorAll('[role="listitem"]');
  const roRow = mentionRows.find(row => row.dataset.focusKey === "m-readonly-row");
  assert.ok(roRow, "Read-only mention row renders");
  const rowButtons = roRow.querySelectorAll("button");
  const convertBtn = rowButtons.find(btn => btn.dataset.focusKey === "m-readonly-promote");
  const linkBtn = rowButtons.find(btn => btn.dataset.focusKey === "m-readonly-link");
  assert.ok(convertBtn && linkBtn, "Mentions row should render convert and link buttons");
  assert.equal(convertBtn.disabled, false, "Read-only mention source must allow convert into writable target note");
  assert.equal(linkBtn.disabled, false, "Read-only mention source must allow link to writable task");

  deniedPaths.add("团队/成员与分工/Alice (@alice)/任务与待办.md");
  f.bumpRevision();
  const lockedToggle = f.view.board.querySelectorAll("button").find(b => b.dataset.focusKey === "group:mentions:公司/公告.md");
  if (lockedToggle?.getAttribute("aria-expanded") === "false") lockedToggle.click();
  const roRowLocked = f.view.board.querySelectorAll('[role="listitem"]').find(row => row.dataset.focusKey === "m-readonly-row");
  assert.ok(roRowLocked, "Locked mention row renders");
  for (const btn of roRowLocked.querySelectorAll("button").filter(b => b.dataset.focusKey === "m-readonly-promote" || b.dataset.focusKey === "m-readonly-link")) {
    assert.equal(btn.disabled, true, "Mention action should disable when target personal task note is denied");
  }

  deniedPaths.delete("团队/成员与分工/Alice (@alice)/任务与待办.md");
  f.view.selectTab("tasks", "");
  const prevRule = accessRule;
  accessRule = (_a, p) => p.includes("Alice (@alice)")
    ? { ok: false, reason: "protected", enforced: true, owners: ["alice-admin"] }
    : prevRule(_a, p);
  f.bumpRevision();
  assert.ok(f.view.taskLock(f.state.tasks[0], f.plugin.snapshot()), "ownTaskFile must be locked when access.can denies");
  await assert.rejects(() => f.view.editable("t-alice"), /alice-admin/);
  await assert.rejects(() => f.view.archiveTask(f.state.tasks[0], true), /alice-admin/);

  accessRule = (_a, p) => p.includes("Alice (@alice)")
    ? { ok: false, reason: "unknown", enforced: false }
    : prevRule(_a, p);
  assert.ok(f.view.taskLock(f.state.tasks[0], f.plugin.snapshot()), "unknown identity reason must fail closed");

  let flipsToAllowed = true;
  accessRule = (_a, p) => p.includes("Alice (@alice)")
    ? (readyCount > 0 && flipsToAllowed ? { ok: true } : { ok: false, reason: "loading" })
    : prevRule(_a, p);
  readyCount = 0;
  f.bumpRevision();
  await assert.doesNotReject(() => f.view.editable("t-alice"));
  assert.equal(readyCount, 1, "loading state awaits access.ready()");

  flipsToAllowed = false;
  readyCount = 0;
  accessRule = (_a, p) => p.includes("Alice (@alice)")
    ? (readyCount > 0 ? { ok: false, reason: "protected", enforced: true, owners: ["carol"] } : { ok: false, reason: "loading" })
    : prevRule(_a, p);
  await assert.rejects(() => f.view.editable("t-alice"), /@carol/);

  accessRule = (_a, notePath) => deniedPaths.has(notePath) || notePath.includes("Bob (@bob)") || notePath === "docs/locked.md"
    ? { ok: false, reason: "protected", enforced: true, owners: ["bob"] }
    : { ok: true };
  deniedPaths.add("团队/成员与分工/Alice (@alice)/任务与待办.md");
  f.bumpRevision();

  const { TaskEditorModal, TaskDetailModal } = f.taskModalsModule;
  const editor = new TaskEditorModal(f.plugin, f.state.tasks[0], {});
  editor.onOpen();
  assert.equal(editor.save.disabled, true, "TaskEditorModal save disables when target note access is denied");
  assert.match(editor.live.textContent, /Protected by @bob/);
  await assert.rejects(() => editor.submit(), /Protected by @bob/);
  editor.onClose();

  const convertModal = new TaskEditorModal(f.plugin, null, { title: readonlyMention.values.title, assignee: "alice", assignees: ["alice"] }, { convert: readonlyMention });
  convertModal.onOpen();
  await assert.rejects(() => convertModal.convert(), /Protected by @bob/);
  assert.equal(promoteCalls.length, 0);
  deniedPaths.delete("团队/成员与分工/Alice (@alice)/任务与待办.md");
  convertModal.updateLive();
  assert.equal(convertModal.save.disabled, false, "Convert save enables when target note is writable even if source is read-only");
  await convertModal.convert();
  assert.equal(promoteCalls.length, 1);
  convertModal.onClose();

  f.bumpRevision();
  const detail = new TaskDetailModal(f.plugin, "t-alice");
  detail.onOpen();
  const subtaskCheck = detail.modalEl.querySelectorAll("input").find(el => el.dataset.focusKey === "subtask-t-sub-check");
  assert.ok(subtaskCheck, "Subtask checkbox should render");
  assert.equal(subtaskCheck.disabled, true, "Subtask in protected note must disable toggle");
  deniedPaths.add("团队/成员与分工/Alice (@alice)/任务与待办.md");
  await assert.rejects(() => detail.unlinkMention(alicePersonalTask, "m-linked"), /Protected by @bob/);
  detail.saveField("priority", "urgent", null, alicePersonalTask);
  await flushMicrotasks();
  assert.match(detail.banner.textContent, /Protected by @bob/);
  assert.equal(mutateCalls.length, 0, "Denied detail modal actions must not call api.mutate");
  detail.onClose();
});

test("S4-02: optimistic UI persists across sibling heads bumps and rapid writes serialize with live current.heads", async t => {
  const f = await createBoardFixture({
    snapshot: {
      actor: "alice",
      available: true,
      canWrite: true,
      tasks: [],
    },
  });
  t.after(() => f.cleanup());

  const t1 = f.makeRecord("task", "t1", {
    title: "Main task",
    status: "todo",
    priority: "low",
    owner: "alice",
    assignee: "alice",
    mentions: ["m1"],
    archived: false,
  }, { heads: ["h1"], source: { path: "notes/alice.md", managed: true, personal: true, line: 1 } });
  const t2 = f.makeRecord("task", "t2", {
    title: "Sibling task",
    status: "todo",
    priority: "low",
    owner: "alice",
    assignee: "alice",
  }, { heads: ["h1"], source: { path: "notes/alice.md", managed: true, personal: true, line: 2 } });
  const child = f.makeRecord("task", "t-sub", {
    title: "Subtask",
    status: "todo",
    owner: "alice",
    assignee: "alice",
    parentId: "t1",
  }, { heads: ["s1"] });
  f.state.tasks = [t1, t2, child];
  f.view.state.filters.assignee = "";
  f.bumpRevision();

  let seq = 1;
  let enforceHeadCheck = false;
  const gates = [];
  const calls = [];
  f.identityApi.refresh = async () => {};
  f.identityApi.mutate = async (kind, id, patch, opts = {}) => {
    const gate = {};
    gate.promise = new Promise((resolve, reject) => { gate.resolve = resolve; gate.reject = reject; });
    calls.push({ kind, id, patch, expectedHeads: [...(opts.expectedHeads || [])] });
    gates.push(gate);
    await gate.promise;
    const rec = f.state.tasks.find(item => item.id === id);
    if (enforceHeadCheck && opts.expectedHeads && rec && JSON.stringify(rec.heads) !== JSON.stringify(opts.expectedHeads)) {
      throw new Error("The item changed while you were reviewing it.");
    }
    if (rec) {
      rec.values = { ...rec.values, ...patch };
      rec.heads = [`h${++seq}`];
    }
    return { id };
  };
  const unlinkCalls = [];
  f.identityApi.workspace = {
    ...f.identityApi.workspace,
    quarantined: [],
    linkMention: async (mId, tId, heads, link) => {
      unlinkCalls.push({ mId, tId, heads: [...(heads || [])], link });
      const rec = f.state.tasks.find(item => item.id === tId);
      if (rec && JSON.stringify(rec.heads) !== JSON.stringify(heads)) {
        throw new Error("The item changed while you were reviewing it.");
      }
      if (rec) {
        rec.values = { ...rec.values, mentions: (rec.values.mentions || []).filter(m => m !== mId) };
        rec.heads = [`h${++seq}`];
      }
      return { ok: true };
    },
    toggleTask: async () => ({ ok: true }),
  };

  f.view.selectTab("tasks", "");
  f.view.layout = "list";
  f.view.renderData();

  const t1RowBefore = f.view.board.querySelectorAll(".orbit-board-task-row").find(el => el.dataset.taskId === "t1");
  const statusBtn = t1RowBefore?.querySelectorAll("button").find(b => b.dataset.focusKey?.endsWith("-status"));
  const prioBtn = t1RowBefore?.querySelectorAll("button").find(b => b.dataset.focusKey?.endsWith("-priority"));
  assert.ok(t1RowBefore && statusBtn && prioBtn, "t1 row and inline status/priority buttons render");
  const p1 = f.view.editTask(t1, { status: "in-progress" }, statusBtn, "Change status");
  const p2 = f.view.editTask(t1, { priority: "high" }, prioBtn, "Change priority");
  await flushMicrotasks();
  assert.equal(calls.length, 1, "Second write waits in editQueue until first finishes");
  assert.deepEqual(calls[0].expectedHeads, ["h1"]);

  t1.heads = ["h-sibling"];
  f.bumpRevision();
  const t1RowMid = f.view.board.querySelectorAll(".orbit-board-task-row").find(el => el.dataset.taskId === "t1");
  assert.ok(t1RowMid, "Task row still renders");
  assert.equal(t1RowMid.dataset.status, "in-progress", "Optimistic status must survive sibling heads bump");

  gates[0].resolve();
  await p1;
  await flushMicrotasks();
  assert.equal(calls.length, 2, "Queued p2 runs after p1 settles");
  assert.deepEqual(calls[1].expectedHeads, ["h2"], "p2 picks up post-p1 live heads");
  gates[1].resolve();
  await p2;
  await flushMicrotasks();
  assert.equal(t1.values.status, "in-progress");
  assert.equal(t1.values.priority, "high");

  const pArch = f.view.archiveTask(t1, true);
  await flushMicrotasks();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].expectedHeads, [`h${seq}`]);
  gates[2].resolve();
  await pArch;
  await flushMicrotasks();
  assert.equal(t1.values.archived, true);

  t1.values.archived = false;
  t1.values.status = "todo";
  t1.heads = ["h9"];
  f.bumpRevision();
  const pFail = f.view.editTask(t1, { status: "done" }, statusBtn, "Change status");
  await flushMicrotasks();
  assert.ok(f.view.optimistic.has("t1"), "Optimistic entry active while failing write is in-flight");
  gates[3].reject(new Error("Simulated write failure"));
  await pFail;
  await flushMicrotasks();
  assert.equal(f.view.optimistic.has("t1"), false, "Failed write clears optimistic entry");

  enforceHeadCheck = true;
  t1.values.priority = "low";
  t1.heads = ["h10"];
  f.bumpRevision();

  const { TaskDetailModal } = f.taskModalsModule;
  const detail = new TaskDetailModal(f.plugin, "t1");
  detail.onOpen();
  const displayedRecord = JSON.parse(JSON.stringify(t1));

  t1.heads = ["h11"];
  detail.saveField("status", "in-progress", null, displayedRecord);
  detail.saveField("priority", "urgent", null, displayedRecord);
  const pUnlink = detail.unlinkMention(displayedRecord, "m1");
  await flushMicrotasks();

  assert.equal(calls.length, 5, "First queued saveField runs");
  assert.deepEqual(calls[4].expectedHeads, ["h11"], "Uses live heads h11 instead of stale displayed h10");
  gates[4].resolve();
  await flushMicrotasks();

  assert.equal(calls.length, 6, "Second queued saveField runs sequentially");
  assert.deepEqual(calls[5].expectedHeads, [`h${seq}`]);
  gates[5].resolve();
  await pUnlink;

  assert.equal(unlinkCalls.length, 1);
  assert.deepEqual(unlinkCalls[0].heads, [`h${seq - 1}`], "unlinkMention receives fresh heads after prior writes");

  const displayedAgain = JSON.parse(JSON.stringify(t1));
  t1.values.priority = "low";
  t1.heads = ["h99"];
  detail.saveField("priority", "medium", null, displayedAgain);
  await flushMicrotasks();
  assert.match(detail.banner.textContent, /changed since it was displayed|review it/i);
  assert.equal(calls.length, 6, "Same-field concurrent edit did not call api.mutate");
  detail.onClose();
});

test("S4-03: bilateral related removal clears both editable sides and disables/explains unremovable peer/quarantined links", async t => {
  const f = await createBoardFixture({
    snapshot: {
      actor: "alice",
      available: true,
      canWrite: true,
      tasks: [],
    },
  });
  t.after(() => f.cleanup());
  f.identityApi.refresh = async () => {};

  const tAlice = f.makeRecord("task", "t-a", {
    title: "Alice main",
    status: "todo",
    owner: "alice",
    assignee: "alice",
    related: ["t-b"],
  }, { heads: ["a1"], source: { path: "notes/a.md", managed: true, line: 1 } });
  const tBoth = f.makeRecord("task", "t-b", {
    title: "Alice symmetric",
    status: "todo",
    owner: "alice",
    assignee: "alice",
    related: ["t-a"],
  }, { heads: ["b1"], source: { path: "notes/b.md", managed: true, line: 2 } });
  const tPeer = f.makeRecord("task", "t-peer", {
    title: "Bob private incoming",
    status: "todo",
    owner: "bob",
    assignee: "bob",
    permission: "owner",
    related: ["t-a"],
  }, { heads: ["p1"], source: { path: "notes/bob.md", managed: true, line: 3 } });
  const tQuar = f.makeRecord("task", "t-quar", {
    title: "Quarantined incoming",
    status: "todo",
    owner: "alice",
    assignee: "alice",
    related: ["t-a"],
  }, { heads: ["q1"], source: { path: "notes/broken.md", managed: true, line: 4 } });

  f.state.tasks = [tAlice, tBoth, tPeer, tQuar];
  f.identityApi.workspace = {
    ...f.identityApi.workspace,
    quarantined: ["notes/broken.md"],
  };
  f.view.state.filters.assignee = "";
  f.bumpRevision();

  const removed = await f.modalsModule.removeRelation(f.plugin, "related", "t-a", "t-b");
  assert.equal(removed, true);
  assert.deepEqual(tAlice.values.related, []);
  assert.deepEqual(tBoth.values.related, []);

  tBoth.values.related = ["t-a"];
  f.bumpRevision();

  const { TaskDetailModal, TaskEditorModal } = f.taskModalsModule;
  const detail = new TaskDetailModal(f.plugin, "t-a");
  detail.onOpen();
  const relatedButtons = detail.relatedSection.querySelectorAll("button.orbit-ui-list-remove");
  assert.equal(relatedButtons.length, 3, "Should render remove button (enabled or disabled) for each related link");

  const peerBtn = relatedButtons.find(btn => (btn.title || "").includes("Bob private incoming") || btn.closest(".orbit-ui-list-row")?.textContent.includes("Bob private incoming"));
  const quarBtn = relatedButtons.find(btn => (btn.title || "").includes("Quarantined incoming") || btn.closest(".orbit-ui-list-row")?.textContent.includes("Quarantined incoming"));
  const ownBtn = relatedButtons.find(btn => btn.closest(".orbit-ui-list-row")?.textContent.includes("Alice symmetric"));
  assert.equal(peerBtn?.disabled, true, "Peer-owned incoming link × must be disabled");
  assert.equal(peerBtn?.getAttribute("aria-disabled"), "true");
  assert.match(peerBtn?.title || "", /cannot be removed|Bob private incoming/i);
  assert.equal(quarBtn?.disabled, true, "Quarantined incoming link × must be disabled");
  assert.equal(quarBtn?.getAttribute("aria-disabled"), "true");
  assert.match(quarBtn?.title || "", /quarantined/i);
  assert.equal(ownBtn?.disabled, false, "Editable link × stays active");
  detail.onClose();

  tAlice.values.related = ["t-peer"];
  f.bumpRevision();
  const peerDetail = new TaskDetailModal(f.plugin, "t-peer");
  peerDetail.onOpen();
  const peerRelatedRemove = peerDetail.relatedSection.querySelector("button.orbit-ui-list-remove");
  assert.equal(peerRelatedRemove?.disabled, false, "Editable source task incoming link remains removable from read-only peer task view");
  peerDetail.onClose();

  tAlice.values.related = [];
  f.bumpRevision();
  const editor = new TaskEditorModal(f.plugin, tAlice, {});
  editor.onOpen();
  const editorBtns = editor.modalEl.querySelectorAll('[data-field="related"] button.orbit-ui-list-remove');
  const edPeerBtn = editorBtns.find(btn => btn.closest(".orbit-ui-list-row")?.textContent.includes("Bob private incoming"));
  const edQuarBtn = editorBtns.find(btn => btn.closest(".orbit-ui-list-row")?.textContent.includes("Quarantined incoming"));
  assert.equal(edPeerBtn?.disabled, true, "TaskEditorModal disables peer-owned incoming link ×");
  assert.equal(edQuarBtn?.disabled, true, "TaskEditorModal disables quarantined incoming link ×");
  assert.match(edQuarBtn?.title || "", /quarantined/i);
  editor.onClose();
});

test("PERF-03: orbit-board uses orbit-core leaf modules & selective locales while keeping notifications intact", () => {
  const srcDir = path.resolve(__dirname, "../src");
  const files = fs.readdirSync(srcDir).filter(name => name.endsWith(".js"));
  for (const name of files) {
    const content = fs.readFileSync(path.join(srcDir, name), "utf8");
    assert.equal(/require\(["']\.\.\/\.\.\/orbit-collab-core\/i18n["']\)/.test(content), false, `${name} must not import orbit-collab-core/i18n`);
    assert.equal(/require\(["']\.\/core["']\)/.test(content), false, `${name} must not import ./core`);
    assert.equal(/orbit-core\/collab\/(core|journal)(?:["']|\.js)/.test(content), false, `${name} must not import orbit-core/collab/core or journal directly`);
  }

  const pluginSource = fs.readFileSync(path.join(srcDir, "plugin.js"), "utf8");
  assert.match(pluginSource, /registerCatalogs\(/);
  for (const unused of ["decisions", "identity", "store", "notify", "notify-sections", "projects", "stats", "storage", "sync"]) {
    assert.equal(new RegExp(`locales/collab/${unused}["']`).test(pluginSource), false, `plugin.js must not register unused catalog ${unused}`);
  }
  for (const notifFile of ["plugin.js", "posts-panel.js", "task-detail.js", "tasks-panel.js"]) {
    const content = fs.readFileSync(path.join(srcDir, notifFile), "utf8");
    assert.match(content, /orbit-core\/collab\/notification-links/, `${notifFile} uses orbit-core/collab/notification-links`);
    assert.equal(/orbit-(?:collab-)?core\/(?:collab\/)?notifications["']/.test(content), false, `${notifFile} must not import notifications.js`);
  }
});
