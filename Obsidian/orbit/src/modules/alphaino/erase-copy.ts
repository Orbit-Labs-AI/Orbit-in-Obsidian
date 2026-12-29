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
import type {
  EraseCopyScrubber,
  EraseDependentResolver,
  EraseRecordTarget,
  TargetRef,
} from "../../contracts/erase.ts";
import { Refusal, type Context, type Rec } from "../../kernel/index.ts";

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
  const findMatchingRows = (targets: readonly EraseRecordTarget[]): Rec<typeof nexts>[] => {
    const targetKeys = new Set<string>();
    const chatNextKeys = new Set<string>();
    for (const target of targets) {
      if (!target.id) continue;
      targetKeys.add(target.id);
      if (target.in === chats.id) chatNextKeys.add(nextOf(target.id));
    }
    if (!targetKeys.size) return [];
    const matched: Rec<typeof nexts>[] = [];
    for (const row of context.all(nexts)) {
      if (nextMatches(row, chatNextKeys, targetKeys)) matched.push(row);
    }
    return matched;
  };

  return {
    count(targets) {
      return findMatchingRows(targets).length;
    },
    async scrub(targets, signal) {
      signal.throwIfAborted();
      const matched = findMatchingRows(targets);
      let scrubbed = 0;
      for (const initial of matched) {
        signal.throwIfAborted();
        const chat = initial.next.startsWith("next:") ? initial.next.slice("next:".length) : initial.next;
        for (let tries = 0; tries < 3; tries++) {
          const current = context.get(nexts, initial.next);
          if (!current) break;
          try {
            await context.work.run({ lane: "now", from: context.own }, async caller => {
              await caller.call(clearNext, { chat }, { expect: current.$.revision });
            });
            scrubbed++;
            break;
          } catch (error) {
            if (error instanceof Refusal && (error.code === "changed" || error.code === "stale") && tries < 2) continue;
            throw error;
          }
        }
      }
      return { scrubbed };
    },
  };
}
