import { compareMoments, formatMoment, orderDag, parseMoment, sameStringList } from "./time.ts";
import {
  isHumanActor,
  type DecisionInput,
  type DecisionOption,
  type WordingRevision,
  type WordingState,
} from "./types.ts";

export interface ResolvedWording {
  readonly state: WordingState;
  readonly acceptedSet: ReadonlySet<string>;
  readonly epochAtMs: number;
  readonly lastEditedAtMs: number;
  readonly tallyChangedAtMs: number;
  readonly definitionChangedAtMs: number;
}

function sameOptionContent(a: DecisionOption, b: DecisionOption): boolean {
  return (
    a.id === b.id &&
    a.label === b.label &&
    (a.description ?? "") === (b.description ?? "") &&
    sameStringList(a.pros, b.pros) &&
    sameStringList(a.cons, b.cons)
  );
}

function sameWordingContent(a: WordingRevision, b: WordingRevision): boolean {
  if (a.title !== b.title || a.mode !== b.mode || a.allowOther !== b.allowOther) return false;
  if (a.options.length !== b.options.length) return false;
  for (let i = 0; i < a.options.length; i++) {
    if (!sameOptionContent(a.options[i]!, b.options[i]!)) return false;
  }
  return true;
}

function sameOptionStructure(a: readonly DecisionOption[], b: readonly DecisionOption[]): boolean {
  if (a.length !== b.length) return false;
  const ids = new Set<string>();
  for (let i = 0; i < a.length; i++) ids.add(a[i]!.id);
  for (let i = 0; i < b.length; i++) {
    if (!ids.has(b[i]!.id)) return false;
  }
  return ids.size === a.length;
}

function sameWordingStructure(a: WordingRevision, b: WordingRevision): boolean {
  return a.mode === b.mode && a.allowOther === b.allowOther && sameOptionStructure(a.options, b.options);
}

function sortRevisions(list: readonly WordingRevision[], times: ReadonlyMap<string, number>): WordingRevision[] {
  return [...list].sort((a, b) => compareMoments(times.get(a.id) ?? NaN, times.get(b.id) ?? NaN, a.id, b.id));
}

export function resolveWording(decision: DecisionInput): ResolvedWording {
  const revisions = decision.wordings;
  let tallyChangedAtMs = parseMoment(decision.tallyChangedAt);
  let definitionChangedAtMs = parseMoment(decision.definitionChangedAt);
  const policy = decision.wordingPolicy ?? (revisions?.length ? "strict" : "legacy-recheck");
  if (!revisions || revisions.length <= 1) {
    const only = revisions?.[0], source = only ?? decision;
    const id = only?.id ?? "", edited = decision.definitionChangedAt ?? "";
    const acceptedIds = only ? [only.id] : [];
    const state: WordingState = {
      id, epochId: id, acceptedIds,
      epochAt: only ? only.at : edited,
      lastEditedAt: only ? "" : edited,
      title: source.title,
      options: source.options,
      mode: source.mode ?? "single",
      allowOther: source.allowOther ?? false,
      policy,
      conflicted: false,
    };
    return {
      state,
      acceptedSet: new Set(acceptedIds),
      epochAtMs: only ? parseMoment(only.at) : definitionChangedAtMs,
      lastEditedAtMs: only ? NaN : definitionChangedAtMs,
      tallyChangedAtMs, definitionChangedAtMs,
    };
  }

  const { ordered, byId, times, children } = orderDag(revisions);

  interface EpochInfo {
    readonly epochId: string;
    readonly epochAtMs: number;
    readonly accepted: ReadonlySet<string>;
  }
  const epochs = new Map<string, EpochInfo>();
  let lastEditedAtMs = NaN;
  const ownEpoch = (epochId: string, epochAtMs: number): EpochInfo => ({ epochId, epochAtMs, accepted: new Set([epochId]) });

  for (const rev of ordered) {
    const revMs = times.get(rev.id) ?? NaN;
    const knownParents: WordingRevision[] = [];
    for (const id of rev.parents ?? []) {
      const parent = byId.get(id);
      if (parent && parent.id !== rev.id) knownParents.push(parent);
    }

    if (knownParents.length === 0) {
      epochs.set(rev.id, ownEpoch(rev.id, revMs));
      continue;
    }

    const firstParent = knownParents[0]!;
    const firstEpoch = epochs.get(firstParent.id);
    let sameEpoch = Boolean(firstEpoch);
    let sameStruct = true;
    let changedContent = false;

    for (const parent of knownParents) {
      const pEpoch = epochs.get(parent.id);
      if (!pEpoch || !firstEpoch || pEpoch.epochId !== firstEpoch.epochId) sameEpoch = false;
      if (!sameWordingStructure(parent, rev)) {
        sameStruct = false;
      }
      if (!sameWordingContent(parent, rev)) changedContent = true;
    }

    if (changedContent && (!Number.isFinite(lastEditedAtMs) || revMs > lastEditedAtMs)) {
      lastEditedAtMs = revMs;
    }

    const isValidTypo =
      rev.kind === "typo" &&
      isHumanActor(rev.by) &&
      sameEpoch &&
      sameStruct;

    if (isValidTypo && firstEpoch) {
      const merged = new Set<string>([rev.id]);
      for (const parent of knownParents) {
        const pEpoch = epochs.get(parent.id);
        if (pEpoch) {
          for (const id of pEpoch.accepted) merged.add(id);
        }
      }
      epochs.set(rev.id, {
        epochId: firstEpoch.epochId,
        epochAtMs: firstEpoch.epochAtMs,
        accepted: merged,
      });
    } else {
      epochs.set(rev.id, ownEpoch(rev.id, revMs));
      if (changedContent || !sameStruct || rev.kind === "substantive") {
        if (!Number.isFinite(definitionChangedAtMs) || revMs > definitionChangedAtMs) {
          definitionChangedAtMs = revMs;
        }
        if ((!sameStruct || policy === "strict") && (!Number.isFinite(tallyChangedAtMs) || revMs > tallyChangedAtMs)) {
          tallyChangedAtMs = revMs;
        }
      }
    }
  }

  const heads = ordered.filter(rev => !children.get(rev.id)?.length);
  const sortedHeads = sortRevisions(heads.length ? heads : ordered, times);
  const conflicted = sortedHeads.some(head => !sameWordingContent(sortedHeads[0]!, head));
  const current = sortedHeads.at(-1)!;
  const currentEpoch = epochs.get(current.id) ?? ownEpoch(current.id, times.get(current.id) ?? NaN);
  const acceptedIds = [...currentEpoch.accepted].sort();
  const state: WordingState = {
    id: current.id,
    epochId: currentEpoch.epochId,
    acceptedIds,
    epochAt: formatMoment(currentEpoch.epochAtMs),
    lastEditedAt: formatMoment(lastEditedAtMs),
    title: current.title,
    options: current.options,
    mode: current.mode,
    allowOther: current.allowOther,
    policy,
    conflicted,
  };
  return {
    state,
    acceptedSet: currentEpoch.accepted,
    epochAtMs: currentEpoch.epochAtMs,
    lastEditedAtMs,
    tallyChangedAtMs,
    definitionChangedAtMs,
  };
}
