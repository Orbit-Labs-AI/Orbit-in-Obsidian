"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, decisionValues, blockOf, DECISION_ID: ID, OTHER_DECISION_ID: OTHER, MINUTE } = require("./helpers/decision-host.cjs");

const REVIEW = { title: "审阅：Agent page", options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Revise" }] };
const GENERIC = "The action could not be completed. Review the current item and diagnostics before retrying; your input is kept.";
const access = answer => ({ can: () => answer });
const can = (reason, rest = {}) => access({ ok: false, enforced: true, reason, ...rest });

const withStartup = change => ({ app, startup }) => {
  const own = startup();
  Object.defineProperty(app, Symbol.for("orbit.startup.v1"), { value: { ...own, ...change(own) } });
};

async function noteHost(t, path, text, { rules = null, ...options } = {}) {
  const host = await decisionHost(t, { files: { [path]: text }, ...options });
  if (rules) host.api.access = rules;
  const view = await host.openNote(path), { editor } = view, blocks = host.source("orbit-decisions/src/blocks.js");
  const at = (line, ch = editor.getLine(line).length) => { editor.setCursor({ line, ch }); return blocks.commandSource(host.app, editor, view); };
  const take = range => blocks.captureSource(host.app, editor, view, { range, replace: true });
  return { host, view, editor, blocks, at, take };
}

describe("Orbit Decisions plugin (plugin.js)", () => {
  async function typedCommand(t, path, rules) {
    const { host, view, editor } = await noteHost(t, path, "/vote", { rules }), [suggest] = host.suggests;
    editor.setCursor({ line: 0, ch: 5 });
    suggest.context = { file: view.file, editor, ...suggest.onTrigger(editor.getCursor(), editor, view.file) };
    assert.equal(suggest.context.query, "vote");
    return { host, editor, suggest };
  }

  it("selecting a slash suggestion never erases text synced over the original command", async t => {
    const { host, editor, suggest } = await typedCommand(t, "Notes/Test.md");
    editor.replaceRange("New text\n", { line: 0, ch: 0 });
    suggest.selectSuggestion({ id: "vote" });
    await host.settle();
    assert.equal(editor.getValue(), "New text\n/vote");
    assert.ok(!host.quickVote());
  });

  it("a slash suggestion on a protected page is refused with the typed command still in the note", async t => {
    const { host, editor, suggest } = await typedCommand(t, "Guides/Test.md", can("protected"));
    for (const id of ["vote", "decision"]) suggest.selectSuggestion({ id });
    await host.settle();
    assert.equal(editor.getValue(), "/vote");
    assert.deepEqual([host.modals().length, Boolean(host.quickVote())], [0, false]);
  });

  it("onload schedules the block index at idle through the startup scheduler and never waits for layout-ready itself", async t => {
    const scheduled = [], marks = [];
    let waits = 0;
    const host = await decisionHost(t, { prepare: screen => {
      withStartup(own => ({
        schedule: (task, options) => { scheduled.push(options); return own.schedule(task, options); },
        mark: label => { marks.push(label); own.mark(label); },
      }))(screen);
      const { workspace } = screen.app, { onLayoutReady } = workspace;
      workspace.onLayoutReady = callback => { waits += 1; onLayoutReady.call(workspace, callback); };
    } });
    const { signal } = host.plugin.lifetime, own = scheduled.filter(({ label }) => label.startsWith("decisions:"));
    assert.equal(waits, 0);
    assert.deepEqual(own.map(({ label, priority }) => [label, priority]), [["decisions:homes", "idle"]]);
    assert.ok(own[0].signal === signal);
    assert.deepEqual(marks.filter(label => label.startsWith("decisions:")), ["decisions:onload-end"]);
    await host.kit.unload("orbit-decisions");
    assert.equal(signal.aborted, true, "unload withdraws the work it scheduled");
  });

  it("onload evaluates neither the decision dialog, the forms, the agent requests, the quick vote nor the card", async t => {
    const host = await decisionHost(t), loaded = host.loaded().filter(file => file.includes("/orbit-decisions/src/")).map(file => file.split("/src/")[1]);
    assert.ok(loaded.includes("plugin.js"));
    assert.deepEqual(["dialog/shell.js", "modals.js", "agent.js", "blocks.js", "card.js", "ui.js", "vote-view.js"].filter(name => loaded.includes(name)), []);
  });

  it("a held decision is counted, disambiguated and refused as not ready, including after a thaw", async t => {
    const host = await decisionHost(t), { api, plugin, request } = host, held = { id: ID, kind: "decision", hold: "newer" }, other = ID.replace("1111-4", "1112-4");
    await host.decision({}, other);
    let heldNow = true;
    api.held = (kind, id) => (kind ? (heldNow && kind === "decision" && id === ID ? held : null) : { records: heldNow ? [held, { kind: "ballot", id: `${other}--bob` }] : [] });
    const query = await request({ operation: "decision.query" });
    assert.deepEqual([query.count, query.held], [1, 1]);
    await assert.rejects(request({ operation: "decision.get", id: ID.slice(0, 8) }), { detail: "ambiguous" });
    const reason = { code: "NOT_READY", detail: "held", message: /newer Orbit build/ };
    for (const id of [ID, ID.slice(0, 16)]) {
      await assert.rejects(request({ operation: "decision.get", id }), reason);
      await assert.rejects(request({ operation: "decision.end", id, expectedHeads: [] }), reason);
    }
    await assert.rejects(plugin.vote(ID, ["a"]), /newer Orbit build/);
    heldNow = false;
    api.isCold = (_, id) => !heldNow && id === ID;
    api.thaw = async () => { heldNow = true; };
    await assert.rejects(request({ operation: "decision.get", id: ID }), reason);
    assert.equal(host.counts.mutate, 0);
  });

  it("a one-click ballot on a decision shaped as a review is refused, also while Identity lists no review row for it", async t => {
    const host = await decisionHost(t);
    await host.decision(REVIEW);
    await assert.rejects(host.plugin.vote(ID, ["approve"]), /Answer a review on its page/);
    assert.equal(host.counts.mutate, 0);
  });

  it("a member's first one-click ballot is written against an empty head list, so a ballot synced meanwhile is never overwritten", async t => {
    const host = await decisionHost(t), { mutate } = host.api, writes = [];
    host.api.mutate = (...args) => { writes.push(args); return mutate(...args); };
    await host.decision();
    await host.plugin.vote(ID, ["a"]);
    assert.deepEqual(writes.map(([kind, , , options]) => [kind, { ...options, beforeWrite: typeof options.beforeWrite }]), [["ballot", { expectedHeads: [], beforeWrite: "function" }]]);
  });

  it("a write relies on the journal's own load instead of reloading Identity first, while an agent request reloads it", async t => {
    const host = await decisionHost(t);
    await host.decision();
    await host.plugin.vote(ID, ["a"]);
    assert.equal(host.counts.refresh, 0);
    await host.request({ operation: "decision.get", id: ID });
    assert.equal(host.counts.refresh, 1);
  });

  it("locate finds a vote nested in a list before the first scan by running the index's scan, reading each note once", async t => {
    const nested = "- Topic\n" + blockOf(ID).replace(/^(?=.)/gm, "  "), idleNeverComes = withStartup(own => ({ schedule: (task, options) => (options.label === "decisions:homes" ? new Promise(() => {}) : own.schedule(task, options)) }));
    const host = await decisionHost(t, { prepare: idleNeverComes, files: { "Notes/list.md": nested, "Notes/plain.md": "Nothing here" } });
    const { vault, plugin } = host, { homes } = plugin, { cachedRead } = vault, reads = [];
    for (const known of [homes.byPath, homes.stamps]) known.clear();
    homes.byId = null;
    vault.cachedRead = file => { reads.push(file.path); return cachedRead.call(vault, file); };
    assert.deepEqual([homes.scanned, homes.ids().size], [false, 0], "metadata from the last start announces no note");
    assert.deepEqual(await plugin.locate(ID), { path: "Notes/list.md", line: 1 });
    assert.deepEqual(reads, ["Notes/list.md", "Notes/list.md"], "one read by the scan, one by locate for the line");
    assert.equal(homes.scanned, true);
  });
});

describe("background loads and messages of the plugin", () => {
  it("after a failed warm, repeated warms of that decision wait a minute, and an explicit retry goes at once", async t => {
    const host = await decisionHost(t), { plugin } = host, thaws = [];
    host.api.thaw = spec => { thaws.push(spec); return Promise.reject(new Error("Pack missing")); };
    assert.equal(await plugin.warmDecision(ID), false);
    assert.equal(plugin.warmDecision(ID), null, "a view's next render does not read the pack again");
    await host.advance(MINUTE);
    assert.equal(await plugin.warmDecision(ID), false);
    assert.equal(await plugin.warmDecision(ID, { retry: true }), false);
    assert.equal(thaws.length, 3);
  });

  it("when a decision's block comes, goes or turns up in Git, the other plugins hear its record through orbit-collab:changed, once and only while the plugin runs", async t => {
    const host = await decisionHost(t), { vault, plugin } = host, { homes } = plugin, heard = [];
    let drawn = 0;
    host.app.workspace.on("orbit-collab:changed", detail => heard.push(detail));
    plugin.renderers.add({ refreshSoon() { drawn += 1; }, unload() {} });
    const after = async work => { await work; await host.advance(100); return [heard.splice(0), drawn]; }, news = id => ({ keys: [`decision/${id}`], places: [] });
    const file = await vault.create("Plan.md", blockOf(ID));
    assert.deepEqual(await after(), [[news(ID)], 1]);
    assert.deepEqual(await after(vault.modify(file, "Intro\n\n" + blockOf(ID))), [[], 1]);
    assert.deepEqual(await after(vault.modify(file, "The vote is over.")), [[news(ID)], 2]);
    const learn = ids => { homes.set("Notes/gone.md", ids); homes.tell(); };
    assert.deepEqual(await after(learn([OTHER])), [[news(OTHER)], 3]);
    await host.kit.unload("orbit-decisions");
    learn([]);
    assert.deepEqual(await after(vault.modify(file, blockOf(ID))), [[], 3]);
  });

  async function chineseHost(t) {
    const host = await decisionHost(t, { language: "zh-CN" });
    return { host, i18n: host.source("orbit-core/runtime/i18n.js"), errors: host.source("orbit-decisions/src/providers.js"), rules: host.source("orbit-core/collab/core-constants.js") };
  }

  it("an error message without a translation shows the generic catalog text in Chinese, and the message itself in English", async t => {
    const { host, i18n, errors } = await chineseHost(t);
    assert.equal(errors.errorMessage(new Error("Some low-level refusal.")), i18n.t(GENERIC));
    assert.equal(errors.errorMessage(new Error("Unknown ballot option.")), "未知的投票选项。");
    assert.equal(errors.errorMessage(new Error(`Record ${ID} is gone.`)).includes(ID), false, "record IDs never reach the screen");
    await host.speak("en");
    assert.equal(errors.errorMessage(new Error("Some low-level refusal.")), "Some low-level refusal.");
  });

  it("every refusal that the record rules give a decision or ballot write reads in Chinese", async t => {
    const { i18n, errors, rules } = await chineseHost(t), refusals = new Set();
    const refusalOf = run => { try { run(); } catch (error) { refusals.add(error.message); } };
    const decision = { ...decisionValues({ allowOther: false }), links: [], owner: "alice" }, ballot = { decisionId: ID, choices: ["a"], otherText: "", withdrawn: false, owner: "bob" };
    const event = (id, actor, patch, parents = []) => ({ id, actor, at: "2026-11-20T00:00:00.000Z", parents, patch }), related = { kind: "decision", relation: "related" };
    for (const [kind, values] of [["decision", decision], ["ballot", ballot]]) {
      for (const field of Object.keys(values)) refusalOf(() => rules.validateFields(kind, { [field]: { bad: true } }));
      refusalOf(() => rules.validateFields(kind, {}, true));
      refusalOf(() => rules.validateFields(kind, { unknownField: "" }));
    }
    refusalOf(() => rules.validateFields("decision", { options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }));
    refusalOf(() => rules.validateFields("decision", { ...decision, outcome: "c" }, true));
    refusalOf(() => rules.validateFields("decision", { links: [{ ...related, target: OTHER }, { ...related, target: OTHER }] }));
    refusalOf(() => rules.validateRecord("decision", ID, { links: [{ ...related, target: ID }] }));
    refusalOf(() => rules.project("decision", ID, [event("e1", "alice", decision), event("e2", "bob", { title: "Taken over" }, ["e1"])]));
    refusalOf(() => rules.project("decision", ID, [event("e1", "alice", decision), event("e2", "alice", { owner: "bob" }, ["e1"])]));
    refusalOf(() => rules.project("ballot", `${ID}--bob`, [event("b1", "bob", ballot), event("b2", "carol", { choices: ["b"] }, ["b1"])]));
    refusalOf(() => rules.project("ballot", `${ID}--bob`, [event("b1", "bob", ballot), event("b2", "bob", { decisionId: OTHER }, ["b1"])]));
    refusalOf(() => rules.project("ballot", `${ID}--carol`, [event("b1", "bob", ballot)]));
    assert.ok(refusals.size >= 30, `expected the field, owner and identity refusals, got ${refusals.size}`);
    assert.deepEqual([...refusals].filter(message => errors.errorMessage(new Error(message)) === i18n.t(GENERIC) || i18n.t(message) === message), []);
  });

  it("every refusal that the journal gives a decision write reads in Chinese", async t => {
    const { host, i18n, rules } = await chineseHost(t), { journal } = host.device, bob = host.another("bob"), refusals = new Set([rules.TIEBREAK_IGNORED]);
    await host.decision();
    await bob.journal.refresh();
    for (const [writer, ...write] of [
      [journal, "not-a-decision-id", decisionValues()], [journal, ID, {}], [journal, ID, { priority: "high" }, { expectedHeads: [] }], [bob.journal, ID, { priority: "high" }],
    ]) await writer.mutate("decision", ...write).catch(error => refusals.add(error.message));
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
  const RULED = can("rule", { owners: ["carol", "dave"] }), PAGE = "Team/Rules.md";
  const LIST_NOTE = "Pick one\n- A\n- B\n", LIST = { from: { line: 0, ch: 0 }, to: { line: 2, ch: 3 } };
  const judgedBySync = (host, before, after) => host.source("orbit-sync/src/access-guard.js").judgeChange({ before, after, actor: "alice", members: new Set(["alice", "bob"]), decisionOf: () => ({ exists: true, deleted: false, owner: "alice" }) });

  it("a vote's block goes into a note whose folder rules refuse the member, because Orbit Sync lets exactly that block out", async t => {
    for (const [text, line] of [["Intro\n", 1], ["Intro\n\n- item\n", 2], ["Intro\n\n> quoted\n", 2]]) {
      const { host, editor, blocks, at } = await noteHost(t, PAGE, text, { rules: RULED }), source = at(line);
      assert.equal(source.path, PAGE);
      blocks.insertBlock(source, ID);
      assert.equal(judgedBySync(host, text, editor.getValue()).exempt, true, editor.getValue());
    }
    const { host, at } = await noteHost(t, PAGE, "Intro\n", { rules: can("loading", { owners: ["carol"] }) });
    assert.throws(() => at(1), /still loading/);
    host.api.access = can("protected");
    assert.throws(() => at(1), error => error.code === "access");
  });

  it("a page whose own permission leaves the member out still takes the member's vote, but not a vote in place of its list", async t => {
    const rules = can("document", { owners: ["carol"] }), { host, editor, blocks, at } = await noteHost(t, "Team/Own.md", "Intro\n", { rules });
    blocks.insertBlock(at(1), ID);
    assert.equal(judgedBySync(host, "Intro\n", editor.getValue()).exempt, true, editor.getValue());
    const list = await noteHost(t, "Team/Own.md", LIST_NOTE, { rules });
    assert.throws(() => list.take(LIST), error => error.code === "access");
  });

  it("turning a list into a vote takes the list out of the note, so a note whose folder rules refuse the member refuses it and names the people in charge", async t => {
    const { host, editor, blocks, take } = await noteHost(t, PAGE, LIST_NOTE, { rules: RULED });
    assert.throws(() => take(LIST), error => error.code === "access" && error.message === "{owners} in charge · you cannot edit this note"
      && /^@carol(, |、)@dave$/.test(error.values.owners) && error.owners.join() === "carol,dave");
    host.api.access = access({ ok: true });
    blocks.insertBlock(take(LIST), ID);
    assert.equal(judgedBySync(host, LIST_NOTE, editor.getValue()).exempt, false, "Orbit Sync would hold the list's removal");
    const advisory = await noteHost(t, PAGE, LIST_NOTE, { rules: access({ ok: false, enforced: false, reason: "rule", owners: ["carol"] }) });
    assert.equal(advisory.take(LIST).path, PAGE, "rules that are not enforced never block");
  });

  it("while the folder rules still load, turning a list into a vote waits for them and says so instead of naming anyone in charge", async t => {
    const { take } = await noteHost(t, PAGE, LIST_NOTE, { rules: can("loading", { owners: ["carol"] }) });
    assert.throws(() => take(LIST), error => error.code === "access" && error.message === "Access rules are still loading. Wait a moment and try again.");
  });

  it("an agent's vote goes into a ruled note with the @ line Orbit Sync lets out, and one that Orbit Sync would hold there is refused before anything is written", async t => {
    const NOTE = "# Rules\n\nIntro\n\n- item\n", list = { path: PAGE, after: "item" }, page = { path: PAGE };
    const create = async (insert, mention, rules = RULED) => {
      const host = await decisionHost(t, { files: { [PAGE]: NOTE }, members: ["alice", "bob"] });
      host.api.access = rules;
      const answer = await host.request({ operation: "decision.create", values: { title: "Pick", options: ["A", "B"] }, insert, ...(mention === undefined ? {} : { mention }) }).then(created => ({ created }), error => ({ error }));
      return { ...answer, host, text: host.disk.text(PAGE), votes: host.api.list("decision").length };
    };
    for (const [insert, mention] of [[page], [page, "all"], [page, ["bob", "alice"]], [list]]) {
      const { host, created, error, text } = await create(insert, mention);
      assert.equal(error, undefined, `${JSON.stringify([insert, mention])}: ${error?.message}`);
      assert.equal(created.decision.reference, PAGE);
      assert.equal(judgedBySync(host, NOTE, text).exempt, true, text);
    }
    for (const [insert, mention] of [[page, ["carol"]], [page, ["all"]], [list, ["bob"]]]) {
      const { host, error, text, votes } = await create(insert, mention);
      assert.equal(error?.detail, "access", `${JSON.stringify([insert, mention])}: ${error?.message}`);
      assert.match(error.message, /in charge · you cannot edit this note$/);
      assert.deepEqual([votes, text], [0, NOTE], "nothing was written");
      const { placeBlock } = host.source("orbit-core/collab/placement.js"), wanted = placeBlock(NOTE, insert, { block: blockOf(ID).trimEnd(), mention: host.plugin.mentionLine(mention) }).text;
      assert.equal(judgedBySync(host, NOTE, wanted).exempt, false, wanted);
    }
    for (const reason of ["protected", "loading"]) {
      const { error, text, votes } = await create(page, undefined, can(reason));
      assert.deepEqual([error?.detail, votes, text], ["access", 0, NOTE], reason);
    }
    const open = await create(page, ["carol"], access({ ok: true }));
    assert.equal(open.error, undefined, "where the member may edit, any @ line goes in");
  });

  it("a command at the end of a fence's or comment's opening line is refused, and at the end of its closing line it is allowed", async t => {
    const { at } = await noteHost(t, "Notes/edges.md", ["Intro", "```js", "let x = 1;", "```", "<!-- note", "hidden", "-->", "Outro"].join("\n"));
    for (const line of [1, 2, 4]) assert.throws(() => at(line), /cannot go into front matter, a code block or a comment/);
    for (const line of [3, 6, 7]) assert.equal(at(line).from.line, line);
  });

  it("a block under a list item continues the item at its content column, whatever the item's text", async t => {
    const host = await decisionHost(t), { lineInsertPrefix } = host.source("orbit-decisions/src/blocks.js");
    for (const [line, prefix] of [["1. 1", "   "], ["10. 10", "    "], ["- -", "  "], ["- [ ] task", "  "], ["-      far", "  "], ["> 2) two", ">    "]]) assert.equal(lineInsertPrefix(line), prefix, line);
  });
});

describe("the vote's limits (blocks.js)", () => {
  it("the question and option limits of a vote equal the journal's", async t => {
    const host = await decisionHost(t), limits = host.source("orbit-decisions/src/blocks.js"), { validateFields } = host.source("orbit-core/collab/core-constants.js");
    const accepts = values => { try { validateFields("decision", values); return true; } catch { return false; } };
    const options = (count, length = 1) => Array.from({ length: count }, (_, index) => ({ id: `o-${index}`, label: `${index}`.padEnd(length, "x") })), labels = list => list.map(item => item.label);
    for (const length of [limits.QUESTION_MAX_CHARS, limits.QUESTION_MAX_CHARS + 1]) {
      const title = "q".repeat(length);
      assert.equal(!limits.checkVote(title, ["a", "b"]), accepts({ title }), `a question of ${length} characters`);
    }
    for (const count of [limits.VOTE_OPTIONS_MAX, limits.VOTE_OPTIONS_MAX + 1]) assert.equal(!limits.checkVote("Q", labels(options(count))), accepts({ options: options(count) }), `${count} options`);
    for (const length of [limits.OPTION_LABEL_MAX_CHARS, limits.OPTION_LABEL_MAX_CHARS + 1]) {
      const list = [...options(1, length), { id: "z", label: "z" }];
      assert.equal(!limits.checkVote("Q", labels(list)), accepts({ options: list }), `a label of ${length} characters`);
    }
  });
});

it("Decision discussion replies and retries survive an update on the same device for the same account only", async t => {
  const host = await decisionHost(t), { plugin } = host, topic = `decision:${ID}`, post = { token: "abc", text: "Offline", state: "pending" };
  plugin.commentDrafts.set(topic, { text: "Typed", pendingPosts: [post] });
  assert.equal(plugin.hasUnsavedWork(), true);
  post.state = "failed";
  assert.equal(plugin.hasUnsavedWork(), false);
  const next = await host.update();
  host.device.as("bob");
  assert.ok(!next.commentDrafts.has(topic));
  host.device.as("alice");
  const restored = next.commentDrafts.get(topic);
  assert.deepEqual([restored?.text, restored?.pendingPosts[0].text], ["Typed", "Offline"]);
  assert.deepEqual(Object.keys(host.dom.localStorage).filter(key => key.includes("orbit-comments-")), []);
});
