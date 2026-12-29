import { cardOf, graphLimits, oldPlaceWriter, type places } from "../../contracts/graph.ts";
import type { OldKind, Reading } from "../../contracts/old-records.ts";
import { oldLines, plain, timeOf, UUID } from "../../shared/old.ts";

const board = /^(?:(?:Collaboration\/state|Agent\/collaboration|Collaboration)\/boards\/default\/([a-z\d-]+)|Orbit\/data\/state\/whiteboard)--([\da-f-]+)\.jsonl$/i;
const bad = { zh: "无法读取旧白板上的卡片位置。", en: "This card position on the old canvas could not be read." };
type Move = { x: number; y: number; at: string; path: string; person: string | null };
function newer(next: Move, last: Move, until: number) {
  const a = timeOf(next.at), b = timeOf(last.at);
  if ((a > until) !== (b > until)) return b > until;
  return a !== b ? a > b : JSON.stringify([next.x, next.y, next.path]) > JSON.stringify([last.x, last.y, last.path]);
}

export const oldPlaces: OldKind<typeof places> = {
  feature: "graph.positions", writer: oldPlaceWriter,
  accepts: path => board.test(path),
  async *read(source): AsyncGenerator<Reading<typeof places>> {
    const moves = new Map<string, Move>(), until = source.movedAt ? timeOf(source.movedAt) + 86_400_000 : Infinity;
    for await (const { path, text } of source.files()) {
      const [, login, device] = board.exec(path)!;
      const person = source.person(login ?? "me");
      for (const { words, value, line } of oldLines(text)) {
        if (line % 128 === 0) await source.pause();
        if (!UUID.test(device!) || !plain(value) || typeof value.id !== "string" || !UUID.test(value.id) ||
          typeof value.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value.at) || !Number.isFinite(timeOf(value.at)) ||
          typeof value.x !== "number" || typeof value.y !== "number" || Math.max(Math.abs(value.x), Math.abs(value.y)) > graphLimits.plane) {
          yield { unread: true, remark: { is: "damaged", says: bad, path, words, line } };
          continue;
        }
        const move = { x: value.x, y: value.y, at: value.at, path, person }, prior = moves.get(value.id);
        if (!prior || newer(move, prior, until)) moves.set(value.id, move);
      }
    }
    for (const [id, { x, y, at, path, person }] of moves) {
      yield { key: cardOf(`task:${id}`), record: {
        from: source.edition + ":board", place: path, at, ...(person && { by: { person } }), values: { at: { x, y } },
      } };
    }
  },
};
