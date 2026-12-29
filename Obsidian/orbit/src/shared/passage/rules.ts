import type {
  AskHistory,
  Choice,
  Evidence,
  FileKey,
  Kept,
  Old,
  PassageBlock,
  PassageEngine,
  PassagePorts,
  PassageSpan,
  PassageTree,
  Spot,
  StandOptions,
  Standing,
  Step,
  Target,
  TrailResult,
  TrailStart,
  Wanted,
} from "./types.ts";

export const limits = {
  whole: 4_000,
  head: 2_900,
  tail: 1_100,
  beside: 200,
  heading: 300,
  headings: 6,
  candidates: 5,
  versions: 32,
  rounds: 3,
  shareEvery: 10_000,
} as const;

function splitsSurrogate(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) return false;
  const high = text.charCodeAt(at - 1);
  const low = text.charCodeAt(at);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
}

function safeStart(text: string, at: number): number {
  const clamped = Math.max(0, Math.min(text.length, at));
  return splitsSurrogate(text, clamped) ? clamped + 1 : clamped;
}

function safeEnd(text: string, at: number): number {
  const clamped = Math.max(0, Math.min(text.length, at));
  return splitsSurrogate(text, clamped) ? clamped - 1 : clamped;
}

export function sliceSafe(text: string, rawFrom: number, rawTo: number): string {
  const from = safeStart(text, rawFrom);
  const to = safeEnd(text, rawTo);
  return to > from ? text.slice(from, to) : "";
}

export function fileOfPlace(place: string): FileKey {
  const slash = place.indexOf("/");
  return (slash < 0 ? place : place.slice(0, slash)) as FileKey;
}

function distinctTokens(text: string): number {
  const matches = text.toLowerCase().match(/[\p{sc=Han}]|[\p{L}\p{N}]+/gu);
  return matches ? new Set(matches).size : 0;
}

export function createPassageEngine<
  TBlock extends PassageBlock,
  TTree extends PassageTree<TBlock>,
  TPlace extends string,
>(ports: PassagePorts<TBlock, TTree, TPlace>): PassageEngine<TBlock, TTree, TPlace> {
  const { placeOf, find, follow, spanOf, spotOf, digest } = ports;

  const blocksOf = (spot: Spot<TBlock>): Spot<TBlock> => spotOf(spot.blocks, spot.section);

  const wordsAt = (tree: TTree, spot: Spot<TBlock>): string => {
    const { from, to } = spanOf(tree, spot);
    return tree.text.slice(from, to);
  };

  const rowRestTag = "r";

  function rowOfCellSpot(tree: TTree, spot: Spot<TBlock>): TBlock | null {
    if (spot.blocks.length !== 1 || spot.blocks[0].kind !== "cell") return null;
    const row = tree.locate(spot.blocks[0]).parent;
    return row?.kind === "row" ? row : null;
  }

  function restDigest(tree: TTree, outer: PassageSpan, inner: PassageSpan): string {
    return digest.short(`${tree.text.slice(outer.from, inner.from)}\0${tree.text.slice(inner.to, outer.to)}`);
  }

  function rowRest(tree: TTree, spot: Spot<TBlock>, row: TBlock): string {
    const inner = spot.words ?? spanOf(tree, blocksOf(spot));
    return rowRestTag + restDigest(tree, spanOf(tree, spotOf([row], false)), inner).slice(0, 15);
  }

  function restAt(tree: TTree, spot: Spot<TBlock>): string {
    const row = rowOfCellSpot(tree, spot);
    if (row) return rowRest(tree, spot, row);
    if (!spot.words) return "";
    return restDigest(tree, spanOf(tree, blocksOf(spot)), spot.words);
  }

  function sameRest(tree: TTree, spot: Spot<TBlock>, expected: string): boolean {
    if (expected.startsWith(rowRestTag)) {
      const row = rowOfCellSpot(tree, spot);
      return row !== null && rowRest(tree, spot, row) === expected;
    }
    if (!spot.words) return expected === "";
    return restDigest(tree, spanOf(tree, blocksOf(spot)), spot.words) === expected;
  }

  function headingsAt(tree: TTree, at: number): string[] {
    const open: { level: number; text: string }[] = [];
    const limit = Math.min(tree.text.length, at + 1);
    for (const block of tree.blocks(0, limit)) {
      if (block.kind !== "heading" || typeof block.level !== "number") continue;
      const loc = tree.locate(block);
      if (loc.from > at) continue;
      while (open.length > 0 && open[open.length - 1]!.level >= block.level) open.pop();
      const raw = tree.text.slice(loc.from, loc.to).replace(/^#+\s*/, "");
      open.push({ level: block.level, text: sliceSafe(raw, 0, limits.heading) });
    }
    return open.map(entry => entry.text);
  }

  function nameOf<TVersion extends string>(evidence: Evidence<TPlace, TVersion>): string {
    const spanTag = evidence.span ? `${evidence.span.from}:${evidence.span.to}` : "";
    return digest.short(`${evidence.version}|${evidence.place}|${spanTag}|${evidence.sum}|${evidence.rest}`);
  }

  function evidenceOf<TVersion extends string>(
    tree: TTree,
    file: FileKey,
    spot: Spot<TBlock> | null,
    version: TVersion,
  ): Evidence<TPlace, TVersion> {
    if (!spot) {
      return {
        version,
        place: placeOf(tree, file, null),
        around: null,
        span: null,
        words: "",
        end: "",
        length: 0,
        before: "",
        after: "",
        headings: [],
        sum: "",
        rest: "",
      };
    }
    const span = spanOf(tree, spot);
    const text = tree.text.slice(span.from, span.to);
    const long = text.length > limits.whole;
    return {
      version,
      place: placeOf(tree, file, spot),
      around: spot.words ? placeOf(tree, file, blocksOf(spot)) : null,
      span: { from: span.from, to: span.to },
      words: long ? sliceSafe(text, 0, limits.head) : text,
      end: long ? sliceSafe(text, text.length - limits.tail, text.length) : "",
      length: text.length,
      before: sliceSafe(tree.text, span.from - limits.beside, span.from),
      after: sliceSafe(tree.text, span.to, span.to + limits.beside),
      headings: headingsAt(tree, span.from).slice(-limits.headings),
      sum: digest.short(text),
      rest: restAt(tree, spot),
    };
  }

  function stepOf<TVersion extends string>(
    tree: TTree,
    file: FileKey,
    version: TVersion,
    basis: Evidence<TPlace, TVersion>,
    spot: Spot<TBlock>,
    sure: boolean,
  ): Step<TPlace, TVersion> {
    if (spot.words && spot.blocks.length > 1) {
      const owner = spotAt(tree, spot.words);
      if (owner?.blocks.length === 1) spot = spotOf(owner.blocks, false, spot.words);
    }
    const span = spanOf(tree, spot);
    return {
      of: nameOf(basis),
      version,
      place: placeOf(tree, file, spot),
      around: spot.words ? placeOf(tree, file, blocksOf(spot)) : null,
      span: { from: span.from, to: span.to },
      blocks: digest.short(wordsAt(tree, blocksOf(spot))),
      sure,
    };
  }

  function ownerOf(tree: TTree, block: TBlock): TBlock {
    const loc = tree.locate(block);
    if (
      loc.parent
      && loc.index === 0
      && block.kind === "paragraph"
      && (loc.parent.kind === "item" || loc.parent.kind === "footnote")
    ) {
      return loc.parent;
    }
    return block;
  }

  function spotAt(tree: TTree, span: PassageSpan): Spot<TBlock> | null {
    if (!Number.isInteger(span.from) || !Number.isInteger(span.to)) return null;
    if (span.from < 0 || span.to <= span.from || span.to > tree.text.length) return null;
    if (splitsSurrogate(tree.text, span.from) || splitsSurrogate(tree.text, span.to)) return null;
    const touched: TBlock[] = [];
    for (const block of tree.blocks(span.from, span.to)) {
      if (block.children.length > 0) continue;
      const loc = tree.locate(block);
      if (loc.to > span.from && loc.from < span.to) touched.push(ownerOf(tree, block));
    }
    let first = touched[0];
    let last = touched[touched.length - 1];
    if (!first || !last) return null;
    if (first !== last) {
      const firstParent = tree.locate(first).parent;
      const lastParent = tree.locate(last).parent;
      if (first.kind === "cell" && firstParent?.kind === "row") first = firstParent;
      if (last.kind === "cell" && lastParent?.kind === "row") last = lastParent;
    }
    const blocks = first === last ? [first] : [first, last];
    const allFrom = tree.locate(first).from;
    const allTo = tree.locate(last).to;
    return allFrom === span.from && allTo === span.to ? spotOf(blocks) : spotOf(blocks, false, span);
  }

  function once(tree: TTree, text: string): boolean {
    if (!text) return false;
    const at = tree.text.indexOf(text);
    return at >= 0 && tree.text.indexOf(text, at + 1) < 0;
  }

  function sameSpan(tree: TTree, a: Spot<TBlock> | null, b: Spot<TBlock> | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    const sa = spanOf(tree, a);
    const sb = spanOf(tree, b);
    return sa.from === sb.from && sa.to === sb.to;
  }

  function sameRawSpan(tree: TTree, a: Spot<TBlock>, span: PassageSpan): boolean {
    const sa = spanOf(tree, a);
    return sa.from === span.from && sa.to === span.to;
  }

  function here<TVersion extends string>(
    tree: TTree,
    at: Spot<TBlock>,
    basis: Evidence<TPlace, TVersion>,
    proof: (words: "same" | "changed", around: "same" | "changed") => boolean,
  ): Standing<TBlock> {
    const words = digest.short(wordsAt(tree, at)) === basis.sum ? "same" : "changed";
    const around = sameRest(tree, at, basis.rest) ? "same" : "changed";
    return { is: "here", at, words, around, proven: proof(words, around) };
  }

  function verifySameVersionSpot<TVersion extends string>(
    tree: TTree,
    at: Spot<TBlock>,
    from: Evidence<TPlace, TVersion> | Step<TPlace, TVersion>,
    basis: Evidence<TPlace, TVersion>,
  ): boolean {
    if ("sure" in from) {
      return digest.short(wordsAt(tree, blocksOf(at))) === from.blocks;
    }
    return digest.short(wordsAt(tree, at)) === basis.sum && sameRest(tree, at, basis.rest);
  }

  function recoverSameVersionSpan<TVersion extends string>(
    tree: TTree,
    from: Evidence<TPlace, TVersion> | Step<TPlace, TVersion>,
    basis: Evidence<TPlace, TVersion>,
    candidates?: readonly Spot<TBlock>[],
  ): Spot<TBlock> | null {
    if (!from.span) return null;
    if (candidates) {
      const candidate = candidates.find(one => sameRawSpan(tree, one, from.span!));
      if (candidate && verifySameVersionSpot(tree, candidate, from, basis)) return candidate;
    }
    const at = spotAt(tree, from.span);
    if (!at) return null;
    return verifySameVersionSpot(tree, at, from, basis) ? at : null;
  }

  function locate<TVersion extends string>(
    tree: TTree,
    version: TVersion,
    from: Evidence<TPlace, TVersion> | Step<TPlace, TVersion>,
    basis: Evidence<TPlace, TVersion>,
    sameFile?: (placeFile: FileKey) => boolean,
  ): Standing<TBlock> {
    if (sameFile && !sameFile(fileOfPlace(from.place))) return { is: "gone", near: null };
    if (!basis.sum) return { is: "here", at: null, words: "same", around: "same", proven: true };
    const found = find(tree, from.place);
    if ("at" in found) {
      if (from.version === version && from.span && !sameRawSpan(tree, found.at, from.span)) {
        const exact = recoverSameVersionSpan(tree, from, basis);
        if (exact) return here(tree, exact, basis, () => false);
      }
      return here(tree, found.at, basis, (words, around) => {
        if ("sure" in from && !from.sure) return false;
        if (from.version === version) return true;
        const blockText = wordsAt(tree, blocksOf(found.at));
        if (found.by === "id") {
          if (!found.at.words && !from.around) return true;
          return "sure" in from
            ? digest.short(blockText) === from.blocks
            : words === "same" && around === "same";
        }
        return ("sure" in from ? digest.short(blockText) === from.blocks : words === "same" && around === "same")
          && once(tree, blockText);
      });
    }
    if (from.version === version && from.span) {
      const exact = recoverSameVersionSpan(tree, from, basis, found.state === "unsure" ? found.candidates : undefined);
      if (exact) return here(tree, exact, basis, () => false);
    }
    if (found.state === "unsure" && !("sure" in from) && basis.rest !== "") {
      const exactCandidates = found.candidates.filter(
        candidate => candidate.words !== null
          && digest.short(wordsAt(tree, candidate)) === basis.sum
          && sameRest(tree, candidate, basis.rest),
      );
      if (exactCandidates.length === 1) {
        return { is: "here", at: exactCandidates[0]!, words: "same", around: "same", proven: false };
      }
    }
    if (from.around && found.state === "gone") {
      const block = find(tree, from.around);
      if ("at" in block) return { is: "rewritten", at: block.at };
    }
    return found.state === "unsure"
      ? { is: "unsure", among: found.candidates.slice(0, limits.candidates), why: "alike" }
      : { is: "gone", near: found.near };
  }

  function standOld(tree: TTree, old: Old): Standing<TBlock> {
    if (digest.full(tree.text) === old.text && old.to === old.from + old.length) {
      const at = spotAt(tree, { from: old.from, to: old.from + old.length });
      return at ? { is: "here", at, words: "same", around: "same", proven: true } : { is: "gone", near: null };
    }
    if (old.quote.length < old.length || !old.quote.trim()) return { is: "gone", near: null };
    const hits: PassageSpan[] = [];
    const beside: PassageSpan[] = [];
    for (let from = tree.text.indexOf(old.quote); from >= 0; from = tree.text.indexOf(old.quote, from + 1)) {
      const to = from + old.quote.length;
      const span: PassageSpan = { from, to };
      if (hits.length < limits.candidates + 1) hits.push(span);
      if (tree.text.slice(0, from).endsWith(old.before) && tree.text.slice(to).startsWith(old.after)) {
        beside.push(span);
        if (beside.length > limits.candidates) break;
      }
    }
    const chosenSpans = beside.length > 0 ? beside : hits;
    const spots: Spot<TBlock>[] = [];
    for (const span of chosenSpans) {
      const spot = spotAt(tree, span);
      if (spot) spots.push(spot);
      if (spots.length > limits.candidates) break;
    }
    if (spots.length === 0) return { is: "gone", near: null };
    if (spots.length === 1 && distinctTokens(old.quote) >= 8) {
      return { is: "here", at: spots[0]!, words: "same", around: "same", proven: false };
    }
    return { is: "unsure", why: "alike", among: spots.slice(0, limits.candidates) };
  }

  function standChoice<TVersion extends string>(
    tree: TTree,
    version: TVersion,
    kept: Kept<TPlace, TVersion>,
    choice: Choice<TPlace, TVersion>,
    sameFile?: (placeFile: FileKey) => boolean,
  ): Standing<TBlock> {
    if (choice.is === "evidence") {
      return locate(tree, version, choice.evidence, choice.evidence, sameFile);
    }
    if (kept.read) return locate(tree, version, kept.read, kept.read, sameFile);
    return kept.old ? standOld(tree, kept.old) : { is: "gone", near: null };
  }

  function stand<TVersion extends string>(
    tree: TTree,
    version: TVersion,
    kept: Kept<TPlace, TVersion>,
    options?: StandOptions,
  ): Standing<TBlock> {
    const sameFile = options?.sameFile;
    if (kept.others.length > 0) {
      const activeChoice: Choice<TPlace, TVersion> = kept.chosen
        ? { is: "evidence", evidence: kept.chosen }
        : { is: "original" };
      const all = [activeChoice, ...kept.others].map(choice => standChoice(tree, version, kept, choice, sameFile));
      const first = all[0]!;
      if (first.is === "here" && all.every(one => one.is === "here" && sameSpan(tree, first.at, one.at))) {
        return { ...first, proven: false };
      }
      const among: Spot<TBlock>[] = [];
      for (const one of all) {
        if (!("at" in one) || !one.at) continue;
        if (!among.some(existing => sameSpan(tree, existing, one.at))) {
          among.push(one.at);
          if (among.length >= limits.candidates) break;
        }
      }
      return { is: "unsure", why: "two-choices", among };
    }

    const basis = kept.chosen ?? kept.read;
    if (!basis) return kept.old ? standOld(tree, kept.old) : { is: "gone", near: null };
    const basisName = nameOf(basis);
    const stepStandings: { step: Step<TPlace, TVersion>; standing: Standing<TBlock> }[] = [];
    for (const [source, step] of [["local", kept.seen], ["shared", kept.step]] as const) {
      if (!step || step.of !== basisName) continue;
      const shared = source === "shared";
      if (shared && step.version !== version && basis.version === version) continue;
      let standing = locate(tree, version, step, basis, sameFile);
      if (shared && standing.is === "here") {
        const { at } = standing;
        if (!at || !step.span || !verifySameVersionSpot(tree, at, step, basis)) continue;
        if (step.version === version) {
          if (!sameRawSpan(tree, at, step.span) || placeOf(tree, fileOfPlace(step.place), at) !== step.place) continue;
        } else {
          standing = { ...standing, proven: false };
        }
      }
      stepStandings.push({ step, standing });
    }
    const hereSteps = stepStandings.filter(
      (one): one is { readonly step: Step<TPlace, TVersion>; readonly standing: Extract<Standing<TBlock>, { readonly is: "here" }> } =>
        one.standing.is === "here",
    );
    const [firstHere, secondHere] = hereSteps;
    if (firstHere && secondHere) {
      if (!sameSpan(tree, firstHere.standing.at, secondHere.standing.at)) {
        const among = [firstHere.standing.at, secondHere.standing.at].filter((spot): spot is Spot<TBlock> => spot !== null);
        return { is: "unsure", why: "disagree", among };
      }
      return firstHere.standing.proven ? firstHere.standing : secondHere.standing;
    }
    if (firstHere) {
      return stepStandings.length > 1 && firstHere.step.version !== version
        ? { ...firstHere.standing, proven: false }
        : firstHere.standing;
    }

    const start = locate(tree, version, basis, basis, sameFile);
    if (start.is === "here") return stepStandings.length > 0 || kept.step?.of === basisName ? { ...start, proven: false } : start;
    const all = [...stepStandings.map(one => one.standing), start];
    return all.find(one => one.is === "rewritten") ?? all.find(one => one.is === "unsure") ?? all[0]!;
  }

  function targetOf<TVersion extends string>(
    tree: TTree,
    version: TVersion,
    file: FileKey,
    standing: Standing<TBlock>,
  ): Target<TPlace, TVersion> | null {
    if (standing.is !== "here" || !standing.proven) return null;
    return { at: placeOf(tree, file, standing.at), since: version } as Target<TPlace, TVersion>;
  }

  async function trail<TVersion extends string>(
    starts: readonly TrailStart<TPlace, TVersion>[],
    ask: AskHistory<TTree, TVersion>,
  ): Promise<ReadonlyMap<string, TrailResult<TBlock, TVersion>>> {
    interface Way {
      readonly start: TrailStart<TPlace, TVersion>;
      readonly from: TVersion;
      readonly reached: { readonly tree: TTree; readonly spot: Spot<TBlock> } | null;
      readonly ends: readonly TVersion[];
    }
    const done = new Map<string, TrailResult<TBlock, TVersion>>();
    let ways: Way[] = starts.map(start => ({ start, from: start.from.version, reached: null, ends: [start.to] }));

    for (let round = 0; round < limits.rounds && ways.length > 0; round++) {
      const wanted = new Map<string, Wanted<TVersion>>();
      const keyOf = (way: Way) => `${way.start.file}|${way.from}|${way.ends[0]}`;
      for (const way of ways) {
        wanted.set(keyOf(way), { file: way.start.file, from: way.from, to: way.ends[0]!, most: limits.versions });
      }
      const keys = [...wanted.keys()];
      const answers = await ask([...wanted.values()]);
      const byKey = new Map(keys.map((name, i) => [name, answers[i]]));
      const again: Way[] = [];

      for (const way of ways) {
        const answer = byKey.get(keyOf(way));
        const { key, from } = way.start;
        if (!answer) {
          done.set(key, { is: "unreadable" });
          continue;
        }
        if (answer.is !== "versions") {
          done.set(key, { is: answer.is });
          continue;
        }
        const { texts } = answer;
        const firstEntry = texts[0];
        if (!firstEntry) {
          done.set(key, { is: "unreadable" });
          continue;
        }
        let reached = way.reached;
        let at = 0;
        if (!reached) {
          let initialSpot: Spot<TBlock> | null = null;
          const found = find(firstEntry.tree, from.place);
          if ("at" in found) {
            initialSpot = found.at;
          } else if (found.state === "unsure" && firstEntry.version === from.version && from.span) {
            initialSpot = found.candidates.find(candidate => sameRawSpan(firstEntry.tree, candidate, from.span!))
              ?? spotAt(firstEntry.tree, from.span);
          } else if (firstEntry.version === from.version && from.span) {
            initialSpot = spotAt(firstEntry.tree, from.span);
          }
          if (!initialSpot) {
            done.set(key, { is: "unreadable" });
            continue;
          }
          reached = { tree: firstEntry.tree, spot: initialSpot };
        }
        for (; at < texts.length - 1; at++) {
          const nextEntry = texts[at + 1]!;
          const next = follow(reached.tree, nextEntry.tree, reached.spot, null);
          if (!("at" in next)) break;
          reached = { tree: nextEntry.tree, spot: next.at };
        }
        const current = texts[at]!;
        const last = at === texts.length - 1;
        const targetEnd = way.ends[0]!;
        if (last && current.version !== targetEnd) {
          if (current.more && current.version !== way.from) {
            again.push({ start: way.start, from: current.version, reached, ends: way.ends });
          } else {
            done.set(key, { is: "ended", last: current.version, lost: targetEnd, at: reached.spot });
          }
        } else if (last && way.ends.length === 1) {
          done.set(key, { is: "here", at: reached.spot });
        } else if (last) {
          again.push({ start: way.start, from: current.version, reached, ends: way.ends.slice(1) });
        } else if (current.more) {
          again.push({ start: way.start, from: current.version, reached, ends: [texts[at + 1]!.version, ...way.ends] });
        } else {
          done.set(key, { is: "ended", last: current.version, lost: texts[at + 1]!.version, at: reached.spot });
        }
      }
      ways = again;
    }

    for (const { start, from, reached, ends } of ways) {
      done.set(start.key, { is: "ended", last: from, lost: ends[0]!, ...(reached ? { at: reached.spot } : {}) });
    }
    return done;
  }

  function worthSharing<TVersion extends string>(
    tree: TTree,
    version: TVersion,
    kept: Kept<TPlace, TVersion>,
    options?: StandOptions,
  ): Step<TPlace, TVersion> | null {
    const { seen } = kept;
    const basis = kept.chosen ?? kept.read;
    if (!seen || !seen.sure || seen.version !== version || kept.others.length > 0 || !basis || seen.of !== nameOf(basis)) {
      return null;
    }
    const now = stand(tree, version, kept, options);
    if (now.is !== "here" || !now.proven) return null;
    const others = stand(tree, version, { ...kept, seen: null }, options);
    return others.is === "here" && sameSpan(tree, others.at, now.at) ? null : seen;
  }

  return {
    nameOf,
    evidenceOf,
    stepOf,
    spotAt,
    stand,
    targetOf,
    trail,
    worthSharing,
  };
}
