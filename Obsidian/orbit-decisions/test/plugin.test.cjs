"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createSandbox } = require("../../orbit-testkit/loader.cjs");

const { createMockObsidian, createMockDocument, loadDecisionModule, createEditor } = require("./helpers/mock-env.cjs");

const coreConstants = require(path.resolve(__dirname, "../../orbit-core/collab/core-constants.js"));
const guard = require(path.resolve(__dirname, "../../orbit-sync/src/access-guard.js"));
const { placeBlock } = require(path.resolve(__dirname, "../../orbit-core/collab/placement.js"));

const ID = "11111111-1111-4111-8111-111111111111";
const STARTUP_KEY = Symbol.for("orbit.startup.v1");
const CHANGES_KEY = Symbol.for("orbit.changes.v1");

function decisionRecord({ id = ID, title = "Pick runtime", options = [{ id: "a", label: "A" }, { id: "b", label: "B" }] } = {}) {
  return {
    id, kind: "decision", heads: ["h1"], conflicts: {}, tiebreak: null, archived: null,
    history: [{ id: "h1", parents: [], at: "2026-11-20T00:00:00.000Z", actor: "alice", patch: { status: "open" } }],
    values: { title, options, mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "",
      rationale: "", taskId: "", links: [], priority: "none", permission: "team", owner: "alice" },
  };
}

function createWorld({ notes = {}, access = null } = {}) {
  const doc = createMockDocument();
  const obsidian = createMockObsidian({ doc });
  const records = new Map();
  const calls = { refresh: 0, mutate: [], schedule: [], layoutReady: 0, reads: [], marks: [] };
  const files = new Map();
  for (const [filePath, note] of Object.entries(notes)) {
    const file = new obsidian.TFile(filePath);
    file.stat = { mtime: 1, size: note.text.length, ctime: 1 };
    files.set(filePath, { file, ...note });
  }
  const api = {
    version: 1,
    workspace: { version: 1, ensureStore: async () => {}, createDocument: async () => {} },
    getActor: () => "alice",
    refresh: async () => { calls.refresh++; },
    errors: () => [],
    team: () => ({ decisionFormat: 2, tieBreaker: "" }),
    getMembers: () => [{ id: "alice", label: "Alice" }],
    list: kind => [...records.values()].filter(record => record.kind === kind),
    get: (kind, id) => records.get(`${kind}/${id}`) || null,
    mutate: async (kind, id, patch, options) => { calls.mutate.push({ kind, id, patch, options }); return { id, kind, heads: ["n1"], values: patch }; },
    isCold: () => false,
    ...(access ? { access } : {}),
  };
  const app = {
    workspace: {
      on: () => ({}),
      trigger() {},
      onLayoutReady: () => { calls.layoutReady++; },
      getLeavesOfType: () => [],
      getActiveViewOfType: () => null,
    },
    vault: {
      getConfig: name => (name === "language" ? "en" : null),
      getMarkdownFiles: () => [...files.values()].map(entry => entry.file),
      getAbstractFileByPath: filePath => files.get(filePath)?.file || null,
      cachedRead: async file => { calls.reads.push(file.path); return files.get(file.path)?.text ?? ""; },
      on: () => ({}),
      adapter: { exists: async () => false },
    },
    metadataCache: { on: () => ({}), getFileCache: file => { const sections = files.get(file.path)?.sections; return sections ? { sections } : null; } },
    plugins: { plugins: { "orbit-identity": { api } } },
    loadLocalStorage: () => null,
    saveLocalStorage() {},
  };
  app[STARTUP_KEY] = {
    schedule: (task, options) => { calls.schedule.push({ task, options }); return new Promise(() => {}); },
    when: () => Promise.resolve(true), signal() {}, reached: () => false, mark: label => { calls.marks.push(label); },
  };
  app[CHANGES_KEY] = { publish() {}, subscribe: () => () => {} };
  const trace = new Set();
  const PluginClass = loadDecisionModule("plugin.js", obsidian, {}, { trace });
  const plugin = new PluginClass(app);
  return { doc, obsidian, records, calls, files, api, app, plugin, trace };
}

describe("Orbit Decisions plugin (plugin.js)", () => {
  it("selecting a slash suggestion never erases text synced over the original command", () => {
    const { app, plugin, obsidian } = createWorld();
    let suggest;
    plugin.registerEditorSuggest = value => { suggest = value; };
    plugin.onload();
    const file = new obsidian.TFile("Notes/Test.md"), editor = createEditor("/vote");
    app.workspace.getActiveViewOfType = () => ({ editor, file });
    editor.setCursor({ line: 0, ch: 5 });
    suggest.context = { file, editor, ...suggest.onTrigger(editor.getCursor(), editor, file) };
    editor.replaceRange("New text\n", { line: 0, ch: 0 });
    suggest.selectSuggestion({ id: "vote" });
    assert.equal(editor.getValue(), "New text\n/vote");
    plugin.onunload();
  });

  it("a slash suggestion on a protected page is refused with the typed command still in the note", () => {
    const { app, plugin, obsidian } = createWorld({ access: { can: () => ({ ok: false, reason: "protected", enforced: true }) } });
    let suggest;
    plugin.registerEditorSuggest = value => { suggest = value; };
    plugin.onload();
    const file = new obsidian.TFile("Guides/Test.md"), editor = createEditor("/vote");
    app.workspace.getActiveViewOfType = () => ({ editor, file });
    app.workspace.getLeavesOfType = () => [{ view: { editor, file } }];
    editor.setCursor({ line: 0, ch: 5 });
    suggest.context = { file, editor, ...suggest.onTrigger(editor.getCursor(), editor, file) };
    for (const id of ["vote", "decision"]) suggest.selectSuggestion({ id });
    assert.equal(editor.getValue(), "/vote");
    assert.equal(plugin.modals.size, 0);
    plugin.onunload();
  });

  it("onload schedules the block index at idle through the startup scheduler and never waits for layout-ready itself", () => {
    const world = createWorld();
    world.plugin.onload();
    assert.equal(world.calls.layoutReady, 0);
    assert.deepEqual(world.calls.schedule.map(entry => [entry.options.label, entry.options.priority]), [["decisions:homes", "idle"]]);
    assert.equal(world.calls.schedule[0].options.signal, world.plugin.lifetime.signal);
    assert.deepEqual(world.calls.marks, ["decisions:onload-end"]);
    world.plugin.onunload();
    assert.equal(world.plugin.lifetime.signal.aborted, true, "unload withdraws the work it scheduled");
  });

  it("onload evaluates neither the decision dialog, the forms, the agent requests, the quick vote nor the card", () => {
    const world = createWorld();
    world.plugin.onload();
    for (const lazy of ["dialog/shell.js", "modals.js", "agent.js", "blocks.js", "card.js", "ui.js", "vote-view.js"]) {
      assert.equal(world.trace.has(`orbit-decisions/src/${lazy}`), false, `${lazy} waits for its first use`);
    }
  });

  it("a held decision is counted, disambiguated and refused as not ready, including after a thaw", async () => {
    const { plugin, api, records, calls } = createWorld();
    plugin.onload();
    const held = { id: ID, kind: "decision", hold: "newer" }, other = ID.replace("1111-4", "1112-4");
    const entry = decisionRecord({ id: other });
    records.set(`decision/${other}`, entry);
    let heldNow = true;
    api.held = (kind, id) => kind ? heldNow && kind === "decision" && id === ID ? held : null : { records: heldNow ? [held, { kind: "ballot", id: `${other}--bob` }] : [] };
    const query = await plugin.request({ operation: "decision.query" });
    assert.deepEqual([query.count, query.held], [1, 1]);
    await assert.rejects(plugin.request({ operation: "decision.get", id: ID.slice(0, 8) }), { detail: "ambiguous" });
    const reason = { code: "NOT_READY", detail: "held", message: /newer Orbit build/ };
    for (const id of [ID, ID.slice(0, 16)]) {
      await assert.rejects(plugin.request({ operation: "decision.get", id }), reason);
      await assert.rejects(plugin.request({ operation: "decision.end", id, expectedHeads: [] }), reason);
    }
    await assert.rejects(plugin.vote(ID, ["a"]), /newer Orbit build/);
    heldNow = false;
    api.isCold = (_, id) => !heldNow && id === ID;
    api.thaw = async () => { heldNow = true; };
    await assert.rejects(plugin.request({ operation: "decision.get", id: ID }), reason);
    assert.equal(calls.mutate.length, 0);
    plugin.onunload();
  });

  it("a one-click ballot on a decision shaped as a review is refused, also while Identity lists no review row for it", async () => {
    const world = createWorld();
    world.plugin.onload();
    world.records.set(`decision/${ID}`, decisionRecord({ title: "审阅：Agent page", options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Revise" }] }));
    await assert.rejects(() => world.plugin.vote(ID, ["approve"]), /Answer a review on its page/);
    assert.deepEqual(world.calls.mutate, []);
  });

  it("a member's first one-click ballot is written against an empty head list, so a ballot synced meanwhile is never overwritten", async () => {
    const world = createWorld();
    world.plugin.onload();
    world.records.set(`decision/${ID}`, decisionRecord());
    await world.plugin.vote(ID, ["a"]);
    assert.deepEqual(world.calls.mutate.map(({ kind, options }) => [kind, { ...options, beforeWrite: typeof options.beforeWrite }]),
      [["ballot", { expectedHeads: [], beforeWrite: "function" }]]);
  });

  it("a write relies on the journal's own load instead of reloading Identity first, while an agent request reloads it", async () => {
    const world = createWorld();
    world.plugin.onload();
    world.records.set(`decision/${ID}`, decisionRecord());
    await world.plugin.vote(ID, ["a"]);
    assert.equal(world.calls.refresh, 0);
    await world.plugin.request({ operation: "decision.get", id: ID });
    assert.equal(world.calls.refresh, 1);
  });

  it("locate finds a vote nested in a list before the first scan by running the index's scan, reading each note once", async () => {
    const world = createWorld({ notes: {
      "Notes/list.md": { text: `- Topic\n  \`\`\`orbit-decision\n  {"id":"${ID}"}\n  \`\`\`\n`, sections: [{ type: "list" }] },
      "Notes/plain.md": { text: "Nothing here", sections: [{ type: "paragraph" }] },
    } });
    world.plugin.onload();
    assert.deepEqual(await world.plugin.locate(ID), { path: "Notes/list.md", line: 1 });
    assert.deepEqual(world.calls.reads, ["Notes/list.md", "Notes/list.md"], "one read by the scan, one by locate for the line");
    assert.equal(world.plugin.homes.scanned, true);
    world.plugin.onunload();
  });
});

describe("background loads and messages of the plugin", () => {
  it("after a failed warm, repeated warms of that decision wait a minute, and an explicit retry goes at once", async () => {
    const world = createWorld();
    world.plugin.onload();
    const thaws = [];
    world.api.thaw = spec => { thaws.push(spec); return Promise.reject(new Error("Pack missing")); };
    const realNow = Date.now;
    let now = Date.parse("2026-11-20T12:00:00.000Z");
    Date.now = () => now;
    try {
      assert.equal(await world.plugin.warmDecision(ID), false);
      assert.equal(world.plugin.warmDecision(ID), null, "a view's next render does not read the pack again");
      now += 60000;
      assert.equal(await world.plugin.warmDecision(ID), false);
      assert.equal(await world.plugin.warmDecision(ID, { retry: true }), false);
      assert.equal(thaws.length, 3);
    } finally {
      Date.now = realNow;
    }
  });

  it("when a decision's block comes, goes or turns up in Git, the other plugins hear its record through orbit-collab:changed, once and only while the plugin runs", async () => {
    const world = createWorld(), triggered = [];
    let drawn = 0;
    world.app.workspace.trigger = (name, detail) => triggered.push([name, detail]);
    world.plugin.onload();
    world.plugin.renderers.add({ refreshSoon() { drawn++; }, unload() {} });
    const { homes } = world.plugin, learn = ids => { homes.set("Notes/gone.md", ids); homes.tell(); };
    learn([ID]);
    learn([ID]);
    assert.deepEqual(triggered.splice(0), [["orbit-collab:changed", { keys: [`decision/${ID}`], places: [] }]]);
    assert.equal(drawn, 1);
    world.plugin.onunload();
    learn([]);
    assert.deepEqual([triggered, drawn], [[], 1]);
  });

  function chineseMessages() {
    const { source } = createSandbox(createMockObsidian());
    source("orbit-decisions/src/plugin.js");
    const i18n = source("orbit-core/runtime/i18n.js");
    i18n.configureI18n({ language: "zh-CN" });
    return { i18n, errors: source("orbit-decisions/src/providers.js") };
  }

  it("an error message without a translation shows the generic catalog text in Chinese, and the message itself in English", () => {
    const { i18n, errors } = chineseMessages();
    assert.equal(errors.errorMessage(new Error("Some low-level refusal.")), i18n.t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept."));
    assert.equal(errors.errorMessage(new Error("Unknown ballot option.")), "未知的投票选项。");
    assert.equal(errors.errorMessage(new Error(`Record ${ID} is gone.`)).includes(ID), false, "record IDs never reach the screen");
    i18n.configureI18n({ language: "en" });
    assert.equal(errors.errorMessage(new Error("Some low-level refusal.")), "Some low-level refusal.");
  });
  it("every refusal that the record rules give a decision or ballot write reads in Chinese", () => {
    const { i18n, errors } = chineseMessages();
    const refusals = new Set();
    const refusalOf = run => { try { run(); } catch (error) { refusals.add(error.message); } };
    const OTHER_ID = "22222222-2222-4222-8222-222222222222";
    const bad = { bad: true };
    const decision = { ...decisionRecord().values, owner: "alice" };
    const ballot = { decisionId: ID, choices: ["a"], otherText: "", withdrawn: false, owner: "bob" };
    const at = "2026-11-20T00:00:00.000Z";
    const event = (id, actor, patch, parents = []) => ({ id, actor, at, parents, patch });
    for (const [kind, values] of [["decision", decision], ["ballot", ballot]]) {
      for (const field of Object.keys(values)) refusalOf(() => coreConstants.validateFields(kind, { [field]: bad }));
      refusalOf(() => coreConstants.validateFields(kind, {}, true));
      refusalOf(() => coreConstants.validateFields(kind, { unknownField: "" }));
    }
    refusalOf(() => coreConstants.validateFields("decision", { options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }));
    refusalOf(() => coreConstants.validateFields("decision", { ...decision, outcome: "c" }, true));
    refusalOf(() => coreConstants.validateFields("decision", { links: [{ kind: "decision", relation: "related", target: OTHER_ID }, { kind: "decision", relation: "related", target: OTHER_ID }] }));
    refusalOf(() => coreConstants.validateRecord("decision", ID, { links: [{ kind: "decision", relation: "related", target: ID }] }));
    refusalOf(() => coreConstants.project("decision", ID, [event("e1", "alice", decision), event("e2", "bob", { title: "Taken over" }, ["e1"])]));
    refusalOf(() => coreConstants.project("decision", ID, [event("e1", "alice", decision), event("e2", "alice", { owner: "bob" }, ["e1"])]));
    refusalOf(() => coreConstants.project("ballot", `${ID}--bob`, [event("b1", "bob", ballot), event("b2", "carol", { choices: ["b"] }, ["b1"])]));
    refusalOf(() => coreConstants.project("ballot", `${ID}--bob`, [event("b1", "bob", ballot), event("b2", "bob", { decisionId: OTHER_ID }, ["b1"])]));
    refusalOf(() => coreConstants.project("ballot", `${ID}--carol`, [event("b1", "bob", ballot)]));
    assert.ok(refusals.size >= 30, `expected the field, owner and identity refusals, got ${refusals.size}`);
    const generic = i18n.t("The action could not be completed. Review the current item and diagnostics before retrying; your input is kept.");
    const untranslated = [...refusals].filter(message => errors.errorMessage(new Error(message)) === generic || i18n.t(message) === message);
    assert.deepEqual(untranslated, []);
  });
  it("every refusal that the journal gives a decision write reads in Chinese", async () => {
    const { i18n } = chineseMessages();
    const { dialogHost, decisionValues, DECISION_ID } = require("./helpers/dialogs-host.cjs");
    const host = await dialogHost();
    await host.decision();
    const refusals = new Set();
    const refusalOf = async run => { try { await run(); } catch (error) { refusals.add(error.message); } };
    const { journal } = host.device;
    await refusalOf(() => journal.mutate("decision", "not-a-decision-id", decisionValues()));
    await refusalOf(() => journal.mutate("decision", DECISION_ID, {}));
    await refusalOf(() => journal.mutate("decision", DECISION_ID, { priority: "high" }, { expectedHeads: [] }));
    const bob = host.another({ actor: "bob" });
    await bob.journal.refresh();
    await refusalOf(() => bob.journal.mutate("decision", DECISION_ID, { priority: "high" }));
    refusals.add(coreConstants.TIEBREAK_IGNORED);
    assert.deepEqual([...refusals].sort(), [
      "A tie-break record from someone other than the tie-breaker was ignored.",
      "Invalid record kind or ID.",
      "Supply changed fields only; owner is managed by identity.",
      "This record changed during your action. Refresh and review before saving; your draft is not discarded.",
      "You can edit only your own record.",
    ]);
    assert.deepEqual([...refusals].filter(message => i18n.t(message) === message), []);
  });
});

describe("where a vote's block may go (blocks.js)", () => {
  const obsidian = createMockObsidian();
  const blocks = loadDecisionModule("blocks.js", obsidian);
  const appFor = (file, editor, access = null) => ({
    vault: { getAbstractFileByPath: filePath => (filePath === file.path ? file : null) },
    workspace: { getLeavesOfType: () => [{ view: { file, editor } }] },
    plugins: { plugins: { "orbit-identity": { api: {
      version: 1, workspace: { version: 1 }, getActor: () => "alice", refresh: async () => {}, list: () => [], get: () => null, mutate: async () => null, errors: () => [],
      ...(access ? { access } : {}),
    } } } },
  });

  const RULED = { can: () => ({ ok: false, enforced: true, reason: "rule", owners: ["carol", "dave"] }) };
  const judgedBySync = (before, after) => guard.judgeChange({ before, after, actor: "alice", members: new Set(["alice", "bob"]), decisionOf: () => ({ exists: true, deleted: false, owner: "alice" }) });
  const LIST_NOTE = "Pick one\n- A\n- B\n";
  const listRange = { from: { line: 0, ch: 0 }, to: { line: 2, ch: 3 } };

  it("a vote's block goes into a note whose folder rules refuse the member, because Orbit Sync lets exactly that block out", () => {
    const file = new obsidian.TFile("Team/Rules.md");
    for (const [text, line] of [["Intro\n", 1], ["Intro\n\n- item\n", 2], ["Intro\n\n> quoted\n", 2]]) {
      const editor = createEditor(text);
      editor.setCursor({ line, ch: editor.getLine(line).length });
      const source = blocks.commandSource(appFor(file, editor, RULED), editor, { file, editor });
      assert.equal(source.path, "Team/Rules.md");
      blocks.insertBlock(source, ID);
      assert.equal(judgedBySync(text, editor.getValue()).exempt, true, editor.getValue());
    }
    const loading = { can: () => ({ ok: false, enforced: true, reason: "loading", owners: ["carol"] }) };
    const editor = createEditor("Intro\n");
    editor.setCursor({ line: 1, ch: 0 });
    assert.throws(() => blocks.commandSource(appFor(file, editor, loading), editor, { file, editor }), /still loading/);
    const protectedPage = { can: () => ({ ok: false, reason: "protected", enforced: true }) };
    assert.throws(() => blocks.commandSource(appFor(file, editor, protectedPage), editor, { file, editor }), e => e.code === "access");
  });

  it("a page whose own permission leaves the member out still takes the member's vote, but not a vote in place of its list", () => {
    const file = new obsidian.TFile("Team/Own.md"), ownerOnly = { can: () => ({ ok: false, enforced: true, reason: "document", owners: ["carol"] }) };
    const editor = createEditor("Intro\n");
    editor.setCursor({ line: 1, ch: 0 });
    blocks.insertBlock(blocks.commandSource(appFor(file, editor, ownerOnly), editor, { file, editor }), ID);
    assert.equal(judgedBySync("Intro\n", editor.getValue()).exempt, true, editor.getValue());
    const list = createEditor(LIST_NOTE);
    assert.throws(() => blocks.captureSource(appFor(file, list, ownerOnly), list, { file, editor: list }, { range: listRange, replace: true }), error => error.code === "access");
  });

  it("turning a list into a vote takes the list out of the note, so a note whose folder rules refuse the member refuses it and names the people in charge", () => {
    const file = new obsidian.TFile("Team/Rules.md");
    const editor = createEditor(LIST_NOTE);
    assert.throws(() => blocks.captureSource(appFor(file, editor, RULED), editor, { file, editor }, { range: listRange, replace: true }), error => error.code === "access" && error.message === "{owners} in charge · you cannot edit this note"
      && /^@carol(, |、)@dave$/.test(error.values.owners) && error.owners.join() === "carol,dave");
    const allowed = blocks.captureSource(appFor(file, editor, { can: () => ({ ok: true }) }), editor, { file, editor }, { range: listRange, replace: true });
    blocks.insertBlock(allowed, ID);
    assert.equal(judgedBySync(LIST_NOTE, editor.getValue()).exempt, false, "Orbit Sync would hold the list's removal");
    const advisory = { can: () => ({ ok: false, enforced: false, reason: "rule", owners: ["carol"] }) };
    const fresh = createEditor(LIST_NOTE);
    assert.equal(blocks.captureSource(appFor(file, fresh, advisory), fresh, { file, editor: fresh }, { range: listRange, replace: true }).path, "Team/Rules.md", "rules that are not enforced never block");
  });

  it("while the folder rules still load, turning a list into a vote waits for them and says so instead of naming anyone in charge", () => {
    const file = new obsidian.TFile("Team/Rules.md");
    const editor = createEditor(LIST_NOTE);
    const loading = { can: () => ({ ok: false, enforced: true, reason: "loading", owners: ["carol"] }) };
    assert.throws(() => blocks.captureSource(appFor(file, editor, loading), editor, { file, editor }, { range: listRange, replace: true }), error => error.code === "access" && error.message === "Access rules are still loading. Wait a moment and try again.");
  });

  it("an agent's vote goes into a ruled note with the @ line Orbit Sync lets out, and one that Orbit Sync would hold there is refused before anything is written", async () => {
    const { DecisionRequests } = loadDecisionModule("agent.js", obsidian);
    const NOTE = "# Rules\n\nIntro\n\n- item\n";
    const create = async (insert, mention, access = RULED) => {
      const file = new obsidian.TFile("Team/Rules.md"), records = new Map();
      let text = NOTE;
      const api = {
        version: 1, workspace: { version: 1 }, getActor: () => "alice", refresh: async () => {}, errors: () => [], list: () => [],
        getMembers: () => [{ id: "alice" }, { id: "bob" }], get: (kind, id) => records.get(id) || null,
        mutate: async (kind, id, values) => { records.set(id, { id, kind, values: { ...values, owner: "alice" }, heads: ["h1"] }); return records.get(id); }, access,
      };
      const host = new DecisionRequests();
      host.active = true;
      host.app = {
        vault: { configDir: ".obsidian", getAbstractFileByPath: filePath => (filePath === file.path ? file : null), read: async () => text, process: async (target, edit) => { text = edit(text); return text; } },
        metadataCache: { isUserIgnored: () => false }, workspace: { getLeavesOfType: () => [] }, plugins: { plugins: { "orbit-identity": { api } } },
      };
      host.enqueue = action => action();
      host.describeDecision = (_, record, { reference }) => ({ id: record.id, reference });
      try { return { created: await host.createVote(api, { values: { title: "Pick", options: ["A", "B"] }, insert, ...(mention === undefined ? {} : { mention }) }), text, writes: records.size }; }
      catch (error) { return { error, text, writes: records.size, wanted: placeBlock(NOTE, insert, { block: blocks.decisionBlock(ID), mention: host.mentionLine(mention) }).text }; }
    };
    for (const [insert, mention] of [[{ path: "Team/Rules.md" }], [{ path: "Team/Rules.md" }, "all"], [{ path: "Team/Rules.md" }, ["bob", "alice"]], [{ path: "Team/Rules.md", after: "item" }]]) {
      const result = await create(insert, mention);
      assert.equal(result.error, undefined, `${JSON.stringify([insert, mention])}: ${result.error?.message}`);
      assert.equal(result.created.decision.reference, "Team/Rules.md");
      assert.equal(judgedBySync(NOTE, result.text).exempt, true, result.text);
    }
    for (const [insert, mention] of [[{ path: "Team/Rules.md" }, ["carol"]], [{ path: "Team/Rules.md" }, ["all"]], [{ path: "Team/Rules.md", after: "item" }, ["bob"]]]) {
      const result = await create(insert, mention);
      assert.equal(result.error?.code, "access", `${JSON.stringify([insert, mention])}: ${result.error?.message}`);
      assert.match(result.error.message, /in charge · you cannot edit this note$/);
      assert.deepEqual([result.writes, result.text], [0, NOTE], "nothing was written");
      assert.equal(judgedBySync(NOTE, result.wanted).exempt, false, result.wanted);
    }
    for (const reason of ["protected", "loading"]) {
      const result = await create({ path: "Team/Rules.md" }, undefined, { can: () => ({ ok: false, enforced: true, reason }) });
      assert.deepEqual([result.error?.code, result.writes, result.text], ["access", 0, NOTE], reason);
    }
    const open = await create({ path: "Team/Rules.md" }, ["carol"], { can: () => ({ ok: true }) });
    assert.equal(open.error, undefined, "where the member may edit, any @ line goes in");
  });

  it("a command at the end of a fence's or comment's opening line is refused, and at the end of its closing line it is allowed", () => {
    const lines = ["Intro", "```js", "let x = 1;", "```", "<!-- note", "hidden", "-->", "Outro"];
    const file = new obsidian.TFile("Notes/edges.md");
    const at = line => {
      const editor = createEditor(lines.join("\n"));
      editor.setCursor({ line, ch: lines[line].length });
      return () => blocks.commandSource(appFor(file, editor), editor, { file, editor });
    };
    assert.throws(at(1), /cannot go into front matter, a code block or a comment/);
    assert.throws(at(2), /cannot go into front matter, a code block or a comment/);
    assert.equal(at(3)().from.line, 3);
    assert.throws(at(4), /cannot go into front matter, a code block or a comment/);
    assert.equal(at(6)().from.line, 6);
    assert.equal(at(7)().from.line, 7);
  });

  it("a block under a list item continues the item at its content column, whatever the item's text", () => {
    assert.equal(blocks.lineInsertPrefix("1. 1"), "   ");
    assert.equal(blocks.lineInsertPrefix("10. 10"), "    ");
    assert.equal(blocks.lineInsertPrefix("- -"), "  ");
    assert.equal(blocks.lineInsertPrefix("- [ ] task"), "  ");
    assert.equal(blocks.lineInsertPrefix("-      far"), "  ");
    assert.equal(blocks.lineInsertPrefix("> 2) two"), ">    ");
  });
});

describe("the vote's limits (blocks.js)", () => {
  const lists = loadDecisionModule("blocks.js", createMockObsidian());
  const journalAccepts = values => { try { coreConstants.validateFields("decision", values); return true; } catch { return false; } };
  const options = (count, length = 1) => Array.from({ length: count }, (_, index) => ({ id: `o-${index}`, label: `${index}`.padEnd(length, "x") }));

  it("the question and option limits of a vote equal the journal's", () => {
    for (const length of [lists.QUESTION_MAX_CHARS, lists.QUESTION_MAX_CHARS + 1]) {
      const title = "q".repeat(length);
      assert.equal(!lists.checkVote(title, ["a", "b"]), journalAccepts({ title }), `a question of ${length} characters`);
    }
    for (const count of [lists.VOTE_OPTIONS_MAX, lists.VOTE_OPTIONS_MAX + 1]) {
      const list = options(count);
      assert.equal(!lists.checkVote("Q", list.map(item => item.label)), journalAccepts({ options: list }), `${count} options`);
    }
    for (const length of [lists.OPTION_LABEL_MAX_CHARS, lists.OPTION_LABEL_MAX_CHARS + 1]) {
      const list = [...options(1, length), { id: "z", label: "z" }];
      assert.equal(!lists.checkVote("Q", list.map(item => item.label)), journalAccepts({ options: list }), `a label of ${length} characters`);
    }
  });
});

it("Decision discussion replies and retries survive an update on the same device for the same account only", () => {
  const { app, api, plugin } = createWorld(), store = new Map(), topic = "decision:" + ID;
  app.loadLocalStorage = key => store.get(key) ?? null;
  app.saveLocalStorage = (key, value) => store.set(key, value);
  plugin.onload();
  const post = { token: "abc", text: "Offline", state: "pending" };
  plugin.commentDrafts.set(topic, { text: "Typed", pendingPosts: [post] });
  assert.equal(plugin.hasUnsavedWork(), true);
  post.state = "failed";
  assert.equal(plugin.hasUnsavedWork(), false);
  plugin.onunload();
  const next = new plugin.constructor(app);
  next.onload();
  api.getActor = () => "bob";
  assert.ok(!next.commentDrafts.has(topic));
  api.getActor = () => "alice";
  const restored = next.commentDrafts.get(topic);
  assert.equal(restored?.text, "Typed");
  assert.equal(restored.pendingPosts[0].text, "Offline");
  assert.ok([...store.keys()].every(k => !k.startsWith("orbit-comments-")));
  next.onunload();
});
