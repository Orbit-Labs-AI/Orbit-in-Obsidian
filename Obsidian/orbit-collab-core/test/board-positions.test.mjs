import { test } from "node:test";
import assert from "node:assert/strict";
import { startVault } from "./helpers/task-pages.mjs";

const NOW = "2026-12-23T09:00:00.000Z", EARLIER = "2026-12-23T08:00:00.000Z", CHANGED = "orbit-board-layout:changed";
const [OWN_DEVICE, BOBS_DEVICE] = [1, 2].map(n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const [CARD, OTHER, GONE] = [1, 2, 3].map(n => `0000000${n}-0000-4000-8000-000000000000`);
const line = (id, x, at = NOW) => JSON.stringify({ id, x, y: 8, at }) + "\n";

async function whiteboard(t, { own = "", bobs = "" } = {}) {
  const f = await startVault(t, { now: NOW }), { BoardPositions } = f.source("orbit-collab-core/board-positions.js"), { app } = f.service, events = [];
  app.plugins.plugins["orbit-identity"] = { api: { deviceId: () => OWN_DEVICE } };
  app.workspace.on(CHANGED, () => events.push(CHANGED));
  f.service.existenceCheck = () => id => id !== GONE;
  const boards = new BoardPositions(f.service), folder = boards.boardFolder();
  const files = { own: `${folder}/alice--${OWN_DEVICE}.jsonl`, bobs: `${folder}/bob--${BOBS_DEVICE}.jsonl` };
  for (const [path, text] of [[files.own, own], [files.bobs, bobs]]) if (text) f.disk.outside.write(path, text);
  return { ...f, boards, events, files, seen: async () => (await boards.boardLayout()).nodes.map(({ id, x }) => [id, x]) };
}

test("a moved card is written into this device's file only, and the position of a task known to be gone goes with it", async t => {
  const bobs = line(CARD, 100, EARLIER) + line(OTHER, 200), f = await whiteboard(t, { own: line(GONE, 300), bobs });
  assert.deepEqual(await f.seen(), [[CARD, 100], [OTHER, 200], [GONE, 300]]);
  const result = await f.boards.setBoardLayout({ nodes: [{ id: CARD, x: 160, y: 8, at: NOW }] });
  assert.deepEqual([result.path, result.changed], [f.files.own, true]);
  assert.deepEqual([f.disk.text(f.files.own), f.disk.text(f.files.bobs)], [line(CARD, 160), bobs]);
  assert.deepEqual(await f.seen(), [[CARD, 160], [OTHER, 200]]);
  assert.deepEqual(f.events, [CHANGED]);
});

test("what a pull brings is told once, when it has settled, and not again while no card moves", async t => {
  const f = await whiteboard(t, { bobs: line(CARD, 100) }), { revision } = await f.boards.boardLayout();
  const pull = async text => {
    f.disk.outside.write(f.files.bobs, text);
    for (let i = 0; i < 3; i++) { f.boards.boardFileChanged(f.files.bobs); await f.clock.advance(100); }
  };
  await pull(line(CARD, 240));
  assert.deepEqual(f.events, [], "the files are still arriving");
  await f.clock.advance(300);
  assert.deepEqual(f.events, [CHANGED]);
  assert.deepEqual([await f.seen(), (await f.boards.boardLayout()).revision], [[[CARD, 240]], revision + 1]);
  await pull(line(CARD, 240) + "\n");
  await f.clock.advance(300);
  f.boards.boardFileChanged("Notes/a.md");
  await f.clock.advance(300);
  assert.deepEqual(f.events, [CHANGED]);
});

test("two moves in a row are written one after the other, and one that still waits when the account changes is refused", async t => {
  const f = await whiteboard(t), move = (id, x) => f.boards.setBoardLayout({ nodes: [{ id, x, y: 8, at: NOW }] });
  await Promise.all([move(CARD, 1), move(OTHER, 2)]);
  assert.deepEqual(await f.seen(), [[CARD, 1], [OTHER, 2]]);
  const late = move(CARD, 9);
  f.service.actor = "bob";
  await assert.rejects(late, /Identity changed/);
  assert.deepEqual(await f.seen(), [[CARD, 1], [OTHER, 2]]);
});

test("after the end neither a waiting timer nor a late event tells anybody anything", async t => {
  const f = await whiteboard(t, { bobs: line(CARD, 100) });
  f.boards.boardFileChanged(f.files.bobs);
  f.service.disposed = true;
  f.boards.dispose();
  f.boards.boardFileChanged(f.files.bobs);
  await f.clock.advance(1000);
  assert.deepEqual(f.events, []);
});
