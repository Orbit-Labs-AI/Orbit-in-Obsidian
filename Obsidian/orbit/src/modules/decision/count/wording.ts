import { compareMoments, formatMoment, parseMoment } from "./time.ts";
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

function sameStringList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const al = a?.length ?? 0;
  const bl = b?.length ?? 0;
  if (al !== bl) return false;
  for (let i = 0; i < al; i++) {
    if (a![i] !== b![i]) return false;
  }
  return true;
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
  if (!revisions || revisions.length === 0) {
    const policy = decision.wordingPolicy ?? "legacy-recheck";
    const defMs = parseMoment(decision.definitionChangedAt);
    const tallyMs = parseMoment(decision.tallyChangedAt);
    const edited = decision.definitionChangedAt ?? "";
    const state: WordingState = {
      id: "",
      epochId: "",
      acceptedIds: [],
      epochAt: edited,
      lastEditedAt: edited,
      title: decision.title,
      options: decision.options,
      mode: decision.mode ?? "single",
      allowOther: decision.allowOther ?? false,
      policy,
      conflicted: false,
    };
    return {
      state,
      acceptedSet: new Set<string>(),
      epochAtMs: defMs,
      lastEditedAtMs: defMs,
      tallyChangedAtMs: tallyMs,
      definitionChangedAtMs: defMs,
    };
  }

  const policy = decision.wordingPolicy ?? "strict";

  if (revisions.length === 1) {
    const only = revisions[0]!;
    const atMs = parseMoment(only.at);
    const acceptedSet = new Set<string>([only.id]);
    const state: WordingState = {
      id: only.id,
      epochId: only.id,
      acceptedIds: [only.id],
      epochAt: only.at,
      lastEditedAt: "",
      title: only.title,
      options: only.options,
      mode: only.mode,
      allowOther: only.allowOther,
      policy,
      conflicted: false,
    };
    return {
      state,
      acceptedSet,
      epochAtMs: atMs,
      lastEditedAtMs: NaN,
      tallyChangedAtMs: parseMoment(decision.tallyChangedAt),
      definitionChangedAtMs: parseMoment(decision.definitionChangedAt),
    };
  }

  const byId = new Map<string, WordingRevision>();
  const times = new Map<string, number>();
  for (let i = 0; i < revisions.length; i++) {
    const rev = revisions[i]!;
    byId.set(rev.id, rev);
    times.set(rev.id, parseMoment(rev.at));
  }

  const children = new Map<string, WordingRevision[]>();
  const inDegree = new Map<string, number>();
  for (const rev of byId.values()) {
    let deg = 0;
    const parents = rev.parents ?? [];
    for (let i = 0; i < parents.length; i++) {
      const pid = parents[i]!;
      if (!byId.has(pid) || pid === rev.id) continue;
      deg++;
      let list = children.get(pid);
      if (!list) {
        list = [];
        children.set(pid, list);
      }
      list.push(rev);
    }
    inDegree.set(rev.id, deg);
  }

  const ready: WordingRevision[] = [];
  for (const rev of byId.values()) {
    if ((inDegree.get(rev.id) ?? 0) === 0) ready.push(rev);
  }
  const ordered: WordingRevision[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => compareMoments(times.get(a.id) ?? NaN, times.get(b.id) ?? NaN, a.id, b.id));
    const cur = ready.shift()!;
    ordered.push(cur);
    const nextList = children.get(cur.id);
    if (nextList) {
      for (let i = 0; i < nextList.length; i++) {
        const ch = nextList[i]!;
        const left = (inDegree.get(ch.id) ?? 1) - 1;
        inDegree.set(ch.id, left);
        if (left === 0) ready.push(ch);
      }
    }
  }
  if (ordered.length < byId.size) {
    for (const rev of sortRevisions([...byId.values()], times)) {
      if (!ordered.includes(rev)) ordered.push(rev);
    }
  }

  interface EpochInfo {
    readonly epochId: string;
    readonly epochAtMs: number;
    readonly accepted: ReadonlySet<string>;
  }
  const epochs = new Map<string, EpochInfo>();
  let lastEditedAtMs = NaN;
  let tallyChangedAtMs = parseMoment(decision.tallyChangedAt);
  let definitionChangedAtMs = parseMoment(decision.definitionChangedAt);

  for (let i = 0; i < ordered.length; i++) {
    const rev = ordered[i]!;
    const revMs = times.get(rev.id) ?? NaN;
    const knownParents: WordingRevision[] = [];
    const rawParents = rev.parents ?? [];
    for (let p = 0; p < rawParents.length; p++) {
      const parent = byId.get(rawParents[p]!);
      if (parent && parent.id !== rev.id) knownParents.push(parent);
    }

    if (knownParents.length === 0) {
      epochs.set(rev.id, {
        epochId: rev.id,
        epochAtMs: revMs,
        accepted: new Set<string>([rev.id]),
      });
      continue;
    }

    const firstParent = knownParents[0]!;
    const firstEpoch = epochs.get(firstParent.id);
    let sameEpoch = Boolean(firstEpoch);
    let sameStruct = true;
    let changedContent = false;
    let changedTallyStruct = false;

    for (let p = 0; p < knownParents.length; p++) {
      const parent = knownParents[p]!;
      const pEpoch = epochs.get(parent.id);
      if (!pEpoch || !firstEpoch || pEpoch.epochId !== firstEpoch.epochId) sameEpoch = false;
      if (!sameWordingStructure(parent, rev)) {
        sameStruct = false;
        changedTallyStruct = true;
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
      for (let p = 0; p < knownParents.length; p++) {
        const pEpoch = epochs.get(knownParents[p]!.id);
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
      epochs.set(rev.id, {
        epochId: rev.id,
        epochAtMs: revMs,
        accepted: new Set<string>([rev.id]),
      });
      if (changedContent || !sameStruct || rev.kind === "substantive") {
        if (!Number.isFinite(definitionChangedAtMs) || revMs > definitionChangedAtMs) {
          definitionChangedAtMs = revMs;
        }
        if ((changedTallyStruct || policy === "strict") && (!Number.isFinite(tallyChangedAtMs) || revMs > tallyChangedAtMs)) {
          tallyChangedAtMs = revMs;
        }
      }
    }
  }

  const heads: WordingRevision[] = [];
  for (const rev of ordered) {
    const ch = children.get(rev.id);
    if (!ch || ch.length === 0) heads.push(rev);
  }
  const sortedHeads = sortRevisions(heads.length > 0 ? heads : ordered, times);
  let conflicted = false;
  if (sortedHeads.length > 1) {
    const ref = sortedHeads[0]!;
    for (let i = 1; i < sortedHeads.length; i++) {
      if (!sameWordingContent(ref, sortedHeads[i]!)) {
        conflicted = true;
        break;
      }
    }
  }

  const current = sortedHeads[sortedHeads.length - 1]!;
  const currentEpoch = epochs.get(current.id) ?? {
    epochId: current.id,
    epochAtMs: times.get(current.id) ?? NaN,
    accepted: new Set<string>([current.id]),
  };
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
