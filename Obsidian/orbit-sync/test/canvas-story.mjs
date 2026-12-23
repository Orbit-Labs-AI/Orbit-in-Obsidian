import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { canvasText } from "../../orbit-testkit/obsidian/canvas-view.mjs";
import { createRandom } from "../../orbit-testkit/random.mjs";

const PATH = "Board.canvas", FAILURES = { read: ["readFile", "EBUSY"], write: ["writeFile", "EBUSY"], cut: ["writeFile", "ENOSPC"] };
const card = (id, more = {}) => ({ id, type: "text", text: "text of " + id, x: 0, y: 0, width: 250, height: 60, ...more });
const START = canvasText({ nodes: ["a", "b", "c", "d"].map(id => card(id)), edges: [{ id: "ab", fromNode: "a", fromSide: "right", toNode: "b", toSide: "left" }] });
const LAYOUTS = [value => canvasText(value), value => JSON.stringify(value, null, 2) + "\n", value => JSON.stringify(value)];
const read = text => { try { return JSON.parse(text); } catch { return null; } };
const valueOf = text => { const { nodes, edges } = read(text) || {}, byId = list => Object.fromEntries((list || []).map(item => [item.id, Object.fromEntries(Object.entries(item).sort())])); return { nodes: byId(nodes), edges: byId(edges), count: (nodes || []).length }; };

export async function live(seed, { length = 40, trace = [] } = {}) {
  const random = createRandom(seed), host = createObsidian({ canvas: true, files: { [PATH]: START } }), { app, clock, disk, vault, obsidian } = await host.start(), start = clock.now();
  const { source } = host.sandbox(), { OpenNotes } = source("orbit-sync/src/open-notes.js"), { joinNote } = source("orbit-sync/src/note-merge.js"), { gate } = disk, { perform } = gate, file = vault.getFileByPath(PATH);
  const pause = ms => new Promise(resolve => { clock.setTimeout(resolve, ms); }), say = line => { trace.push(((clock.now() - start) / 1000).toFixed(2) + " " + line); }, slow = random.pick([0, 5, 60, 400]);
  gate.perform = async (...args) => { if (slow) await pause(random.int(0, slow)); return perform(...args); };
  const records = [], cards = new Map(["a", "b", "c", "d"].map(id => [id, { touched: new Set(), removed: new Set(), undone: false }])), words = new Map(), arrows = new Map(), places = new Map(), team = { head: START, synced: START, remote: START, layout: random.pick(LAYOUTS) };
  const engine = { heldConflicts: { open: async (path, disputes) => disputes.map(({ conflict, other }) => { records.push(JSON.stringify([conflict, other])); return String(records.length); }), close: async () => {} }, locate: async () => {}, markDirty() {} };
  const notes = new OpenNotes({ app, active: true, log: null, engine }), release = notes.guard(obsidian.MarkdownView), leaves = [];
  const touch = (id, who) => { if (!cards.has(id)) cards.set(id, { touched: new Set(), removed: new Set(), undone: false }); const known = cards.get(id); known.touched.add(who); known.again ||= known.removed.size > 0; };
  const open = async kind => { const leaf = app.workspace.getLeaf(kind); await leaf.openFile(file); if (leaf.view.file) leaves.push(leaf); };
  const lastTab = new Map(), isBusyElsewhere = (view, { id }) => { const last = lastTab.get(id); if (last && last.view !== view && clock.now() - last.at < 9000) return true; lastTab.set(id, { view, at: clock.now() }); return false; };
  let serial = 0, isOver = false;

  const ownIn = view => { const { nodes, edges } = valueOf(view.getViewData()), text = Object.values(nodes).map(node => node.text).join("\n"); return { nodes, edges, has: word => text.includes(word) }; };
  function step(view, name) {
    const before = ownIn(view), isForeign = id => !cards.get(id)?.removed.has("member");
    const foreign = Object.keys(before.nodes).filter(id => id.startsWith("T") && isForeign(id)), foreignWords = [...words].filter(([word, { id }]) => !word.startsWith("M") && isForeign(id) && before.has(word)).map(([word]) => word);
    view.canvas[name]();
    const after = ownIn(view);
    say("member: " + name);
    for (const id of foreign) assert.ok(after.nodes[id], name + " takes the team's card " + id + " away");
    for (const word of foreignWords) assert.ok(after.has(word), name + " takes the team's word " + word + " away");
    for (const [id, known] of cards) {
      if (!id.startsWith("T") && Boolean(before.nodes[id]) !== Boolean(after.nodes[id])) known.undone = true;
      if (before.nodes[id] && after.nodes[id] && JSON.stringify(before.nodes[id]) !== JSON.stringify(after.nodes[id])) touch(id, "member");
    }
    for (const [word, known] of words) if (word.startsWith("M") && before.has(word) !== after.has(word)) known.undone = true;
    for (const id of new Set([...Object.keys(before.edges), ...Object.keys(after.edges)])) if (Boolean(before.edges[id]) !== Boolean(after.edges[id]) && arrows.has(id)) arrows.get(id).undone = true;
    places.clear();
  }
  const MEMBER = [
    [6, async view => { const id = "M" + ++serial; touch(id, "member"); say("member: draws " + id); view.canvas.createTextNode({ id, pos: { x: random.int(0, 500), y: 0 }, text: "text of " + id }); }],
    [6, async (view, node) => {
      if (!node || isBusyElsewhere(view, node)) return;
      const word = "Mword" + ++serial + "x", editor = node.startEditing();
      words.set(word, { id: node.id, undone: false });
      touch(node.id, "member");
      say("member: types " + word + " in " + node.id);
      editor.setCursor({ line: 0, ch: Infinity });
      for (const letter of " " + word) { if (view.canvas.nodes.get(node.id) !== node) { words.get(word).undone = true; break; } editor.replaceSelection(letter, "input.type"); await pause(random.int(20, 200)); }
      if (random.bool()) node.blur();
      isBusyElsewhere(view, node);
    }],
    [4, async (view, node) => {
      if (!node || isBusyElsewhere(view, node)) return;
      const drag = view.canvas.dragNode(node), x = random.int(1, 900);
      for (let i = 1; i <= 4; i++) { drag.move({ x: x * i / 4, y: 0 }); await pause(random.int(10, 700)); }
      if (random.bool(0.2)) { drag.cancel(); say("member: cancels a drag of " + node.id); return; }
      touch(node.id, "member");
      say("member: drops " + node.id + " at " + node.x);
      if (view.canvas.nodes.get(node.id) === node) places.set(node.id, node.x);
      drag.drop();
    }],
    [2, async (view, node) => {
      if (!node) return;
      const known = cards.get(node.id), versions = new Set(leaves.map(leaf => JSON.stringify(leaf.view.canvas && ownIn(leaf.view).nodes[node.id])));
      known.removed.add("member");
      known.again ||= versions.size > 1;
      say("member: removes " + node.id);
      view.canvas.deleteNode(node);
    }],
    [2, async (view, node) => {
      const other = random.pick([...view.canvas.nodes.values()]);
      if (!node || !other || other === node) return;
      const id = "Marrow" + ++serial, line = view.canvas.drawEdge(id, node);
      await pause(random.int(50, 900));
      if (view.canvas.nodes.get(other.id) !== other || view.canvas.nodes.get(node.id) !== node) { line.cancel(); return; }
      arrows.set(id, { from: node.id, to: other.id, undone: false });
      say("member: draws the arrow " + id + " from " + node.id + " to " + other.id);
      line.drop(other);
    }],
    [2, async view => step(view, "undo")], [1, async view => step(view, "redo")],
    [2, async view => { say("member: saves"); void view.save().catch(() => {}); }],
    [1, async () => { if (leaves.length < 3) { say("member: opens another tab"); await open(random.pick(["tab", "window"])); } }],
    [1, async view => { if (leaves.length > 1) { say("member: closes a tab"); const at = leaves.findIndex(leaf => leaf.view === view); await leaves.splice(at, 1)[0].detach().catch(() => {}); } }],
  ];
  async function member() {
    for (let i = 0; i < length; i++) {
      await pause(random.pick([5, 50, 300, 1000, 2500]));
      const { view } = random.pick(leaves);
      if (view.canvas) await random.weighted(MEMBER)(view, random.pick([...view.canvas.nodes.values()]));
    }
  }
  async function colleague() {
    for (let i = 0; i < length / 2; i++) {
      await pause(random.int(100, 5000));
      const value = read(team.remote), node = random.pick(value.nodes), kind = random.pick(["add", "add", "word", "word", "move", "remove"]), number = ++serial;
      if (kind === "add") { const id = "T" + number; touch(id, "team"); value.nodes.splice(random.int(0, value.nodes.length), 0, card(id)); say("team: adds " + id); }
      else if (!node) continue;
      else if (kind === "word") { const word = "Tword" + number + "x"; words.set(word, { id: node.id, undone: false }); touch(node.id, "team"); node.text += " " + word; say("team: writes " + word + " in " + node.id); }
      else if (kind === "move") { node.x = -number; touch(node.id, "team"); say("team: moves " + node.id); }
      else { cards.get(node.id).removed.add("team"); value.nodes = value.nodes.filter(item => item !== node); value.edges = value.edges.filter(({ fromNode, toNode }) => ![fromNode, toNode].includes(node.id)); say("team: removes " + node.id); }
      team.remote = team.layout(value);
    }
  }
  async function sync() {
    const { failed } = await notes.meetAll(), text = disk.text(PATH);
    if (failed.length || notes.isHalfWritten(PATH)) return;
    team.head = text;
    const { remote } = team, merged = remote === team.synced ? { text, conflicts: [] } : joinNote(PATH, team.synced, text, remote);
    if (merged.text !== text) {
      const isLanded = await vault.adapter.queue(async () => { if (disk.text(PATH) !== text) return false; disk.outside.write(PATH, merged.text); return true; });
      if (!isLanded) return;
      say("a pull lands");
    }
    records.push(...merged.conflicts.map(conflict => JSON.stringify(conflict)));
    Object.assign(team, { head: merged.text, synced: remote }, team.remote === remote ? { synced: merged.text, remote: merged.text } : {});
    await notes.meetAll();
  }
  async function syncs() { while (!isOver) { await pause(random.int(200, 6000)); await sync().catch(error => { say("a sync fails: " + error.message); }); } }
  async function faults() {
    for (let i = 0; i < 2 && random.bool(0.4); i++) {
      await pause(random.int(1000, 40000));
      const [op, code] = random.pick(Object.values(FAILURES));
      say("the next " + op + " fails with " + code);
      disk.faults.fail(op, { path: PATH, code });
    }
  }
  async function linker() {
    if (random.bool(0.5)) return;
    await pause(random.int(1000, 30000));
    const word = "Pword" + ++serial + "x";
    await vault.process(file, text => { const value = read(text), node = value?.nodes?.at(0); if (!node) return text; words.set(word, { id: node.id, undone: false }); touch(node.id, "plugin"); node.text += " " + word; say("a plugin writes " + word + " in " + node.id); return canvasText(value); }).catch(() => { words.delete(word); });
  }

  async function until(work) {
    let isDone = false;
    const done = work.finally(() => { isDone = true; });
    done.catch(() => {});
    while (!isDone) await clock.advance(1000).catch(error => { if (!/EBUSY|ENOSPC/.test(error.message)) throw error; });
    return done;
  }
  try {
    await until(open("tab"));
    if (random.bool(0.3)) await until(open("window"));
    const running = syncs();
    await until(Promise.all([member(), colleague(), faults(), linker()]));
    disk.faults.clear();
    say("everything comes to rest");
    await until(pause(36000));
    isOver = true;
    await until(running);
    await until(sync());
    check({ disk, leaves, team, cards, words, arrows, places, records });
    return { records: records.length, cards: cards.size };
  } catch (error) {
    error.message += "\n  seed " + seed + "\n  " + trace.join("\n  ");
    throw error;
  } finally {
    isOver = true;
    release();
    disk.faults.clear();
    await host.dispose().catch(() => {});
  }
}

function check({ disk, leaves, team, cards, words, arrows, places, records }) {
  const text = disk.text(PATH), value = valueOf(text), kept = records.join("\n");
  assert.ok(read(text), "the file is whole");
  assert.deepEqual(valueOf(team.head), value, "the team has what the disk has");
  for (const { view } of leaves) {
    assert.deepEqual(valueOf(view.getViewData()), value, "every tab shows the file");
    assert.ok(!view.dirty && !view.saving, "nothing is left to save");
  }
  assert.equal(value.count, Object.keys(value.nodes).length, "no card stands twice");
  for (const [id, { touched, removed, undone, again }] of cards) {
    if (!removed.size && !undone) assert.ok(value.nodes[id], "the card " + id + " is gone");
    if (removed.size === 1 && !undone && !again && [...touched].every(who => removed.has(who))) assert.ok(!value.nodes[id], "the removed card " + id + " is back");
  }
  for (const [word, { id, undone }] of words) {
    const known = cards.get(id);
    if (undone || known.undone || known.removed.size) continue;
    assert.ok(value.nodes[id].text.includes(word) || kept.includes(word), "the word " + word + " in " + id + " stands nowhere");
  }
  for (const [id, { from, to, undone }] of arrows) if (!undone && [from, to].every(end => value.nodes[end] && !cards.get(end).removed.size && !cards.get(end).undone)) assert.ok(value.edges[id], "the arrow " + id + " is gone");
  for (const [id, x] of places) if (value.nodes[id] && [...cards.get(id).touched].join() === "member") assert.equal(value.nodes[id].x, x, "the card " + id + " is where the member dropped it");
}
