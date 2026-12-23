import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites, isMemberName, isPunct, literalText } from "./helpers/source-walk.mjs";
import { callsOf, chainStart, itemsOf, traceAcross } from "./helpers/value-trace.mjs";

const SENDER_RULE = "An Orbit event that somebody waits for has a sender in the suite: a name that nobody triggers, or that its sender no longer uses, leaves the waiting code asleep for good.";
const EVENT_NAME = /^orbit-[a-z0-9-]+:[a-z0-9-]+$/;

function namesGivenTo(tree, verb) {
  const names = [];
  const followed = new Set();
  const models = tree.files.map(tree.modelOf);
  const calls = (caller, fn, { index }) => (fn.kind === "method"
    ? isMemberName(caller, index)
    : traceAcross(tree, caller, { start: chainStart(caller, index), end: index }).some(leaf => leaf.fn === fn && leaf.kind === "function"));
  const waiting = models.flatMap(model => callsOf(model, verb).filter(call => isMemberName(model, call.index)).map(call => ({ model, item: call.items[0], path: [] })));
  for (const { model, item, path } of waiting) {
    if (!item) continue;
    const spread = isPunct(model.tokens[item.start], "...");
    for (const leaf of traceAcross(tree, model, spread ? { start: item.start + 1, end: item.end } : item, spread ? [0, ...path] : path)) {
      if (leaf.kind === "text") names.push({ model: leaf.model, index: leaf.index, text: leaf.text });
      const step = leaf.kind === "parameter" && leaf.fn.name ? `${leaf.model.rel}:${leaf.fn.bodyStart}:${leaf.position}:${leaf.path.map(String)}` : "";
      if (!step || followed.has(step)) continue;
      followed.add(step);
      for (const caller of models) {
        if (!caller.text.includes(leaf.fn.name)) continue;
        for (const call of callsOf(caller, leaf.fn.name)) if (calls(caller, leaf.fn, call)) waiting.push({ model: caller, item: call.items[leaf.position], path: leaf.path });
      }
    }
  }
  return names;
}

function namesListedWith(tree, known, waits) {
  const traced = new Set(waits.map(({ model, index }) => model.tokens[model.enclosing[index]]));
  return tree.files.map(tree.modelOf).flatMap(model => {
    const lists = new Set();
    model.tokens.forEach((token, index) => {
      if (token.type !== "string" && token.type !== "template") return;
      const open = model.enclosing[index];
      if (isPunct(model.tokens[open], "[") && !traced.has(model.tokens[open]) && known.has(literalText(token))) lists.add(open);
    });
    return [...lists].flatMap(open => itemsOf(model, open)).flatMap(item => {
      const text = item && item.start === item.end ? literalText(model.tokens[item.start]) : null;
      return text === null ? [] : [{ model, index: item.start, text }];
    });
  });
}

function senderlessSites(tree) {
  const sent = new Set(namesGivenTo(tree, "trigger").map(({ text }) => text));
  const waits = namesGivenTo(tree, "on");
  const sites = new Map();
  for (const { model, index, text } of [...waits, ...namesListedWith(tree, sent, waits)]) {
    if (EVENT_NAME.test(text) && !sent.has(text)) sites.set(`${model.rel}:${index}:${text}`, { file: model.rel, line: model.lineOf(index), key: `waits for ${text}` });
  }
  return [...sites.values()];
}

describe("events and their senders", () => {
  it("the check finds planted waits without a sender: at once, in a loop, in pairs, behind a constant, a prefix, a helper of this or another module, a method, and in a list beside a known event", () => {
    const sites = senderlessSites(plantedTree({
      "orbit-board/src/planted.js": [
        "const { GONE, listen } = require(\"./names\");",
        "const LATE = Object.freeze([\"orbit-planted:late\", \"file-open\"]);",
        "const TOPICS = [\"planted:topic\", \"known:changed\"];",
        "class View {",
        "  start(ws) {",
        "    ws.on(\"orbit-planted:direct\", () => {});",
        "    ws.on(GONE, () => {});",
        "    for (const name of LATE) this.registerEvent(ws.on(name, () => this.run(\"orbit-planted:a-command\")));",
        "    for (const [name, act] of [[\"orbit-planted:pair\", () => this.run(\"orbit-planted:a-command\")], [\"layout-change\", () => {}]]) ws.on(name, act);",
        "    for (const topic of TOPICS) ws.on(`orbit-${topic}`, () => {});",
        "    const on = (source, name, act) => source?.on?.(name, act);",
        "    on(ws, \"orbit-planted:helper\", () => {});",
        "    this.watch([[ws, \"orbit-planted:method\", () => {}]]); listen(ws, \"orbit-planted:shared-helper\");",
        "  }",
        "  watch(pairs) { this.refs = pairs.map(([source, name, act]) => source?.on?.(name, act)); }",
        "}",
        "const wanted = { thread: [\"orbit-known:changed\", \"orbit-planted:listed\"] };",
      ],
      "orbit-board/src/names.js": "const GONE = \"orbit-planted:constant\";\nfunction listen(ws, name) { ws.on(name, () => {}); }\nmodule.exports = { GONE, listen };",
      "orbit-sync/src/planted.js": "class Sync { emit(...args) { this.ws.trigger(...args); } go() { this.emit(\"orbit-known:changed\", 1); } }",
    }));
    assert.deepEqual(sites.map(site => `${site.line} ${site.key}`).sort(), [
      "1 waits for orbit-planted:constant",
      "12 waits for orbit-planted:helper",
      "13 waits for orbit-planted:method",
      "13 waits for orbit-planted:shared-helper",
      "17 waits for orbit-planted:listed",
      "2 waits for orbit-planted:late",
      "3 waits for orbit-planted:topic",
      "6 waits for orbit-planted:direct",
      "9 waits for orbit-planted:pair",
    ]);
  });

  it("the check passes events whose sender goes through a constant of another module, a method or an own helper, and names that nobody waits for", () => {
    assert.deepEqual(senderlessSites(plantedTree({
      "orbit-board/src/planted.js": [
        "class View { start(ws) { for (const name of [\"orbit-known:changed\", \"orbit-known:pulled\", \"orbit-known:sent\", \"orbit-known:plain\"]) ws.on(name, () => {}); } }",
        "const open = app => app.commands.executeCommandById(\"orbit-planted:open\");",
      ],
      "orbit-core/runtime/names.js": "const CHANGED = \"orbit-known:changed\";\nmodule.exports = { CHANGED };",
      "orbit-sync/src/planted.js": [
        "const { CHANGED } = require(\"../../orbit-core/runtime/names\");",
        "class Sync {",
        "  announce(name, detail) { try { this.app.workspace.trigger(name, detail); } catch {} }",
        "  run(ws) { ws.trigger(CHANGED); this.announce(\"orbit-known:pulled\", {}); const send = name => ws.trigger?.(name); send(\"orbit-known:sent\"); ws.trigger(\"orbit-known:plain\"); }",
        "}",
      ],
    })), []);
  });

  it("only the event column of a route needs a sender, not the command dispatched by the listener", () => {
    const sites = senderlessSites(plantedTree({
      "orbit-board/src/routes.js": [
        "app.workspace.trigger('orbit-sync:pulled');",
        "const routes = [['orbit-sync:pulled', 'orbit-board:open-board'], ['orbit-sync:absent', 'orbit-board:close-board']];",
        "for (const [event, cmd] of routes) app.workspace.on(event, () => app.commands.executeCommandById(cmd));",
        "for (const [cmd, event] of [['orbit-board:open-board', 'orbit-sync:pulled']]) app.workspace.on(event, () => app.commands.executeCommandById(cmd));",
      ],
    }));
    assert.deepEqual(sites.map(site => site.key), ["waits for orbit-sync:absent"]);
  });

  it("versioned events require a sender for the version the listener uses", () => {
    const sites = senderlessSites(plantedTree({ "orbit-board/src/planted.js": [
      "ws.trigger('orbit-sync:changed-v1');",
      "for (const event of new Set(['orbit-sync:changed-v1', 'orbit-sync:changed-v2'])) ws.on(event, refresh);",
      "ws.on('orbit-sync2:changed', refresh);",
    ] }));
    assert.deepEqual(sites.map(site => site.key), ["waits for orbit-sync:changed-v2", "waits for orbit-sync2:changed"]);
  });

  it(SENDER_RULE, t => {
    const result = checkSites(t, { check: "event-without-sender", rule: SENDER_RULE, sites: senderlessSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });
});
