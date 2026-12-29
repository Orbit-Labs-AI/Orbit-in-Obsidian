import {
  chats,
  clearNext,
  nextOf,
  nexts,
  readingOf,
  readings,
  turns,
  type Turn,
} from "../../contracts/alphaino.ts";
import {
  eraseRows,
  type EraseCopyScrubber,
  type EraseDependentResolver,
  type TargetRef,
} from "../../contracts/erase.ts";
import type { Context, Rec } from "../../kernel/index.ts";

function allTurns(context: Context): readonly Turn[] {
  const byKey = new Map<string, Turn>();
  for (const row of context.all(turns)) byKey.set(row.turn, row);
  for (const row of context.deletedOf(turns)) {
    if (!byKey.has(row.turn)) byKey.set(row.turn, row);
  }
  return [...byKey.values()];
}

function hasReading(context: Context, key: ReturnType<typeof readingOf>): boolean {
  return context.get(readings, key) !== undefined || context.deleted(readings, key) !== undefined;
}

export function createAlphainoChatDependents(context: Context): EraseDependentResolver {
  return {
    dependents(keys) {
      const chatSet = new Set(keys);
      if (!chatSet.size) return [];
      const deps: TargetRef[] = [];
      const seen = new Set<string>();
      for (const turn of allTurns(context)) {
        if (!turn.chat || !chatSet.has(turn.chat)) continue;
        const turnId = turns.id + "/" + turn.turn;
        if (!seen.has(turnId)) {
          seen.add(turnId);
          deps.push({ of: turns.id, key: turn.turn });
        }
        if (turn.request) {
          const readingKey = readingOf(turn.request);
          const readingId = readings.id + "/" + readingKey;
          if (!seen.has(readingId) && hasReading(context, readingKey)) {
            seen.add(readingId);
            deps.push({ of: readings.id, key: readingKey });
          }
        }
      }
      return deps;
    },
    attachments(keys) {
      const chatSet = new Set(keys);
      if (!chatSet.size) return [];
      const files = new Set<string>();
      for (const turn of allTurns(context)) {
        if (!turn.chat || !chatSet.has(turn.chat)) continue;
        for (const file of turn.files) {
          if (file.name) files.add(file.name);
        }
      }
      return [...files];
    },
  };
}

export function createAlphainoTurnDependents(context: Context): EraseDependentResolver {
  return {
    dependents(keys) {
      const turnSet = new Set(keys);
      if (!turnSet.size) return [];
      const deps: TargetRef[] = [];
      const seen = new Set<string>();
      for (const turn of allTurns(context)) {
        if (!turnSet.has(turn.turn) || !turn.request) continue;
        const readingKey = readingOf(turn.request);
        const readingId = readings.id + "/" + readingKey;
        if (!seen.has(readingId) && hasReading(context, readingKey)) {
          seen.add(readingId);
          deps.push({ of: readings.id, key: readingKey });
        }
      }
      return deps;
    },
    attachments(keys) {
      const turnSet = new Set(keys);
      if (!turnSet.size) return [];
      const files = new Set<string>();
      for (const turn of allTurns(context)) {
        if (!turnSet.has(turn.turn)) continue;
        for (const file of turn.files) {
          if (file.name) files.add(file.name);
        }
      }
      return [...files];
    },
  };
}

function nextMatches(row: Rec<typeof nexts>, chatNextKeys: ReadonlySet<string>, targetKeys: ReadonlySet<string>): boolean {
  if (chatNextKeys.has(row.next)) return true;
  for (const handle of row.about) {
    if (handle.on.to === "item" && targetKeys.has(handle.on.item)) return true;
    if (handle.on.to === "file" && targetKeys.has(handle.on.file)) return true;
  }
  return false;
}

export function createAlphainoEraseCopy(context: Context): EraseCopyScrubber {
  return eraseRows<Rec<typeof nexts>>(context, {
    all: () => context.all(nexts),
    current: row => context.get(nexts, row.next),
    matches(targets) {
      const targetKeys = new Set<string>();
      const chatNextKeys = new Set<string>();
      for (const target of targets) {
        if (!target.id) continue;
        targetKeys.add(target.id);
        if (target.in === chats.id) chatNextKeys.add(nextOf(target.id));
      }
      return row => nextMatches(row, chatNextKeys, targetKeys);
    },
    remove: (caller, row) => caller.call(clearNext, {
      chat: row.next.startsWith("next:") ? row.next.slice("next:".length) : row.next,
    }, { expect: row.$.revision }),
  });
}
